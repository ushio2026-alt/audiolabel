//! Read-only statistics backed by the shared typed task scheduler.
//! Owns query validation and a globally bounded, coalescing parsed-document cache.
use crate::{
    config::Template,
    document::{self, Document},
    tasks::{Context, Lane, Phase, Priority, TaskGroup, TaskOutput, TaskPool},
    AppError, Result,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    hash::{Hash, Hasher},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::SystemTime,
};

pub const DEFAULT_MAX_FILES: usize = 50_000;
pub const DEFAULT_MAX_GROUP_FIELDS: usize = 4;
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub max_files: usize,
    pub max_group_fields: usize,
}
impl Default for Limits {
    fn default() -> Self {
        Self {
            max_files: DEFAULT_MAX_FILES,
            max_group_fields: DEFAULT_MAX_GROUP_FIELDS,
        }
    }
}

/// Shared by the authorized-path adapter and the worker; configuration is authoritative.
pub fn validate_scope_size(count: usize, max_files: usize) -> Result<()> {
    if !(1..=500_000).contains(&max_files) {
        return Err(AppError::new(
            "StatisticsQuery",
            "统计文件上限须为 1–500000 的整数",
        ));
    }
    if count > max_files {
        return Err(AppError::new("StatisticsLimit", format!("统计范围包含 {count} 个文件，超过设置上限 {max_files}；请在设置中调整统计文件上限或缩小范围")));
    }
    Ok(())
}

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const CACHE_LIMIT: usize = 16 * 1024 * 1024;
const GROUP_LIMIT: usize = 5000;
const POSTING_LIMIT: usize = 100_000;
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_range: Option<crate::annotation_dates::DateWindow>,
    pub fields: Vec<String>,
    #[serde(default)]
    pub conditions: Vec<Condition>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Condition {
    #[serde(default)]
    pub operator: Option<String>,
    pub field: String,
    pub value: Option<String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub values: Vec<Option<String>>,
    pub rows: usize,
    pub file_ids: Vec<String>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub fields: Vec<String>,
    pub available_fields: Vec<String>,
    pub field_values: BTreeMap<String, Vec<String>>,
    pub groups: Vec<Group>,
    pub rows: usize,
    pub files: usize,
    pub scanned: usize,
    pub total: usize,
    pub issues: Vec<Issue>,
    pub issue_count: usize,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub file_id: String,
    pub message: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub generation: u64,
    pub phase: String,
    pub scanned: usize,
    pub total: usize,
    pub report: Option<Arc<Report>>,
    pub error: Option<String>,
}
#[derive(Clone, Copy, Debug)]
pub struct TaskId {
    pub session: u64,
    pub generation: u64,
}
struct Request {
    files: Vec<(String, PathBuf)>,
    template: Template,
    query: Query,
    refresh: bool,
    headers: Arc<Vec<String>>,
}
pub struct Statistics {
    _pool: Arc<TaskPool>,
    group: TaskGroup,
    sessions: Mutex<HashMap<u64, Arc<Lane<Report>>>>,
    cache: Arc<ParsedCache>,
}
impl TaskOutput for Report {
    fn retained_bytes(&self) -> usize {
        let strings = |values: &[String]| values.iter().map(|v| v.len() + 32).sum::<usize>();
        strings(&self.fields)
            + strings(&self.available_fields)
            + self
                .field_values
                .iter()
                .map(|(k, v)| k.len() + 64 + strings(v))
                .sum::<usize>()
            + self
                .groups
                .iter()
                .map(|g| {
                    64 + strings(&g.file_ids)
                        + g.values
                            .iter()
                            .map(|v| 32 + v.as_ref().map_or(0, String::len))
                            .sum::<usize>()
                })
                .sum::<usize>()
            + self
                .issues
                .iter()
                .map(|i| 64 + i.file_id.len() + i.message.len())
                .sum::<usize>()
            + 256
    }
}
pub struct Scope {
    pub migration_root: Option<PathBuf>,
    /// Resolved annotation paths (not audio paths), including the selected extension.
    pub files: Vec<(String, PathBuf)>,
    pub template: Template,
    pub limits: Limits,
}
pub(crate) fn validate_query(file_count: usize, query: &Query, limits: Limits) -> Result<()> {
    validate_scope_size(file_count, limits.max_files)?;
    if let Some(range) = &query.date_range { range.validate()?; }
    if !(1..=12).contains(&limits.max_group_fields) {
        return Err(AppError::new(
            "StatisticsQuery",
            "分组字段上限须为 1–12 的整数",
        ));
    }
    if query.fields.is_empty() || query.fields.len() > limits.max_group_fields {
        return Err(AppError::new(
            "StatisticsQuery",
            format!(
                "当前选择 {} 个分组字段，允许 1–{} 个；请调整分组字段或设置中的分组字段上限",
                query.fields.len(),
                limits.max_group_fields
            ),
        ));
    }
    if query.conditions.iter().any(|c| {
        c.operator.as_ref().is_some_and(|op| {
            !["containsAny", "containsAll", "setEquals"].contains(&op.as_str())
                || !c
                    .value
                    .as_ref()
                    .is_some_and(|v| serde_json::from_str::<Vec<String>>(v).is_ok())
        })
    }) {
        return Err(AppError::new("StatisticsQuery", "无效的多选筛选条件"));
    }
    let invalid = if query.conditions.len() > 12 {
        Some("筛选条件不能超过 12 个")
    } else if query.fields.iter().collect::<BTreeSet<_>>().len() != query.fields.len() {
        Some("分组字段不能重复")
    } else if query
        .fields
        .iter()
        .chain(query.conditions.iter().map(|c| &c.field))
        .any(|s| s.is_empty() || s.len() > 256)
    {
        Some("统计字段名不能为空或超过 256 字节")
    } else if query
        .conditions
        .iter()
        .any(|c| c.value.as_ref().is_some_and(|v| v.len() > 8000))
    {
        Some("条件值不能超过 8000 字节")
    } else {
        None
    };
    if let Some(message) = invalid {
        return Err(AppError::new("StatisticsQuery", message));
    }
    Ok(())
}
pub(crate) fn condition_matches(row: &crate::document::Row, c: &Condition) -> bool {
    let Some(operator) = &c.operator else {
        return row.get(&c.field) == c.value.as_ref();
    };
    let parse = |s: Option<&String>| s.and_then(|v| serde_json::from_str::<Vec<String>>(v).ok());
    let (Some(values), Some(expected)) = (parse(row.get(&c.field)), parse(c.value.as_ref())) else {
        return false;
    };
    match operator.as_str() {
        "containsAny" => expected.iter().any(|v| values.contains(v)),
        "containsAll" => expected.iter().all(|v| values.contains(v)),
        "setEquals" => {
            values.iter().collect::<BTreeSet<_>>() == expected.iter().collect::<BTreeSet<_>>()
        }
        _ => false,
    }
}
impl Statistics {
    pub fn new(pool: Arc<TaskPool>) -> Result<Self> {
        let group = pool.group(2)?;
        Ok(Self {
            _pool: pool,
            group,
            sessions: Mutex::new(HashMap::new()),
            cache: Arc::new(ParsedCache::new()),
        })
    }
    pub fn open_session(&self) -> Result<u64> {
        let lane = self.group.open()?;
        let id = lane.id();
        self.sessions.lock().unwrap().insert(id, lane);
        Ok(id)
    }
    fn lane(&self, id: u64) -> Result<Arc<Lane<Report>>> {
        self.sessions
            .lock()
            .unwrap()
            .get(&id)
            .cloned()
            .ok_or_else(|| AppError::new("Cancelled", "统计页已关闭"))
    }
    pub fn close_session(&self, id: u64) {
        if let Some(lane) = self.sessions.lock().unwrap().remove(&id) {
            lane.close();
        }
    }
    pub fn set_active(&self, id: u64, revision: u64, active: bool) {
        if let Ok(lane) = self.lane(id) {
            lane.set_priority(
                revision,
                if active {
                    Priority::Foreground
                } else {
                    Priority::Background
                },
            );
        }
    }
    /// Versions increase within one live page only. Other pages never share its cancellation token.
    pub fn start(
        &self,
        task: TaskId,
        files: Vec<(String, PathBuf)>,
        template: Template,
        query: Query,
        refresh: bool,
        limits: Limits,
    ) -> Result<()> {
        validate_query(files.len(), &query, limits)?;
        let lane = self.lane(task.session)?;
        let files: Vec<_> = files
            .into_iter()
            .map(|(id, audio)| (id, document::label_path(&audio)))
            .collect::<BTreeMap<_, _>>()
            .into_iter()
            .collect();
        let input_bytes = files
            .iter()
            .map(|(id, path)| id.len() + path.as_os_str().len() + 128)
            .sum::<usize>()
            + serde_json::to_vec(&template)?.len()
            + serde_json::to_vec(&query)?.len();
        let total = files.len();
        let headers = Arc::new(document::headers(&template));
        let request = Request {
            files,
            template,
            query,
            refresh,
            headers,
        };
        let cache = self.cache.clone();
        lane.submit(task.generation, input_bytes, total, move |mut context| {
            scan(&mut context, &request, &cache)
        })
    }
    /// The native adapter resolves authorized identities inside the bounded job,
    /// rather than starting one unbounded spawn_blocking operation per IPC request.
    pub fn start_resolved(
        &self,
        task: TaskId,
        total: usize,
        input_bytes: usize,
        query: Query,
        refresh: bool,
        resolve: impl FnOnce(&Context) -> Result<Scope> + Send + 'static,
    ) -> Result<()> {
        validate_query(
            total,
            &query,
            Limits {
                max_files: 500_000,
                max_group_fields: 12,
            },
        )?;
        let lane = self.lane(task.session)?;
        let cache = self.cache.clone();
        let input_bytes = input_bytes.saturating_add(serde_json::to_vec(&query)?.len());
        lane.submit(task.generation, input_bytes, total, move |mut context| {
            context.checkpoint()?;
            let Scope {
                migration_root,
                files,
                template,
                limits,
            } = resolve(&context)?;
            context.checkpoint()?;
            let _migration_guard=migration_root.as_deref().map(crate::template_migration::read_guard).transpose()?;
            validate_query(files.len(), &query, limits)?;
            let files = files
                .into_iter()
                .collect::<BTreeMap<_, _>>()
                .into_iter()
                .collect();
            let headers = Arc::new(document::headers(&template));
            scan(
                &mut context,
                &Request {
                    files,
                    template,
                    query,
                    refresh,
                    headers,
                },
                &cache,
            )
        })
    }
    pub fn status(&self, task: TaskId, include_report: bool) -> Snapshot {
        let Ok(lane) = self.lane(task.session) else {
            return Snapshot {
                generation: task.generation,
                phase: "cancelled".into(),
                scanned: 0,
                total: 0,
                report: None,
                error: None,
            };
        };
        let status = lane.status(task.generation, include_report);
        Snapshot {
            generation: status.generation,
            phase: match status.phase {
                Phase::Idle => "idle",
                Phase::Queued => "queued",
                Phase::Running => "running",
                Phase::Ready => "ready",
                Phase::Error => "error",
                Phase::Cancelled => "cancelled",
                Phase::Evicted => "evicted",
            }
            .into(),
            scanned: status.completed,
            total: status.total,
            report: status.result,
            error: status.error,
        }
    }
    pub fn cancel(&self, task: TaskId) {
        if let Ok(lane) = self.lane(task.session) {
            lane.cancel(task.generation);
        }
    }
    pub fn cache_diagnostics(&self) -> CacheDiagnostics {
        let cache = self.cache.entries.lock().unwrap();
        CacheDiagnostics {
            entries: cache.values.len(),
            retained_bytes: cache.bytes,
            reads: cache.reads,
            hits: cache.hits,
        }
    }
}
impl Drop for Statistics {
    fn drop(&mut self) {
        for lane in self.sessions.lock().unwrap().values() {
            lane.close();
        }
    }
}
#[derive(Debug)]
pub struct CacheDiagnostics {
    pub entries: usize,
    pub retained_bytes: usize,
    pub reads: usize,
    pub hits: usize,
}
struct Cached {
    stamp: (u64, SystemTime),
    headers: Arc<Vec<String>>,
    document: Arc<Document>,
    size: usize,
    touched: u64,
}
struct Cache {
    values: HashMap<PathBuf, Cached>,
    bytes: usize,
    clock: u64,
    reads: usize,
    hits: usize,
}
struct ParsedCache {
    entries: Mutex<Cache>,
    reads: [Mutex<()>; 16],
}
fn stamp(path: &std::path::Path) -> Option<(u64, SystemTime)> {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok().map(|t| (m.len(), t)))
}
impl ParsedCache {
    fn new() -> Self {
        Self {
            entries: Mutex::new(Cache {
                values: HashMap::new(),
                bytes: 0,
                clock: 0,
                reads: 0,
                hits: 0,
            }),
            reads: std::array::from_fn(|_| Mutex::new(())),
        }
    }
    fn load(
        &self,
        path: &std::path::Path,
        request: &Request,
        context: &Context,
    ) -> Result<Arc<Document>> {
        // Coalesce concurrent reads of the same file. No disk work under the global
        // cache or scheduler lock. Fixed stripes bound synchronization metadata.
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        path.hash(&mut hash);
        let _read = self.reads[hash.finish() as usize % self.reads.len()]
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        context.checkpoint()?;
        let before = stamp(path);
        {
            let mut cache = self.entries.lock().unwrap();
            cache.clock += 1;
            let clock = cache.clock;
            if !request.refresh {
                if let Some(entry) = cache
                    .values
                    .get_mut(path)
                    .filter(|c| Some(c.stamp) == before && c.headers == request.headers)
                {
                    entry.touched = clock;
                    let doc = entry.document.clone();
                    cache.hits += 1;
                    return Ok(doc);
                }
            }
            if let Some(old) = cache.values.remove(path) {
                cache.bytes -= old.size;
            }
            cache.reads += 1;
        }
        let doc = Arc::new(document::read_limited_at(
            path,
            &request.template,
            FILE_LIMIT,
        )?);
        context.checkpoint()?;
        let after = stamp(path);
        if before.is_some() && before == after {
            let size = doc
                .rows
                .iter()
                .map(|r| {
                    r.iter()
                        .map(|(k, v)| k.len() + v.len() + 128)
                        .sum::<usize>()
                })
                .sum::<usize>()
                + doc.fields.iter().map(|f| f.len() + 32).sum::<usize>()
                + request.headers.iter().map(|f| f.len() + 32).sum::<usize>()
                + path.as_os_str().len()
                + 128;
            if size <= CACHE_LIMIT {
                let mut cache = self.entries.lock().unwrap();
                while cache.values.len() >= 64 || cache.bytes + size > CACHE_LIMIT {
                    let key = cache
                        .values
                        .iter()
                        .min_by_key(|(_, c)| c.touched)
                        .map(|(p, _)| p.clone())
                        .unwrap();
                    cache.bytes -= cache.values.remove(&key).unwrap().size;
                }
                cache.clock += 1;
                let touched = cache.clock;
                cache.bytes += size;
                cache.values.insert(
                    path.to_owned(),
                    Cached {
                        stamp: before.unwrap(),
                        headers: request.headers.clone(),
                        document: doc.clone(),
                        size,
                        touched,
                    },
                );
            }
        }
        Ok(doc)
    }
}
fn scan(context: &mut Context, request: &Request, cache: &ParsedCache) -> Result<Report> {
    let mut report = Report {
        fields: request.query.fields.clone(),
        available_fields: vec![],
        field_values: BTreeMap::new(),
        groups: vec![],
        rows: 0,
        files: 0,
        scanned: 0,
        total: request.files.len(),
        issues: vec![],
        issue_count: 0,
    };
    let mut fields: BTreeSet<String> = request
        .template
        .fields
        .iter()
        .map(|f| f.key.clone())
        .collect();
    let mut groups: BTreeMap<Vec<Option<String>>, (usize, Vec<String>)> = BTreeMap::new();
    let mut postings = 0;
    let mut result_bytes = 0;
    let mut visited_rows = 0;
    let mut suggestion_bytes = 0;
    for (id, path) in &request.files {
        context.checkpoint()?;
        let date_matches = request.query.date_range.as_ref().map(|range| crate::annotation_dates::read_modified_ms(path).map(|date| range.contains(date))).unwrap_or(Ok(true));
        let loaded = match date_matches {
            Ok(false) => {
                report.scanned += 1;
                context.progress(report.scanned, report.total);
                continue;
            },
            Ok(true) => cache.load(path, request, context),
            Err(error) => Err(error),
        };
        match loaded {
            Err(e) => {
                if e.code == "Cancelled" {
                    return Err(e);
                }
                report.issue_count += 1;
                if report.issues.len() < 100 {
                    report.issues.push(Issue {
                        file_id: id.clone(),
                        message: e.message,
                    });
                }
            }
            Ok(doc) => {
                if doc.fields.len() > 256 {
                    return Err(AppError::new(
                        "StatisticsLimit",
                        "统计字段超过 256 列，请缩小范围",
                    ));
                }
                fields.extend(
                    doc.fields
                        .iter()
                        .filter(|s| !["start_sec", "end_sec", "duration_sec"].contains(&s.as_str()))
                        .cloned(),
                );
                if fields.len() > 256 {
                    return Err(AppError::new(
                        "StatisticsLimit",
                        "统计字段超过 256 列，请缩小范围",
                    ));
                }
                let mut matched = false;
                for row in &doc.rows {
                    visited_rows += 1;
                    if visited_rows > 1_000_000 {
                        return Err(AppError::new(
                            "StatisticsLimit",
                            "统计超过 100 万条标注，请缩小范围",
                        ));
                    }
                    if visited_rows % 256 == 0 {
                        context.checkpoint()?;
                    }
                    // Suggestions describe the whole scope, before conditions, with a separate budget.
                    for (field, value) in row {
                        if value.is_empty() || value.len() > 8000 || !fields.contains(field) {
                            continue;
                        }
                        let values = report.field_values.entry(field.clone()).or_default();
                        let cost = value.len() + 32;
                        if values.len() < 50
                            && suggestion_bytes + cost <= 256 * 1024
                            && !values.contains(value)
                        {
                            suggestion_bytes += cost;
                            values.push(value.clone());
                        }
                    }
                    if !request
                        .query
                        .conditions
                        .iter()
                        .all(|c| condition_matches(&row, c))
                    {
                        continue;
                    }
                    let values: Vec<_> = request
                        .query
                        .fields
                        .iter()
                        .map(|f| {
                            row.get(f).map(|value| {
                                if request
                                    .template
                                    .fields
                                    .iter()
                                    .any(|field| field.key == *f && field.kind == "multiselect")
                                {
                                    if let Ok(values) =
                                        serde_json::from_str::<BTreeSet<String>>(value)
                                    {
                                        return serde_json::to_string(&values)
                                            .unwrap_or_else(|_| value.clone());
                                    }
                                }
                                value.clone()
                            })
                        })
                        .collect();
                    if values.iter().flatten().any(|v| v.len() > 8000) {
                        return Err(AppError::new(
                            "StatisticsLimit",
                            "分组值过长，请选择其他字段",
                        ));
                    }
                    if !groups.contains_key(&values) {
                        result_bytes += values
                            .iter()
                            .map(|v| v.as_ref().map_or(0, String::len) + 64)
                            .sum::<usize>();
                    }
                    let group = groups.entry(values).or_default();
                    group.0 += 1;
                    if group.1.last() != Some(id) {
                        group.1.push(id.clone());
                        postings += 1;
                        result_bytes += id.len() + 32;
                    }
                    if groups.len() > GROUP_LIMIT
                        || postings > POSTING_LIMIT
                        || result_bytes > 8 * 1024 * 1024
                    {
                        return Err(AppError::new(
                            "StatisticsLimit",
                            "统计组合超过容量，请减少分组字段或缩小范围",
                        ));
                    }
                    report.rows += 1;
                    matched = true;
                }
                if matched {
                    report.files += 1;
                }
            }
        }
        report.scanned += 1;
        context.progress(report.scanned, report.total);
    }
    report.available_fields = fields.into_iter().collect();
    report.groups = groups
        .into_iter()
        .map(|(values, (rows, file_ids))| Group {
            values,
            rows,
            file_ids,
        })
        .collect();
    report
        .groups
        .sort_by(|a, b| b.rows.cmp(&a.rows).then(a.values.cmp(&b.values)));
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    fn worker() -> Statistics {
        let s = Statistics::new(Arc::new(TaskPool::new())).unwrap();
        assert_eq!(s.open_session().unwrap(), 1);
        s
    }
    fn task(generation: u64) -> TaskId {
        TaskId {
            session: 1,
            generation,
        }
    }
    fn template() -> Template {
        serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap()
    }
    fn wait(s: &Statistics, generation: u64) -> Snapshot {
        let end = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let state = s.status(task(generation), true);
            if !["running", "queued"].contains(&state.phase.as_str()) {
                return state;
            }
            assert!(std::time::Instant::now() < end);
            thread::sleep(std::time::Duration::from_millis(1));
        }
    }
    fn write(dir: &std::path::Path, name: &str, text: &str) -> (String, PathBuf) {
        let path = dir.join(format!("{name}.wav"));
        std::fs::write(document::label_path(&path), text).unwrap();
        (name.into(), path)
    }
    #[test]
    fn date_filter_does_not_hide_metadata_failures_as_nonmatching_files() {
        let dir = tempfile::tempdir().unwrap();
        let worker = worker();
        worker.start(task(1), vec![("unreadable".into(), dir.path().join("invalid\0.wav"))], template(), Query {
            date_range: Some(crate::annotation_dates::DateWindow { start_ms: 0, end_ms: 253_402_300_800_000 }), fields: vec!["speaker".into()], conditions: vec![],
        }, false, Limits::default()).unwrap();
        let report = wait(&worker, 1).report.unwrap();
        assert_eq!((report.issue_count, report.scanned), (1, 1));
    }
    #[test]
    fn date_window_filters_file_metadata_before_grouping_and_preserves_end_exclusion() {
        use std::time::{Duration, UNIX_EPOCH};
        let dir = tempfile::tempdir().unwrap();
        let files: Vec<_> = [("before", 999), ("start", 1000), ("last", 1999), ("end", 2000)].into_iter().map(|(name, ms)| {
            let item = write(dir.path(), name, "start_sec\tend_sec\tspeaker\n0\t1\ta\n");
            std::fs::File::options().write(true).open(document::label_path(&item.1)).unwrap().set_times(std::fs::FileTimes::new().set_modified(UNIX_EPOCH + Duration::from_millis(ms))).unwrap();
            item
        }).collect();
        let worker = worker();
        worker.start(task(1), files, template(), Query { date_range: Some(crate::annotation_dates::DateWindow { start_ms: 1000, end_ms: 2000 }), fields: vec!["speaker".into()], conditions: vec![] }, false, Limits::default()).unwrap();
        let report = wait(&worker, 1).report.unwrap();
        assert_eq!((report.files, report.rows, report.scanned), (2, 2, 4));
        let ids: BTreeSet<_> = report.groups[0].file_ids.iter().map(String::as_str).collect();
        assert_eq!(ids, BTreeSet::from(["start", "last"]));
    }
    #[test]
    fn counts_same_row_combinations_and_unique_files_without_collapsing_missing_empty_or_no() {
        let dir = tempfile::tempdir().unwrap();
        let a=write(dir.path(),"a","start_sec\tend_sec\tspeaker\tflag\tcustom\n0\t1\tA\tyes\t\"line\nwith tab\there\"\n1\t2\tA\tyes\tx\n2\t3\tB\tno\tx\n3\t4\tA\t\tx\n");
        let b = write(dir.path(), "b", "start_sec\tend_sec\tspeaker\n0\t1\tA\n");
        let worker = worker();
        worker
            .start(
                task(1),
                vec![a.clone(), b.clone(), a.clone()],
                template(),
                Query { date_range: None, fields: vec!["flag".into()],
                    conditions: vec![],
                },
                false,
                Limits::default(),
            )
            .unwrap();
        let report = wait(&worker, 1).report.unwrap();
        assert_eq!((report.rows, report.files, report.total), (5, 2, 2));
        assert_eq!(report.groups.len(), 4);
        let yes = report
            .groups
            .iter()
            .find(|g| g.values == vec![Some("yes".into())])
            .unwrap();
        assert_eq!(yes.rows, 2);
        assert_eq!(yes.file_ids, vec!["a"]);
        assert!(report.available_fields.contains(&"custom".into()));
        worker
            .start(
                task(2),
                vec![a, b],
                template(),
                Query { date_range: None, fields: vec!["speaker".into()],
                    conditions: vec![
                        Condition {
                            operator: None,
                            field: "speaker".into(),
                            value: Some("A".into()),
                        },
                        Condition {
                            operator: None,
                            field: "flag".into(),
                            value: Some("no".into()),
                        },
                    ],
                },
                false,
                Limits::default(),
            )
            .unwrap();
        assert_eq!(wait(&worker, 2).report.unwrap().rows, 0);
    }
    #[test]
    fn refresh_reads_external_changes_and_reports_bad_files_without_treating_them_as_empty() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(dir.path(), "a", "start_sec\tend_sec\tlegacy\n0\t1\tx\n");
        let bad = write(dir.path(), "bad", "broken\tcolumns\n");
        let missing = ("missing".into(), dir.path().join("missing.wav"));
        let worker = worker();
        let query = Query { date_range: None, fields: vec!["legacy".into()],
            conditions: vec![],
        };
        worker
            .start(
                task(1),
                vec![a.clone(), bad, missing],
                template(),
                query.clone(),
                false,
                Limits::default(),
            )
            .unwrap();
        let report = wait(&worker, 1).report.unwrap();
        assert_eq!((report.rows, report.issue_count, report.scanned), (1, 1, 3));
        assert_eq!(report.issues[0].file_id, "bad");
        std::fs::write(
            document::label_path(&a.1),
            "start_sec\tend_sec\tlegacy\n0\t1\ty\n",
        )
        .unwrap();
        worker
            .start(task(2), vec![a], template(), query, true, Limits::default())
            .unwrap();
        assert_eq!(
            wait(&worker, 2).report.unwrap().groups[0].values,
            vec![Some("y".into())]
        );
        assert_eq!(report.groups[0].values, vec![Some("x".into())]);
    }
    #[test]
    fn cancellation_and_out_of_order_ipc_cannot_publish_or_replace_a_newer_workspace() {
        let worker = worker();
        let query = Query { date_range: None, fields: vec!["speaker".into()],
            conditions: vec![],
        };
        worker.cancel(task(2));
        assert_eq!(
            worker
                .start(
                    task(1),
                    vec![],
                    template(),
                    query.clone(),
                    false,
                    Limits::default()
                )
                .unwrap_err()
                .code,
            "Cancelled"
        );
        assert!(worker
            .start(
                task(2),
                vec![],
                template(),
                query.clone(),
                false,
                Limits::default()
            )
            .is_err());
        worker
            .start(task(3), vec![], template(), query, false, Limits::default())
            .unwrap();
        worker.cancel(task(1));
        assert_eq!(wait(&worker, 3).phase, "ready");
        assert_eq!(worker.status(task(1), true).phase, "cancelled");
        worker.cancel(task(3));
        assert_eq!(worker.status(task(3), true).phase, "cancelled");
    }
    #[test]
    fn grouping_limit_defaults_to_four_and_uses_saved_configuration() {
        let dir = tempfile::tempdir().unwrap();
        let file = write(
            dir.path(),
            "a",
            "start_sec\tend_sec\ta\tb\tc\td\te\n0\t1\tA\tB\tC\tD\tE\n",
        );
        let worker = worker();
        let mut query = Query { date_range: None, fields: ["a", "b", "c", "d"].map(str::to_owned).to_vec(),
            conditions: vec![],
        };
        worker
            .start(
                task(1),
                vec![file.clone()],
                template(),
                query.clone(),
                false,
                Limits::default(),
            )
            .unwrap();
        assert_eq!(wait(&worker, 1).report.unwrap().groups[0].values.len(), 4);
        query.fields.push("e".into());
        let error = worker
            .start(
                task(2),
                vec![file.clone()],
                template(),
                query.clone(),
                false,
                Limits::default(),
            )
            .unwrap_err();
        assert!(error.message.contains("当前选择 5 个分组字段，允许 1–4 个"));
        worker
            .start(
                task(3),
                vec![file.clone()],
                template(),
                query.clone(),
                false,
                Limits {
                    max_group_fields: 5,
                    ..Limits::default()
                },
            )
            .unwrap();
        assert_eq!(wait(&worker, 3).report.unwrap().groups[0].values.len(), 5);
        assert!(worker
            .start(
                task(4),
                vec![file],
                template(),
                query,
                false,
                Limits {
                    max_group_fields: 3,
                    ..Limits::default()
                }
            )
            .is_err());
        assert_eq!(worker.status(task(3), true).phase, "ready");
    }
    #[test]
    fn larger_workspace_can_filter_and_group_saved_annotations() {
        let dir = tempfile::tempdir().unwrap();
        let labeled = write(dir.path(), "saved", "start_sec\tend_sec\tspeaker\tword\tenvironment\n0\t1\tman\thello\tquiet\n1\t2\twoman\thello\tnoisy\n");
        let mut files: Vec<_> = (0..49_999)
            .map(|i| (i.to_string(), dir.path().join(format!("{i}.wav"))))
            .collect();
        files.push(labeled);
        let worker = worker();
        worker
            .start(
                task(1),
                files,
                template(),
                Query { date_range: None, fields: vec!["speaker".into(), "word".into()],
                    conditions: vec![Condition {
                        operator: None,
                        field: "environment".into(),
                        value: Some("quiet".into()),
                    }],
                },
                false,
                Limits::default(),
            )
            .unwrap();
        let state = wait(&worker, 1);
        assert_eq!(state.phase, "ready", "{:?}", state.error);
        let report = state.report.unwrap();
        assert_eq!((report.scanned, report.rows, report.files), (50_000, 1, 1));
        assert_eq!(
            report.groups[0].values,
            vec![Some("man".into()), Some("hello".into())]
        );
        assert_eq!(report.field_values["speaker"], vec!["man", "woman"]);
        assert!(validate_scope_size(50_001, DEFAULT_MAX_FILES)
            .unwrap_err()
            .message
            .contains("50001"));
        validate_scope_size(50_001, 60_000).unwrap();
        let error = worker
            .start(
                task(2),
                vec![
                    ("a".into(), dir.path().join("a.wav")),
                    ("b".into(), dir.path().join("b.wav")),
                ],
                template(),
                Query { date_range: None, fields: vec!["speaker".into()],
                    conditions: vec![],
                },
                false,
                Limits {
                    max_files: 1,
                    ..Limits::default()
                },
            )
            .unwrap_err();
        assert!(error.message.contains("超过设置上限 1"));
    }
    #[test]
    fn rejects_invalid_queries_and_reports_capacity_limits_explicitly() {
        let worker = worker();
        assert!(worker
            .start(
                task(1),
                vec![],
                template(),
                Query { date_range: None, fields: vec![],
                    conditions: vec![]
                },
                false,
                Limits::default()
            )
            .is_err());
        let dir = tempfile::tempdir().unwrap();
        let mut text = "start_sec\tend_sec\tcustom\n".to_owned();
        for i in 0..5001 {
            text.push_str(&format!("0\t1\t{i}\n"));
        }
        let a = write(dir.path(), "a", &text);
        worker
            .start(
                task(2),
                vec![a],
                template(),
                Query { date_range: None, fields: vec!["custom".into()],
                    conditions: vec![],
                },
                true,
                Limits::default(),
            )
            .unwrap();
        let state = wait(&worker, 2);
        assert_eq!(state.phase, "error");
        assert!(state.report.is_none());
    }
    fn wait_task(s: &Statistics, task: TaskId) -> Snapshot {
        let end = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let snapshot = s.status(task, true);
            if !["queued", "running"].contains(&snapshot.phase.as_str()) {
                return snapshot;
            }
            assert!(std::time::Instant::now() < end);
            thread::sleep(std::time::Duration::from_millis(1));
        }
    }
    #[test]
    fn multiple_sessions_share_parsing_but_keep_queries_and_cancellation_independent() {
        let dir = tempfile::tempdir().unwrap();
        let files: Vec<_> = (0..20)
            .map(|i| {
                write(
                    dir.path(),
                    &i.to_string(),
                    "start_sec\tend_sec\tspeaker\n0\t1\tA\n1\t2\tB\n2\t3\tA\n",
                )
            })
            .collect();
        let worker = worker();
        let other = worker.open_session().unwrap();
        for (session, value) in [(1, "A"), (other, "B")] {
            worker
                .start(
                    TaskId {
                        session,
                        generation: 1,
                    },
                    files.clone(),
                    template(),
                    Query { date_range: None, fields: vec!["speaker".into()],
                        conditions: vec![Condition {
                            operator: None,
                            field: "speaker".into(),
                            value: Some(value.into()),
                        }],
                    },
                    false,
                    Limits::default(),
                )
                .unwrap();
        }
        let a = wait_task(&worker, task(1)).report.unwrap();
        let b = wait_task(
            &worker,
            TaskId {
                session: other,
                generation: 1,
            },
        )
        .report
        .unwrap();
        assert_eq!((a.rows, b.rows, a.files, b.files), (40, 20, 20, 20));
        let cache = worker.cache_diagnostics();
        assert_eq!((cache.reads, cache.hits, cache.entries), (20, 20, 20));
        worker.close_session(1);
        assert_eq!(worker.status(task(1), true).phase, "cancelled");
        assert_eq!(
            worker
                .status(
                    TaskId {
                        session: other,
                        generation: 1
                    },
                    true
                )
                .report
                .unwrap()
                .rows,
            20
        );
    }
    #[test]
    fn empty_document_cache_is_scoped_to_template_headers() {
        let dir = tempfile::tempdir().unwrap();
        let file = write(dir.path(), "empty", "");
        let worker = worker();
        let other = worker.open_session().unwrap();
        let original = template();
        let mut changed = original.clone();
        changed.fields[0].key = "different_header".into();
        let query = Query { date_range: None, fields: vec!["different_header".into()],
            conditions: vec![],
        };
        worker
            .start(
                task(1),
                vec![file.clone()],
                original,
                query.clone(),
                false,
                Limits::default(),
            )
            .unwrap();
        let first = wait(&worker, 1).report.unwrap();
        worker
            .start(
                TaskId {
                    session: other,
                    generation: 1,
                },
                vec![file],
                changed,
                query,
                false,
                Limits::default(),
            )
            .unwrap();
        let second = wait_task(
            &worker,
            TaskId {
                session: other,
                generation: 1,
            },
        )
        .report
        .unwrap();
        assert!(!first.available_fields.contains(&"different_header".into()));
        assert!(second.available_fields.contains(&"different_header".into()));
        assert_eq!(worker.cache_diagnostics().reads, 2);
    }
    #[test]
    fn closing_a_session_during_authorization_cannot_publish_or_restart_it() {
        let pool = Arc::new(TaskPool::new());
        let worker = Statistics::new(pool.clone()).unwrap();
        let session = worker.open_session().unwrap();
        let id = TaskId {
            session,
            generation: 1,
        };
        let (started, entered) = std::sync::mpsc::channel();
        let (release, wait) = std::sync::mpsc::channel();
        worker
            .start_resolved(
                id,
                0,
                16,
                Query { date_range: None, fields: vec!["speaker".into()],
                    conditions: vec![],
                },
                false,
                move |_| {
                    started.send(()).unwrap();
                    wait.recv_timeout(std::time::Duration::from_secs(5))
                        .unwrap();
                    Ok(Scope {
                        migration_root:None,
                        files: vec![],
                        template: template(),
                        limits: Limits::default(),
                    })
                },
            )
            .unwrap();
        entered
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        worker.close_session(session);
        release.send(()).unwrap();
        assert_eq!(worker.status(id, true).phase, "cancelled");
        assert!(worker
            .start_resolved(
                TaskId {
                    session,
                    generation: 2
                },
                0,
                1,
                Query { date_range: None, fields: vec!["speaker".into()],
                    conditions: vec![]
                },
                false,
                |_| panic!("closed resolver must not run")
            )
            .is_err());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while pool.diagnostics().active != 0 {
            assert!(std::time::Instant::now() < deadline);
            thread::yield_now();
        }
        assert_eq!(pool.diagnostics().retained_input_bytes, 0);
        assert_eq!(pool.diagnostics().lanes, 0);
    }
    #[test]
    fn multiselect_groups_ignore_order_and_filters_use_set_membership() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("tags.wav");
        let mut value: serde_json::Value =
            serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        value.as_object_mut().unwrap().remove("ui");
        value.as_object_mut().unwrap().remove("presentation");
        value["fields"] = serde_json::json!([{"key":"tags","label":"标签","kind":"multiselect","required":false,"default":"[]","options":[{"value":"ab","label":"甲"},{"value":"c","label":"乙"}]}]);
        let t = crate::config::parse_template(&value).unwrap();
        let mut writer = csv::WriterBuilder::new()
            .delimiter(b'\t')
            .from_path(document::label_path(&audio))
            .unwrap();
        writer
            .write_record(["start_sec", "end_sec", "tags"])
            .unwrap();
        writer.write_record(["0", "1", r#"["ab","c"]"#]).unwrap();
        writer.write_record(["1", "2", r#"["c","ab"]"#]).unwrap();
        writer.flush().unwrap();
        let files = vec![("tags".into(), audio)];
        let worker = worker();
        worker
            .start(
                task(1),
                files.clone(),
                t.clone(),
                Query { date_range: None, fields: vec!["tags".into()],
                    conditions: vec![],
                },
                false,
                Limits::default(),
            )
            .unwrap();
        let report = wait(&worker, 1).report.unwrap();
        assert_eq!(report.groups.len(), 1);
        assert_eq!(report.groups[0].rows, 2);
        worker
            .start(
                task(2),
                files,
                t,
                Query { date_range: None, fields: vec!["tags".into()],
                    conditions: vec![Condition {
                        field: "tags".into(),
                        operator: Some("containsAny".into()),
                        value: Some(r#"["a"]"#.into()),
                    }],
                },
                false,
                Limits::default(),
            )
            .unwrap();
        assert_eq!(wait(&worker, 2).report.unwrap().rows, 0);
    }
}
