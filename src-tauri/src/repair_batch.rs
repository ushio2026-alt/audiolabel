//! Bounded serial disk commits with cancellation independent of the command queue.
use audiolabel_core::{AppError, Result};
use std::{collections::HashMap, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}, time::Instant};

#[derive(Default)]
pub struct Registry(Mutex<HashMap<String, Arc<AtomicBool>>>);
pub struct Run { registry: Arc<Registry>, id: String, cancelled: Arc<AtomicBool> }
impl Registry {
    pub fn start(self: &Arc<Self>, id: String) -> Result<Run> {
        let mut runs = self.0.lock().map_err(|_| AppError::new("Runtime", "转换状态不可用"))?;
        if id.is_empty() || id.len() > 128 || runs.len() >= 32 || runs.contains_key(&id) {
            return Err(AppError::new("RepairRequest", "转换请求重复或超过容量限制"));
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        runs.insert(id.clone(), cancelled.clone());
        Ok(Run { registry: self.clone(), id, cancelled })
    }
    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(runs) = self.0.lock() { if let Some(flag) = runs.get(id) { flag.store(true, Ordering::Relaxed); return true; } }
        false
    }
}
impl Drop for Run {
    fn drop(&mut self) { if let Ok(mut runs) = self.registry.0.lock() { runs.remove(&self.id); } }
}
pub struct Outcome<T> { pub results: Vec<T>, pub failure: Option<(usize, AppError)>, pub stopped: bool }
impl Run {
    /// Publish committed items only; final results also include streamed items so a
    /// delayed/lost progress callback cannot lose the durable partial outcome.
    pub fn execute<T>(&self, count: usize, mut commit: impl FnMut(usize) -> Result<T>, mut publish: impl FnMut(&[T]) -> bool) -> Outcome<T> {
        let mut outcome = Outcome { results: Vec::new(), failure: None, stopped: false };
        let mut delivered = 0;
        let mut last = Instant::now();
        if !publish(&[]) { self.cancelled.store(true, Ordering::Relaxed); }
        for index in 0..count {
            if self.cancelled.load(Ordering::Relaxed) { outcome.stopped = true; break; }
            match commit(index) {
                Ok(result) => outcome.results.push(result),
                Err(error) => { outcome.failure = Some((index, error)); break; }
            }
            if last.elapsed().as_millis() >= 100 {
                if !publish(&outcome.results[delivered..]) { self.cancelled.store(true, Ordering::Relaxed); }
                delivered = outcome.results.len(); last = Instant::now();
            }
        }
        if delivered < outcome.results.len() { publish(&outcome.results[delivered..]); }
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn revision_conflict_preserves_backups_and_never_rewrites_later_files() {
        use audiolabel_core::{config, document};
        let root = tempfile::tempdir().unwrap();
        let template = config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap()).unwrap();
        let original = b"start_sec\tend_sec\tduration_sec\twake_word\n0.001\t0.009\t0.008\ttest\n";
        let paths: Vec<_> = (0..3).map(|i| root.path().join(format!("{i}.txt"))).collect();
        for path in &paths { std::fs::write(path, original).unwrap(); }
        let plans: Vec<_> = paths.iter().map(|path| document::plan_repair(path, &template).unwrap()).collect();
        std::fs::write(&paths[1], b"externally changed").unwrap();
        let registry = Arc::new(Registry::default());
        let run = registry.start("files".into()).unwrap();
        let mut backups = vec![];
        let outcome = run.execute(3, |i| document::repair_at(&paths[i], &template, &plans[i].revision), |items| {
            backups.extend(items.iter().map(|item| item.backup.clone())); true
        });
        assert_eq!(outcome.results.len(), 1);
        assert_eq!(outcome.failure.unwrap().0, 1);
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read(&backups[0]).unwrap(), original);
        assert_eq!(std::fs::read(&paths[1]).unwrap(), b"externally changed");
        assert_eq!(std::fs::read(&paths[2]).unwrap(), original);
        let saved = &outcome.results[0].document;
        assert!(saved.fields.len() > 4);
        assert_eq!(saved.rows[0].len(), saved.fields.len());
    }
    #[test]
    fn stops_between_commits_and_keeps_completed_results() {
        let registry = Arc::new(Registry::default());
        let run = registry.start("one".into()).unwrap();
        let other = registry.start("other".into()).unwrap();
        let outcome = run.execute(10, |i| { registry.cancel("one"); Ok(i) }, |_| true);
        assert_eq!(outcome.results, vec![0]); assert!(outcome.stopped);
        assert_eq!(other.execute(2, Ok::<_, AppError>, |_| true).results, vec![0, 1]);
        assert!(registry.start("one".into()).is_err());
        drop(run); assert!(!registry.cancel("one"));
        assert!(registry.start("one".into()).is_ok());
    }
    #[test]
    fn failure_flushes_partial_results_and_disconnect_stops_writes() {
        let registry = Arc::new(Registry::default());
        let run = registry.start("one".into()).unwrap();
        let mut seen = vec![];
        let outcome = run.execute(10, |i| if i == 2 { Err(AppError::new("Conflict", "changed")) } else { Ok(i) }, |items| { seen.extend_from_slice(items); true });
        assert_eq!(outcome.results, vec![0, 1]); assert_eq!(seen, outcome.results);
        assert_eq!(outcome.failure.unwrap().0, 2);
        assert!(run.execute::<()>(10, |_| panic!("disconnected consumer must not write"), |_| false).stopped);
    }
}
