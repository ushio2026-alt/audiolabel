use crate::file_lock::{FileLock, sidecar_path};
use crate::annotation_files::Format;
use crate::{
    config::{validate_field, Template},
    AppError, Result,
};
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
// A short TSV/CSV can repeat a very long unknown header in each row map.
// Bound that amplification before cloning keys, independently of encoded input size.
const MAX_EXPANDED_KEY_BYTES: usize = 64 * 1024 * 1024;
fn capacity_error() -> AppError {
    AppError::new(
        "DocumentLimit",
        "标注文档超过容量上限（16 MiB、10 万行、256 列、100 万单元格或展开字段名 64 MiB）；原文件未修改",
    )
}
pub type Row = BTreeMap<String, String>;
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Document {
    pub fields: Vec<String>,
    pub rows: Vec<Row>,
    pub revision: String,
}
fn bytes(path: &Path) -> Result<Vec<u8>> {
    read_bytes(path, MAX_DOCUMENT_BYTES, false)
}
fn read_bytes(path: &Path, limit: u64, scan: bool) -> Result<Vec<u8>> {
    // A small bounded buffer avoids read_to_end's repeated tiny probe reads on
    // the common one-row annotation. The Take limit still detects growing files.
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut payload = Vec::with_capacity(limit.saturating_add(1).min(4096) as usize);
    file.take(limit.saturating_add(1)).read_to_end(&mut payload)?;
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

#[derive(Debug, Serialize)]
pub struct FilePreview {
    pub path: String,
    pub exists: bool,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<PreviewTable>,
}
#[derive(Debug, Serialize)]
pub struct PreviewTable {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}
fn preview_table(path: &Path, content: &str) -> Option<PreviewTable> {
    let delimiter = match Format::from_path(path).ok()? {
        Format::Csv => b',',
        Format::Tsv | Format::Txt => b'\t',
        Format::Json => return None,
    };
    let mut reader = csv::ReaderBuilder::new().delimiter(delimiter).from_reader(content.as_bytes());
    let header = reader.headers().ok()?;
    if header.len() < 2 || header.len() > MAX_FIELDS ||
       header.iter().any(|cell| cell.trim().is_empty() || cell.trim().parse::<f64>().is_ok()) ||
       header.iter().collect::<HashSet<_>>().len() != header.len() { return None; }
    let headers = header.iter().map(str::to_owned).collect::<Vec<_>>();
    let mut rows = Vec::new();
    for record in reader.records() {
        if rows.len() >= MAX_ROWS || (rows.len() + 1) * headers.len() > MAX_CELLS { return None; }
        rows.push(record.ok()?.iter().map(str::to_owned).collect());
    }
    Some(PreviewTable { headers, rows })
}

/// Read the saved source verbatim, including invalid TSV and historical columns.
/// Same 16 MiB bound as document loading; never creates or normalizes a file.
pub fn preview(audio: &Path) -> Result<FilePreview> {
    preview_at(&label_path(audio))
}
pub fn preview_at(path: &Path) -> Result<FilePreview> {
    let mut result = FilePreview {
        path: path.to_string_lossy().into_owned(),
        exists: false,
        content: String::new(),
        table: None,
    };
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(result),
        Err(error) => return Err(error.into()),
    };
    let mut payload = Vec::new();
    file.take(MAX_DOCUMENT_BYTES + 1)
        .read_to_end(&mut payload)?;
    if payload.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(capacity_error());
    }
    result.content = String::from_utf8(payload)
        .map_err(|_| AppError::new("InvalidDocument", "标注文件不是有效 UTF-8"))?;
    result.table = preview_table(path, &result.content);
    result.exists = true;
    Ok(result)
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeletePlan {
    pub path: String,
    pub name: String,
    pub exists: bool,
    pub bytes: u64,
    pub revision: String,
}
/// Plan deletion from raw bytes so malformed annotation contents can still be removed.
/// Reject links/directories; the caller resolves the configured annotation path from an audio ID.
pub fn plan_delete_at(path: &Path) -> Result<DeletePlan> {
    Format::from_path(path)?;
    let mut plan = DeletePlan { path: path.to_string_lossy().into_owned(), name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(), exists: false, bytes: 0, revision: String::new() };
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_file() => {},
        Ok(_) => return Err(AppError::new("InvalidDocument", "删除目标不是普通标注文件")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(plan),
        Err(e) => return Err(e.into()),
    }
    let payload = bytes(path)?;
    plan.exists = true;
    plan.bytes = payload.len() as u64;
    plan.revision = revision(path, &payload);
    Ok(plan)
}
/// Serialize with writers and recheck the confirmed target before unlinking it.
/// The lock sidecar must remain: unlinking it would allow two independent OS locks.
pub fn delete_at(path: &Path, template: &Template, expected_path: &str, expected_revision: &str) -> Result<Document> {
    if path.to_string_lossy() != expected_path {
        return Err(AppError::new("Conflict", "标注保存位置已变化，请重新确认删除目标"));
    }
    let _lock = FileLock::acquire(&sidecar_path(path, ".audiolabel.lock"), true, "FileLocked", "其他 AudioLabel 进程正在修改标注")?;
    let plan = plan_delete_at(path)?;
    if !plan.exists || plan.revision != expected_revision {
        return Err(AppError::new("Conflict", "标注文件已变化或已删除，请重新读取后确认"));
    }
    // Prepare the empty session document before the destructive operation.
    let empty = parse_payload(&[], template, path)?;
    std::fs::remove_file(path)?;
    Ok(empty)
}

