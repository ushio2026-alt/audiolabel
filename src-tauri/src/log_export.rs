use audiolabel_core::{config, AppError, Result};
use serde::Serialize;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
};
const MAX_FILES: usize = 5;
const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
#[derive(Serialize)]
pub struct Exported {
    pub files: usize,
    pub truncated: bool,
}
/// Only reads application runtime logs. Memory and exported payload are bounded.
pub fn export(log_dir: &Path, destination: &Path) -> Result<Exported> {
    if !destination
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("log"))
    {
        return Err(AppError::new(
            "InvalidExport",
            "日志导出目标必须是 .log 文件",
        ));
    }
    let root = log_dir.canonicalize()?;
    let parent = destination
        .parent()
        .ok_or_else(|| AppError::new("InvalidExport", "无导出目录"))?
        .canonicalize()?;
    if parent.starts_with(&root) {
        return Err(AppError::new("InvalidExport", "不能覆盖运行日志目录"));
    }
    let mut files = Vec::new();
    for entry in std::fs::read_dir(&root)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.file_type()?.is_file() && name.starts_with("runtime") && name.ends_with("jsonl") {
            files.push((entry.metadata()?.modified()?, name, entry.path()));
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    let mut truncated = files.len() > MAX_FILES;
    let mut remaining = MAX_BYTES;
    let mut output = String::new();
    let mut file_count = 0;
    for (_, _name, path) in files.into_iter().take(MAX_FILES) {
        if remaining == 0 {
            truncated = true;
            break;
        }
        let mut file = File::open(path)?;
        let length = file.metadata()?.len();
        let count = length.min(MAX_FILE_BYTES).min(remaining);
        let offset = length - count;
        truncated |= offset > 0;
        file.seek(SeekFrom::Start(offset))?;
        let mut data = Vec::with_capacity(count as usize);
        file.take(count).read_to_end(&mut data)?;
        remaining -= data.len() as u64;
        // Discard an incomplete leading/trailing record, including split UTF-8.
        let start = if offset > 0 {
            data.iter()
                .position(|b| *b == b'\n')
                .map_or(data.len(), |i| i + 1)
        } else {
            0
        };
        let end = data
            .iter()
            .rposition(|b| *b == b'\n')
            .map_or(start, |i| i + 1)
            .max(start);
        truncated |= end < data.len();
        file_count += 1;
        for line in String::from_utf8_lossy(&data[start..end]).lines() {
            let line = format_record(line);
            if output.len() + line.len() > MAX_BYTES as usize {
                truncated = true;
                break;
            }
            output.push_str(&line);
        }
    }
    let result = Exported {
        files: file_count,
        truncated,
    };
    config::atomic_write(destination, output.as_bytes())?;
    Ok(result)
}
/// A line is always one timestamp, level, component and readable message. Escape
/// embedded line breaks so message text cannot masquerade as another record.
fn format_record(line: &str) -> String {
    let clean = |s: &str| {
        s.replace('\r', "\\r")
            .replace('\n', "\\n")
            .replace('\t', "\\t")
    };
    let Ok(record) = serde_json::from_str::<serde_json::Value>(line) else {
        return format!(
            "unknown-time WARN [log-export] Unparseable record: {}\n",
            clean(line)
        );
    };
    let text = |key: &str| record[key].as_str().unwrap_or_default();
    let timestamp = if text("timestamp").is_empty() {
        "unknown-time".to_string()
    } else {
        text("timestamp")
            .replacen('T', " ", 1)
            .trim_end_matches('Z')
            .to_string()
            + if text("timestamp").ends_with('Z') {
                " UTC"
            } else {
                ""
            }
    };
    let fields = record.get("fields").unwrap_or(&record);
    let level = if text("level").is_empty() {
        "INFO"
    } else {
        text("level")
    };
    let module = fields["component"]
        .as_str()
        .or(fields["module"].as_str())
        .or(record["target"].as_str())
        .unwrap_or("AudioLabel");
    let message = fields["message"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| fields["message"].to_string());
    let mut context = Vec::new();
    if let Some(fields) = fields.as_object() {
        for (key, value) in fields {
            if ![
                "message",
                "component",
                "module",
                "timestamp",
                "level",
                "target",
            ]
            .contains(&key.as_str())
            {
                context.push(format!(
                    "{key}={}",
                    value
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| value.to_string())
                ));
            }
        }
    }
    for key in ["span", "spans", "filename", "line_number"] {
        if let Some(value) = record.get(key) {
            context.push(format!("{key}={value}"));
        }
    }
    format!(
        "{} {} [{}] {}{}\n",
        clean(&timestamp),
        clean(level),
        clean(module),
        clean(&message),
        if context.is_empty() {
            String::new()
        } else {
            format!(" | {}", clean(&context.join(" ")))
        }
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats_tracing_fields_and_escapes_multiline_messages() {
        let record = r#"{"timestamp":"2026-09-24T03:12:10.123Z","level":"WARN","target":"audio::decoder","fields":{"message":"打开失败\n请重试","path":"/tmp/test.wav","frames":42}}"#;
        assert_eq!(format_record(record), "2026-09-24 03:12:10.123 UTC WARN [audio::decoder] 打开失败\\n请重试 | frames=42 path=/tmp/test.wav\n");
        assert!(format_record("bad").contains("WARN [log-export]"));
    }
    #[test]
    fn caps_file_count_and_tail_bytes() {
        let temp =
            std::env::temp_dir().join(format!("audiolabel-log-limits-{}", std::process::id()));
        let root = temp.join("logs");
        std::fs::create_dir_all(&root).unwrap();
        for i in 0..6 {
            std::fs::write(root.join(format!("runtime.{i}.jsonl")), "{}\n").unwrap();
        }
        let dest = temp.join("export.log");
        let result = export(&root, &dest).unwrap();
        assert_eq!(result.files, MAX_FILES);
        assert!(result.truncated);
        let payload = "{}\n".repeat((MAX_FILE_BYTES / 3 + 100) as usize);
        for i in 0..6 {
            std::fs::write(root.join(format!("runtime.{i}.jsonl")), &payload).unwrap();
        }
        assert!(export(&root, &dest).unwrap().truncated);
        let content = std::fs::read_to_string(&dest).unwrap();
        assert!(content
            .lines()
            .all(|line| line.starts_with("unknown-time INFO [AudioLabel]")));
        assert!(content.len() <= MAX_BYTES as usize);
        std::fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn exports_only_runtime_files_and_never_overwrites_source_logs() {
        let temp = std::env::temp_dir().join(format!("audiolabel-logs-{}", std::process::id()));
        let root = temp.join("logs");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join("runtime.1.jsonl"),
            "{\"message\":\"测试\"}\npartial",
        )
        .unwrap();
        std::fs::write(root.join("settings.json"), "private").unwrap();
        let dest = temp.join("export.log");
        let result = export(&root, &dest).unwrap();
        assert_eq!(result.files, 1);
        assert!(result.truncated);
        let data = std::fs::read_to_string(&dest).unwrap();
        assert!(data.contains("测试"));
        assert!(!data.contains("private") && !data.contains("partial"));
        assert!(export(&root, &root.join("export.log")).is_err());
        assert!(export(&root, &temp.join("audio.wav")).is_err());
        std::fs::remove_dir_all(temp).unwrap();
    }
}
