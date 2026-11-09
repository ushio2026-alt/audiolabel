//! Process-wide scheduling for bounded, cooperative background work. Domain modules
//! own computation; lanes own identity/versioning, never threads or queue ordering.
use crate::{AppError, Result};
use std::{
    any::Any,
    collections::{HashMap, HashSet, VecDeque},
    marker::PhantomData,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

/// Estimated retained heap, including collections and string overhead. Domains
/// must bound their working set separately; this budget is not a process RSS cap.
pub trait TaskOutput: Send + Sync + 'static {
    fn retained_bytes(&self) -> usize;
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Priority {
    /// Short, bounded reads needed by the audio device. Never long scans.
    Latency,
    Foreground,
    Background,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Idle,
    Queued,
    Running,
    Ready,
    Error,
    Cancelled,
    Evicted,
}
pub struct Snapshot<T> {
    pub generation: u64,
    pub phase: Phase,
    pub completed: usize,
    pub total: usize,
    pub result: Option<Arc<T>>,
    pub error: Option<String>,
}
#[derive(Clone, Debug)]
struct Budget {
    workers: usize,
    idle: Duration,
    pending: usize,
    group_pending: usize,
    group_input_bytes: usize,
    input_bytes: usize,
    result_bytes: usize,
    results: usize,
}
impl Default for Budget {
    fn default() -> Self {
        // Even a single-core device needs an I/O slot alongside the reserved audio slot.
        let workers = thread::available_parallelism().map_or(1, |v| v.get()).max(2);
        Self {
            workers,
            idle: Duration::from_secs(30),
            pending: workers.saturating_mul(3).max(128),
            group_pending: workers.max(32),
            group_input_bytes: 32 * 1024 * 1024,
            input_bytes: 64 * 1024 * 1024,
            result_bytes: 32 * 1024 * 1024,
            results: 16,
        }
    }
}
type Work = Box<dyn FnOnce(Context) -> Result<Output> + Send>;
type Spawn = dyn Fn(Box<dyn FnOnce() + Send>) -> std::io::Result<()> + Send + Sync;
struct Output {
    value: Arc<dyn Any + Send + Sync>,
    bytes: usize,
}
#[derive(Clone)]
struct GroupKey {
    id: u64,
    concurrency: Arc<AtomicUsize>,
}
#[derive(Default)]
struct Usage {
    active: usize,
    queued: usize,
    input_bytes: usize,
}
/// One business workload, shared by all its tabs. Quotas are checked before a
/// worker takes a job; workers never wait while holding a group permit.
#[derive(Clone)]
pub struct TaskGroup {
    state: Arc<State>,
    key: GroupKey,
}
struct Job {
    group: GroupKey,
    lane: u64,
    generation: u64,
    bytes: usize,
    cancel: Arc<AtomicBool>,
    work: Work,
}
struct Slot {
    group: GroupKey,
    generation: u64,
    phase: Phase,
    priority: Priority,
    priority_version: u64,
    cancel: Arc<AtomicBool>,
    completed: usize,
    total: usize,
    result: Option<Output>,
    touched: u64,
    error: Option<String>,
}
struct Inner {
    reserve_latency: bool,
    slots: HashMap<u64, Slot>,
    queue: VecDeque<Job>,
    next_lane: u64,
    next_group: u64,
    usage: HashMap<u64, Usage>,
    clock: u64,
    workers: usize,
    active: usize,
    peak: usize,
    foreground_streak: usize,
    input_bytes: usize,
    result_bytes: usize,
    cached: HashSet<u64>,
    stopped: bool,
}
struct State {
    inner: Mutex<Inner>,
    wake: Condvar,
    budget: Budget,
    spawn: Box<Spawn>,
}
pub struct TaskPool {
    state: Arc<State>,
}
/// A typed lane is an independent feature instance. Closing it permanently revokes
/// its ID, including submissions that are still waiting in another IPC handler.
pub struct Lane<T> {
    state: Arc<State>,
    id: u64,
    marker: PhantomData<T>,
}
#[derive(Debug, Clone)]
pub struct Diagnostics {
    pub workers: usize,
    pub max_workers: usize,
    pub active: usize,
    pub peak_active: usize,
    pub queued: usize,
    pub retained_input_bytes: usize,
    pub retained_result_bytes: usize,
    pub lanes: usize,
}
/// Passed by value into work. Check cancellation at bounded intervals and before
/// expensive stages. Progress is throttled; no scheduler lock is held during work.
pub struct Context {
    state: Arc<State>,
    lane: u64,
    generation: u64,
    cancel: Arc<AtomicBool>,
    last_progress: Instant,
}
fn expired() -> AppError {
    AppError::new("Cancelled", "后台任务已取消或过期")
}
impl Context {
    pub fn checkpoint(&self) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            Err(expired())
        } else {
            Ok(())
        }
    }
    pub fn progress(&mut self, completed: usize, total: usize) {
        if completed != total && self.last_progress.elapsed() < Duration::from_millis(50) {
            return;
        }
        self.last_progress = Instant::now();
        let mut s = self.state.inner.lock().unwrap();
        if let Some(slot) = s.slots.get_mut(&self.lane) {
            if slot.generation == self.generation && slot.phase == Phase::Running {
                slot.completed = completed.min(total);
                slot.total = total;
            }
        }
    }
}
impl TaskPool {
    pub fn new() -> Self {
        Self::configured(
            Budget::default(),
            Box::new(|work| {
                thread::Builder::new()
                    .name("background-task".into())
                    .spawn(work)
                    .map(|_| ())
            }),
        )
    }
    fn configured(budget: Budget, spawn: Box<Spawn>) -> Self {
        Self {
            state: Arc::new(State {
                budget,
                spawn,
                wake: Condvar::new(),
                inner: Mutex::new(Inner {
                    reserve_latency: false,
                    slots: HashMap::new(),
                    queue: VecDeque::new(),
                    next_lane: 0,
                    next_group: 0,
                    usage: HashMap::new(),
                    clock: 0,
                    workers: 0,
                    active: 0,
                    peak: 0,
                    foreground_streak: 0,
                    input_bytes: 0,
                    result_bytes: 0,
                    cached: HashSet::new(),
                    stopped: false,
                }),
            }),
        }
    }
    /// Create once per workload, then open each tab through the same group.
    /// Group handles hold no threads and require no separate registration cleanup.
    /// Reserve one worker slot for short latency-sensitive jobs. This does not
    /// create another pool or increase the process worker cap.
    pub fn latency_group(&self) -> Result<TaskGroup> {
        let group = self.group(1)?;
        self.state.inner.lock().unwrap().reserve_latency = true;
        Ok(group)
    }
    pub fn group(&self, concurrency: usize) -> Result<TaskGroup> {
        if concurrency == 0 {
            return Err(AppError::new("TaskPolicy", "后台任务组并发上限必须大于零"));
        }
        let mut s = self.state.inner.lock().unwrap();
        if s.stopped {
            return Err(expired());
        }
        s.next_group = s.next_group.checked_add(1).ok_or_else(expired)?;
        Ok(TaskGroup {
            state: self.state.clone(),
            key: GroupKey {
                id: s.next_group,
                concurrency: Arc::new(AtomicUsize::new(concurrency)),
            },
        })
    }
    /// Ungrouped clients share the default group and the pool's concurrency limit.
    pub fn open<T: TaskOutput>(&self) -> Result<Arc<Lane<T>>> {
        open_lane(
            &self.state,
            GroupKey {
                id: 0,
                concurrency: Arc::new(AtomicUsize::new(self.state.budget.workers)),
            },
        )
    }
    pub fn diagnostics(&self) -> Diagnostics {
        let s = self.state.inner.lock().unwrap();
        Diagnostics {
            workers: s.workers,
            max_workers: self.state.budget.workers,
            active: s.active,
            peak_active: s.peak,
            queued: s.queue.len(),
            retained_input_bytes: s.input_bytes,
            retained_result_bytes: s.result_bytes,
            lanes: s.slots.len(),
        }
    }
    /// Nonblocking shutdown: revoke all work and wake sleepers. An in-flight OS
    /// read exits at the next checkpoint; UI teardown never waits on disk I/O.
    pub fn shutdown(&self) {
        let (jobs, slots) = {
            let mut s = self.state.inner.lock().unwrap();
            s.stopped = true;
            for slot in s.slots.values() {
                slot.cancel.store(true, Ordering::Relaxed);
            }
            let jobs = std::mem::take(&mut s.queue);
            for job in &jobs {
                release_queued(&mut s, job);
            }
            s.result_bytes = 0;
            s.cached.clear();
            (jobs, std::mem::take(&mut s.slots))
        };
        self.state.wake.notify_all();
        drop((jobs, slots)); // Domain-owned destructors never execute under the scheduler lock.
    }
}
impl Default for TaskPool {
    fn default() -> Self {
        Self::new()
    }
}
impl Drop for TaskPool {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// One-shot commands share worker limits, fairness and cancellation with long-lived lanes.
/// The result moves directly to the awaiting caller, outside the retained-result cache.
pub struct Ticket<T> {
    receiver: futures_channel::oneshot::Receiver<Result<T>>,
    lane: Arc<Lane<()>>,
}
impl TaskOutput for () {
    fn retained_bytes(&self) -> usize {
        0
    }
}
impl<T> Ticket<T> {
    pub fn try_take(&mut self) -> Result<Option<Result<T>>> {
        self.receiver.try_recv().map_err(|_| expired())
    }
}
impl<T> std::future::Future for Ticket<T> {
    type Output = Result<T>;
    fn poll(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Self::Output> {
        std::pin::Pin::new(&mut self.receiver)
            .poll(cx)
            .map(|r| r.unwrap_or_else(|_| Err(expired())))
    }
}
impl<T> Drop for Ticket<T> {
    fn drop(&mut self) {
        self.lane.close();
    }
}
impl TaskGroup {
    /// Applies to already queued jobs and future lanes. Running jobs finish normally.
    pub fn set_concurrency(&self, concurrency: usize) -> Result<()> {
        if concurrency == 0 {
            return Err(AppError::new("TaskPolicy", "后台任务组并发上限必须大于零"));
        }
        let mut s = self.state.inner.lock().unwrap();
        self.key.concurrency.store(concurrency, Ordering::Relaxed);
        let desired = desired_workers(&s, self.state.budget.workers);
        while !s.stopped && s.workers < desired {
            let state = self.state.clone();
            s.workers += 1;
            if (self.state.spawn)(Box::new(move || run(state))).is_err() {
                s.workers -= 1;
                break; // Accepted work is still drained by existing workers.
            }
        }
        self.state.wake.notify_all();
        Ok(())
    }

