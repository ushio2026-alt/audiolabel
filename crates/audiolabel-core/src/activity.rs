//! Bounded, exact-value change previews. Equal duplicate rows cancel one-for-one;
//! unmatched before/after rows are not guessed to have a shared identity.
use crate::{config::Template, document::Row};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ActivityChanges {
    pub before: usize,
    pub after: usize,
    pub removed: ChangeSet,
    pub added: ChangeSet,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChangeSet { pub count: usize, pub rows: Vec<RowPreview> }
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RowPreview {
    pub start: String, pub end: String,
    pub fields: Vec<FieldPreview>, pub truncated: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldPreview { pub key: String, pub label: String, pub value: String }

fn short(value: &str, limit: usize) -> String { value.chars().take(limit).collect() }
fn preview(row: &Row, template: &Template, priority: &HashSet<String>) -> RowPreview {
    let mut fields: Vec<_> = row.iter().filter(|(key, _)| !["start_sec", "end_sec", "duration_sec"].contains(&key.as_str())).collect();
    fields.sort_by_key(|(key, _)| (!priority.contains(*key), template.fields.iter().position(|field| &field.key == *key).unwrap_or(usize::MAX)));
    let mut truncated = fields.len() > 4;
    let fields = fields.into_iter().take(4).map(|(key, value)| {
        let label = template.fields.iter().find(|field| &field.key == key).map_or(key.as_str(), |field| field.label.as_str());
        truncated |= key.chars().count() > 64 || label.chars().count() > 40 || value.chars().count() > 80;
        FieldPreview { key: short(key, 64), label: short(label, 40), value: short(value, 80) }
    }).collect();
    let mut time = |key: &str| {
        let value = row.get(key).map(String::as_str).unwrap_or("");
        truncated |= value.chars().count() > 32;
        short(value, 32)
    };
    RowPreview { start: time("start_sec"), end: time("end_sec"), fields, truncated }
}
fn unmatched<'a>(source: &'a [Row], other: &[Row]) -> (usize, Vec<&'a Row>) {
    let mut remaining = HashMap::<&Row, usize>::with_capacity(other.len());
    for row in other { *remaining.entry(row).or_default() += 1; }
    let mut result = (0, Vec::new());
    for row in source {
        if let Some(count) = remaining.get_mut(row) {
            if *count > 0 { *count -= 1; continue; }
        }
        result.0 += 1;
        if result.1.len() < 3 { result.1.push(row); }
    }
    result
}
impl ActivityChanges {
    /// Expected O(cells) time, O(rows) borrowed hash entries; no extra file reads.
    pub fn between(before: &[Row], after: &[Row], template: &Template) -> Self {
        let removed = unmatched(before, after);
        let added = unmatched(after, before);
        let mut priority = HashSet::new();
        if removed.0 == 1 && added.0 == 1 {
            for key in removed.1[0].keys().chain(added.1[0].keys()) {
                if removed.1[0].get(key) != added.1[0].get(key) { priority.insert(key.clone()); }
            }
        }
        let render = |(count, rows): (usize, Vec<&Row>)| ChangeSet { count, rows: rows.into_iter().map(|row| preview(row, template, &priority)).collect() };
        Self { before: before.len(), after: after.len(), removed: render(removed), added: render(added) }
    }
}
