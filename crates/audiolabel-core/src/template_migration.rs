//! A recoverable workspace use case. Only durable commit publishes the new binding.
//! O(total label bytes), one document at a time; no audio decoding or file contents cache.
use crate::{
    config::{self, Template},
    document,
    templates::{self, Library, TemplateRef},
    AppError, Result,
};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
const MAX_FILES: usize = 50_000;
const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_MANIFEST: u64 = 32 * 1024 * 1024;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rename {
    pub from: String,
    pub to: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub id: String,
    pub phase: String,
    pub completed: usize,
    pub total: usize,
    pub error: Option<String>,
}
impl Progress {
    fn new(id: &str, phase: &str, completed: usize, total: usize) -> Self {
        Self {
            id: id.into(),
            phase: phase.into(),
            completed,
            total,
            error: None,
        }
    }
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub renames: Vec<Rename>,
    pub files: usize,
    pub backup_bytes: u64,
    pub staged_bytes: u64,
    pub working_bytes: u64,
    pub unmapped_old: Vec<String>,
    pub unmapped_new: Vec<String>,
    pub template: Template,
}
pub struct Request {
    pub request_id: Option<String>,
    pub workspace: String,
    pub current: Template,
    pub candidate: Option<Value>,
    pub reference: Option<TemplateRef>,
    pub expected_revision: u32,
    pub config: Value,
    pub paths: Vec<PathBuf>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Entry {
    path: PathBuf,
    old: Option<String>,
    new: String,
    #[serde(default)]
    metadata: bool,
}
pub struct Plan {
    pub summary: Summary,
    pub workspace: String,
    entries: Vec<Entry>,
    observations: BTreeMap<PathBuf, Option<String>>,
    metadata: BTreeMap<PathBuf, Vec<u8>>,
    pub config: Value,
    current: Template,
    expires: u64,
    root: PathBuf,
}
#[derive(Serialize, Deserialize)]
struct Journal {
    version: u32,
    id: String,
    committed: bool,
    #[serde(default)]
    staging: bool,
    entries: Vec<Entry>,
}
fn err(message: impl Into<String>) -> AppError {
    AppError::new("MigrationConflict", message)
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn journal_path(root: &Path) -> PathBuf {
    root.join("template-migration.json")
}
fn safe_path(path: &Path) -> Result<()> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(err("迁移路径不安全"));
    }
    let mut cursor = PathBuf::new();
    for component in path.components() {
        cursor.push(component);
        match fs::symlink_metadata(&cursor) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(err(format!("拒绝符号链接：{}", cursor.display())))
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}
fn canonical_path(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(err("迁移路径不安全"));
    }
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(err("拒绝符号链接目标"));
    }
    if path.exists() {
        return Ok(path.canonicalize()?);
    }
    let parent = path.parent().ok_or_else(|| err("无父目录"))?;
    Ok(canonical_path(parent)?.join(path.file_name().ok_or_else(|| err("无文件名"))?))
}
fn read(path: &Path, limit: u64) -> Result<Option<Vec<u8>>> {
    safe_path(path)?;
    let file = match File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(err(format!("迁移文件超过容量：{}", path.display())));
    }
    Ok(Some(bytes))
}
fn digest(path: &Path) -> Result<Option<String>> {
    Ok(read(path, MAX_BYTES)?.map(|b| hash(&b)))
}
fn sync_parent(path: &Path) -> Result<()> {
    #[cfg(unix)]
    File::open(path.parent().ok_or_else(|| err("无父目录"))?)?.sync_all()?;
    Ok(())
}
fn artifact(e: &Entry, id: &str, suffix: &str) -> Result<PathBuf> {
    let name = e
        .path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| err("不支持此文件路径"))?;
    let short: String = name
        .char_indices()
        .take_while(|(index, ch)| index + ch.len_utf8() <= 120)
        .map(|(_, ch)| ch)
        .collect();
    let path_hash = format!(
        "{:x}",
        Sha256::digest(e.path.as_os_str().as_encoded_bytes())
    );
    Ok(e.path.with_file_name(format!(
        ".{short}.audiolabel-{id}-{}.{suffix}",
        &path_hash[..16]
    )))
}
fn write_new(path: &Path, bytes: &[u8], original: &Path, id: &str) -> Result<()> {
    safe_path(path)?;
    let mut f = tempfile::Builder::new()
        .prefix(&format!(".audiolabel-{id}-writing-"))
        .tempfile_in(path.parent().ok_or_else(|| err("无父目录"))?)?;
    if let Ok(m) = fs::metadata(original) {
        f.as_file().set_permissions(m.permissions())?;
    }
    f.write_all(bytes)?;
    f.as_file().sync_all()?;
    f.persist_noclobber(path)
        .map_err(|e| AppError::from(e.error))?;
    sync_parent(path)
}
fn persist(root: &Path, journal: &Journal) -> Result<()> {
    safe_path(&journal_path(root))?;
    let value = serde_json::to_value(journal)?;
    let checksum = hash(&serde_json::to_vec(&value)?);
    let data = serde_json::to_vec(&serde_json::json!({"journal":value,"checksum":checksum}))?;
    if data.len() as u64 > MAX_MANIFEST {
        return Err(err("迁移清单超过 32 MiB"));
    }
    config::atomic_write(&journal_path(root), &data)?;
    sync_parent(&journal_path(root))
}
fn decode_journal(bytes: &[u8]) -> Result<Journal> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Stored {
        journal: Value,
        checksum: String,
    }
    let stored: Stored = serde_json::from_slice(bytes).map_err(|e| {
        AppError::new(
            "MigrationRecoveryRequired",
            format!("事务清单损坏，未修改文件：{e}"),
        )
    })?;
    if hash(&serde_json::to_vec(&stored.journal)?) != stored.checksum {
        return Err(AppError::new(
            "MigrationRecoveryRequired",
            "事务清单校验失败，未修改文件；请保留记录和备份",
        ));
    }
    Ok(serde_json::from_value(stored.journal)
        .map_err(|e| AppError::new("MigrationRecoveryRequired", format!("事务内容无效：{e}")))?)
}
fn lock(root: &Path, exclusive: bool) -> Result<File> {
    safe_path(root)?;
    fs::create_dir_all(root)?;
    let path = root.join("template-migration.lock");
    safe_path(&path)?;
    let f = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    let result = if exclusive {
        f.try_lock_exclusive()
    } else {
        FileExt::try_lock_shared(&f)
    };
    result.map_err(|_| AppError::new("MigrationBusy", "相关文件操作正在进行，请稍后重试"))?;
    Ok(f)
}
/// All ordinary host operations retain this guard. Pending recovery blocks writes/opens.
pub fn read_guard(root: &Path) -> Result<File> {
    let canonical = canonical_path(root)?;
    let root = canonical.as_path();
    let f = lock(root, false)?;
    safe_path(&journal_path(root))?;
    if journal_path(root).try_exists()? {
        return Err(AppError::new(
            "MigrationRecoveryRequired",
            "迁移恢复尚未完成，请打开模板管理器重试恢复",
        ));
    }
    Ok(f)
}
/// A read-only library index, one fully validated selected revision and settings,
/// owned by the host runtime. Other historical bodies are validated only when selected.
/// Every call still reads bounded file bytes and holds the cross-process lock.
/// Only parsing/schema validation is reused; mtime and size are never freshness keys.
/// Retention is bounded by two 16 MiB source documents (plus decoded structures),
/// independent of save count, workspace count and historical file versions.
#[derive(Default)]
pub struct WriteValidator {
    library: Option<Validated<templates::BindingSnapshot>>,
    selected: Option<Validated<Template>>,
    config: Option<Validated<Value>>,
}
struct Validated<T> {
    digest: [u8; 32],
    value: T,
}
fn validated<'a, T>(
    cache: &'a mut Option<Validated<T>>,
    bytes: &[u8],
    parse: impl FnOnce(&[u8]) -> Result<T>,
) -> Result<&'a T> {
    validated_digest(cache, Sha256::digest(bytes).into(), || parse(bytes))
}
fn validated_digest<T>(
    cache: &mut Option<Validated<T>>,
    digest: [u8; 32],
    parse: impl FnOnce() -> Result<T>,
) -> Result<&T> {
    if cache.as_ref().is_none_or(|entry| entry.digest != digest) {
        // Drop the previous snapshot before parsing; errors never become cache hits.
        *cache = None;
        *cache = Some(Validated {
            digest,
            value: parse()?,
        });
    }
    Ok(&cache.as_ref().expect("validated snapshot").value)
}
impl WriteValidator {
    /// Reject stale binding/preferences, even on a warm cache. Retain the returned
    /// lock until the write completes. Missing files follow existing fallback rules.
    pub fn write_guard(
        &mut self,
        root: &Path,
        workspace: Option<&str>,
        current: &Template,
        expected_config: &Value,
    ) -> Result<File> {
        let root = canonical_path(root)?;
        let guard = read_guard(&root)?;
        if let Some(workspace) = workspace {
            let bound = match read(&root.join("templates.json"), MAX_BYTES)? {
                Some(bytes) => {
                    let snapshot = validated(
                        &mut self.library,
                        &bytes,
                        templates::BindingSnapshot::from_bytes,
                    )?;
                    match snapshot.bound_revision(workspace)? {
                        Some(raw) => {
                            validated_digest(&mut self.selected, raw.digest(), || raw.validate())?
                                .clone()
                        }
                        None => {
                            self.selected = None;
                            current.clone()
                        }
                    }
                }
                None => {
                    self.library = None;
                    self.selected = None;
                    current.clone()
                }
            };
            if serde_json::to_value(bound)? != serde_json::to_value(current)? {
                return Err(AppError::new(
                    "TemplateConflict",
                    "工作区模板已被其他窗口更新，请在模板管理器刷新后重试；当前草稿保留",
                ));
            }
        }
        let path = root.join("settings.json");
        let config = match read(&path, MAX_BYTES)? {
            Some(bytes) => validated(&mut self.config, &bytes, |bytes| {
                config::normalize_loaded_config(serde_json::from_slice(bytes)?)
            })?,
            None => {
                self.config = None;
                // Preserve load_config's creation of defaults when settings are absent.
                // Do not associate those defaults with a snapshot we have not read.
                &config::load_config(&path)?
            }
        };
        if config != expected_config {
            return Err(AppError::new(
                "ConfigurationConflict",
                "设置已被其他窗口更新，请在模板管理器刷新后重试；当前草稿保留",
            ));
        }
        Ok(guard)
    }
}

