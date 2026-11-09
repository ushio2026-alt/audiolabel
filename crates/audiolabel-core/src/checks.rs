//! Read-only annotation diagnostics. No PCM decoding, normalization or writes.
use crate::{
    audio,
    config::{self, Template},
    document, AppError, Result,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::Path};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    pub overlaps: bool,
    #[serde(default)]
    pub template_format: bool,
    #[serde(default = "default_single_record")]
    pub single_record: bool,
    #[serde(default = "default_max_issues")]
    pub max_issues: usize,
    pub min_duration: f64,
    pub max_duration: f64,
}
fn default_single_record() -> bool { true }
fn default_max_issues() -> usize { 1000 }
impl Options {
    pub fn validate(&self) -> Result<()> {
        if self.max_issues == 0 || self.max_issues > 50000 {
            return Err(AppError::new("InvalidCheck", "结果保留上限须为 1–50000 的整数"));
        }
        if !self.min_duration.is_finite()
            || !self.max_duration.is_finite()
            || self.min_duration < 0.0
            || self.max_duration > 86400.0
            || self.max_duration <= self.min_duration
        {
            return Err(AppError::new("InvalidCheck", "检查时长范围无效"));
        }
        Ok(())
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub row: Option<usize>,
    pub severity: &'static str,
    pub message: String,
    pub kind: Option<&'static str>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    #[serde(skip)]
    limit: usize,
    pub revision: String,
    pub rows: usize,
    pub issues: Vec<Issue>,
    pub issue_count: usize,
    pub errors: usize,
    pub warnings: usize,
}
impl Report {
    fn add(&mut self, row: usize, severity: &'static str, message: String) {
        self.issue_count += 1;
        if severity == "error" {
            self.errors += 1;
        } else {
            self.warnings += 1;
        }
        if self.issues.len() < self.limit {
            self.issues.push(Issue {
                kind: None,
                row: Some(row),
                severity,
                message,
            });
        }
    }
}
pub fn inspect(
    audio_path: &Path,
    label_path: &Path,
    template: &Template,
    options: &Options,
) -> Result<Report> {
    options.validate()?;
    let duration = audio::probe_duration(audio_path)?;
    let doc = document::read_for_check(label_path, template)?;
    Ok(check_document(&doc, duration, template, options))
}
fn check_document(
    doc: &document::Document,
    duration: f64,
    template: &Template,
    options: &Options,
) -> Report {
    let mut report = Report {
        limit: options.max_issues,
        revision: doc.revision.clone(),
        rows: doc.rows.len(),
        issues: vec![],
        issue_count: 0,
        errors: 0,
        warnings: 0,
    };
    let schema_mismatch = options.template_format && doc.fields != document::headers(template);
    let needs_defaults = options.template_format && doc.rows.iter().any(|row| template.fields.iter().any(|field|
        !field.default.is_empty() && row.get(&field.key).is_none_or(String::is_empty)));
    if schema_mismatch || needs_defaults {
        report.issue_count += 1;
        report.warnings += 1;
        let message = if schema_mismatch { "标注文件列集合或顺序与当前模板不一致" } else { "标注字段存在可按当前模板默认值补齐的空值" };
        report.issues.push(Issue { row: None, severity: "warning", message: message.into(), kind: Some("template-format") });
    }
    if options.single_record && doc.rows.len() > 1 {
        report.add(1, "warning", "标注文件包含多条记录，预期仅一条".into());
    }
    let mut duplicates = HashMap::new();
    let mut intervals = Vec::new();
    for (index, row) in doc.rows.iter().enumerate() {
        let parse = |key: &str| {
            row.get(key)
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|n| n.is_finite())
        };
        match (parse("start_sec"), parse("end_sec")) {
            (Some(start), Some(end)) if start >= 0.0 && end - start >= 0.001 - 1e-12 => {
                if end > duration + 0.0005 + 1e-12 {
                    report.add(index, "error", "标注终点超出音频时长".into());
                }
                if end - start < options.min_duration || end - start > options.max_duration {
                    report.add(
                        index,
                        "warning",
                        "标注时长超出检查范围，请确认是否合理".into(),
                    );
                }
                if let Some(recorded) = parse("duration_sec") {
                    if (recorded - (end - start)).abs() > 0.001 + 1e-12 {
                        report.add(index, "warning", "时长列与起止时间不一致".into());
                    }
                }
                intervals.push((start, end, index));
            }
            _ => report.add(
                index,
                "error",
                "起止时间无效、起点为负或选区不足 1ms".into(),
            ),
        }
        for field in &template.fields {
            let value = row.get(&field.key).map(String::as_str).unwrap_or("");
            if value.trim().is_empty() {
                if field.required {
                    report.add(
                        index,
                        "warning",
                        format!("必填字段「{}」缺失或为空；可能来自历史模板", field.label),
                    );
                }
            } else if config::validate_field(field, value).is_err() {
                report.add(
                    index,
                    "error",
                    format!("字段「{}」的值不符合当前模板", field.label),
                );
            }
        }
        let mut hash = Sha256::new();
        for (key, value) in row {
            hash.update(key.len().to_le_bytes());
            hash.update(key.as_bytes());
            hash.update(value.len().to_le_bytes());
            hash.update(value.as_bytes());
        }
        let key: [u8; 32] = hash.finalize().into();
        if let Some(previous) = duplicates.insert(key, index) {
            report.add(
                index,
                "warning",
                format!("与第 {} 条标注内容完全重复", previous + 1),
            );
        }
    }
    if options.overlaps {
        intervals.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.2.cmp(&b.2)));
        let mut furthest = (0.0_f64, 0);
        for (start, end, index) in intervals {
            if start < furthest.0 - 1e-12 {
                report.add(
                    index,
                    "warning",
                    format!("与第 {} 条标注重叠，请确认是否合理", furthest.1 + 1),
                );
            }
            if end > furthest.0 {
                furthest = (end, index);
            }
        }
    }
    report
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    fn template() -> Template {
        config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap()).unwrap()
    }
    fn row(start: &str, end: &str) -> document::Row {
        BTreeMap::from([
            ("start_sec".into(), start.into()),
            ("end_sec".into(), end.into()),
        ])
    }
    fn options() -> Options {
        Options {
            template_format: false,
            overlaps: true,
            single_record: false,
            max_issues: 200,
            min_duration: 0.1,
            max_duration: 10.0,
        }
    }
    fn doc(rows: Vec<document::Row>) -> document::Document {
        document::Document {
            fields: vec!["start_sec".into(), "end_sec".into()],
            rows,
            revision: "saved".into(),
        }
    }
    #[test]
    fn format_check_is_opt_in_and_detects_order_extra_and_missing_columns() {
        let template = crate::config::parse_template(&serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap()).unwrap();
        let mut doc = document::Document { fields: document::headers(&template), rows: vec![], revision: "saved".into() };
        let enabled = Options { template_format: true, ..options() };
        assert_eq!(check_document(&doc, 2.0, &template, &enabled).warnings, 0);
        doc.fields.swap(3, 4);
        assert_eq!(check_document(&doc, 2.0, &template, &options()).warnings, 0);
        let result = check_document(&doc, 2.0, &template, &enabled);
        assert_eq!(result.issues[0].kind, Some("template-format"));
        doc.fields = document::headers(&template); doc.fields.push("obsolete".into());
        assert_eq!(check_document(&doc, 2.0, &template, &enabled).warnings, 1);
        doc.fields.pop(); doc.fields.pop();
        assert_eq!(check_document(&doc, 2.0, &template, &enabled).warnings, 1);
    }
    #[test]
    fn matching_headers_with_defaultable_blanks_can_be_repaired_again() {
        let t = template();
        let mut valid = row("0", "1");
        for field in &t.fields { valid.insert(field.key.clone(), field.default.clone()); }
        let mut doc = document::Document { fields: document::headers(&t), rows: vec![valid], revision: "saved".into() };
        let enabled = Options { template_format: true, max_issues: 1, ..options() };
        // An intentionally empty default (note) does not produce an endless repair loop.
        assert!(check_document(&doc, 2.0, &t, &enabled).issues.is_empty());
        for value in [Some(""), None] {
            if let Some(value) = value { doc.rows[0].insert("machine_wake_response".into(), value.into()); }
            else { doc.rows[0].remove("machine_wake_response"); }
            assert!(check_document(&doc, 2.0, &t, &options()).issues.is_empty());
            let report = check_document(&doc, 2.0, &t, &enabled);
            assert_eq!(report.issues.len(), 1);
            assert_eq!(report.issues[0].kind, Some("template-format"));
            assert!(report.issues[0].message.contains("默认值"));
            assert_eq!(doc.rows[0].get("machine_wake_response").map(String::as_str), value);
        }
        doc.rows[0].insert("machine_wake_response".into(), "invalid".into());
        let report = check_document(&doc, 2.0, &t, &enabled);
        assert_eq!(report.errors, 1);
        assert_eq!(report.issues[0].kind, None);
    }
    #[test]
    fn reports_range_errors_and_preserves_historical_blanks_as_warnings() {
        let rows = doc(vec![row("-1", "1"), row("NaN", "2"), row("1", "5")]);
        let report = check_document(&rows, 3.0, &template(), &options());
        assert_eq!(report.errors, 3);
        assert!(report.warnings > 0);
        assert!(report
            .issues
            .iter()
            .any(|i| i.row == Some(2) && i.message.contains("超出音频")));
        assert!(!rows.rows[0].contains_key("wake_word"));
    }
    #[test]
    fn detects_duplicate_and_nested_overlap_but_not_touching_boundaries() {
        let mut template = template();
        template.fields.clear();
        let rows = doc(vec![
            row("0", "5"),
            row("1", "2"),
            row("3", "4"),
            row("5", "6"),
            row("5", "6"),
        ]);
        let report = check_document(&rows, 8.0, &template, &options());
        assert_eq!(report.errors, 0);
        assert_eq!(report.warnings, 4); // three overlaps, one exact duplicate
        let report = check_document(
            &rows,
            8.0,
            &template,
            &Options {
                template_format: false,
            overlaps: false,
                ..options()
            },
        );
        assert_eq!(report.warnings, 1);
    }
    #[test]
    fn diagnostics_are_bounded_while_totals_remain_complete() {
        let mut template = template();
        template.fields.clear();
        let report = check_document(&doc(vec![row("-1", "0"); 1000]), 8.0, &template, &options());
        assert_eq!(report.issues.len(), 200);
        assert_eq!(report.errors, 1000);
        assert_eq!(report.warnings, 999);
    }
    #[test]
    fn single_record_is_optional_and_warns_once_at_the_second_row() {
        let mut template = template();
        template.fields.clear();
        let enabled = Options { single_record: true, ..options() };
        for rows in [vec![], vec![row("0", "1")]] {
            assert_eq!(check_document(&doc(rows), 8.0, &template, &enabled).warnings, 0);
        }
        let rows = doc(vec![row("0", "1"), row("2", "3"), row("4", "5")]);
        let report = check_document(&rows, 8.0, &template, &enabled);
        assert_eq!(report.warnings, 1);
        assert_eq!(report.issues[0].row, Some(1));
        assert!(report.issues[0].message.contains("预期仅一条"));
        assert_eq!(check_document(&rows, 8.0, &template, &options()).warnings, 0);
        let legacy: Options = serde_json::from_str(r#"{"overlaps":false,"minDuration":0.1,"maxDuration":10}"#).unwrap();
        assert!(legacy.single_record);
        assert_eq!(legacy.max_issues, 1000);
    }
    #[test]
    fn requested_limit_can_exceed_two_hundred_without_losing_total_counts() {
        let mut template = template();
        template.fields.clear();
        let rows = doc(vec![row("-1", "0"); 1000]);
        for limit in [1, 1200, 50000] {
            let settings = Options { max_issues: limit, ..options() };
            settings.validate().unwrap();
            let report = check_document(&rows, 8.0, &template, &settings);
            assert_eq!(report.issues.len(), limit.min(1999));
            assert_eq!((report.errors, report.warnings), (1000, 999));
        }
        for limit in [0, 50001] {
            assert!(Options { max_issues: limit, ..options() }.validate().is_err());
        }
    }
    #[test]
    fn checks_all_formats_without_writing_and_leaves_normal_range_validation_intact() {
        let dir = tempfile::tempdir().unwrap();
        let template = template();
        for (extension, payload) in [
            ("txt", "start_sec\tend_sec\n-1\t1\n"),
            ("tsv", "start_sec\tend_sec\n-1\t1\n"),
            ("csv", "start_sec,end_sec\n-1,1\n"),
            (
                "json",
                r#"{"fields":["start_sec","end_sec"],"rows":[{"start_sec":"-1","end_sec":"1"}]}"#,
            ),
        ] {
            let path = dir.path().join(format!("labels.{extension}"));
            std::fs::write(&path, payload).unwrap();
            let doc = document::read_for_check(&path, &template).unwrap();
            assert_eq!(check_document(&doc, 3.0, &template, &options()).errors, 1);
            assert!(document::read_at(&path, &template).is_err());
            assert_eq!(std::fs::read_to_string(path).unwrap(), payload);
        }
    }
    #[test]
    fn missing_labels_are_empty_and_invalid_headers_fail_visibly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("missing.txt");
        assert!(document::read_for_check(&path, &template())
            .unwrap()
            .rows
            .is_empty());
        assert!(!path.exists());
        std::fs::write(&path, "start_sec\tstart_sec\n0\t1\n").unwrap();
        assert!(document::read_for_check(&path, &template()).is_err());
        assert!(Options {
            max_duration: f64::NAN,
            ..options()
        }
        .validate()
        .is_err());
    }
}