pub fn headers(template: &Template) -> Vec<String> {
    let mut fields: Vec<String> = ["start_sec", "end_sec", "duration_sec"].into_iter().map(str::to_owned).collect();
    if let Some(ui) = &template.ui {
        for item in ui.groups.iter().flat_map(|g| &g.items) {
            if template.fields.iter().any(|f| f.key == item.field) && !fields.contains(&item.field) { fields.push(item.field.clone()); }
        }
    }
    for field in &template.fields { if !fields.contains(&field.key) { fields.push(field.key.clone()); } }
    fields
}
fn range(row: &Row) -> Result<(f64, f64)> {
    parse_range(row.get("start_sec").map(String::as_str), row.get("end_sec").map(String::as_str))
}
fn parse_range(start: Option<&str>, end: Option<&str>) -> Result<(f64, f64)> {
    let get = |value: Option<&str>| {
        value.and_then(|v| v.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .ok_or_else(|| AppError::new("InvalidRange", "标注时间无效"))
    };
    let (start, end) = (get(start)?, get(end)?);
    if start < 0.0 || end - start < 0.001 - 1e-12 {
        return Err(AppError::new(
            "InvalidRange",
            "选区必须至少 1ms，且起点非负",
        ));
    }
    Ok((start, end))
}
pub fn read(audio: &Path, template: &Template) -> Result<Document> {
    read_at(&label_path(audio), template)
}

pub fn read_limited(audio: &Path, template: &Template, limit: u64) -> Result<Document> {
    read_limited_at(&label_path(audio), template, limit)
}

pub fn read_at(path: &Path, template: &Template) -> Result<Document> {
    parse_payload(&bytes(path)?, template, path)
}
/// Rename only physical columns/keys. Preserve unknown values, historical empties,
/// absent JSON members and time strings; migration does not reinterpret old rows.
pub fn rename_payload(path: &Path, template: &Template, payload: &[u8], renames: &[(String, String)]) -> Result<Vec<u8>> {
    if payload.len() as u64 > MAX_DOCUMENT_BYTES { return Err(capacity_error()); }
    if payload.iter().all(u8::is_ascii_whitespace) { return Ok(payload.to_vec()); }
    let current = parse_payload_with_ranges(payload, template, path, false)?;
    for (from, to) in renames {
        // A prior schema sync may have already renamed this physical column.
        // Only simultaneous source and target columns require conflict resolution.
        if from != to && current.fields.contains(from) && current.fields.contains(to) {
            return Err(AppError::new("MigrationConflict", format!("{}：目标列 {to} 已存在，未覆盖或合并", path.display())));
        }
    }
    let map: BTreeMap<_, _> = renames.iter().cloned().collect();
    if !current.fields.iter().any(|f| map.contains_key(f)) { return Ok(payload.to_vec()); }
    let key_bytes = current.rows.iter().flat_map(|row| row.keys())
        .fold(0usize, |total, key| total.saturating_add(map.get(key).unwrap_or(key).len()));
    if key_bytes > MAX_EXPANDED_KEY_BYTES { return Err(capacity_error()); }
    let fields: Vec<_> = current.fields.into_iter().map(|f| map.get(&f).cloned().unwrap_or(f)).collect();
    // Move existing values instead of retaining two complete copies of every row.
    let rows: Vec<Row> = current.rows.into_iter().map(|row| row.into_iter().map(|(k,v)| (map.get(&k).cloned().unwrap_or(k),v)).collect()).collect();
    validate_document(&fields, &rows, false)?;
    let format = Format::from_path(path)?;
    let mut output = Vec::new();
    if payload.starts_with(b"\xef\xbb\xbf") { output.extend_from_slice(b"\xef\xbb\xbf"); }
    if format == Format::Json {
        // Unknown metadata must not pass through f64: large integers, decimals,
        // exponents and escaped strings retain their original JSON tokens.
        let mut source: BTreeMap<String, Box<serde_json::value::RawValue>> = serde_json::from_slice(payload.strip_prefix(b"\xef\xbb\xbf").unwrap_or(payload))?;
        source.insert("fields".into(), serde_json::value::to_raw_value(&fields)?);
        source.insert("rows".into(), serde_json::value::to_raw_value(&rows)?);
        serde_json::to_writer(&mut output, &source)?;
    } else { write_document(&mut output, &format, &fields, &rows)?; }
    if output.len() as u64 > MAX_DOCUMENT_BYTES { return Err(capacity_error()); }
    Ok(output)
}
pub fn read_limited_at(path: &Path, template: &Template, limit: u64) -> Result<Document> {
    parse_payload(
        &read_bytes(path, limit.min(MAX_DOCUMENT_BYTES), true)?,
        template,
        path,
    )
}
/// Catalog scans need a checked record count, not editable rows or a conflict token.
pub(crate) fn count_limited_at(path: &Path, template: &Template, limit: u64) -> Result<usize> {
    let payload = read_bytes(path, limit.min(MAX_DOCUMENT_BYTES), true)?;
    let format = Format::from_path(path)?;
    if payload.iter().all(u8::is_ascii_whitespace) { return Ok(0); }
    if format == Format::Json {
        return Ok(parse_payload(&payload, template, path)?.rows.len());
    }
    let (_, count) = scan_delimited(document_text(&payload)?, format, true, |_, _| {})?;
    Ok(count)
}
fn revision(path: &Path, payload: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(path.as_os_str().as_encoded_bytes());
    hash.update([0]);
    hash.update(payload);
    format!("{:x}", hash.finalize())
}
pub(crate) fn parse_payload(payload: &[u8], template: &Template, path: &Path) -> Result<Document> {
    parse_payload_with_ranges(payload, template, path, true)
}
/// Read-only audit: preserve malformed ranges so diagnostics can identify each row.
pub fn read_for_check(path: &Path, template: &Template) -> Result<Document> {
    parse_payload_with_ranges(
        &read_bytes(path, 8 * 1024 * 1024, true)?,
        template,
        path,
        false,
    )
}
fn parse_payload_with_ranges(
    payload: &[u8],
    template: &Template,
    path: &Path,
    validate_ranges: bool,
) -> Result<Document> {
    let revision = revision(path, payload);
    let format = Format::from_path(path)?;
    if payload.iter().all(u8::is_ascii_whitespace) {
        return Ok(Document {
            fields: headers(template),
            rows: vec![],
            revision,
        });
    }
    let text = document_text(payload)?;
    if format == Format::Json {
        #[derive(Deserialize)]
        struct JsonDocument {
            fields: Vec<String>,
            rows: Vec<Row>,
        }
        let source: JsonDocument = serde_json::from_str(text)
            .map_err(|e| AppError::new("InvalidDocument", e.to_string()))?;
        validate_document(&source.fields, &source.rows, validate_ranges)?;
        return Ok(Document {
            fields: source.fields,
            rows: source.rows,
            revision,
        });
    }
    let mut rows = Vec::new();
    let (fields, _) = scan_delimited(text, format, validate_ranges, |fields, record| {
        rows.push(fields.iter().cloned().zip(record.iter().map(str::to_owned)).collect());
    })?;
    Ok(Document { fields, rows, revision })
}
fn document_text(payload: &[u8]) -> Result<&str> {
    std::str::from_utf8(payload)
        .map_err(|_| AppError::new("InvalidDocument", "标注文件不是有效 UTF-8"))
        .map(|text| text.trim_start_matches('\u{feff}'))
}
// Reuse the record buffer for both catalog counts and editable imports. Quoted
// newlines are a single record. The same range and expansion limits apply to both.
fn scan_delimited(
    text: &str,
    format: Format,
    validate_ranges: bool,
    mut visit: impl FnMut(&[String], &csv::StringRecord),
) -> Result<(Vec<String>, usize)> {
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(if format == Format::Csv { b',' } else { b'\t' })
        .from_reader(text.as_bytes());
    let fields: Vec<_> = reader.headers()?.iter().map(str::to_owned).collect();
    if fields.len() > MAX_FIELDS {
        return Err(capacity_error());
    }
    let unique: HashSet<_> = fields.iter().collect();
    let start = fields.iter().position(|key| key == "start_sec");
    let end = fields.iter().position(|key| key == "end_sec");
    let (Some(start), Some(end), true) = (start, end, unique.len() == fields.len()) else {
        return Err(AppError::new(
            "InvalidDocument",
            "标注表头缺少时间字段或有重复列；原文件未修改",
        ));
    };
    let row_key_bytes = fields.iter().map(String::len).sum::<usize>();
    let mut count = 0usize;
    let mut record = csv::StringRecord::new();
    while reader.read_record(&mut record)? {
        count += 1;
        if count > MAX_ROWS || count.saturating_mul(fields.len()) > MAX_CELLS
            || count.saturating_mul(row_key_bytes) > MAX_EXPANDED_KEY_BYTES {
            return Err(capacity_error());
        }
        if validate_ranges { parse_range(record.get(start), record.get(end))?; }
        visit(&fields, &record);
    }
    Ok((fields, count))
}
fn validate_document(fields: &[String], rows: &[Row], validate_ranges: bool) -> Result<()> {
    if fields.len() > MAX_FIELDS
        || rows.len() > MAX_ROWS
        || fields.len().saturating_mul(rows.len()) > MAX_CELLS
    {
        return Err(capacity_error());
    }
    if fields.iter().collect::<HashSet<_>>().len() != fields.len()
        || !fields.iter().any(|f| f == "start_sec")
        || !fields.iter().any(|f| f == "end_sec")
    {
        return Err(AppError::new(
            "InvalidDocument",
            "标注表头缺少时间字段或有重复列；原文件未修改",
        ));
    }
    for row in rows {
        if validate_ranges { range(row)?; }
        if row.keys().any(|k| !fields.contains(k)) {
            return Err(AppError::new("InvalidDocument", "JSON 行包含未声明的字段"));
        }
    }
    Ok(())
}
fn decimal_places(value: &str) -> usize {
    let mut parts = value.split(['e', 'E']);
    let fraction = parts
        .next()
        .unwrap_or("")
        .split('.')
        .nth(1)
        .map_or(0, str::len) as i32;
    let exponent = parts
        .next()
        .and_then(|s| s.parse::<i32>().ok())
        .unwrap_or(0);
    (fraction.saturating_sub(exponent)).clamp(0, 10) as usize
}

pub fn save(
    audio: &Path,
    template: &Template,
    expected: &str,
    rows: Vec<Row>,
    duration: f64,
) -> Result<Document> {
    save_at(&label_path(audio), template, expected, rows, duration)
}
pub fn save_at(
    path: &Path,
    template: &Template,
    expected: &str,
    rows: Vec<Row>,
    duration: f64,
) -> Result<Document> {
    save_with_activity_at(path, template, expected, rows, duration).map(|(document, _)| document)
}
pub(crate) struct SaveOrigin<'a> { pub document: &'a Document, pub verify: &'a dyn Fn() -> Result<()> }
pub fn save_with_activity_at(path: &Path, template: &Template, expected: &str, rows: Vec<Row>, duration: f64) -> Result<(Document, crate::activity::ActivityChanges)> {
    save_with_origin_at(path, template, expected, rows, duration, None)
}
pub(crate) fn save_with_origin_at(
    path: &Path,
    template: &Template,
    expected: &str,
    rows: Vec<Row>,
    duration: f64,
    origin: Option<SaveOrigin<'_>>,
) -> Result<(Document, crate::activity::ActivityChanges)> {
    let format = Format::from_path(path)?;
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
    if std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(AppError::new("UnsafePath", "不写入符号链接标注文件"));
    }
    std::fs::create_dir_all(
        path.parent()
            .ok_or_else(|| AppError::new("UnsafePath", "无标注保存目录"))?,
    )?;
    let _lock = FileLock::acquire(&sidecar_path(path, ".audiolabel.lock"), true, "FileLocked", "其他 AudioLabel 进程正在保存")?;
    let target = read_at(path, template)?;
    if target.revision != expected {
        return Err(AppError::new(
            "RevisionConflict",
            "标注已被外部修改，请重新加载；当前草稿仍保留",
        ));
    }
    let current = origin.as_ref().map(|value| value.document).unwrap_or(&target);
    let mut fields = current.fields.clone();
    for field in &headers(template) {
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
                validate_field(field, value)?;
            }
        }
        if row.keys().any(|k| !fields.contains(k)) {
            return Err(AppError::new("InvalidField", "字段不在模板或原始文档中"));
        }
    }
    let original = bytes(path)?;
    if !original.is_empty() && fields != current.fields {
        let backup = sidecar_path(path, &format!(".backup-{}", uuid::Uuid::new_v4()));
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
            .set_permissions(std::fs::metadata(path)?.permissions())?;
    }
    let mut committed = Vec::new();
    for mut row in rows {
        let (start, end) = range(&row)?;
        // Preserve already-correct formatting, including unchanged rows and
        // undo/redo snapshots made before the precision setting changed.
        let valid_duration = row.get("duration_sec").is_some_and(|text| {
            text.parse::<f64>().is_ok_and(|value| {
                let tolerance = 0.5 / 10f64.powi(decimal_places(text).max(3) as i32);
                value.is_finite() && (value - (end - start)).abs() <= tolerance + 1e-12
            })
        });
        if !valid_duration {
            row.insert(
                "duration_sec".into(),
                format!(
                    "{:.precision$}",
                    end - start,
                    precision = template
                        .time_precision
                        .max(decimal_places(&row["start_sec"]))
                        .max(decimal_places(&row["end_sec"]))
                ),
            );
        }

        committed.push(row);
    }
    let mut writer = BoundedWriter {
        target: &mut temp,
        bytes: 0,
        overflow: false,
    };
    let serialized = write_document(&mut writer, &format, &fields, &committed);
    if writer.overflow {
        return Err(capacity_error());
    }
    serialized?;
    temp.as_file().sync_all()?;
    if revision(path, &bytes(path)?) != expected {
        return Err(AppError::new(
            "RevisionConflict",
            "保存期间文件发生变化，未覆盖原文件",
        ));
    }
    if let Some(origin) = &origin { (origin.verify)()?; }
    let new_revision = revision(path, &std::fs::read(temp.path())?);
    temp.persist(path).map_err(|e| AppError::from(e.error))?;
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
    let changes = crate::activity::ActivityChanges::between(&current.rows, &committed, template);
    Ok((Document {
        fields,
        rows: committed,
        revision: new_revision,
    }, changes))
}

