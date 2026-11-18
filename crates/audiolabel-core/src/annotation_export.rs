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
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope { Saved, All }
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
/// Memory: one <=8 MiB file plus <=100k path keys. Disk: configurable total budget.
pub fn copy_files(sources: Vec<Source>, settings: &Settings, destination: &Path, check: impl Fn() -> Result<()>, mut progress: impl FnMut(Progress)) -> Result<Exported> {
    let max_mib = settings.max_mib.unwrap_or(1024);
    let depth = settings.directory_depth.unwrap_or(1);
    if sources.len() > MAX_FILES || !(1..=102_400).contains(&max_mib) || depth > 16 || !destination.is_absolute()
        || destination.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::new("ExportConfiguration", "导出目录、层级、容量或文件数量配置无效"));
    }
    if !destination.is_dir() { return Err(AppError::new("ExportDirectory", "导出目录不存在，请重新选择")); }
    let staging = tempfile::Builder::new().prefix(".audiolabel-export-").tempdir_in(destination)?;
    let mut result = Exported { path: String::new(), files: 0, bytes: 0 };
    let mut seen = BTreeSet::new();
    let sources: Vec<_> = sources.into_iter().filter(|source| seen.insert(source.audio.clone())).collect();
    let total = sources.len();
    if total > 0 { progress(Progress { phase: Phase::Copying, completed: 0, total }); }
    let mut targets = BTreeSet::new();
    for source in sources {
        check()?;
        let relative = relative_target(&source, depth)?;
        // Protect case-insensitive destinations even if this host is case-sensitive.
        if !targets.insert(relative.to_string_lossy().to_lowercase()) {
            return Err(AppError::new("ExportConflict", format!("导出存在同名目标：{}；请增加导出目录层级", relative.display())));
        }
        let mut input = File::open(&source.labels)?;
        let before = input.metadata()?;
        if !before.is_file() || before.len() > FILE_BYTES { return Err(AppError::new("ExportLimit", "单份标注超过 8 MiB 或不是普通文件")); }
        let mut bytes = Vec::new();
        (&mut input).take(FILE_BYTES + 1).read_to_end(&mut bytes)?;
        let after = fs::metadata(&source.labels)?;
        if bytes.len() as u64 > FILE_BYTES || bytes.len() as u64 != before.len() || before.len() != after.len() || before.modified()? != after.modified()? {
            return Err(AppError::new("ExportConflict", "导出期间标注文件发生变化，请重新导出"));
        }
        result.bytes += bytes.len() as u64;
        if result.bytes > max_mib * 1024 * 1024 { return Err(AppError::new("ExportLimit", "导出超过容量上限，请调整设置")); }
        check()?;
        let target = staging.path().join(relative);
        fs::create_dir_all(target.parent().unwrap())?;
        let mut output = fs::OpenOptions::new().write(true).create_new(true).open(target)?;
        output.write_all(&bytes)?;
        output.set_times(fs::FileTimes::new().set_modified(before.modified()?))?;
        output.sync_all()?;
        result.files += 1;
        progress(Progress { phase: Phase::Copying, completed: result.files, total });
    }
    if result.files == 0 { return Err(AppError::new("ExportEmpty", "当前工作区没有符合范围的标注文件")); }
    check()?;
    progress(Progress { phase: Phase::Finalizing, completed: result.files, total });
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
        let result = copy_files(vec![a, duplicate, b], &Settings::default(), out.path(), || Ok(()), |progress| {
            events.push((progress.phase, progress.completed, progress.total));
            let batch = fs::read_dir(out.path()).unwrap().next().unwrap().unwrap().path();
            assert!(batch.file_name().unwrap().to_str().unwrap().starts_with(".audiolabel-export-"));
            let files: Vec<_> = fs::read_dir(batch).unwrap().map(|entry| entry.unwrap().path()).collect();
            assert_eq!(files.len(), progress.completed);
            for path in files { assert_eq!(fs::read(path).unwrap(), DATA); }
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
        assert_eq!(events, vec![(Phase::Copying, 0, 2), (Phase::Copying, 1, 2)]);
        assert_eq!(result.err().unwrap().code, "ExportConflict");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 1);
        assert_eq!(fs::read(out.path().join("keep.txt")).unwrap(), b"keep");
    }
    #[test]
    fn missing_cancelled_and_oversized_inputs_cleanup_the_batch() {
        let root = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let a = source(root.path(), "a.wav", DATA); let b = source(root.path(), "b.wav", DATA); fs::remove_file(&b.labels).unwrap();
        assert!(copy_files(vec![a,b], &Settings::default(), out.path(), || Ok(()), |_| {}).is_err());
        let count = std::cell::Cell::new(0);
        let result = copy_files(vec![source(root.path(), "a.wav", DATA)], &Settings::default(), out.path(), || {
            count.set(count.get()+1); if count.get()>2 { Err(AppError::new("Cancelled", "cancelled")) } else { Ok(()) }
        }, |_| {});
        assert_eq!(result.err().unwrap().code,"Cancelled");
        let result = copy_files(vec![source(root.path(), "large.wav", &vec![0; 1024*1024+1])], &Settings { max_mib: Some(1), ..Default::default() }, out.path(), || Ok(()), |_| {});
        assert_eq!(result.err().unwrap().code,"ExportLimit");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(),0);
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
