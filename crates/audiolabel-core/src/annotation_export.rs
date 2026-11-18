//! Copies whole matching annotation files. Sources are read-only; a failed batch
//! removes only its own staging tree, never any pre-existing output.
use crate::{annotation_dates::modified_ms, config::Template, document, statistics::{self, Limits, Query}, AppError, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs::{self, File}, io::{Read, Write}, path::{Path, PathBuf}};
const FILE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_COPIES: usize = 100_000;
#[derive(Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub directory: Option<PathBuf>,
    #[serde(default)] pub group_by: GroupBy,
    pub max_mib: Option<u64>,
}
#[derive(Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum GroupBy { #[default] Date, Fields }
pub struct Source { pub audio: PathBuf, pub labels: PathBuf }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported { pub path: String, pub files: usize, pub copies: usize, pub bytes: u64 }
fn segment(value: &str) -> String {
    let name: String = value.chars().take(32).map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    let hash = format!("{:x}", Sha256::digest(value.as_bytes()));
    format!("{}-{}", name.trim_matches(['.', ' ']), &hash[..12])
}
fn source_group(audio: &Path) -> String {
    let parent = audio.parent().unwrap_or(Path::new(""));
    let hash = format!("{:x}", Sha256::digest(parent.as_os_str().as_encoded_bytes()));
    let name = parent.file_name().unwrap_or_default().to_string_lossy();
    format!("source-{}-{}", segment(&name), &hash[..12])
}
/// Inputs must be resolved from the authorized workspace by the host. Memory is
/// bounded by one <=8 MiB document; destination disk use is capped by settings.
pub fn copy_matching(sources: Vec<Source>, query: &Query, template: &Template, settings: &Settings, destination: &Path, limits: Limits, check: impl Fn() -> Result<()>) -> Result<Exported> {
    statistics::validate_query(sources.len(), query, limits)?;
    let max_mib = settings.max_mib.unwrap_or(1024);
    if !(1..=102_400).contains(&max_mib) || !destination.is_absolute() || destination.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(AppError::new("ExportConfiguration", "导出目录或容量配置无效"));
    }
    // Selection/Settings choose an existing directory, never silently create a typo root.
    if !destination.is_dir() { return Err(AppError::new("ExportDirectory", "导出目录不存在，请重新选择")); }
    let staging = tempfile::Builder::new().prefix(".audiolabel-export-").tempdir_in(destination)?;
    let mut result = Exported { path: String::new(), files: 0, copies: 0, bytes: 0 };
    let mut seen = BTreeSet::new();
    for source in sources {
        check()?;
        if !seen.insert(source.audio.clone()) { continue; }
        let mut input = File::open(&source.labels)?;
        let before = input.metadata()?;
        let timestamp = crate::annotation_dates::read_modified_ms(&source.labels)?;
        if query.date_range.as_ref().is_some_and(|range| !range.contains(timestamp)) { continue; }
        if before.len() > FILE_BYTES { return Err(AppError::new("ExportLimit", "单份标注超过 8 MiB，请缩小导出范围")); }
        let mut bytes = Vec::new();
        (&mut input).take(FILE_BYTES + 1).read_to_end(&mut bytes)?;
        let after = fs::metadata(&source.labels)?;
        if bytes.len() as u64 > FILE_BYTES || before.len() != after.len() || before.modified()? != after.modified()? || timestamp != modified_ms(&source.labels) {
            return Err(AppError::new("ExportConflict", "导出期间标注文件发生变化，请刷新统计后重试"));
        }
        let doc = document::parse_payload(&bytes, template, &source.labels)?;
        let mut groups = BTreeSet::new();
        for (index, row) in doc.rows.iter().enumerate() {
            if index % 256 == 0 { check()?; }
            if !query.conditions.iter().all(|c| statistics::condition_matches(row, c)) { continue; }
            let group = match settings.group_by {
                GroupBy::Date => {
                    let time = before.modified()?;
                    let date: chrono::DateTime<chrono::Local> = time.into();
                    PathBuf::from(date.format("%Y-%m-%d").to_string())
                },
                GroupBy::Fields => {
                    // One file may legitimately be copied into multiple categories.
                    let values: Vec<_> = query.fields.iter().map(|field| row.get(field).map(|value| {
                        if template.fields.iter().any(|f| f.key == *field && f.kind == "multiselect") {
                            if let Ok(set) = serde_json::from_str::<BTreeSet<String>>(value) { return serde_json::to_string(&set).unwrap_or_else(|_| value.clone()); }
                        }
                        value.clone()
                    })).collect();
                    let label = query.fields.iter().zip(&values).map(|(field, value)| format!("{}={}", field, value.as_deref().unwrap_or("(missing)"))).collect::<Vec<_>>().join("; ");
                    let identity = serde_json::to_vec(&(&query.fields, &values))?;
                    let hash = format!("{:x}", Sha256::digest(identity));
                    PathBuf::from(format!("group-{}-{}", segment(&label), &hash[..12]))
                },
            };
            groups.insert(group);
            if groups.len() > 5000 { return Err(AppError::new("ExportLimit", "导出分类超过 5000 组，请缩小范围")); }
        }
        if groups.is_empty() { continue; }
        let parent = source_group(&source.audio);
        for group in groups {
            check()?;
            result.copies += 1;
            result.bytes += bytes.len() as u64;
            if result.copies > MAX_COPIES || result.bytes > max_mib * 1024 * 1024 { return Err(AppError::new("ExportLimit", "导出超过容量或副本数量上限，请调整设置或缩小范围")); }
            let folder = staging.path().join(group).join(&parent);
            fs::create_dir_all(&folder)?;
            // Source resolution may map two different audio stems to the same input.
            // Keep the original basename; duplicate destinations must fail, not overwrite.
            let target = folder.join(source.labels.file_name().ok_or_else(|| AppError::new("ExportPath", "无效的标注文件名"))?);
            let mut output = fs::OpenOptions::new().write(true).create_new(true).open(target)?;
            output.write_all(&bytes)?;
            output.set_times(fs::FileTimes::new().set_modified(before.modified()?))?;
            output.sync_all()?;
        }
        result.files += 1;
    }
    if result.files == 0 { return Err(AppError::new("ExportEmpty", "当前筛选没有可导出的标注文件")); }
    check()?;
    let output = destination.join(format!("AudioLabel-export-{}", uuid::Uuid::new_v4()));
    fs::rename(staging.path(), &output)?;
    result.path = output.to_string_lossy().into_owned();
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, UNIX_EPOCH};
    fn template() -> Template { serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap() }
    fn source(root: &Path, folder: &str, content: &[u8], timestamp: u64) -> Source {
        let parent = root.join(folder); fs::create_dir_all(&parent).unwrap();
        let audio = parent.join("中文.wav"); fs::write(&audio, b"unchanged audio").unwrap();
        let labels = parent.join("中文.txt"); fs::write(&labels, content).unwrap();
        File::options().write(true).open(&labels).unwrap().set_times(fs::FileTimes::new().set_modified(UNIX_EPOCH + Duration::from_millis(timestamp))).unwrap();
        Source { audio, labels }
    }
    const DATA: &[u8] = b"start_sec\tend_sec\tcategory\tunknown\r\n0\t1\ta\t\r\n1\t2\tb\tpreserve\r\n";
    fn query() -> Query { Query { date_range: None, fields: vec!["category".into()], conditions: vec![] } }
    #[test]
    fn copies_filtered_whole_files_without_modifying_sources_or_colliding_names() {
        let dir = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let a = source(dir.path(), "one", DATA, 1000); let a_path = a.labels.clone(); let audio_path = a.audio.clone();
        let b = source(dir.path(), "two", DATA, 1999); let c = source(dir.path(), "three", DATA, 2000);
        let mut q = query(); q.date_range = Some(crate::annotation_dates::DateWindow { start_ms: 1000, end_ms: 2000 });
        q.conditions.push(statistics::Condition { field: "category".into(), value: Some("a".into()), operator: None });
        let result = copy_matching(vec![a,b,c], &q, &template(), &Settings::default(), out.path(), Limits::default(), || Ok(())).unwrap();
        assert_eq!((result.files, result.copies), (2,2));
        let copies: Vec<_> = walkdir::WalkDir::new(&result.path).into_iter().map(|e| e.unwrap()).filter(|e| e.file_type().is_file()).collect();
        assert_eq!(copies.len(), 2);
        for file in copies {
            assert_eq!(fs::read(file.path()).unwrap(), DATA);
            assert!([Some(1000), Some(1999)].contains(&modified_ms(file.path())));
        }
        assert_eq!(fs::read(&a_path).unwrap(), DATA);
        assert_eq!(modified_ms(&a_path), Some(1000));
        assert_eq!(fs::read(audio_path).unwrap(), b"unchanged audio");
    }
    #[test]
    fn classification_copies_to_each_matching_group_and_never_overwrites_previous_exports() {
        let dir = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let settings = Settings { group_by: GroupBy::Fields, ..Default::default() };
        let mut paths = BTreeSet::new();
        for _ in 0..2 {
            let result = copy_matching(vec![source(dir.path(), "one", DATA, 1000)], &query(), &template(), &settings, out.path(), Limits::default(), || Ok(())).unwrap();
            assert_eq!((result.files,result.copies), (1,2));
            paths.insert(result.path);
        }
        assert_eq!(paths.len(), 2);
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 2);
    }
    #[test]
    fn failed_or_cancelled_export_removes_its_partial_tree_and_keeps_existing_data() {
        let dir = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        fs::write(out.path().join("keep.txt"), b"keep").unwrap();
        let a = source(dir.path(), "one", DATA, 1000);
        let missing = Source { audio: dir.path().join("missing.wav"), labels: dir.path().join("missing.txt") };
        let mut dated = query(); dated.date_range = Some(crate::annotation_dates::DateWindow { start_ms: 1000, end_ms: 2000 });
        assert!(copy_matching(vec![a, missing], &dated, &template(), &Settings::default(), out.path(), Limits::default(), || Ok(())).is_err());
        let count = std::cell::Cell::new(0);
        let result = copy_matching(vec![source(dir.path(), "one", DATA, 1000)], &query(), &template(), &Settings::default(), out.path(), Limits::default(), || { count.set(count.get()+1); if count.get()>2 { Err(AppError::new("Cancelled", "cancelled")) } else { Ok(()) } });
        assert_eq!(result.err().unwrap().code, "Cancelled");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 1);
        assert_eq!(fs::read(out.path().join("keep.txt")).unwrap(), b"keep");
    }
    #[test]
    fn hostile_group_values_stay_inside_export_and_budget_failure_does_not_publish() {
        let dir = tempfile::tempdir().unwrap(); let out = tempfile::tempdir().unwrap();
        let data = format!("start_sec\tend_sec\tcategory\tnote\n0\t1\t../../CON:<>?*\\file\t{}\n", "x".repeat(1024*1024));
        let settings = Settings { group_by: GroupBy::Fields, max_mib: Some(1), ..Default::default() };
        let result = copy_matching(vec![source(dir.path(), "one", data.as_bytes(), 1000)], &query(), &template(), &settings, out.path(), Limits::default(), || Ok(()));
        assert_eq!(result.err().unwrap().code, "ExportLimit");
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
        let settings = Settings { max_mib: Some(2), ..settings };
        let result = copy_matching(vec![source(dir.path(), "one", data.as_bytes(), 1000)], &query(), &template(), &settings, out.path(), Limits::default(), || Ok(())).unwrap();
        assert_eq!(result.files, 1);
        assert_eq!(walkdir::WalkDir::new(out.path()).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).count(), 1);
    }
}
