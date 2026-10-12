//! Reproducible temporary-file load probe; never reads user annotations.
use audiolabel_core::{
    config, document,
    statistics::{Limits, Query, Scope, Statistics, TaskId},
    tasks::TaskPool,
};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
fn main() {
    let file_count: usize = std::env::args()
        .nth(1)
        .map(|v| v.parse().expect("file count"))
        .unwrap_or(1000);
    assert!((1..=50_000).contains(&file_count));
    let dir = tempfile::tempdir().unwrap();
    let body = format!(
        "start_sec\tend_sec\tspeaker\tenvironment\n{}",
        "0\t1\tA\tquiet\n1\t2\tB\tnoisy\n".repeat(8)
    );
    let files: Vec<_> = (0..file_count)
        .map(|i| {
            let path = dir.path().join(format!("{i}.wav"));
            std::fs::write(document::label_path(&path), &body).unwrap();
            (i.to_string(), path)
        })
        .collect();
    let paths = Arc::new(files.iter().cloned().collect::<HashMap<_, _>>());
    let pool = Arc::new(TaskPool::new());
    let statistics = Statistics::new(pool.clone()).unwrap();
    let sessions: Vec<_> = (0..8).map(|_| statistics.open_session().unwrap()).collect();
    statistics.set_active(sessions[0], 1, true);
    for generation in 1..=2 {
        let start = Instant::now();
        for &session in &sessions {
            let ids: Vec<_> = files.iter().map(|(id, _)| id.clone()).collect();
            let input_bytes = ids.iter().map(|id| id.len() + 32).sum();
            let paths = paths.clone();
            statistics
                .start_resolved(
                    TaskId {
                        session,
                        generation,
                    },
                    ids.len(),
                    input_bytes,
                    Query {
                        fields: vec!["speaker".into(), "environment".into()],
                        conditions: vec![],
                    },
                    false,
                    move |context| {
                        let mut files = Vec::new();
                        for (index, id) in ids.into_iter().enumerate() {
                            if index % 256 == 0 {
                                context.checkpoint()?;
                            }
                            let path = paths[&id].clone();
                            files.push((id, path));
                        }
                        Ok(Scope {
                            migration_root:None,
                            files,
                            template: serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap(),
                            limits: Limits::default(),
                        })
                    },
                )
                .unwrap();
        }
        let mut latencies = Vec::new();
        let mut pending = sessions.clone();
        while !pending.is_empty() {
            assert!(
                start.elapsed() < Duration::from_secs(120),
                "probe timed out"
            );
            pending.retain(|&session| {
                let status = statistics.status(
                    TaskId {
                        session,
                        generation,
                    },
                    true,
                );
                match status.phase.as_str() {
                    "queued" | "running" => true,
                    "ready" => {
                        let report = status.report.unwrap();
                        assert_eq!(
                            (report.rows, report.files, report.groups.len()),
                            (file_count * 16, file_count, 2)
                        );
                        latencies.push(start.elapsed().as_millis());
                        false
                    }
                    _ => panic!("unexpected status: {:?}", status),
                }
            });
            if !pending.is_empty() {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        let metrics = pool.diagnostics();
        let cache = statistics.cache_diagnostics();
        println!(
            "{}",
            serde_json::json!({"round":generation,"files":file_count,"tabs":sessions.len(),"rowsPerTask":file_count*16,"latencyMs":latencies,"workers":metrics.workers,"peakActive":metrics.peak_active,"queued":metrics.queued,"inputBytes":metrics.retained_input_bytes,"resultBytes":metrics.retained_result_bytes,"cacheBytes":cache.retained_bytes,"cacheEntries":cache.entries,"diskReads":cache.reads,"cacheHits":cache.hits})
        );
    }
    for session in sessions {
        statistics.close_session(session);
    }
    let metrics = pool.diagnostics();
    assert_eq!(
        (
            metrics.lanes,
            metrics.queued,
            metrics.retained_input_bytes,
            metrics.retained_result_bytes
        ),
        (0, 0, 0, 0)
    );
    println!("closed: all lanes, queued inputs and result payloads released");
}