pub fn write_document(writer: &mut impl Write, format: &Format, fields: &[String], rows: &[Row]) -> Result<()> {
    if *format == Format::Json {
        // serde_json emits many tiny writes; buffer them before the bounded disk writer.
        let mut writer = std::io::BufWriter::new(writer);
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct JsonDocument<'a> { schema_version: u8, fields: &'a [String], rows: &'a [Row] }
        serde_json::to_writer_pretty(&mut writer, &JsonDocument { schema_version: 1, fields, rows })?;
        writer.write_all(b"\n")?;
        writer.flush()?;
    } else {
        let mut csv = csv::WriterBuilder::new().delimiter(if *format == Format::Csv { b',' } else { b'\t' }).from_writer(writer);
        csv.write_record(fields)?;
        for row in rows { csv.write_record(fields.iter().map(|f| row.get(f).map(String::as_str).unwrap_or("")))?; }
        csv.flush()?;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairPlan {
    pub path: String,
    pub format: Format,
    pub revision: String,
    pub rows: usize,
    pub current_fields: Vec<String>,
    pub target_fields: Vec<String>,
    pub removed_fields: Vec<String>,
    pub added_fields: Vec<String>,
}
pub fn plan_repair(path: &Path, template: &Template) -> Result<RepairPlan> {
    if !path.is_file() { return Err(AppError::new("MissingDocument", "标注文件不存在，无需转换")); }
    let doc = read_for_check(path, template)?;
    let target = headers(template);
    Ok(RepairPlan {
        path: path.display().to_string(), format: Format::from_path(path)?, revision: doc.revision,
        rows: doc.rows.len(), removed_fields: doc.fields.iter().filter(|f| !target.contains(f)).cloned().collect(),
        added_fields: target.iter().filter(|f| !doc.fields.contains(f)).cloned().collect(),
        current_fields: doc.fields, target_fields: target,
    })
}
#[derive(Debug, Serialize)]
pub struct Repaired { pub document: Document, pub backup: String }
/// Explicit conversion fills missing/empty template fields from their defaults.
/// Nonempty values and time strings (including invalid historical ranges) are preserved.
/// Lock, revision checks and a durable unique backup precede an atomic replacement.
pub fn repair_at(path: &Path, template: &Template, expected: &str) -> Result<Repaired> {
    if std::fs::symlink_metadata(path)?.file_type().is_symlink() {
        return Err(AppError::new("UnsafePath", "不写入符号链接标注文件"));
    }
    let format = Format::from_path(path)?;
    let _lock = FileLock::acquire(&sidecar_path(path, ".audiolabel.lock"), true, "FileLocked", "其他 AudioLabel 进程正在保存")?;
    let original = bytes(path)?;
    if revision(path, &original) != expected { return Err(AppError::new("RevisionConflict", "标注已被外部修改，请重新检查后转换")); }
    let current = parse_payload_with_ranges(&original, template, path, false)?;
    let fields = headers(template);
    if fields.len().saturating_mul(current.rows.len()) > MAX_CELLS { return Err(capacity_error()); }
    // Resolve defaults once per column; conversion stays bounded by MAX_CELLS.
    let defaults: std::collections::HashMap<_, _> = template.fields.iter()
        .map(|field| (field.key.as_str(), field.default.as_str())).collect();
    let columns: Vec<_> = fields.iter().map(|key| (key, defaults.get(key.as_str()).copied().unwrap_or(""))).collect();
    let rows: Vec<Row> = current.rows.iter().map(|row| columns.iter().map(|(key, default)| {
        let value = row.get(*key).map(String::as_str).filter(|value| !value.is_empty()).unwrap_or(default);
        ((*key).clone(), value.to_owned())
    }).collect()).collect();
    validate_document(&fields, &rows, false)?;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or_else(|| AppError::new("UnsafePath", "无标注保存目录"))?)?;
    temp.as_file().set_permissions(std::fs::metadata(path)?.permissions())?;
    let mut writer = BoundedWriter { target: &mut temp, bytes: 0, overflow: false };
    let result = write_document(&mut writer, &format, &fields, &rows);
    if writer.overflow { return Err(capacity_error()); }
    result?;
    temp.as_file().sync_all()?;
    let backup = sidecar_path(path, &format!(".backup-{}", uuid::Uuid::new_v4()));
    let mut backup_file = std::fs::OpenOptions::new().write(true).create_new(true).open(&backup)?;
    backup_file.set_permissions(std::fs::metadata(path)?.permissions())?;
    backup_file.write_all(&original)?;
    backup_file.sync_all()?;
    if revision(path, &bytes(path)?) != expected { return Err(AppError::new("RevisionConflict", "转换期间文件发生变化，未覆盖原文件")); }
    let next_revision = revision(path, &std::fs::read(temp.path())?);
    temp.persist(path).map_err(|e| AppError::from(e.error))?;
    #[cfg(unix)]
    if let Ok(directory) = std::fs::File::open(path.parent().unwrap()) { let _ = directory.sync_all(); }
    Ok(Repaired { document: Document { fields, rows, revision: next_revision }, backup: backup.display().to_string() })
}

/// Bound serialized bytes as they are written; JSON repeats field names for every row.
struct BoundedWriter<'a> {
    target: &'a mut tempfile::NamedTempFile,
    bytes: u64,
    overflow: bool,
}
impl Write for BoundedWriter<'_> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if self.bytes.saturating_add(bytes.len() as u64) > MAX_DOCUMENT_BYTES {
            self.overflow = true;
            return Err(std::io::Error::other("annotation byte limit"));
        }
        let count = self.target.write(bytes)?;
        self.bytes += count as u64;
        Ok(count)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.target.flush()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn json_serialization_batches_small_writes_and_propagates_flush_failure() {
        #[derive(Default)] struct Sink { bytes: Vec<u8>, writes: usize }
        impl std::io::Write for Sink {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> { self.writes += 1; self.bytes.extend_from_slice(bytes); Ok(bytes.len()) }
            fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
        }
        let fields = vec!["start_sec".into(), "end_sec".into(), "duration_sec".into(), "note".into()];
        let row: Row = [("start_sec", "0"), ("end_sec", "1"), ("duration_sec", "1"), ("note", "fixture")].into_iter().map(|(k,v)| (k.into(),v.into())).collect();
        let mut sink = Sink::default();
        write_document(&mut sink, &Format::Json, &fields, &vec![row;1000]).unwrap();
        assert!(sink.writes < 100, "JSON should not issue tiny writes for every token");
        let value: serde_json::Value = serde_json::from_slice(&sink.bytes).unwrap();
        assert_eq!(value["rows"].as_array().unwrap().len(), 1000);
        struct Failed;
        impl std::io::Write for Failed {
            fn write(&mut self, _: &[u8]) -> std::io::Result<usize> { Err(std::io::Error::other("disk full")) }
            fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
        }
        assert!(write_document(&mut Failed, &Format::Json, &fields, &[]).is_err());
    }
    #[test]
    fn template_order_only_changes_new_files_until_explicit_repair() {
        let dir = tempfile::tempdir().unwrap();
        let mut t = crate::config::parse_template(&serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap()).unwrap();
        let old_fields = headers(&t);
        t.ui.as_mut().unwrap().groups.reverse();
        for g in &mut t.ui.as_mut().unwrap().groups { g.items.reverse(); }
        let desired = headers(&t);
        assert_ne!(old_fields, desired);
        let new_path = dir.path().join("new.txt");
        assert_eq!(read_at(&new_path, &t).unwrap().fields, desired);
        let path = dir.path().join("old.txt");
        let mut row: Row = t.fields.iter().map(|f| (f.key.clone(), f.default.clone())).collect();
        row.insert("start_sec".into(), "0.000000".into()); row.insert("end_sec".into(), "1.000000".into()); row.insert("duration_sec".into(), "1.000000".into());
        let mut payload = Vec::new(); write_document(&mut payload, &Format::Txt, &old_fields, &[row]).unwrap();
        std::fs::write(&path, &payload).unwrap();
        let before = read_at(&path, &t).unwrap();
        let saved = save_at(&path, &t, &before.revision, before.rows.clone(), 2.0).unwrap();
        assert_eq!(saved.fields, old_fields);
        let repaired = repair_at(&path, &t, &saved.revision).unwrap();
        assert_eq!(repaired.document.fields, desired);
        assert_eq!(repaired.document.rows, before.rows);
    }
    #[test]
    fn repaired_missing_boolean_field_allows_editing_the_record() {
        let dir = tempfile::tempdir().unwrap();
        let mut value: serde_json::Value = serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        value.as_object_mut().unwrap().remove("ui");
        value.as_object_mut().unwrap().remove("presentation");
        value["fields"] = serde_json::json!([
            {"key":"machine_response", "label":"机器应答声", "kind":"boolean", "required":false, "default":"no"},
            {"key":"note", "label":"备注", "kind":"text", "required":false, "default":""}
        ]);
        let t = crate::config::parse_template(&value).unwrap();
        for format in [Format::Txt, Format::Tsv, Format::Csv, Format::Json] {
            let path = dir.path().join(format!("legacy.{}", format.extension()));
            let fields = ["start_sec", "end_sec", "duration_sec", "note"].map(str::to_owned).to_vec();
            let row: Row = [("start_sec", "0.000000123"), ("end_sec", "1.000000123"), ("duration_sec", "1.000000000"), ("note", "旧备注")]
                .into_iter().map(|(k, v)| (k.into(), v.into())).collect();
            let mut original = Vec::new();
            write_document(&mut original, &format, &fields, &[row]).unwrap();
            std::fs::write(&path, &original).unwrap();
            let plan = plan_repair(&path, &t).unwrap();
            let repaired = repair_at(&path, &t, &plan.revision).unwrap();
            assert_eq!(std::fs::read(&repaired.backup).unwrap(), original);
            let reopened = read_at(&path, &t).unwrap();
            assert_eq!(reopened.fields, headers(&t));
            let mut edited = reopened.rows.clone();
            edited[0].insert("note".into(), "修改备注".into());
            let saved = save_at(&path, &t, &reopened.revision, edited, 2.0).unwrap();
            assert_eq!(saved.rows[0]["note"], "修改备注");
            assert_eq!(saved.rows[0]["start_sec"], "0.000000123");
        }
    }
    #[test]
    fn explicit_repair_fills_existing_blanks_but_preserves_nonempty_values() {
        let dir = tempfile::tempdir().unwrap();
        let mut t = template();
        t.fields.iter_mut().find(|field| field.key == "machine_wake_response").unwrap().default = "yes".into();
        let fields = headers(&t);
        for format in [Format::Txt, Format::Tsv, Format::Csv, Format::Json] {
            let path = dir.path().join(format!("matching.{}", format.extension()));
            let mut empty: Row = fields.iter().map(|key| (key.clone(), String::new())).collect();
            empty.insert("start_sec".into(), "0.000000123".into());
            empty.insert("end_sec".into(), "1.000000123".into());
            let mut retained = empty.clone();
            // Even invalid historical strings and whitespace are not silently rewritten.
            for field in &t.fields { retained.insert(field.key.clone(), "legacy value".into()); }
            retained.insert("machine_wake_response".into(), "yes".into());
            retained.insert("mixed_voice".into(), "no".into());
            retained.insert("note".into(), "  ".into());
            let mut original = Vec::new();
            write_document(&mut original, &format, &fields, &[empty.clone(), retained.clone()]).unwrap();
            std::fs::write(&path, &original).unwrap();
            let plan = plan_repair(&path, &t).unwrap();
            assert!(plan.added_fields.is_empty());
            let result = repair_at(&path, &t, &plan.revision).unwrap();
            assert_eq!(std::fs::read(&result.backup).unwrap(), original);
            let reopened = read_at(&path, &t).unwrap();
            for field in &t.fields { assert_eq!(reopened.rows[0][&field.key], field.default); }
            for key in ["start_sec", "end_sec", "duration_sec"] { assert_eq!(reopened.rows[0][key], empty[key]); }
            assert_eq!(reopened.rows[1], retained);
            let mut edited = reopened.rows.clone();
            edited[0].insert("note".into(), "补齐后可以修改".into());
            let saved = save_at(&path, &t, &reopened.revision, edited, 2.0).unwrap();
            let again = repair_at(&path, &t, &saved.revision).unwrap();
            assert_eq!(again.document.rows, saved.rows);
        }
    }
    #[test]
    fn strict_repair_preserves_retained_strings_and_backup_in_every_format() {
        let dir = tempfile::tempdir().unwrap();
        let t = crate::config::parse_template(&serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap()).unwrap();
        for format in [Format::Txt, Format::Tsv, Format::Csv, Format::Json] {
            let path = dir.path().join(format!("old.{}", format.extension()));
            let fields: Vec<String> = ["end_sec", "start_sec", "duration_sec", "note", "obsolete"].into_iter().map(str::to_owned).collect();
            let row: Row = [("start_sec", "bad historical range"), ("end_sec", "1.000000"), ("duration_sec", ""), ("note", "中文,\t\"quoted\"\nline"), ("obsolete", "remove me")].into_iter().map(|(k,v)| (k.into(),v.into())).collect();
            let mut original = Vec::new(); write_document(&mut original, &format, &fields, std::slice::from_ref(&row)).unwrap();
            std::fs::write(&path, &original).unwrap();
            let plan = plan_repair(&path, &t).unwrap();
            assert_eq!(plan.removed_fields, ["obsolete"]);
            assert_eq!(std::fs::read(&path).unwrap(), original);
            assert!(repair_at(&path, &t, "stale").is_err());
            assert_eq!(std::fs::read(&path).unwrap(), original);
            let result = repair_at(&path, &t, &plan.revision).unwrap();
            assert_eq!(std::fs::read(result.backup).unwrap(), original);
            let actual = read_for_check(&path, &t).unwrap();
            assert_eq!(actual.fields, headers(&t)); assert_eq!(actual.rows.len(), 1);
            assert!(!actual.rows[0].contains_key("obsolete"));
            for (key, value) in &row { if key != "obsolete" { assert_eq!(&actual.rows[0][key], value); } }
            for key in plan.added_fields { assert_eq!(actual.rows[0][&key], t.fields.iter().find(|f| f.key == key).unwrap().default); }
            assert!(repair_at(&path, &t, &plan.revision).is_err());
        }
    }
    #[test]
    fn table_preview_uses_actual_headers_and_quoted_records_without_altering_source() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("audio.csv");
        let source = "\u{feff}start_sec,end_sec,extra\r\n0,1,\"a,b\nsecond\"\r\n1,2,\r\n";
        std::fs::write(&path, source).unwrap();
        let preview = preview_at(&path).unwrap();
        let table = preview.table.unwrap();
        assert_eq!(table.headers, ["start_sec", "end_sec", "extra"]);
        assert_eq!(table.rows[0][2], "a,b\nsecond");
        assert_eq!(table.rows[1][2], "");
        assert_eq!(preview.content, source);
        assert!(preview_table(&path, "0,1,abc\n1,2,def").is_none());
        assert!(preview_table(&path, "a,b\n1,2,3").is_none());
        assert!(preview_table(Path::new("audio.txt"), "start_sec\tend_sec\n").unwrap().rows.is_empty());
    }
    #[test]
    fn preview_reads_saved_bytes_without_parsing_or_rewriting() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("test.wav");
        let path = label_path(&audio);
        assert!(!preview(&audio).unwrap().exists);
        assert!(!path.exists());
        std::fs::write(&path, b"").unwrap();
        let empty = preview(&audio).unwrap();
        assert!(empty.exists);
        assert_eq!(empty.content, "");
        let raw = "\u{feff}legacy\tunknown\r\n\"多行\n值\"\t\r\n";
        std::fs::write(&path, raw).unwrap();
        let value = preview(&audio).unwrap();
        assert_eq!(value.path, path.to_string_lossy());
        assert_eq!(value.content, raw);
        assert_eq!(std::fs::read(&path).unwrap(), raw.as_bytes());
        std::fs::write(&path, b"external change").unwrap();
        assert_eq!(preview(&audio).unwrap().content, "external change");
    }

    #[test]
    fn preview_bounds_content_and_reports_invalid_encoding_and_io_errors() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("test.wav");
        let path = label_path(&audio);
        std::fs::write(&path, [0xff]).unwrap();
        assert_eq!(preview(&audio).unwrap_err().code, "InvalidDocument");
        std::fs::File::create(&path)
            .unwrap()
            .set_len(MAX_DOCUMENT_BYTES + 1)
            .unwrap();
        assert_eq!(preview(&audio).unwrap_err().code, "DocumentLimit");
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(preview(&audio).is_err());
    }
    fn template() -> Template {
        crate::config::parse_template(
            &serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap(),
        )
        .unwrap()
    }
    #[test]
    fn summary_counts_logical_records_and_reports_invalid_files() {
        let dir = tempfile::tempdir().unwrap();
        let template = template();
        let limit = 4 * 1024 * 1024;
        let path = dir.path().join("sample.csv");
        let count = || count_limited_at(&path, &template, limit);
        assert_eq!(count().unwrap(), 0);
        for (text, expected) in [
            (" \t\n", 0),
            ("start_sec,end_sec,note\n", 0),
            ("\u{feff}end_sec,note,start_sec\r\n1,\"x,\ny\",0\r\n2,,1", 2),
        ] {
            std::fs::write(&path, text).unwrap();
            assert_eq!(count().unwrap(), expected);
        }
        for text in ["start_sec,start_sec\n", "start_sec,end_sec\n0,nan", "start_sec,end_sec\n0,1\n1", "start_sec,end_sec\n2,1"] {
            std::fs::write(&path, text).unwrap();
            assert_eq!(count().unwrap_err().code, read_limited_at(&path, &template, limit).unwrap_err().code);
        }
        std::fs::write(&path, b"start_sec,end_sec\n0,1").unwrap();
        assert_eq!(count_limited_at(&path, &template, 1).unwrap_err().code, "AnalysisLimit");
        let json = path.with_extension("json");
        std::fs::write(&json, r#"{"fields":["start_sec","end_sec"],"rows":[{"start_sec":"0","end_sec":"1"}]}"#).unwrap();
        assert_eq!(count_limited_at(&json, &template, limit).unwrap(), 1);
    }
    #[test]
    fn writes_millisecond_seconds_and_restores_more_precise_history() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("precision.wav");
        let mut t = template();
        t.time_precision = 3;
        let doc = read(&audio, &t).unwrap();
        let mut row: Row = t
            .fields
            .iter()
            .map(|f| (f.key.clone(), f.default.clone()))
            .collect();
        row.insert("start_sec".into(), "0.100".into());
        row.insert("end_sec".into(), "0.202".into());
        let saved = save(&audio, &t, &doc.revision, vec![row.clone()], 1.0).unwrap();
        assert_eq!(saved.rows[0]["duration_sec"], "0.102");
        let payload = std::fs::read_to_string(label_path(&audio)).unwrap();
        assert!(payload.contains("0.100\t0.202\t0.102"));
        t.time_precision = 5;
        let unchanged = save(&audio, &t, &saved.revision, saved.rows.clone(), 1.0).unwrap();
        assert_eq!(unchanged.rows[0]["duration_sec"], "0.102");
        assert_eq!(unchanged.rows[0]["start_sec"], "0.100");
        t.time_precision = 3;
        row.insert("start_sec".into(), "0.000063".into());
        row.insert("end_sec".into(), "0.100125".into());
        let restored = save(&audio, &t, &unchanged.revision, vec![row], 1.0).unwrap();
        assert_eq!(restored.rows[0]["start_sec"], "0.000063");
        assert_eq!(restored.rows[0]["duration_sec"], "0.100062");
        let mut invalid = restored.rows.clone();
        invalid[0].insert("end_sec".into(), "1.001".into());
        assert!(save(&audio, &t, &restored.revision, invalid, 1.0008).is_err());
        assert_eq!(read(&audio, &t).unwrap().revision, restored.revision);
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
    fn bounded_reads_preserve_full_rows_across_the_initial_buffer_and_reject_one_extra_byte() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bounded.txt");
        let t = template();
        for size in [32usize, 4095, 4096, 4097, 8192] {
            let prefix = "start_sec\tend_sec\tnotes\n0\t1\t";
            let notes = "x".repeat(size - prefix.len() - 1);
            let payload = format!("{prefix}{notes}\n");
            std::fs::write(&path, &payload).unwrap();
            let doc = read_limited_at(&path, &t, size as u64).unwrap();
            assert_eq!(doc.rows[0]["notes"], notes);
            assert_eq!(doc.revision, read_at(&path, &t).unwrap().revision);
            assert_eq!(read_limited_at(&path, &t, size as u64 - 1).unwrap_err().code, "AnalysisLimit");
        }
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
    fn required_annotation_values_follow_template_instead_of_field_names() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("mono.wav");
        let mut t = template();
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
        for field in &mut t.fields {
            field.required = false;
        }
        for key in ["wake_word", "speaker_type", "acoustic_environment"] {
            row.insert(key.into(), "".into());
        }
        assert!(save(&audio, &t, &doc.revision, vec![row], 1.0).is_ok());
    }
    #[test]
    fn reading_legacy_labels_with_new_default_field_does_not_fill_or_rewrite() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("legacy.wav");
        let path = label_path(&audio);
        let raw = "\u{feff}start_sec\tend_sec\tnote\tunknown\r\n0.000000123\t0.5\t\t保留\r\n";
        std::fs::write(&path, raw).unwrap();
        let t = template();
        assert!(t
            .fields
            .iter()
            .any(|field| field.key == "machine_wake_response"));
        let doc = read(&audio, &t).unwrap();
        assert!(!doc
            .fields
            .iter()
            .any(|field| field == "machine_wake_response"));
        assert!(!doc.rows[0].contains_key("machine_wake_response"));
        assert_eq!(doc.rows[0]["unknown"], "保留");
        assert_eq!(std::fs::read(&path).unwrap(), raw.as_bytes());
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
    #[test]
    fn configurable_multiselect_roundtrips_quoted_values_and_keeps_removed_columns() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("tags.wav");
        let mut value: serde_json::Value =
            serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        value.as_object_mut().unwrap().remove("ui");
        value.as_object_mut().unwrap().remove("presentation");
        value["fields"] = serde_json::json!([{"key":"tags","label":"标签","kind":"multiselect","required":true,"default":"[]","minItems":1,"options":[{"value":"a,\t\"","label":"甲"},{"value":"b","label":"乙"}]}]);
        let t = crate::config::parse_template(&value).unwrap();
        std::fs::write(
            label_path(&audio),
            "start_sec\tend_sec\tlegacy\n0\t1\tkeep\n",
        )
        .unwrap();
        let doc = read(&audio, &t).unwrap();
        let mut row = doc.rows[0].clone();
        let tags = serde_json::to_string(&vec!["a,\t\"", "b"]).unwrap();
        row.insert("tags".into(), tags.clone());
        let saved = save(&audio, &t, &doc.revision, vec![row], 2.0).unwrap();
        let reread = read(&audio, &t).unwrap();
        assert_eq!(reread.rows[0]["tags"], tags);
        assert_eq!(reread.rows[0]["legacy"], "keep");
        let mut invalid = reread.rows.clone();
        invalid[0].insert("tags".into(), "[]".into());
        assert!(save(&audio, &t, &saved.revision, invalid, 2.0).is_err());
        assert_eq!(read(&audio, &t).unwrap().revision, saved.revision);
    }
}

