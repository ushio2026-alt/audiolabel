use crate::{
    config::{validate_field, Template},
    AppError, Result,
};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    io::{Read, Write},
    path::{Path, PathBuf},
};

// Bound file payload and expanded row-map overhead independently.
const MAX_DOCUMENT_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ROWS: usize = 100_000;
const MAX_FIELDS: usize = 256;
const MAX_CELLS: usize = 1_000_000;
fn capacity_error() -> AppError {
    AppError::new(
        "DocumentLimit",
        "标注文档超过容量上限（16 MiB、10 万行、256 列或 100 万单元格）；原文件未修改",
    )
}
pub type Row = BTreeMap<String, String>;
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Document {
    pub fields: Vec<String>,
    pub rows: Vec<Row>,
    pub revision: String,
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn bytes(path: &Path) -> Result<Vec<u8>> {
    read_bytes(path, MAX_DOCUMENT_BYTES, false)
}
fn read_bytes(path: &Path, limit: u64, scan: bool) -> Result<Vec<u8>> {
    let mut payload = Vec::new();
    match std::fs::File::open(path) {
        Ok(file) => {
            file.take(limit.saturating_add(1))
                .read_to_end(&mut payload)?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    if payload.len() as u64 > limit {
        return Err(if scan {
            AppError::new("AnalysisLimit", "标签文件超过分析扫描容量，未纳入统计")
        } else {
            capacity_error()
        });
    }
    Ok(payload)
}

pub fn label_path(audio: &Path) -> PathBuf {
    audio.with_extension("txt")
}
pub fn headers(template: &Template) -> Vec<String> {
    ["start_sec", "end_sec", "duration_sec"]
        .into_iter()
        .map(str::to_owned)
        .chain(template.fields.iter().map(|f| f.key.clone()))
        .collect()
}
fn range(row: &Row) -> Result<(f64, f64)> {
    let get = |key: &str| {
        row.get(key)
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .ok_or_else(|| AppError::new("InvalidRange", "标注时间无效"))
    };
    let (start, end) = (get("start_sec")?, get("end_sec")?);
    if start < 0.0 || end - start < 0.001 - 1e-12 {
        return Err(AppError::new(
            "InvalidRange",
            "选区必须至少 1ms，且起点非负",
        ));
    }
    Ok((start, end))
}
pub fn read(audio: &Path, template: &Template) -> Result<Document> {
    let payload = bytes(&label_path(audio))?;
    parse_payload(&payload, template)
}

pub fn read_limited(audio: &Path, template: &Template, limit: u64) -> Result<Document> {
    let payload = read_bytes(&label_path(audio), limit.min(MAX_DOCUMENT_BYTES), true)?;
    parse_payload(&payload, template)
}

fn parse_payload(payload: &[u8], template: &Template) -> Result<Document> {
    let revision = digest(payload);
    if payload.iter().all(u8::is_ascii_whitespace) {
        return Ok(Document {
            fields: headers(template),
            rows: vec![],
            revision,
        });
    }
    let text = std::str::from_utf8(&payload)
        .map_err(|_| AppError::new("InvalidDocument", "标注文件不是有效 UTF-8"))?
        .trim_start_matches('\u{feff}');
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(b'\t')
        .from_reader(text.as_bytes());
    let fields: Vec<_> = reader.headers()?.iter().map(str::to_owned).collect();
    if fields.len() > MAX_FIELDS {
        return Err(capacity_error());
    }
    let unique: HashSet<_> = fields.iter().collect();
    if unique.len() != fields.len()
        || !fields.iter().any(|x| x == "start_sec")
        || !fields.iter().any(|x| x == "end_sec")
    {
        return Err(AppError::new(
            "InvalidDocument",
            "标注表头缺少时间字段或有重复列；原文件未修改",
        ));
    }
    let mut rows = Vec::new();
    for record in reader.records() {
        if rows.len() >= MAX_ROWS || (rows.len() + 1).saturating_mul(fields.len()) > MAX_CELLS {
            return Err(capacity_error());
        }
        let record = record?;
        let row: Row = fields
            .iter()
            .cloned()
            .zip(record.iter().map(str::to_owned))
            .collect();
        range(&row)?;
        rows.push(row);
    }
    Ok(Document {
        fields,
        rows,
        revision,
    })
}
pub fn save(
    audio: &Path,
    template: &Template,
    expected: &str,
    rows: Vec<Row>,
    duration: f64,
) -> Result<Document> {
    if rows.len() > MAX_ROWS
        || rows.iter().map(|r| r.len()).sum::<usize>() > MAX_CELLS
        || rows.iter().any(|r| r.len() > MAX_FIELDS)
        || rows
            .iter()
            .flat_map(|r| r.values())
            .map(|v| v.len() as u64)
            .sum::<u64>()
            > MAX_DOCUMENT_BYTES
    {
        return Err(capacity_error());
    }
    let path = label_path(audio);
    if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(AppError::new("UnsafePath", "不写入符号链接标注文件"));
    }
    let lock_path = path.with_extension("txt.audiolabel.lock");
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(lock_path)?;
    lock.try_lock_exclusive()
        .map_err(|_| AppError::new("FileLocked", "其他 AudioLabel 进程正在保存"))?;
    let current = read(audio, template)?;
    if current.revision != expected {
        return Err(AppError::new(
            "RevisionConflict",
            "标注已被外部修改，请重新加载；当前草稿仍保留",
        ));
    }
    let mut fields = headers(template);
    for field in &current.fields {
        if !fields.contains(field) {
            fields.push(field.clone());
        }
    }
    if fields.len() > MAX_FIELDS || rows.len().saturating_mul(fields.len()) > MAX_CELLS {
        return Err(capacity_error());
    }
    // Borrow complete legacy rows: hash lookup preserves exact-value semantics in expected O(n).
    let existing: HashSet<&Row> = current.rows.iter().collect();
    for row in &rows {
        let (start, end) = range(row)?;
        if end > duration + 1e-9 {
            return Err(AppError::new("InvalidRange", "标注超出音频范围"));
        }
        // Preserve untouched legacy values; validate every changed/new row.
        if !existing.contains(row) {
            if end - start < template.minimum_duration_ms / 1000.0 - 1e-12 {
                return Err(AppError::new("InvalidRange", "选区短于模板规定长度"));
            }
            for field in &template.fields {
                let value = row.get(&field.key).map(String::as_str).unwrap_or("");
                if ["wake_word", "speaker_type", "acoustic_environment"]
                    .contains(&field.key.as_str())
                    && value.trim().is_empty()
                {
                    return Err(AppError::new(
                        "InvalidField",
                        format!("请填写{}", field.label),
                    ));
                }
                validate_field(field, value)?;
            }
        }
        if row.keys().any(|k| !fields.contains(k)) {
            return Err(AppError::new("InvalidField", "字段不在模板或原始文档中"));
        }
    }
    let original = bytes(&path)?;
    if !original.is_empty() && fields != current.fields {
        let backup = path.with_extension(format!("txt.backup-{}", uuid::Uuid::new_v4()));
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(backup)?;
        file.write_all(&original)?;
        file.sync_all()?;
    }
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    if path.exists() {
        temp.as_file()
            .set_permissions(std::fs::metadata(&path)?.permissions())?;
    }
    let mut committed = Vec::new();
    {
        let mut writer = csv::WriterBuilder::new()
            .delimiter(b'\t')
            .from_writer(&mut temp);
        writer.write_record(&fields)?;
        for mut row in rows {
            let (start, end) = range(&row)?;
            row.insert(
                "duration_sec".into(),
                format!(
                    "{:.precision$}",
                    end - start,
                    precision = template.time_precision
                ),
            );
            writer.write_record(
                fields
                    .iter()
                    .map(|f| row.get(f).map(String::as_str).unwrap_or("")),
            )?;
            committed.push(row);
        }
        writer.flush()?;
    }
    if temp.as_file().metadata()?.len() > MAX_DOCUMENT_BYTES {
        return Err(capacity_error());
    }
    temp.as_file().sync_all()?;
    if digest(&bytes(&path)?) != expected {
        return Err(AppError::new(
            "RevisionConflict",
            "保存期间文件发生变化，未覆盖原文件",
        ));
    }
    let new_revision = digest(&std::fs::read(temp.path())?);
    temp.persist(&path).map_err(|e| AppError::from(e.error))?;
    #[cfg(unix)]
    if std::fs::File::open(path.parent().unwrap())
        .and_then(|dir| dir.sync_all())
        .is_err()
    {
        tracing::warn!(
            event = "document.directory_sync_failed",
            "Document committed; directory durability could not be confirmed"
        );
    }
    tracing::info!(
        event = "document.saved",
        row_count = committed.len(),
        "Annotation committed"
    );
    Ok(Document {
        fields,
        rows: committed,
        revision: new_revision,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn template() -> Template {
        crate::config::parse_template(
            &serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap(),
        )
        .unwrap()
    }
    #[test]
    fn rejects_oversized_documents_before_parsing_or_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("a.wav");
        let file = std::fs::File::create(label_path(&audio)).unwrap();
        file.set_len(16 * 1024 * 1024 + 1).unwrap();
        assert_eq!(read(&audio, &template()).unwrap_err().code, "DocumentLimit");
    }
    #[test]
    fn capacity_failures_preserve_last_valid_document() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("a.wav");
        let t = template();
        std::fs::write(
            label_path(&audio),
            "start_sec\tend_sec\tnotes\n0\t1\tlegacy\n",
        )
        .unwrap();
        let doc = read(&audio, &t).unwrap();
        let mut rows = doc.rows.clone();
        rows[0].insert("notes".into(), "x".repeat(16 * 1024 * 1024 + 1));
        assert_eq!(
            save(&audio, &t, &doc.revision, rows, 2.0).unwrap_err().code,
            "DocumentLimit"
        );
        assert_eq!(read(&audio, &t).unwrap().revision, doc.revision);
        let headers = ["start_sec".to_string(), "end_sec".to_string()]
            .into_iter()
            .chain((0..255).map(|i| format!("extra{i}")))
            .collect::<Vec<_>>()
            .join("\t");
        std::fs::write(label_path(&audio), format!("{headers}\n")).unwrap();
        assert_eq!(read(&audio, &t).unwrap_err().code, "DocumentLimit");
    }
    #[test]
    fn required_annotation_values_are_checked_even_with_older_optional_templates() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("mono.wav");
        let mut t = template();
        for field in &mut t.fields {
            field.required = false;
        }
        let doc = read(&audio, &t).unwrap();
        let mut row: Row = t
            .fields
            .iter()
            .map(|f| (f.key.clone(), f.default.clone()))
            .collect();
        row.insert("start_sec".into(), "0".into());
        row.insert("end_sec".into(), "1".into());
        for key in ["wake_word", "speaker_type", "acoustic_environment"] {
            let mut invalid = row.clone();
            invalid.insert(key.into(), "".into());
            assert_eq!(
                save(&audio, &t, &doc.revision, vec![invalid], 1.0)
                    .unwrap_err()
                    .code,
                "InvalidField"
            );
            assert_eq!(read(&audio, &t).unwrap().revision, doc.revision);
        }
    }
    #[test]
    fn retains_unknown_columns_quoted_notes_and_legacy_nulls() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("a.wav");
        std::fs::write(label_path(&audio),"\u{feff}start_sec\tend_sec\tnote\tunknown\tquiet_voice_low_snr\n0.000000123\t0.5\t\"line1\nline2\"\tx\t\n").unwrap();
        let t = template();
        let doc = read(&audio, &t).unwrap();
        let saved = save(&audio, &t, &doc.revision, doc.rows.clone(), 1.0).unwrap();
        let reopened = read(&audio, &t).unwrap();
        assert_eq!(reopened.rows[0]["unknown"], "x");
        assert_eq!(reopened.rows[0]["quiet_voice_low_snr"], "");
        assert_eq!(reopened.rows[0]["start_sec"], "0.000000123");
        assert_eq!(reopened.rows[0]["note"], "line1\nline2");
        assert_eq!(saved.revision, reopened.revision);
    }
    #[test]
    fn rejects_external_change_and_invalid_new_values_without_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("a.wav");
        let t = template();
        let doc = read(&audio, &t).unwrap();
        std::fs::write(label_path(&audio), "start_sec\tend_sec\n0\t1\n").unwrap();
        assert_eq!(
            save(&audio, &t, &doc.revision, vec![], 2.0)
                .unwrap_err()
                .code,
            "RevisionConflict"
        );
        let doc = read(&audio, &t).unwrap();
        let mut bad = doc.rows[0].clone();
        bad.insert("end_sec".into(), "NaN".into());
        assert!(save(&audio, &t, &doc.revision, vec![bad], 2.0).is_err());
        assert_eq!(read(&audio, &t).unwrap().revision, doc.revision);
    }
}
