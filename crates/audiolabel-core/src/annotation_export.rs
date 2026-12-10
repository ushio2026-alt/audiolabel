//! Workspace annotation copies; no statistics query or template conversion.
//! A batch is published only after every source is copied successfully.
use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs::{self, File}, io::{Read, Write}, path::{Component, Path, PathBuf}};
const FILE_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_FILES: usize = 100_000;
#[derive(Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub directory: Option<PathBuf>,
    pub directory_depth: Option<usize>,
    pub max_mib: Option<u64>,
    pub concurrency: Option<usize>,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope { Saved, All, Marked }
pub struct Source { pub audio: PathBuf, pub labels: PathBuf, pub workspace_root: PathBuf }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported { pub path: String, pub files: usize, pub bytes: u64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase { Copying, Finalizing }
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress { pub phase: Phase, pub completed: usize, pub total: usize }
fn relative_target(source: &Source, depth: usize) -> Result<PathBuf> {
    let parent = source.audio.parent().ok_or_else(|| AppError::new("ExportPath", "音频父目录无效"))?;
    let relative = parent.strip_prefix(&source.workspace_root).map_err(|_| AppError::new("ExportPath", "音频不在当前工作区目录内"))?;
    let parts: Vec<_> = relative.components().collect();
    if parts.iter().any(|part| !matches!(part, Component::Normal(_))) { return Err(AppError::new("ExportPath", "音频目录层级无效")); }
    let mut target = PathBuf::new();
    for part in parts.iter().skip(parts.len().saturating_sub(depth)) { target.push(part.as_os_str()); }
    target.push(source.labels.file_name().ok_or_else(|| AppError::new("ExportPath", "无效的标注文件名"))?);
    Ok(target)
}
/// Host resolves only files authorized by the selected workspace. No source writes.
/// Memory: <=8 workers, each with one 64 KiB copy buffer; <=100k paths/completion messages.
/// Each output is synced before reporting completion; the batch publishes only after joins.
pub fn copy_files(sources: Vec<Source>, settings: &Settings, destination: &Path, check: impl Fn() -> Result<()> + Sync, mut progress: impl FnMut(Progress)) -> Result<Exported> {
    use std::sync::{atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering}, mpsc};
    let max_mib = settings.max_mib.unwrap_or(1024);
    let depth = settings.directory_depth.unwrap_or(1);
    let concurrency = settings.concurrency.unwrap_or(4);
    if sources.len() > 2 * MAX_FILES || !(1..=102_400).contains(&max_mib) || !(1..=8).contains(&concurrency) || depth > 16 || !destination.is_absolute()
        || destination.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::new("ExportConfiguration", "导出目录、层级、容量或并发数配置无效"));
    }
    if !destination.is_dir() { return Err(AppError::new("ExportDirectory", "导出目录不存在，请重新选择")); }
    let staging = tempfile::Builder::new().prefix(".audiolabel-export-").tempdir_in(destination)?;
    let mut seen = BTreeSet::new();
    let mut targets = BTreeSet::new();
    let mut directories = BTreeSet::new();
    let mut plan = Vec::new();
    for source in sources {
        check()?;
        if !seen.insert((source.audio.clone(), source.labels.clone())) { continue; }
        let relative = relative_target(&source, depth)?;
        // Validate all destinations before parallel writes; protect case-insensitive volumes.
        if !targets.insert(relative.to_string_lossy().to_lowercase()) {
            return Err(AppError::new("ExportConflict", format!("导出存在同名目标：{}；请增加导出目录层级", relative.display())));
        }
        let target = staging.path().join(relative);
        directories.insert(target.parent().unwrap().to_path_buf());
        plan.push((source, target));
    }
    let total = plan.len();
    if total == 0 { return Err(AppError::new("ExportEmpty", "当前工作区没有符合范围的文件")); }
    for directory in directories { check()?; fs::create_dir_all(directory)?; }
    progress(Progress { phase: Phase::Copying, completed: 0, total });
    let next = AtomicUsize::new(0);
    let reserved = AtomicU64::new(0);
    let stopped = AtomicBool::new(false);
    let mut result = Exported { path: String::new(), files: 0, bytes: 0 };
    std::thread::scope(|scope| -> Result<()> {
        // At most MAX_FILES small completion messages; no file bytes enter this queue.
        // Nonblocking sends also let worker cleanup finish if the observer panics.
        let (send, receive) = mpsc::channel();
        let mut workers = Vec::new();
        let mut failure = None;
        for _ in 0..concurrency.min(total) {
            let send = send.clone();
            let (plan, next, reserved, stopped, check) = (&plan, &next, &reserved, &stopped, &check);
            match std::thread::Builder::new().name("annotation-export".into()).spawn_scoped(scope, move || {
                let mut buffer = vec![0u8; 64 * 1024];
                while !stopped.load(Ordering::Relaxed) {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some((source, target)) = plan.get(index) else { break; };
                    let copied = (|| -> Result<u64> {
                        check()?;
                        let mut input = File::open(&source.labels)?;
                        let before = input.metadata()?;
                        let bytes = before.len();
                        if !before.is_file() || (source.audio != source.labels && bytes > FILE_BYTES) {
                            return Err(AppError::new("ExportLimit", "单份标注超过 8 MiB 或不是普通文件"));
                        }
                        reserved.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |used| used.checked_add(bytes).filter(|sum| *sum <= max_mib * 1024 * 1024))
                            .map_err(|_| AppError::new("ExportLimit", "导出超过容量上限，请调整设置"))?;
                        let mut output = fs::OpenOptions::new().write(true).create_new(true).open(target)?;
                        let mut remaining = bytes;
                        while remaining > 0 {
                            check()?;
                            let count = remaining.min(buffer.len() as u64) as usize;
                            input.read_exact(&mut buffer[..count])?;
                            output.write_all(&buffer[..count])?;
                            remaining -= count as u64;
                        }
                        let after = fs::metadata(&source.labels)?;
                        if bytes != after.len() || before.modified()? != after.modified()? {
                            return Err(AppError::new("ExportConflict", "导出期间源文件发生变化，请重新导出"));
                        }
                        output.set_times(fs::FileTimes::new().set_modified(before.modified()?))?;
                        // macOS sync_all requests a drive-wide flush. Sync each file to the
                        // filesystem here, then flush the drive once after every worker joins.
                        #[cfg(target_os = "macos")]
                        rustix::fs::fsync(&output).map_err(std::io::Error::from)?;
                        #[cfg(not(target_os = "macos"))]
                        output.sync_all()?;
                        Ok(bytes)
                    })();
                    if copied.is_err() { stopped.store(true, Ordering::Relaxed); }
                    if send.send(copied).is_err() { break; }
                }
            }) {
                Ok(worker) => workers.push(worker),
                Err(error) => { stopped.store(true, Ordering::Relaxed); failure = Some(AppError::from(error)); break; }
            }
        }
        drop(send);
        for copied in receive {
            match copied {
                Ok(bytes) => {
                    result.files += 1;
                    result.bytes += bytes;
                    if failure.is_none() && !stopped.load(Ordering::Relaxed) { progress(Progress { phase: Phase::Copying, completed: result.files, total }); }
                }
                Err(error) => { if failure.is_none() { failure = Some(error); } }
            }
        }
        for worker in workers {
            if worker.join().is_err() && failure.is_none() { failure = Some(AppError::new("ExportWorker", "标注导出任务异常终止，请重试")); }
        }
        if let Some(error) = failure { return Err(error); }
        Ok(())
    })?;
    check()?;
    progress(Progress { phase: Phase::Finalizing, completed: result.files, total });
    #[cfg(target_os = "macos")]
    File::open(&plan[0].1)?.sync_all()?;
    check()?;
    let output = destination.join(format!("AudioLabel-export-{}", uuid::Uuid::new_v4()));
    fs::rename(staging.path(), &output)?;
    result.path = output.to_string_lossy().into_owned();
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    const DATA: &[u8] = b"start_sec\tend_sec\tunknown\r\n0\t1\t\r\n1\t2\tpreserve\r\n";
    fn source(root: &Path, relative: &str, bytes: &[u8]) -> Source {
        let audio = root.join(relative); fs::create_dir_all(audio.parent().unwrap()).unwrap();
        fs::write(&audio, b"unchanged audio").unwrap();
        let labels = audio.with_extension("txt"); fs::write(&labels, bytes).unwrap();
        Source { audio, labels, workspace_root: root.into() }
    }
    #[test]
    fn copies_whole_files_with_nearest_parents_and_preserves_bytes_times_and_sources() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let a = source(root.path(), "a/中文/录音.wav", DATA); let input = a.labels.clone(); let audio = a.audio.clone();
        let time = fs::metadata(&input).unwrap().modified().unwrap();
        let b = source(root.path(), "b/另一目录/录音.wav", DATA);
        let result = copy_files(vec![a,b], &Settings::default(), out.path(), || Ok(()), |_| {}).unwrap();
        assert_eq!(result.files, 2);
        let target = Path::new(&result.path).join("中文/录音.txt");
        assert_eq!(fs::read(&target).unwrap(), DATA);
        assert_eq!(fs::metadata(target).unwrap().modified().unwrap(), time);
        assert_eq!(fs::read(input).unwrap(), DATA); assert_eq!(fs::read(audio).unwrap(), b"unchanged audio");
    }
    #[test]
    fn levels_exclude_workspace_root_clamp_to_actual_depth_and_zero_is_flat() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        for (depth, expected) in [(0,"c.txt"),(1,"b/c.txt"),(2,"a/b/c.txt"),(16,"a/b/c.txt")] {
            let settings = Settings { directory_depth: Some(depth), ..Default::default() };
            let result = copy_files(vec![source(root.path(), "a/b/c.wav", DATA),source(root.path(), "root.wav", b"")], &settings, out.path(), || Ok(()), |_| {}).unwrap();
            assert!(Path::new(&result.path).join(expected).is_file());
            assert!(Path::new(&result.path).join("root.txt").is_file());
        }
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 4);
    }
    #[test]
    fn progress_counts_unique_written_files_before_publishing_the_batch() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let a = source(root.path(), "a.wav", DATA);
        let duplicate = Source { audio: a.audio.clone(), labels: a.labels.clone(), workspace_root: a.workspace_root.clone() };
        let b = source(root.path(), "b.wav", DATA);
        let mut events = Vec::new();
        let result = copy_files(vec![a, duplicate, b], &Settings { concurrency: Some(1), ..Default::default() }, out.path(), || Ok(()), |progress| {
            events.push((progress.phase, progress.completed, progress.total));
            let batch = fs::read_dir(out.path()).unwrap().next().unwrap().unwrap().path();
            assert!(batch.file_name().unwrap().to_str().unwrap().starts_with(".audiolabel-export-"));
            let files: Vec<_> = fs::read_dir(batch).unwrap().map(|entry| entry.unwrap().path()).collect();
            assert!(files.len() >= progress.completed);
        }).unwrap();
        assert_eq!(events, vec![(Phase::Copying, 0, 2), (Phase::Copying, 1, 2), (Phase::Copying, 2, 2), (Phase::Finalizing, 2, 2)]);
        assert_eq!(result.files, 2);
        assert!(Path::new(&result.path).is_dir());
    }
    #[test]
    fn collisions_fail_without_publishing_or_touching_previous_exports() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        fs::write(out.path().join("keep.txt"), b"keep").unwrap();
        let a = source(root.path(), "a/shared/same.wav", DATA); let b = source(root.path(), "b/shared/same.wav", DATA);
        let mut events = Vec::new();
        let result = copy_files(vec![a,b], &Settings::default(), out.path(), || Ok(()), |p| events.push((p.phase, p.completed, p.total)));
        assert!(events.is_empty());
        assert_eq!(result.err().unwrap().code, "ExportConflict");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 1);
        assert_eq!(fs::read(out.path().join("keep.txt")).unwrap(), b"keep");
    }
    #[test]
    fn missing_cancelled_and_oversized_inputs_cleanup_the_batch() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let a = source(root.path(), "a.wav", DATA); let b = source(root.path(), "b.wav", DATA); fs::remove_file(&b.labels).unwrap();
        assert!(copy_files(vec![a,b], &Settings::default(), out.path(), || Ok(()), |_| {}).is_err());
        let count = std::sync::atomic::AtomicUsize::new(0);
        let result = copy_files(vec![source(root.path(), "a.wav", DATA)], &Settings::default(), out.path(), || {
            if count.fetch_add(1, std::sync::atomic::Ordering::Relaxed)>2 { Err(AppError::new("Cancelled", "cancelled")) } else { Ok(()) }
        }, |_| {});
        assert_eq!(result.err().unwrap().code,"Cancelled");
        let result = copy_files(vec![source(root.path(), "large.wav", &vec![0; 1024*1024+1])], &Settings { max_mib: Some(1), ..Default::default() }, out.path(), || Ok(()), |_| {});
        assert_eq!(result.err().unwrap().code,"ExportLimit");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(),0);
    }
    #[test]
    fn parallel_copy_preserves_every_file_time_and_monotonic_progress() {
        for concurrency in [1, 4, 8] {
            let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
            let inputs: Vec<_> = (0..40).map(|i| source(root.path(), &format!("group{}/{i}.wav", i % 3), if i == 0 { b"" } else { DATA })).collect();
            let expected: Vec<_> = inputs.iter().map(|s| (relative_target(s, 1).unwrap(), fs::read(&s.labels).unwrap(), fs::metadata(&s.labels).unwrap().modified().unwrap())).collect();
            let threads = std::sync::Mutex::new(std::collections::HashSet::new());
            let mut counts = Vec::new();
            let result = copy_files(inputs, &Settings { concurrency: Some(concurrency), ..Default::default() }, out.path(), || {
                threads.lock().unwrap().insert(std::thread::current().id()); Ok(())
            }, |p| { assert_eq!(p.total, 40); counts.push((p.phase, p.completed)); }).unwrap();
            assert_eq!(result.files, 40);
            assert_eq!(result.bytes, 39 * DATA.len() as u64);
            assert!(threads.lock().unwrap().len() <= concurrency + 1);
            let copied: Vec<_> = counts.iter().filter(|(phase, _)| *phase == Phase::Copying).map(|(_, count)| *count).collect();
            assert_eq!(copied, (0..=40).collect::<Vec<_>>());
            assert_eq!(counts.last(), Some(&(Phase::Finalizing, 40)));
            for (relative, bytes, time) in expected {
                let target = Path::new(&result.path).join(relative);
                assert_eq!(fs::read(&target).unwrap(), bytes);
                assert_eq!(fs::metadata(target).unwrap().modified().unwrap(), time);
            }
        }
    }
    #[test]
    fn parallel_budget_and_cancellation_failures_wait_for_workers_and_remove_the_batch() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let inputs = (0..8).map(|i| source(root.path(), &format!("{i}.wav"), &vec![0; 600_000])).collect();
        let result = copy_files(inputs, &Settings { max_mib: Some(1), concurrency: Some(8), ..Default::default() }, out.path(), || Ok(()), |_| {});
        assert_eq!(result.err().unwrap().code, "ExportLimit");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let inputs = (0..80).map(|i| source(root.path(), &format!("{i}.wav"), DATA)).collect();
        let result = copy_files(inputs, &Settings::default(), out.path(), || {
            if cancelled.load(std::sync::atomic::Ordering::Relaxed) { Err(AppError::new("Cancelled", "cancelled")) } else { Ok(()) }
        }, |p| { if p.completed > 0 { cancelled.store(true, std::sync::atomic::Ordering::Relaxed); } });
        assert_eq!(result.err().unwrap().code, "Cancelled");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
        for concurrency in [0, 9] {
            assert_eq!(copy_files(vec![source(root.path(), "one.wav", DATA)], &Settings { concurrency: Some(concurrency), ..Default::default() }, out.path(), || Ok(()), |_| {}).err().unwrap().code, "ExportConfiguration");
        }
    }
    #[test]
    fn missing_staging_at_finalization_fails_without_publishing() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let result = copy_files(vec![source(root.path(), "one.wav", DATA)], &Settings::default(), out.path(), || Ok(()), |p| {
            if p.phase == Phase::Finalizing {
                let staging = fs::read_dir(out.path()).unwrap().next().unwrap().unwrap().path();
                fs::remove_dir_all(staging).unwrap();
            }
        });
        assert!(result.is_err());
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
    }
    #[test]
    fn empty_scope_and_paths_outside_workspace_are_rejected() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        assert_eq!(copy_files(vec![], &Settings::default(), out.path(), || Ok(()), |_| {}).err().unwrap().code,"ExportEmpty");
        let mut a = source(root.path(), "a.wav", DATA); a.workspace_root = root.path().join("other");
        assert_eq!(copy_files(vec![a], &Settings::default(), out.path(), || Ok(()), |_| {}).err().unwrap().code,"ExportPath");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(),0);
    }
}
