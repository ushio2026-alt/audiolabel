//! Mixed-workload probe: temporary TSV statistics, unrelated file I/O, CPU work,
//! and real child-process pipe round trips. No user files or remote services.
use audiolabel_core::{
    config, document,
    statistics::{Limits, Query, Scope, Statistics, TaskId},
    tasks::{Lane, Phase, TaskOutput, TaskPool},
};
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Condvar, Mutex,
    },
    time::{Duration, Instant},
};
#[derive(Default)]
struct Gate(Mutex<bool>, Condvar);
impl Gate {
    fn wait(&self) {
        let (guard, timeout) = self
            .1
            .wait_timeout_while(self.0.lock().unwrap(), Duration::from_secs(10), |ready| {
                !*ready
            })
            .unwrap();
        assert!(*guard && !timeout.timed_out(), "probe start gate timed out");
    }
    fn release(&self) {
        *self.0.lock().unwrap() = true;
        self.1.notify_all();
    }
}
struct Number(u64);
impl TaskOutput for Number {
    fn retained_bytes(&self) -> usize {
        16
    }
}
#[derive(Default)]
struct Meter {
    active: AtomicUsize,
    peak: AtomicUsize,
}
struct Permit(Arc<Meter>);
impl Meter {
    fn enter(self: &Arc<Self>) -> Permit {
        let active = self.active.fetch_add(1, Ordering::SeqCst) + 1;
        self.peak.fetch_max(active, Ordering::SeqCst);
        Permit(self.clone())
    }
}
impl Drop for Permit {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Ordering::SeqCst);
    }
}
fn main() {
    if std::env::args().nth(1).as_deref() == Some("--echo") {
        let mut payload = Vec::new();
        std::io::stdin().read_to_end(&mut payload).unwrap();
        std::io::stdout().write_all(&payload).unwrap();
        return;
    }
    let rounds: u64 = std::env::args()
        .nth(1)
        .map(|n| n.parse().expect("rounds"))
        .unwrap_or(20);
    assert!((1..=1000).contains(&rounds));
    let directory = tempfile::tempdir().unwrap();
    let other_directory = tempfile::tempdir().unwrap();
    let body = format!(
        "start_sec\tend_sec\tspeaker\n{}",
        "0\t1\tA\n1\t2\tB\n".repeat(8)
    );
    let files: Arc<Vec<_>> = Arc::new(
        (0..1000)
            .map(|i| {
                let path = directory.path().join(format!("{i}.wav"));
                std::fs::write(document::label_path(&path), &body).unwrap();
                (i.to_string(), path)
            })
            .collect(),
    );
    let pool = Arc::new(TaskPool::new());
    let statistics = Statistics::new(pool.clone()).unwrap();
    let stats: Vec<_> = (0..4).map(|_| statistics.open_session().unwrap()).collect();
    let quotas = [3, 3, 4];
    let groups: Vec<_> = quotas.iter().map(|&n| pool.group(n).unwrap()).collect();
    let jobs: Vec<Vec<Arc<Lane<Number>>>> = quotas
        .iter()
        .enumerate()
        .map(|(i, &n)| (0..n).map(|_| groups[i].open().unwrap()).collect())
        .collect();
    let meters: Vec<_> = (0..3).map(|_| Arc::new(Meter::default())).collect();
    let mut times = Vec::new();
    for generation in 1..=rounds {
        let start = Instant::now();
        let gate = Arc::new(Gate::default());
        for &session in &stats {
            let files = files.clone();
            let gate = gate.clone();
            statistics
                .start_resolved(
                    TaskId {
                        session,
                        generation,
                    },
                    files.len(),
                    128,
                    Query {
                        fields: vec!["speaker".into()],
                        conditions: vec![],
                    },
                    false,
                    move |context| {
                        gate.wait();
                        context.checkpoint()?;
                        Ok(Scope {
                            migration_root:None,
                            files: files.as_ref().clone(),
                            template: serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap(),
                            limits: Limits::default(),
                        })
                    },
                )
                .unwrap();
        }
        // Statistics alone may use only two workers, regardless of global ceiling.
        while pool.diagnostics().active != 2 {
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::yield_now();
        }
        for (kind, lanes) in jobs.iter().enumerate() {
            for (index, lane) in lanes.iter().enumerate() {
                let gate = gate.clone();
                let meter = meters[kind].clone();
                let target = other_directory.path().join(format!("{index}.bin"));
                lane.submit(generation, 4096, 1, move |context| {
                    let _permit = meter.enter();
                    gate.wait();
                    context.checkpoint()?;
                    let value = match kind {
                        0 => {
                            // A directory outside the annotation workspace.
                            let payload = vec![index as u8; 4096];
                            std::fs::write(&target, &payload)?;
                            assert_eq!(std::fs::read(&target)?, payload);
                            generation
                        }
                        1 => {
                            let mut value = generation;
                            for i in 0..250_000u64 {
                                if i % 4096 == 0 {
                                    context.checkpoint()?;
                                }
                                value = std::hint::black_box(
                                    value.wrapping_mul(6364136223846793005).wrapping_add(i),
                                );
                            }
                            std::hint::black_box(value);
                            generation
                        }
                        _ => {
                            // Bounded child process exchanging a payload through OS pipes.
                            let payload = vec![index as u8; 1024];
                            let mut child = Command::new(std::env::current_exe()?)
                                .arg("--echo")
                                .stdin(Stdio::piped())
                                .stdout(Stdio::piped())
                                .spawn()?;
                            child.stdin.take().unwrap().write_all(&payload)?;
                            let result = child.wait_with_output()?;
                            assert!(result.status.success());
                            assert_eq!(result.stdout, payload);
                            generation
                        }
                    };
                    Ok(Number(value))
                })
                .unwrap();
            }
        }
        let target = 12.min(pool.diagnostics().max_workers);
        while pool.diagnostics().active != target {
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::yield_now();
        }
        let stats_running = stats
            .iter()
            .filter(|&&session| {
                statistics
                    .status(
                        TaskId {
                            session,
                            generation,
                        },
                        false,
                    )
                    .phase
                    == "running"
            })
            .count();
        assert_eq!(stats_running, 2);
        assert!(pool.diagnostics().active > 2);
        gate.release();
        loop {
            let mut ready = 0;
            for &session in &stats {
                let snapshot = statistics.status(
                    TaskId {
                        session,
                        generation,
                    },
                    true,
                );
                match snapshot.phase.as_str() {
                    "queued" | "running" => {}
                    "ready" => {
                        let report = snapshot.report.unwrap();
                        assert_eq!((report.rows, report.files), (16000, 1000));
                        ready += 1;
                    }
                    _ => panic!("unexpected statistics status: {snapshot:?}"),
                }
            }
            for lane in jobs.iter().flatten() {
                let snapshot = lane.status(generation, true);
                match snapshot.phase {
                    Phase::Queued | Phase::Running => {}
                    Phase::Ready => {
                        assert_eq!(snapshot.result.unwrap().0, generation);
                        ready += 1;
                    }
                    phase => panic!("unexpected task phase: {phase:?}"),
                }
            }
            if ready == 14 {
                break;
            }
            assert!(start.elapsed() < Duration::from_secs(30));
            std::thread::sleep(Duration::from_millis(1));
        }
        times.push(start.elapsed().as_millis());
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
    }
    for (meter, limit) in meters.iter().zip(quotas) {
        assert!(meter.peak.load(Ordering::SeqCst) <= limit);
        assert_eq!(meter.active.load(Ordering::SeqCst), 0);
    }
    for session in stats {
        statistics.close_session(session);
    }
    for lane in jobs.iter().flatten() {
        lane.close();
    }
    let metrics = pool.diagnostics();
    assert_eq!(
        (
            metrics.lanes,
            metrics.active,
            metrics.queued,
            metrics.retained_input_bytes,
            metrics.retained_result_bytes
        ),
        (0, 0, 0, 0, 0)
    );
    println!(
        "{}",
        serde_json::json!({"rounds":rounds,"tasksPerRound":14,"statisticFilesPerTask":1000,"statisticsQuota":2,"otherGroupQuotas":quotas,"otherGroupPeaks":meters.iter().map(|m|m.peak.load(Ordering::SeqCst)).collect::<Vec<_>>(),"globalLimit":metrics.max_workers,"peakWorkers":metrics.peak_active,"latencyMs":times,"lanesAfterClose":metrics.lanes,"inputBytesAfterClose":metrics.retained_input_bytes,"resultBytesAfterClose":metrics.retained_result_bytes})
    );
}