#[cfg(test)]
mod deletion_tests {
    use super::*;
    fn template() -> Template { serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap() }
    #[test]
    fn deletes_only_confirmed_annotation_in_each_configured_format_and_keeps_lock() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("sample.wav");
        std::fs::write(&audio, b"original audio").unwrap();
        for extension in ["txt", "tsv", "csv", "json"] {
            let path = audio.with_extension(extension);
            // Damaged/invalid UTF-8 documents remain deletable without parsing their fields.
            std::fs::write(&path, [0xff, 0x00]).unwrap();
            let backup = path.with_extension(format!("{extension}.backup"));
            std::fs::write(&backup, b"backup").unwrap();
            let plan = plan_delete_at(&path).unwrap();
            assert_eq!(plan.bytes, 2); assert!(plan.exists);
            assert!(path.exists());
            let empty = delete_at(&path, &template(), &plan.path, &plan.revision).unwrap();
            assert!(empty.rows.is_empty());
            assert_eq!(empty.revision, read_at(&path, &template()).unwrap().revision);
            assert!(!path.exists()); assert!(!plan_delete_at(&path).unwrap().exists);
            assert_eq!(std::fs::read(&audio).unwrap(), b"original audio");
            assert_eq!(std::fs::read(backup).unwrap(), b"backup");
            assert!(sidecar_path(&path, ".audiolabel.lock").exists());
        }
    }
    #[test]
    fn rejects_changed_target_missing_file_path_change_and_writer_lock() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("sample.txt");
        std::fs::write(&path, b"before").unwrap();
        let plan = plan_delete_at(&path).unwrap();
        let held = FileLock::acquire(&sidecar_path(&path, ".audiolabel.lock"), true, "Busy", "busy").unwrap();
        assert_eq!(delete_at(&path, &template(), &plan.path, &plan.revision).unwrap_err().code, "FileLocked");
        drop(held);
        std::fs::write(&path, b"after").unwrap();
        assert_eq!(delete_at(&path, &template(), &plan.path, &plan.revision).unwrap_err().code, "Conflict");
        assert_eq!(std::fs::read(&path).unwrap(), b"after");
        let other = dir.path().join("other.txt"); std::fs::write(&other, b"before").unwrap();
        assert_eq!(delete_at(&other, &template(), &plan.path, &plan.revision).unwrap_err().code, "Conflict");
        assert!(other.exists());
        std::fs::remove_file(&path).unwrap();
        assert_eq!(delete_at(&path, &template(), &plan.path, &plan.revision).unwrap_err().code, "Conflict");
        assert!(!path.exists());
    }
    #[test]
    fn permits_empty_files_but_refuses_directories_and_audio() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("empty.txt");
        std::fs::write(&path, b"").unwrap(); let plan = plan_delete_at(&path).unwrap();
        delete_at(&path, &template(), &plan.path, &plan.revision).unwrap();
        std::fs::create_dir(&path).unwrap(); assert!(plan_delete_at(&path).is_err());
        assert!(plan_delete_at(&dir.path().join("sample.wav")).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_without_deleting_target() {
        let dir = tempfile::tempdir().unwrap(); let target = dir.path().join("target.txt");
        std::fs::write(&target, b"keep").unwrap(); let link = dir.path().join("link.txt");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(plan_delete_at(&link).is_err()); assert_eq!(std::fs::read(target).unwrap(), b"keep");
    }
}