    pub fn spawn<T: Send + 'static>(
        &self,
        input_bytes: usize,
        priority: Priority,
        work: impl FnOnce(Context) -> Result<T> + Send + 'static,
    ) -> Result<Ticket<T>> {
        let lane = self.open::<()>()?;
        lane.set_priority(1, priority);
        let (sender, receiver) = futures_channel::oneshot::channel();
        lane.submit(1, input_bytes, 0, move |ctx| {
            let result = catch_unwind(AssertUnwindSafe(|| {
                ctx.checkpoint()?;
                work(ctx)
            }))
            .unwrap_or_else(|_| Err(AppError::new("TaskPanic", "后台任务异常终止")));
            let _ = sender.send(result);
            Ok(())
        })?;
        Ok(Ticket { receiver, lane })
    }

    pub fn open<T: TaskOutput>(&self) -> Result<Arc<Lane<T>>> {
        open_lane(&self.state, self.key.clone())
    }
}
fn open_lane<T: TaskOutput>(state: &Arc<State>, group: GroupKey) -> Result<Arc<Lane<T>>> {
    let mut s = state.inner.lock().unwrap();
    if s.stopped {
        return Err(expired());
    }
    s.next_lane = s.next_lane.checked_add(1).ok_or_else(expired)?;
    let id = s.next_lane;
    s.slots.insert(
        id,
        Slot {
            group,
            generation: 0,
            phase: Phase::Idle,
            priority: Priority::Background,
            priority_version: 0,
            cancel: Arc::new(AtomicBool::new(false)),
            completed: 0,
            total: 0,
            result: None,
            touched: 0,
            error: None,
        },
    );
    Ok(Arc::new(Lane {
        state: state.clone(),
        id,
        marker: PhantomData,
    }))
}

impl<T: TaskOutput> Lane<T> {
    pub fn id(&self) -> u64 {
        self.id
    }
    pub fn submit(
        &self,
        generation: u64,
        input_bytes: usize,
        total: usize,
        work: impl FnOnce(Context) -> Result<T> + Send + 'static,
    ) -> Result<()> {
        // Declare garbage before the guard so early returns also drop it after unlocking.
        let mut discarded_jobs = Vec::new();
        let mut discarded_results = Vec::new();
        let mut s = self.state.inner.lock().unwrap();
        let slot = s.slots.get(&self.id).ok_or_else(expired)?;
        if s.stopped || generation <= slot.generation {
            return Err(expired());
        }
        let group = slot.group.clone();
        let usage = s.usage.get(&group.id);
        let group_queued = usage.map_or(0, |u| u.queued);
        let group_bytes = usage.map_or(0, |u| u.input_bytes);
        let replacing = s.queue.iter().position(|j| j.lane == self.id);
        let old_bytes = replacing.map_or(0, |i| s.queue[i].bytes);
        if (replacing.is_none()
            && (s.queue.len() >= self.state.budget.pending
                || group_queued >= self.state.budget.group_pending))
            || input_bytes
                > self
                    .state
                    .budget
                    .group_input_bytes
                    .saturating_sub(group_bytes - old_bytes)
            || input_bytes
                > self
                    .state
                    .budget
                    .input_bytes
                    .saturating_sub(s.input_bytes - old_bytes)
        {
            return Err(AppError::new(
                "TaskCapacity",
                "后台任务队列已满，请稍后重新加载",
            ));
        }
        if let Some(index) = replacing {
            let old = s.queue.remove(index).unwrap();
            release_queued(&mut s, &old);
            discarded_jobs.push(old);
        }
        let slot = s.slots.get_mut(&self.id).unwrap();
        slot.cancel.store(true, Ordering::Relaxed);
        let old = slot.result.take();
        let cancel = Arc::new(AtomicBool::new(false));
        slot.generation = generation;
        slot.cancel = cancel.clone();
        slot.phase = Phase::Queued;
        slot.completed = 0;
        slot.total = total;
        slot.error = None;
        if let Some(old) = old {
            s.cached.remove(&self.id);
            s.result_bytes -= old.bytes;
            discarded_results.push(old);
        }
        s.input_bytes += input_bytes;
        let usage = s.usage.entry(group.id).or_default();
        usage.queued += 1;
        usage.input_bytes += input_bytes;
        s.queue.push_back(Job {
            group,
            lane: self.id,
            generation,
            bytes: input_bytes,
            cancel,
            work: Box::new(move |ctx| {
                let result = work(ctx)?;
                let bytes = result.retained_bytes();
                Ok(Output {
                    value: Arc::new(result),
                    bytes,
                })
            }),
        });
        let desired = desired_workers(&s, self.state.budget.workers);
        while s.workers < desired {
            let state = self.state.clone();
            s.workers += 1; // Reserve under the same lock used by retiring workers.
            if let Err(error) = (self.state.spawn)(Box::new(move || run(state))) {
                s.workers -= 1;
                if s.workers == 0 {
                    while let Some(job) = s.queue.pop_front() {
                        release_queued(&mut s, &job);
                        if let Some(slot) = s.slots.get_mut(&job.lane) {
                            slot.phase = Phase::Error;
                            slot.error = Some(format!("无法启动后台工作线程：{error}"));
                        }
                        discarded_jobs.push(job);
                    }
                    return Err(AppError::new(
                        "TaskSpawn",
                        "无法启动后台工作线程，请重新加载",
                    ));
                }
                break; // Existing workers still drain accepted work.
            }
        }
        self.state.wake.notify_all();
        Ok(())
    }
    pub fn set_priority(&self, revision: u64, priority: Priority) {
        let mut s = self.state.inner.lock().unwrap();
        if let Some(slot) = s.slots.get_mut(&self.id) {
            if revision > slot.priority_version {
                slot.priority_version = revision;
                slot.priority = priority;
            }
        }
    }
    pub fn status(&self, generation: u64, include_result: bool) -> Snapshot<T> {
        let mut s = self.state.inner.lock().unwrap();
        s.clock += 1;
        let clock = s.clock;
        if let Some(slot) = s
            .slots
            .get_mut(&self.id)
            .filter(|v| v.generation == generation)
        {
            if include_result {
                slot.touched = clock;
            }
            return Snapshot {
                generation,
                phase: slot.phase,
                completed: slot.completed,
                total: slot.total,
                result: if include_result {
                    slot.result
                        .as_ref()
                        .and_then(|r| r.value.clone().downcast::<T>().ok())
                } else {
                    None
                },
                error: slot.error.clone(),
            };
        }
        Snapshot {
            generation,
            phase: Phase::Cancelled,
            completed: 0,
            total: 0,
            result: None,
            error: None,
        }
    }
    pub fn cancel(&self, generation: u64) {
        revoke(&self.state, self.id, Some(generation));
    }
    pub fn close(&self) {
        revoke(&self.state, self.id, None);
    }
}
impl<T> Drop for Lane<T> {
    fn drop(&mut self) {
        revoke(&self.state, self.id, None);
    }
}

fn revoke(state: &State, id: u64, generation: Option<u64>) {
    let mut discarded = Vec::new();
    let mut result = None;
    let mut s = state.inner.lock().unwrap();
    let Some(slot) = s.slots.get_mut(&id) else {
        return;
    };
    if generation.is_some_and(|g| g < slot.generation) {
        return;
    }
    slot.cancel.store(true, Ordering::Relaxed);
    if let Some(generation) = generation {
        slot.generation = generation;
        slot.phase = Phase::Cancelled;
        result = slot.result.take();
        slot.error = None;
    } else if let Some(slot) = s.slots.remove(&id) {
        result = slot.result;
    }
    if let Some(ref value) = result {
        s.cached.remove(&id);
        s.result_bytes -= value.bytes;
    }
    if let Some(index) = s.queue.iter().position(|job| job.lane == id) {
        let job = s.queue.remove(index).unwrap();
        release_queued(&mut s, &job);
        discarded.push(job);
    }
    state.wake.notify_all();
}
fn release_queued(s: &mut Inner, job: &Job) {
    s.input_bytes -= job.bytes;
    let usage = s.usage.get_mut(&job.group.id).unwrap();
    usage.queued -= 1;
    usage.input_bytes -= job.bytes;
    if usage.active == 0 && usage.queued == 0 {
        s.usage.remove(&job.group.id);
    }
}
fn eligible(s: &Inner, job: &Job) -> bool {
    s.usage.get(&job.group.id).map_or(0, |u| u.active) < job.group.concurrency.load(Ordering::Relaxed)
}
fn desired_workers(s: &Inner, maximum: usize) -> usize {
    let mut pending = HashMap::<u64, (usize, usize)>::new();
    for job in &s.queue {
        let entry = pending
            .entry(job.group.id)
            .or_insert((0, job.group.concurrency.load(Ordering::Relaxed)));
        entry.0 += 1;
    }
    (s.active
        + pending
            .iter()
            .map(|(id, (queued, limit))| {
                let active = s.usage.get(id).map_or(0, |u| u.active);
                (*queued).min(limit.saturating_sub(active))
            })
            .sum::<usize>())
    .min(maximum)
}
fn pop_job(s: &mut Inner, maximum: usize) -> Option<Job> {
    if s.queue.is_empty() {
        return None;
    }
    let latency = s
        .queue
        .iter()
        .position(|j| eligible(s, j) && s.slots[&j.lane].priority == Priority::Latency);
    let allow_regular = !s.reserve_latency || s.active < maximum.saturating_sub(1).max(1);
    let foreground = s.queue.iter().position(|j| {
        allow_regular && eligible(s, j) && s.slots[&j.lane].priority == Priority::Foreground
    });
    let background = s.queue.iter().position(|j| {
        allow_regular && eligible(s, j) && s.slots[&j.lane].priority == Priority::Background
    });
    let index = latency.or_else(|| {
        if s.foreground_streak >= 3 {
            background.or(foreground)
        } else {
            foreground.or(background)
        }
    })?;
    let job = s.queue.remove(index).unwrap();
    let usage = s.usage.get_mut(&job.group.id).unwrap();
    usage.queued -= 1;
    usage.active += 1;
    let slot = s.slots.get_mut(&job.lane).unwrap();
    if slot.priority == Priority::Foreground {
        s.foreground_streak = (s.foreground_streak + 1).min(3);
    } else {
        s.foreground_streak = 0;
    }
    slot.phase = Phase::Running;
    s.active += 1;
    s.peak = s.peak.max(s.active);
    Some(job)
}
fn run(state: Arc<State>) {
    loop {
        let job = {
            let mut s = state.inner.lock().unwrap();
            let deadline = Instant::now() + state.budget.idle;
            loop {
                if s.stopped {
                    s.workers -= 1;
                    return;
                }
                if let Some(job) = pop_job(&mut s, state.budget.workers) {
                    break job;
                }
                let now = Instant::now();
                if now >= deadline {
                    s.workers -= 1;
                    return;
                }
                s = state.wake.wait_timeout(s, deadline - now).unwrap().0;
            }
        };
        let Job {
            group,
            lane,
            generation,
            bytes,
            cancel,
            work,
        } = job;
        let ctx = Context {
            state: state.clone(),
            lane,
            generation,
            cancel: cancel.clone(),
            last_progress: Instant::now(),
        };
        let result = catch_unwind(AssertUnwindSafe(|| {
            ctx.checkpoint()?;
            work(ctx)
        }))
        .unwrap_or_else(|_| Err(AppError::new("TaskPanic", "后台任务异常，请重新加载")));
        let mut discarded = Vec::new();
        let mut s = state.inner.lock().unwrap();
        s.active -= 1;
        s.input_bytes -= bytes;
        let usage = s.usage.get_mut(&group.id).unwrap();
        usage.active -= 1;
        usage.input_bytes -= bytes;
        if usage.active == 0 && usage.queued == 0 {
            s.usage.remove(&group.id);
        }
        // Completing even a cancelled/closed generation releases its group slot.
        state.wake.notify_all();
        let current = !s.stopped
            && !cancel.load(Ordering::Relaxed)
            && s.slots
                .get(&lane)
                .is_some_and(|slot| slot.generation == generation);
        if !current {
            drop(s);
            discard(result);
            continue;
        }
        match result {
            Ok(output) if output.bytes <= state.budget.result_bytes => {
                while s.result_bytes + output.bytes > state.budget.result_bytes
                    || s.cached.len() >= state.budget.results
                {
                    let oldest = s
                        .cached
                        .iter()
                        .min_by_key(|id| {
                            let v = &s.slots[id];
                            (v.priority == Priority::Foreground, v.touched)
                        })
                        .copied()
                        .unwrap();
                    let slot = s.slots.get_mut(&oldest).unwrap();
                    let old = slot.result.take().unwrap();
                    slot.phase = Phase::Evicted;
                    s.cached.remove(&oldest);
                    s.result_bytes -= old.bytes;
                    discarded.push(old);
                }
                s.clock += 1;
                let clock = s.clock;
                s.result_bytes += output.bytes;
                s.cached.insert(lane);
                let slot = s.slots.get_mut(&lane).unwrap();
                slot.phase = Phase::Ready;
                slot.completed = slot.total;
                slot.touched = clock;
                slot.result = Some(output);
            }
            Ok(output) => {
                discarded.push(output);
                let slot = s.slots.get_mut(&lane).unwrap();
                slot.phase = Phase::Error;
                slot.error = Some("后台任务结果超过容量，请缩小范围".into());
            }
            Err(error) => {
                let slot = s.slots.get_mut(&lane).unwrap();
                slot.phase = Phase::Error;
                slot.error = Some(error.message);
            }
        }
        drop(s);
        discard(discarded);
    }
}
// An output destructor is domain code too; keep it outside the lock and prevent
// a faulty result from silently reducing the worker capacity.
fn discard<T>(value: T) {
    let _ = catch_unwind(AssertUnwindSafe(|| drop(value)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{mpsc, Barrier};
    struct Number(usize);
    impl TaskOutput for Number {
        fn retained_bytes(&self) -> usize {
            16
        }
    }
    struct Text(String);
    impl TaskOutput for Text {
        fn retained_bytes(&self) -> usize {
            self.0.len() + 32
        }
    }
    #[derive(Default)]
    struct Gate(Mutex<bool>, Condvar);
    impl Gate {
        fn wait(&self) {
            let v = self.0.lock().unwrap();
            let (_guard, timeout) = self
                .1
                .wait_timeout_while(v, Duration::from_secs(5), |v| !*v)
                .unwrap();
            assert!(!timeout.timed_out(), "test gate timed out");
        }
        fn release(&self) {
            *self.0.lock().unwrap() = true;
            self.1.notify_all();
        }
    }
    fn until(mut predicate: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !predicate() {
            assert!(Instant::now() < deadline, "interface condition timed out");
            thread::sleep(Duration::from_millis(1));
        }
    }
    fn pool(workers: usize) -> TaskPool {
        TaskPool::configured(
            Budget {
                workers,
                idle: Duration::from_millis(30),
                ..Budget::default()
            },
            Box::new(|work| {
                thread::spawn(work);
                Ok(())
            }),
        )
    }
    fn ready<T: TaskOutput>(lane: &Lane<T>, generation: u64) -> Snapshot<T> {
        until(|| {
            !matches!(
                lane.status(generation, false).phase,
                Phase::Queued | Phase::Running
            )
        });
        lane.status(generation, true)
    }
    #[test]
    fn latency_capacity_stays_available_while_regular_work_is_saturated() {
        let pool = pool(2);
        let io = pool.latency_group().unwrap();
        let regular = pool.group(2).unwrap();
        let gate = Arc::new(Gate::default());
        let blocking = gate.clone();
        let _first = regular
            .spawn(0, Priority::Foreground, move |_| {
                blocking.wait();
                Ok(())
            })
            .unwrap();
        until(|| pool.diagnostics().active == 1);
        let blocking = gate.clone();
        let _second = regular
            .spawn(0, Priority::Foreground, move |_| {
                blocking.wait();
                Ok(())
            })
            .unwrap();
        let mut read = io.spawn(0, Priority::Latency, |_| Ok(42)).unwrap();
        let mut result = None;
        until(|| {
            result = read.try_take().unwrap();
            result.is_some()
        });
        assert_eq!(result.unwrap().unwrap(), 42);
        assert!(pool.diagnostics().peak_active <= 2);
        gate.release();
    }
    #[test]
    fn dropping_a_ticket_cancels_queued_work_and_panic_is_delivered() {
        let pool = pool(1);
        let group = pool.group(1).unwrap();
        let gate = Arc::new(Gate::default());
        let blocking = gate.clone();
        let _running = group
            .spawn(0, Priority::Foreground, move |_| {
                blocking.wait();
                Ok(())
            })
            .unwrap();
        until(|| pool.diagnostics().active == 1);
        let called = Arc::new(AtomicBool::new(false));
        let flag = called.clone();
        let queued = group
            .spawn(0, Priority::Foreground, move |_| {
                flag.store(true, Ordering::SeqCst);
                Ok(())
            })
            .unwrap();
        drop(queued);
        gate.release();
        let mut panicked = group
            .spawn::<()>(0, Priority::Foreground, |_| panic!("test failure"))
            .unwrap();
        let mut result = None;
        until(|| {
            result = panicked.try_take().unwrap();
            result.is_some()
        });
        assert_eq!(result.unwrap().unwrap_err().code, "TaskPanic");
        assert!(!called.load(Ordering::SeqCst));
    }
    #[test]
    fn grows_on_demand_shares_workers_across_result_types_and_retires_to_zero() {
        let pool = pool(2);
        assert_eq!(pool.diagnostics().workers, 0);
        let numbers = pool.open::<Number>().unwrap();
        let words = pool.open::<Text>().unwrap();
        let gate = Arc::new(Gate::default());
        let (send, recv) = mpsc::channel();
        let g = gate.clone();
        let s = send.clone();
        numbers
            .submit(1, 128, 1, move |_| {
                s.send(()).unwrap();
                g.wait();
                Ok(Number(42))
            })
            .unwrap();
        recv.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(pool.diagnostics().workers, 1);
        let g = gate.clone();
        words
            .submit(1, 128, 1, move |_| {
                send.send(()).unwrap();
                g.wait();
                Ok(Text("other feature".into()))
            })
            .unwrap();
        recv.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(pool.diagnostics().active, 2);
        gate.release();
        assert_eq!(ready(&numbers, 1).result.unwrap().0, 42);
        assert_eq!(ready(&words, 1).result.unwrap().0, "other feature");
        until(|| pool.diagnostics().workers == 0);
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
        numbers.submit(2, 128, 1, |_| Ok(Number(43))).unwrap();
        assert_eq!(ready(&numbers, 2).result.unwrap().0, 43);
        assert!(pool.diagnostics().peak_active <= 2);
    }
    #[test]
    fn latest_version_wins_without_cancelling_another_lane_and_close_revokes_late_submissions() {
        let pool = pool(2);
        let a = pool.open::<Number>().unwrap();
        let b = pool.open::<Text>().unwrap();
        let gate = Arc::new(Gate::default());
        let g = gate.clone();
        a.submit(1, 10, 1, move |_| {
            g.wait();
            Ok(Number(1))
        })
        .unwrap();
        until(|| a.status(1, false).phase == Phase::Running);
        a.cancel(2);
        assert_eq!(
            a.submit(1, 10, 1, |_| Ok(Number(1))).unwrap_err().code,
            "Cancelled"
        );
        a.submit(3, 10, 1, |_| Ok(Number(3))).unwrap();
        b.submit(1, 10, 1, |_| Ok(Text("isolated".into()))).unwrap();
        assert_eq!(ready(&a, 3).result.unwrap().0, 3);
        a.cancel(1);
        gate.release();
        assert_eq!(ready(&b, 1).result.unwrap().0, "isolated");
        until(|| pool.diagnostics().active == 0);
        assert_eq!(a.status(3, true).result.unwrap().0, 3);
        a.close();
        assert_eq!(
            a.submit(4, 10, 1, |_| Ok(Number(4))).unwrap_err().code,
            "Cancelled"
        );
        assert_eq!(a.status(3, true).phase, Phase::Cancelled);
        assert_eq!(b.status(1, true).phase, Phase::Ready);
    }
    #[test]
    fn prioritizes_visible_work_but_gives_waiting_background_work_a_turn() {
        let pool = pool(1);
        let blocker = pool.open::<Number>().unwrap();
        let gate = Arc::new(Gate::default());
        let g = gate.clone();
        blocker
            .submit(1, 1, 1, move |_| {
                g.wait();
                Ok(Number(0))
            })
            .unwrap();
        until(|| blocker.status(1, false).phase == Phase::Running);
        let (send, recv) = mpsc::channel();
        let lanes: Vec<_> = (0..5).map(|_| pool.open::<Number>().unwrap()).collect();
        for (index, lane) in lanes.iter().enumerate() {
            if index > 0 {
                lane.set_priority(2, Priority::Foreground);
                lane.set_priority(1, Priority::Background);
            }
            let send = send.clone();
            lane.submit(1, 1, 1, move |_| {
                send.send(index).unwrap();
                Ok(Number(index))
            })
            .unwrap();
        }
        gate.release();
        let order: Vec<_> = (0..5)
            .map(|_| recv.recv_timeout(Duration::from_secs(2)).unwrap())
            .collect();
        assert_eq!(order, [1, 2, 3, 0, 4]);
    }
    #[test]
    fn rejects_queue_and_byte_overflow_without_replacing_the_last_valid_result() {
        let pool = TaskPool::configured(
            Budget {
                workers: 1,
                pending: 1,
                input_bytes: 100,
                ..Budget::default()
            },
            Box::new(|work| {
                thread::spawn(work);
                Ok(())
            }),
        );
        let previous = pool.open::<Number>().unwrap();
        previous.submit(1, 1, 1, |_| Ok(Number(7))).unwrap();
        assert_eq!(ready(&previous, 1).result.unwrap().0, 7);
        let blocker = pool.open::<Number>().unwrap();
        let queued = pool.open::<Number>().unwrap();
        let gate = Arc::new(Gate::default());
        let g = gate.clone();
        blocker
            .submit(1, 40, 1, move |_| {
                g.wait();
                Ok(Number(0))
            })
            .unwrap();
        until(|| blocker.status(1, false).phase == Phase::Running);
        assert_eq!(
            queued.submit(1, 61, 1, |_| Ok(Number(1))).unwrap_err().code,
            "TaskCapacity"
        );
        queued.submit(1, 60, 1, |_| Ok(Number(1))).unwrap();
        assert_eq!(
            previous
                .submit(2, 1, 1, |_| Ok(Number(8)))
                .unwrap_err()
                .code,
            "TaskCapacity"
        );
        assert_eq!(previous.status(1, true).result.unwrap().0, 7);
        queued.submit(2, 20, 1, |_| Ok(Number(2))).unwrap();
        assert_eq!(pool.diagnostics().retained_input_bytes, 60);
        queued.close();
        assert_eq!(pool.diagnostics().retained_input_bytes, 40);
        gate.release();
        until(|| pool.diagnostics().active == 0);
    }
    #[test]
    fn retains_results_under_a_global_budget_and_reports_eviction_explicitly() {
        let pool = TaskPool::configured(
            Budget {
                workers: 1,
                result_bytes: 160,
                results: 2,
                ..Budget::default()
            },
            Box::new(|work| {
                thread::spawn(work);
                Ok(())
            }),
        );
        let a = pool.open::<Text>().unwrap();
        let b = pool.open::<Text>().unwrap();
        let c = pool.open::<Text>().unwrap();
        for lane in [&a, &b] {
            lane.submit(1, 1, 1, |_| Ok(Text("x".repeat(40)))).unwrap();
            ready(lane, 1);
        }
        a.set_priority(1, Priority::Foreground);
        c.submit(1, 1, 1, |_| Ok(Text("z".repeat(40)))).unwrap();
        ready(&c, 1);
        assert_eq!(b.status(1, false).phase, Phase::Evicted);
        assert!(a.status(1, false).result.is_none());
        assert!(a.status(1, true).result.is_some());
        assert!(pool.diagnostics().retained_result_bytes <= 160);
        c.close();
        a.close();
        b.close();
        assert_eq!(pool.diagnostics().retained_result_bytes, 0);
        assert_eq!(pool.diagnostics().lanes, 0);
    }
    #[test]
    fn contains_work_panics_and_recovers_after_a_spawn_failure() {
        let fail = Arc::new(AtomicBool::new(true));
        let once = fail.clone();
        let pool = TaskPool::configured(
            Budget {
                workers: 1,
                ..Budget::default()
            },
            Box::new(move |work| {
                if once.swap(false, Ordering::Relaxed) {
                    return Err(std::io::Error::other("injected spawn failure"));
                }
                thread::spawn(work);
                Ok(())
            }),
        );
        let lane = pool.open::<Number>().unwrap();
        assert_eq!(
            lane.submit(1, 1, 1, |_| Ok(Number(0))).unwrap_err().code,
            "TaskSpawn"
        );
        assert_eq!(pool.diagnostics().workers, 0);
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
        lane.submit(2, 1, 1, |_| panic!("injected work panic"))
            .unwrap();
        assert_eq!(ready(&lane, 2).phase, Phase::Error);
        lane.submit(3, 1, 1, |_| Ok(Number(9))).unwrap();
        assert_eq!(ready(&lane, 3).result.unwrap().0, 9);
    }
    #[test]
    fn concurrent_submit_cancel_and_poll_never_publish_stale_versions() {
        let pool = pool(2);
        let lane = pool.open::<Number>().unwrap();
        let barrier = Arc::new(Barrier::new(9));
        thread::scope(|scope| {
            for thread_id in 0..8 {
                let lane = lane.clone();
                let barrier = barrier.clone();
                scope.spawn(move || {
                    barrier.wait();
                    for i in 1..=50 {
                        let generation = (i * 8 + thread_id) as u64;
                        let _ = lane.submit(generation, 16, 1, move |ctx| {
                            ctx.checkpoint()?;
                            thread::yield_now();
                            Ok(Number(generation as usize))
                        });
                        let snapshot = lane.status(generation, true);
                        if let Some(value) = snapshot.result {
                            assert_eq!(value.0, generation as usize);
                        }
                        if i % 3 == 0 {
                            lane.cancel(generation.saturating_sub(1));
                        }
                    }
                });
            }
            barrier.wait();
        });
        assert_eq!(ready(&lane, 407).result.unwrap().0, 407);
        assert!(pool.diagnostics().peak_active <= 2);
    }
    #[test]
    fn shutdown_cancels_running_and_queued_work_without_blocking_on_a_reader() {
        let pool = pool(1);
        let a = pool.open::<Number>().unwrap();
        let b = pool.open::<Number>().unwrap();
        let gate = Arc::new(Gate::default());
        let g = gate.clone();
        a.submit(1, 10, 1, move |_| {
            g.wait();
            Ok(Number(1))
        })
        .unwrap();
        until(|| a.status(1, false).phase == Phase::Running);
        b.submit(1, 10, 1, |_| panic!("queued job must never execute"))
            .unwrap();
        let start = Instant::now();
        pool.shutdown();
        assert!(start.elapsed() < Duration::from_millis(100));
        assert_eq!(a.status(1, true).phase, Phase::Cancelled);
        assert_eq!(b.status(1, true).phase, Phase::Cancelled);
        assert!(pool.open::<Number>().is_err());
        gate.release();
        until(|| pool.diagnostics().workers == 0);
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
    }
    #[test]
    fn faulty_result_cleanup_does_not_reduce_worker_capacity() {
        struct Broken;
        impl TaskOutput for Broken {
            fn retained_bytes(&self) -> usize {
                16
            }
        }
        impl Drop for Broken {
            fn drop(&mut self) {
                panic!("injected result destructor panic");
            }
        }
        let pool = TaskPool::configured(
            Budget {
                workers: 1,
                results: 1,
                ..Budget::default()
            },
            Box::new(|work| {
                thread::spawn(work);
                Ok(())
            }),
        );
        let broken = pool.open::<Broken>().unwrap();
        let healthy = pool.open::<Number>().unwrap();
        broken.submit(1, 1, 1, |_| Ok(Broken)).unwrap();
        until(|| broken.status(1, false).phase == Phase::Ready);
        healthy.submit(1, 1, 1, |_| Ok(Number(1))).unwrap();
        assert_eq!(ready(&healthy, 1).result.unwrap().0, 1);
        assert_eq!(broken.status(1, false).phase, Phase::Evicted);
        healthy.submit(2, 1, 1, |_| Ok(Number(2))).unwrap();
        assert_eq!(ready(&healthy, 2).result.unwrap().0, 2);
        assert_eq!(pool.diagnostics().workers, 1);
    }
    #[test]
    fn changing_group_limit_controls_existing_queued_and_new_work() {
        let pool = pool(4);
        let group = pool.group(1).unwrap();
        let gate = Arc::new(Gate::default());
        let mut tickets = Vec::new();
        for _ in 0..6 {
            let gate = gate.clone();
            tickets.push(group.spawn(0, Priority::Background, move |_| {
                gate.wait();
                Ok(())
            }).unwrap());
        }
        until(|| pool.diagnostics().active == 1);
        group.set_concurrency(3).unwrap();
        until(|| pool.diagnostics().active == 3);
        assert_eq!(pool.diagnostics().queued, 3);
        group.set_concurrency(1).unwrap();
        assert_eq!(pool.diagnostics().active, 3); // Never abort an in-flight file read.
        assert!(group.set_concurrency(0).is_err());
        gate.release();
        until(|| pool.diagnostics().active == 0 && pool.diagnostics().queued == 0);
        let gate = Arc::new(Gate::default());
        for _ in 0..3 {
            let gate = gate.clone();
            tickets.push(group.spawn(0, Priority::Background, move |_| {
                gate.wait(); Ok(())
            }).unwrap());
        }
        until(|| pool.diagnostics().active == 1);
        assert_eq!(pool.diagnostics().queued, 2);
        gate.release();
    }
    #[test]
    fn saturated_statistics_group_does_not_block_other_work_or_spawn_waiting_workers() {
        let pool = pool(4);
        let statistics = pool.group(2).unwrap();
        let network = pool.group(2).unwrap();
        let stats_gate = Arc::new(Gate::default());
        let other_gate = Arc::new(Gate::default());
        let mut stats = Vec::new();
        for i in 0..6 {
            let lane = statistics.open::<Number>().unwrap();
            lane.set_priority(1, Priority::Foreground);
            let gate = stats_gate.clone();
            lane.submit(1, 10, 1, move |_| {
                gate.wait();
                Ok(Number(i))
            })
            .unwrap();
            stats.push(lane);
        }
        until(|| pool.diagnostics().active == 2);
        assert_eq!(pool.diagnostics().workers, 2);
        assert_eq!(pool.diagnostics().queued, 4);
        let mut other = Vec::new();
        for _ in 0..2 {
            let lane = network.open::<Text>().unwrap();
            let gate = other_gate.clone();
            lane.submit(1, 10, 1, move |_| {
                gate.wait();
                Ok(Text("independent".into()))
            })
            .unwrap();
            other.push(lane);
        }
        until(|| pool.diagnostics().active == 4);
        assert_eq!(pool.diagnostics().workers, 4);
        assert_eq!(
            stats
                .iter()
                .filter(|l| l.status(1, false).phase == Phase::Running)
                .count(),
            2
        );
        other_gate.release();
        for lane in other {
            assert_eq!(ready(&lane, 1).result.unwrap().0, "independent");
        }
        assert_eq!(pool.diagnostics().queued, 4);
        stats_gate.release();
        for (i, lane) in stats.iter().enumerate() {
            assert_eq!(ready(lane, 1).result.unwrap().0, i);
        }
        until(|| pool.diagnostics().workers == 0);
    }
    #[test]
    fn group_admission_preserves_capacity_for_other_groups_and_releases_replaced_inputs() {
        let pool = TaskPool::configured(
            Budget {
                workers: 4,
                pending: 4,
                group_pending: 1,
                group_input_bytes: 100,
                input_bytes: 200,
                ..Budget::default()
            },
            Box::new(|work| {
                thread::spawn(work);
                Ok(())
            }),
        );
        let group = pool.group(1).unwrap();
        let other = pool.group(1).unwrap();
        assert!(pool.group(0).is_err());
        let a = group.open::<Number>().unwrap();
        let b = group.open::<Number>().unwrap();
        let c = group.open::<Number>().unwrap();
        let gate = Arc::new(Gate::default());
        let g = gate.clone();
        a.submit(1, 40, 1, move |_| {
            g.wait();
            Ok(Number(0))
        })
        .unwrap();
        until(|| a.status(1, false).phase == Phase::Running);
        assert_eq!(
            b.submit(1, 61, 1, |_| Ok(Number(1))).unwrap_err().code,
            "TaskCapacity"
        );
        b.submit(1, 60, 1, |_| Ok(Number(1))).unwrap();
        assert_eq!(
            c.submit(1, 0, 1, |_| Ok(Number(1))).unwrap_err().code,
            "TaskCapacity"
        );
        let independent = other.open::<Number>().unwrap();
        independent.submit(1, 100, 1, |_| Ok(Number(9))).unwrap();
        assert_eq!(ready(&independent, 1).result.unwrap().0, 9);
        b.submit(2, 20, 1, |_| Ok(Number(2))).unwrap();
        assert_eq!(pool.diagnostics().retained_input_bytes, 60);
        b.close();
        c.submit(1, 60, 1, |_| Ok(Number(3))).unwrap();
        gate.release();
        assert_eq!(ready(&c, 1).result.unwrap().0, 3);
        until(|| pool.diagnostics().retained_input_bytes == 0);
        pool.shutdown();
        assert!(group.open::<Number>().is_err());
        assert!(pool.group(1).is_err());
    }
    #[test]
    fn closed_running_job_holds_group_quota_until_it_exits_and_panic_releases_it() {
        let pool = pool(4);
        let group = pool.group(1).unwrap();
        let old = group.open::<Number>().unwrap();
        let next = group.open::<Number>().unwrap();
        let gate = Arc::new(Gate::default());
        let g = gate.clone();
        old.submit(1, 10, 1, move |_| {
            g.wait();
            Ok(Number(0))
        })
        .unwrap();
        until(|| old.status(1, false).phase == Phase::Running);
        old.close();
        next.submit(1, 10, 1, |_| panic!("injected grouped work panic"))
            .unwrap();
        let unrelated = pool.group(1).unwrap().open::<Number>().unwrap();
        unrelated.submit(1, 10, 1, |_| Ok(Number(7))).unwrap();
        assert_eq!(ready(&unrelated, 1).result.unwrap().0, 7);
        assert_eq!(next.status(1, false).phase, Phase::Queued);
        assert_eq!(pool.diagnostics().retained_input_bytes, 20);
        gate.release();
        assert_eq!(ready(&next, 1).phase, Phase::Error);
        next.submit(2, 10, 1, |_| Ok(Number(8))).unwrap();
        assert_eq!(ready(&next, 2).result.unwrap().0, 8);
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
    }
    #[test]
    fn multiple_groups_still_obey_global_limit_and_recover_after_cancellation() {
        let pool = pool(4);
        let gate = Arc::new(Gate::default());
        let mut lanes = Vec::new();
        for _ in 0..8 {
            let lane = pool.group(usize::MAX).unwrap().open::<Number>().unwrap();
            let gate = gate.clone();
            lane.submit(1, 1, 1, move |_| {
                gate.wait();
                Ok(Number(1))
            })
            .unwrap();
            lanes.push(lane);
        }
        until(|| pool.diagnostics().active == 4);
        assert_eq!(pool.diagnostics().workers, 4);
        assert_eq!(pool.diagnostics().queued, 4);
        for lane in &lanes {
            lane.cancel(1);
        }
        assert_eq!(pool.diagnostics().queued, 0);
        gate.release();
        until(|| pool.diagnostics().active == 0);
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
        lanes[0].submit(2, 1, 1, |_| Ok(Number(2))).unwrap();
        assert_eq!(ready(&lanes[0], 2).result.unwrap().0, 2);
        assert_eq!(pool.diagnostics().peak_active, 4);
    }
    #[test]
    fn concurrent_group_replacement_close_and_poll_respect_quota() {
        use std::sync::atomic::AtomicUsize;
        let pool = TaskPool::configured(
            Budget {
                workers: 8,
                results: 64,
                ..Budget::default()
            },
            Box::new(|work| {
                thread::spawn(work);
                Ok(())
            }),
        );
        let groups: Vec<_> = (0..4).map(|_| pool.group(2).unwrap()).collect();
        let active: Vec<_> = (0..4).map(|_| Arc::new(AtomicUsize::new(0))).collect();
        let peak: Vec<_> = (0..4).map(|_| Arc::new(AtomicUsize::new(0))).collect();
        let lanes: Vec<_> = (0..32)
            .map(|i| groups[i / 8].open::<Number>().unwrap())
            .collect();
        let barrier = Arc::new(Barrier::new(33));
        thread::scope(|scope| {
            for (i, lane) in lanes.iter().enumerate() {
                let barrier = barrier.clone();
                let active = active[i / 8].clone();
                let peak = peak[i / 8].clone();
                scope.spawn(move || {
                    barrier.wait();
                    for generation in 1..=64 {
                        let a = active.clone();
                        let p = peak.clone();
                        let _ = lane.submit(generation, 16, 1, move |context| {
                            context.checkpoint()?;
                            let n = a.fetch_add(1, Ordering::SeqCst) + 1;
                            p.fetch_max(n, Ordering::SeqCst);
                            thread::yield_now();
                            a.fetch_sub(1, Ordering::SeqCst);
                            Ok(Number(generation as usize))
                        });
                        if generation % 3 == 0 {
                            lane.cancel(generation);
                        }
                        let value = lane.status(generation, true);
                        if let Some(result) = value.result {
                            assert_eq!(result.0, generation as usize);
                        }
                    }
                    if i % 2 == 0 {
                        lane.close();
                    } else {
                        lane.submit(1000, 16, 1, |_| Ok(Number(1000))).unwrap();
                    }
                });
            }
            barrier.wait();
        });
        for (i, lane) in lanes.iter().enumerate() {
            if i % 2 == 0 {
                assert!(lane.submit(1001, 1, 1, |_| Ok(Number(0))).is_err());
            } else {
                assert_eq!(ready(lane, 1000).result.unwrap().0, 1000);
            }
        }
        until(|| pool.diagnostics().active == 0);
        assert!(peak.iter().all(|p| p.load(Ordering::SeqCst) <= 2));
        assert!(pool.diagnostics().peak_active <= 8);
        for lane in lanes {
            lane.close();
        }
        assert_eq!(
            (
                pool.diagnostics().lanes,
                pool.diagnostics().retained_input_bytes,
                pool.diagnostics().retained_result_bytes
            ),
            (0, 0, 0)
        );
    }
}