pub fn renames(current: &Template, next: &Template) -> Result<Vec<Rename>> {
    let mut result = vec![];
    for from in &current.fields {
        let identity = from.identity.as_deref().unwrap_or(&from.key);
        if let Some(to) = next
            .fields
            .iter()
            .find(|f| f.identity.as_deref().unwrap_or(&f.key) == identity)
        {
            if from.key != to.key {
                if from.kind != to.kind {
                    return Err(err("重命名字段同时改变数据类型，请先单独应用类型调整"));
                }
                if ["start_sec", "end_sec", "duration_sec"].contains(&to.key.as_str()) {
                    return Err(err("时间列不可重命名"));
                }
                result.push(Rename {
                    from: from.key.clone(),
                    to: to.key.clone(),
                });
            }
        }
    }
    Ok(result)
}
pub fn plan(
    root: &Path,
    request: Request,
    mut notify: impl FnMut(&Progress) -> Result<()>,
) -> Result<Plan> {
    if request.candidate.is_some() == request.reference.is_some() {
        return Err(err("必须明确指定模板草稿或已保存修订，不能同时指定"));
    }
    let canonical = canonical_path(root)?;
    let root = canonical.as_path();
    let _guard = read_guard(root)?;
    let library_path = root.join("templates.json");
    let _library = templates::library_lock(&library_path)?;
    let library = Library::load(&library_path, &request.current)?;
    let bound = library.bound(&request.workspace, &request.current)?;
    if serde_json::to_value(&bound)? != serde_json::to_value(&request.current)? {
        return Err(err("工作区绑定已变化，请刷新模板库后重新检查"));
    }
    let (mut next, template) = if let Some(candidate) = request.candidate {
        library.prepare_save(candidate, request.expected_revision)?
    } else {
        let t = library.resolve(&request.reference.ok_or_else(|| err("缺少目标模板"))?)?;
        (library, t)
    };
    let renames = renames(&request.current, &template)?;
    let pairs: Vec<_> = renames
        .iter()
        .map(|r| (r.from.clone(), r.to.clone()))
        .collect();
    let old_identity: BTreeSet<_> = request
        .current
        .fields
        .iter()
        .map(|f| f.identity.as_deref().unwrap_or(&f.key))
        .collect();
    let new_identity: BTreeSet<_> = template
        .fields
        .iter()
        .map(|f| f.identity.as_deref().unwrap_or(&f.key))
        .collect();
    let unmapped_old = request
        .current
        .fields
        .iter()
        .filter(|f| !new_identity.contains(f.identity.as_deref().unwrap_or(&f.key)))
        .map(|f| f.key.clone())
        .collect();
    let unmapped_new = template
        .fields
        .iter()
        .filter(|f| !old_identity.contains(f.identity.as_deref().unwrap_or(&f.key)))
        .map(|f| f.key.clone())
        .collect();
    let id = request
        .request_id
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    if uuid::Uuid::parse_str(&id).is_err() || id.len() != 36 {
        return Err(err("迁移请求身份无效"));
    }
    let mut entries = vec![];
    let mut observations = BTreeMap::new();
    let mut backup_bytes = 0;
    let mut staged_bytes = 0;
    let mut working_bytes = 0;
    if request.paths.len() > MAX_FILES {
        return Err(err("迁移文件范围超过 5 万个"));
    }
    let paths: BTreeSet<_> = request
        .paths
        .into_iter()
        .map(|p| canonical_path(&p))
        .collect::<Result<_>>()?;
    if paths.len() > MAX_FILES
        || paths
            .iter()
            .map(|p| p.as_os_str().len() + 160)
            .sum::<usize>()
            > MAX_MANIFEST as usize
    {
        return Err(err("迁移超过 5 万个文件或 32 MiB 路径清单上限"));
    }
    notify(&Progress::new(&id, "checking", 0, paths.len()))?;
    if !pairs.is_empty() {
        for (index, path) in paths.iter().enumerate() {
            let observed = read(path, MAX_BYTES)?;
            observations.insert(path.clone(), observed.as_ref().map(|bytes| hash(bytes)));
            if let Some(old) = observed {
                let new = document::rename_payload(path, &request.current, &old, &pairs)?;
                if new != old {
                    backup_bytes += old.len() as u64;
                    staged_bytes += new.len() as u64;
                    working_bytes = working_bytes.max(old.len().max(new.len()) as u64);
                    entries.push(Entry {
                        path: path.clone(),
                        old: Some(hash(&old)),
                        new: hash(&new),
                        metadata: false,
                    });
                }
            }
            notify(&Progress::new(&id, "checking", index + 1, paths.len()))?;
        }
    }
    let files = entries.len();
    let mut metadata = BTreeMap::new();
    let original_config = request.config.clone();
    let mut config = request.config;
    if let Some(presets) = config["quickAnnotations"]
        .as_array_mut()
        .filter(|_| request.current.id == template.id)
    {
        for preset in presets
            .iter_mut()
            .filter(|p| p["templateId"].as_str() == Some(request.current.id.as_str()))
        {
            if let Some(before) = preset["values"].as_object().cloned() {
                // Presets are global to a template id, while closed workspaces may
                // retain older revisions. Persist identities so each revision can
                // resolve values without adopting another workspace's column names.
                let known = preset["fieldIdentities"]
                    .as_object()
                    .cloned()
                    .unwrap_or_default();
                let mut values = serde_json::Map::new();
                let mut identities = serde_json::Map::new();
                for (key, value) in before {
                    let identity = known
                        .get(&key)
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                        .or_else(|| {
                            request
                                .current
                                .fields
                                .iter()
                                .find(|f| f.key == key)
                                .map(|f| f.identity.as_ref().unwrap_or(&f.key).clone())
                        });
                    let target = identity
                        .as_ref()
                        .and_then(|identity| {
                            template
                                .fields
                                .iter()
                                .find(|f| f.identity.as_ref().unwrap_or(&f.key) == identity)
                        })
                        .map(|f| f.key.clone())
                        .unwrap_or(key);
                    if values.contains_key(&target) {
                        return Err(err(format!("快捷预设包含目标 key {target}，未覆盖")));
                    }
                    values.insert(target.clone(), value);
                    if let Some(identity) = identity {
                        identities.insert(target, Value::String(identity));
                    }
                }
                preset["values"] = Value::Object(values);
                if !identities.is_empty() {
                    preset["fieldIdentities"] = Value::Object(identities);
                } else if let Some(object) = preset.as_object_mut() {
                    object.remove("fieldIdentities");
                }
            }
        }
    }
    config::validate_config(&config)?;
    let settings = root.join("settings.json");
    if settings.try_exists()? && config::load_config(&settings)? != original_config {
        return Err(err("配置已被外部修改，请重新加载后迁移"));
    }
    // Compare the exact observed config payload at apply time, even if no preset needs rewriting.
    metadata.insert(settings, serde_json::to_vec_pretty(&config)?);
    let binding = templates::workspace_identity(&request.workspace);
    if !next.bindings.contains_key(&binding) && next.bindings.len() >= 1000 {
        return Err(err("工作区绑定超过上限"));
    }
    next.bindings.insert(binding, TemplateRef::from(&template));
    metadata.insert(library_path, serde_json::to_vec_pretty(&next)?);
    for (path, new) in &metadata {
        staged_bytes += new.len() as u64;
        if new.len() as u64 > MAX_BYTES {
            return Err(err("迁移配置超过 16 MiB"));
        }
        let old = read(path, MAX_BYTES)?;
        working_bytes = working_bytes.max(old.as_ref().map_or(0, Vec::len).max(new.len()) as u64);
        backup_bytes += old.as_ref().map_or(0, |b| b.len() as u64);
        entries.push(Entry {
            path: path.clone(),
            old: old.map(|b| hash(&b)),
            new: hash(new),
            metadata: true,
        });
    }
    Ok(Plan {
        workspace: request.workspace,
        summary: Summary {
            id,
            renames,
            files,
            backup_bytes,
            staged_bytes,
            working_bytes,
            unmapped_old,
            unmapped_new,
            template,
        },
        entries,
        observations,
        metadata,
        config,
        current: request.current,
        expires: now() + 300,
        root: root.into(),
    })
}
fn check(e: &Entry) -> Result<()> {
    if digest(&e.path)? != e.old {
        return Err(err(format!("文件已变化：{}；请重新预检", e.path.display())));
    }
    Ok(())
}
fn check_scope(plan: &Plan, committed: bool) -> Result<()> {
    let mut expected = plan.observations.clone();
    if committed {
        for entry in &plan.entries {
            expected.insert(entry.path.clone(), Some(entry.new.clone()));
        }
    }
    for (path, expected) in expected {
        if digest(&path)? != expected {
            return Err(err(format!(
                "工作区文件已变化：{}；请重新预检",
                path.display()
            )));
        }
    }
    Ok(())
}
fn file_lock(e: &Entry) -> Result<File> {
    let extension = e
        .path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("json");
    let path = e
        .path
        .with_extension(format!("{extension}.audiolabel.lock"));
    safe_path(&path)?;
    let f = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    f.try_lock_exclusive()
        .map_err(|_| err(format!("文件正在使用：{}", e.path.display())))?;
    Ok(f)
}
/// Crash-safe staging/commit. Notification failure stops forward work and rolls back.
pub fn execute(
    plan: Plan,
    mut notify: impl FnMut(&Progress) -> Result<()>,
) -> Result<(Template, Value)> {
    let root = &plan.root;
    let _guard = lock(root, true)?;
    safe_path(&journal_path(root))?;
    if journal_path(root).try_exists()? {
        return Err(AppError::new(
            "MigrationRecoveryRequired",
            "先恢复未完成事务",
        ));
    }
    if now() > plan.expires {
        return Err(err("确认计划已过期，请重新预检"));
    }
    let _library = templates::library_lock(&root.join("templates.json"))?;
    check_scope(&plan, false)?;
    for e in &plan.entries {
        check(e)?;
    }
    let needed = plan
        .summary
        .backup_bytes
        .saturating_add(plan.summary.staged_bytes)
        .saturating_add(plan.summary.working_bytes);
    let parents: BTreeSet<_> = plan
        .entries
        .iter()
        .filter_map(|e| e.path.parent())
        .collect();
    for parent in parents {
        if fs2::available_space(parent)? < needed {
            return Err(err(
                "目标磁盘可用空间不足以保留备份和暂存，请释放空间后重试",
            ));
        }
    }
    let mut journal = Journal {
        version: 1,
        id: plan.summary.id.clone(),
        committed: false,
        entries: plan.entries.clone(),
        staging: true,
    };
    if let Err(error) = persist(root, &journal) {
        // Atomic replacement may already have written the journal before directory
        // sync fails. No data targets changed, but recovery must be visible now.
        if journal_path(root).try_exists().unwrap_or(true) {
            let mut progress =
                Progress::new(&journal.id, "recoveryRequired", 0, journal.entries.len());
            progress.error = Some(format!("事务记录持久化未完成：{error}；请重试恢复"));
            let _ = notify(&progress);
            return Err(AppError::new(
                "MigrationRecoveryRequired",
                progress.error.unwrap(),
            ));
        }
        return Err(error);
    }
    let work = (|| -> Result<()> {
        let pairs: Vec<_> = plan
            .summary
            .renames
            .iter()
            .map(|r| (r.from.clone(), r.to.clone()))
            .collect();
        for (i, e) in plan.entries.iter().enumerate() {
            notify(&Progress::new(
                &journal.id,
                "staging",
                i,
                plan.entries.len(),
            ))?;
            let _file = file_lock(e)?;
            check(e)?;
            let original = read(&e.path, MAX_BYTES)?;
            let new = if e.metadata {
                plan.metadata[&e.path].clone()
            } else {
                document::rename_payload(
                    &e.path,
                    &plan.current,
                    original.as_deref().unwrap_or_default(),
                    &pairs,
                )?
            };
            if hash(&new) != e.new {
                return Err(err("暂存结果与预检不一致"));
            }
            if let Some(old) = original {
                write_new(
                    &artifact(e, &journal.id, "old")?,
                    &old,
                    &e.path,
                    &journal.id,
                )?;
            }
            write_new(
                &artifact(e, &journal.id, "new")?,
                &new,
                &e.path,
                &journal.id,
            )?;
        }
        check_scope(&plan, false)?;
        journal.staging = false;
        persist(root, &journal)?;
        for (i, e) in journal.entries.iter().enumerate() {
            notify(&Progress::new(
                &journal.id,
                "committing",
                i,
                journal.entries.len(),
            ))?;
            let _file = file_lock(e)?;
            check(e)?;
            let staged = artifact(e, &journal.id, "new")?;
            if digest(&staged)?.as_deref() != Some(&e.new) {
                return Err(err("暂存文件校验失败"));
            }
            replace(&staged, &e.path, &journal.id, true)?;
            sync_parent(&e.path)?;
        }
        notify(&Progress::new(
            &journal.id,
            "markingCommitted",
            journal.entries.len(),
            journal.entries.len(),
        ))?;
        check_scope(&plan, true)?;
        journal.committed = true;
        persist(root, &journal)?;
        let _ = notify(&Progress::new(
            &journal.id,
            "committed",
            journal.entries.len(),
            journal.entries.len(),
        ));
        Ok(())
    })();
    if let Err(error) = work {
        let marker_attempted = journal.committed;
        journal.committed = false;
        let reset_marker = if marker_attempted {
            read(&journal_path(root), MAX_MANIFEST).and_then(|bytes| {
                let disk = decode_journal(bytes.as_deref().ok_or_else(|| err("事务记录丢失"))?)?;
                if disk.committed {
                    persist(root, &journal)
                } else {
                    Ok(())
                }
            })
        } else {
            Ok(())
        };
        let recovery = reset_marker.and_then(|_| rollback(root, &journal, &mut notify));
        match recovery {
            Ok(()) => {
                let mut p = Progress::new(&journal.id, "failed", 0, journal.entries.len());
                p.error = Some(format!("{error}；已回退，草稿保留，可重新检查并重试"));
                let _ = notify(&p);
                Err(AppError::new("MigrationRolledBack", p.error.unwrap()))
            }
            Err(recovery) => {
                let mut p =
                    Progress::new(&journal.id, "recoveryRequired", 0, journal.entries.len());
                p.error = Some(format!(
                    "{error}；恢复未完成：{recovery}；备份和事务保留，请重试恢复"
                ));
                let _ = notify(&p);
                Err(AppError::new("MigrationRecoveryRequired", p.error.unwrap()))
            }
        }
    } else {
        // The committed marker is the decision point; a later cleanup error must not roll back success.
        if let Err(error) = fs::remove_file(journal_path(root))
            .and_then(|_| sync_parent(&journal_path(root)).map_err(std::io::Error::other))
        {
            let mut p = Progress::new(
                &journal.id,
                "done",
                journal.entries.len(),
                journal.entries.len(),
            );
            p.error = Some(format!("迁移已提交，事务清理待启动恢复：{error}"));
            let _ = notify(&p);
        } else {
            let _ = notify(&Progress::new(
                &journal.id,
                "done",
                journal.entries.len(),
                journal.entries.len(),
            ));
        }
        Ok((plan.summary.template, plan.config))
    }
}
fn replace(source: &Path, target: &Path, id: &str, consume: bool) -> Result<()> {
    safe_path(source)?;
    safe_path(target)?;
    let mut temp = tempfile::Builder::new()
        .prefix(&format!(".audiolabel-{id}-writing-"))
        .tempfile_in(target.parent().ok_or_else(|| err("无父目录"))?)?;
    let mut input = File::open(source)?;
    std::io::copy(&mut input, &mut temp)?;
    temp.as_file()
        .set_permissions(input.metadata()?.permissions())?;
    temp.as_file().sync_all()?;
    temp.persist(target).map_err(|e| AppError::from(e.error))?;
    if consume {
        fs::remove_file(source)?;
    }
    Ok(())
}
fn rollback(
    root: &Path,
    j: &Journal,
    notify: &mut impl FnMut(&Progress) -> Result<()>,
) -> Result<()> {
    let mut failures = vec![];
    for (i, e) in j.entries.iter().rev().enumerate() {
        let result = (|| -> Result<()> {
            notify(&Progress::new(&j.id, "rollingBack", i, j.entries.len()))?;
            if j.staging {
                return Ok(());
            }
            let _file = file_lock(e)?;
            let current = digest(&e.path)?;
            if current == e.old {
                return Ok(());
            }
            if current.as_deref() != Some(&e.new) {
                return Err(err(format!("{} 已被外部修改，未覆盖", e.path.display())));
            }
            if let Some(old) = &e.old {
                let backup = artifact(e, &j.id, "old")?;
                if digest(&backup)?.as_deref() != Some(old) {
                    return Err(err("备份缺失或校验失败"));
                } // Copy; retain backup until the whole rollback has verified.
                replace(&backup, &e.path, &j.id, false)?;
                sync_parent(&e.path)?;
            } else {
                fs::remove_file(&e.path)?;
                sync_parent(&e.path)?;
            }
            if digest(&e.path)? != e.old {
                return Err(err("恢复后校验失败"));
            }
            Ok(())
        })();
        if let Err(error) = result {
            if failures.len() < 8 {
                failures.push(error.to_string());
            }
        }
    }
    if !failures.is_empty() {
        return Err(AppError::new(
            "MigrationRecoveryRequired",
            failures.join("；"),
        ));
    }
    for e in &j.entries {
        for suffix in ["old", "new"] {
            let path = artifact(e, &j.id, suffix)?;
            if let Some(bytes) = read(&path, MAX_BYTES)? {
                let expected = if suffix == "old" {
                    e.old.as_deref()
                } else {
                    Some(e.new.as_str())
                };
                if expected != Some(hash(&bytes).as_str()) {
                    return Err(err("临时文件校验失败，已恢复数据但需清理后重试恢复"));
                }
                fs::remove_file(path)?;
            }
        }
    }
    cleanup_writing(j)?;
    fs::remove_file(journal_path(root))?;
    sync_parent(&journal_path(root))?;
    Ok(())
}
fn cleanup_writing(j: &Journal) -> Result<()> {
    let prefix = format!(".audiolabel-{}-writing-", j.id);
    let parents: BTreeSet<_> = j.entries.iter().filter_map(|e| e.path.parent()).collect();
    for parent in parents {
        for file in fs::read_dir(parent)? {
            let file = file?;
            if file.file_name().to_string_lossy().starts_with(&prefix) {
                if !file.file_type()?.is_file() {
                    return Err(err("临时文件路径异常"));
                }
                fs::remove_file(file.path())?;
            }
        }
    }
    Ok(())
}
pub fn recover(root: &Path, mut notify: impl FnMut(&Progress) -> Result<()>) -> Result<()> {
    let canonical = canonical_path(root)?;
    let root = canonical.as_path();
    let _guard = lock(root, true)?;
    let Some(bytes) = read(&journal_path(root), MAX_MANIFEST)? else {
        return Ok(());
    };
    let j = decode_journal(&bytes)?;
    if j.version != 1 || uuid::Uuid::parse_str(&j.id).is_err() || j.entries.len() > MAX_FILES + 2 {
        return Err(AppError::new("MigrationRecoveryRequired", "事务清单无效"));
    }
    let mut paths = BTreeSet::new();
    for e in &j.entries {
        safe_path(&e.path)?;
        if !paths.insert(e.path.clone())
            || e.new.len() != 64
            || e.old.as_ref().is_some_and(|s| s.len() != 64)
            || (e.metadata
                && e.path != root.join("templates.json")
                && e.path != root.join("settings.json"))
            || (!e.metadata
                && !["txt", "tsv", "csv", "json"]
                    .contains(&e.path.extension().and_then(|s| s.to_str()).unwrap_or("")))
        {
            return Err(AppError::new("MigrationRecoveryRequired", "事务目标无效"));
        }
    }
    let _library = templates::library_lock(&root.join("templates.json"))?;
    if j.committed {
        cleanup_writing(&j)?;
        fs::remove_file(journal_path(root))?;
        sync_parent(&journal_path(root))?;
    } else {
        rollback(root, &j, &mut notify)?;
    }
    notify(&Progress::new(
        &j.id,
        "recovered",
        j.entries.len(),
        j.entries.len(),
    ))?;
    Ok(())
}
