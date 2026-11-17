//! Versioned templates and workspace bindings. Mutations persist before publishing state.
use crate::{
    config::{self, Template},
    AppError, Result,
};
use crate::file_lock::FileLock;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path};
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TemplateRef {
    pub id: String,
    pub revision: u32,
}
impl From<&Template> for TemplateRef {
    fn from(t: &Template) -> Self {
        Self {
            id: t.id.clone(),
            revision: t.revision,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub templates: Vec<Template>,
    pub bindings: BTreeMap<String, TemplateRef>,
    #[serde(default)]
    pub revision_high_water: BTreeMap<String, u32>,
}
/// Read-only index for ordinary writes. Historical bodies are opaque until selected;
/// this type deliberately cannot be persisted or used to mutate the template library.
/// At most one 16 MiB library snapshot, 128 revisions and 1000 bindings are retained.
pub(crate) struct BindingSnapshot {
    templates: BTreeMap<(String, u32), RevisionSnapshot>,
    bindings: BTreeMap<String, TemplateRef>,
}
pub(crate) struct RevisionSnapshot {
    raw: Box<serde_json::value::RawValue>,
    digest: std::sync::OnceLock<[u8; 32]>,
}
impl RevisionSnapshot {
    pub(crate) fn digest(&self) -> [u8; 32] {
        *self
            .digest
            .get_or_init(|| Sha256::digest(self.raw.get().as_bytes()).into())
    }
    pub(crate) fn validate(&self) -> Result<Template> {
        // Same legacy normalization as Library::load, only for this selected body.
        let template: Template = serde_json::from_str(self.raw.get())?;
        config::parse_template(&serde_json::to_value(template)?)
    }
}
impl BindingSnapshot {
    pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Self> {
        #[derive(Deserialize)]
        struct Envelope {
            templates: Vec<Box<serde_json::value::RawValue>>,
            bindings: BTreeMap<String, TemplateRef>,
            #[serde(default)]
            revision_high_water: BTreeMap<String, u32>,
        }
        #[derive(Deserialize)]
        struct Identity {
            id: String,
            #[serde(default = "first_revision")]
            revision: u32,
        }
        fn first_revision() -> u32 {
            1
        }
        if bytes.len() > 16 * 1024 * 1024 {
            return Err(AppError::new("TemplateLimit", "模板库超过 16 MiB"));
        }
        let envelope: Envelope = serde_json::from_slice(bytes)?;
        if envelope.templates.is_empty()
            || envelope.templates.len() > 128
            || envelope.bindings.len() > 1000
            || envelope.revision_high_water.len() > 4096
        {
            return Err(AppError::new("InvalidTemplate", "模板库为空或超过容量"));
        }
        let mut templates = BTreeMap::new();
        for raw in envelope.templates {
            // Parse only identity, not fields/defaults/layout. JSON syntax is still checked.
            let identity: Identity = serde_json::from_str(raw.get())?;
            if identity.id.is_empty() || identity.id.chars().count() > 80 || identity.revision == 0
            {
                return Err(AppError::new("InvalidTemplate", "模板修订身份无效"));
            }
            if templates
                .insert(
                    (identity.id, identity.revision),
                    RevisionSnapshot {
                        raw,
                        digest: Default::default(),
                    },
                )
                .is_some()
            {
                return Err(AppError::new("InvalidTemplate", "模板修订重复"));
            }
        }
        for reference in envelope.bindings.values() {
            if !templates.contains_key(&(reference.id.clone(), reference.revision)) {
                return Err(AppError::new(
                    "TemplateConflict",
                    "模板修订不存在，请重新加载模板库",
                ));
            }
        }
        Ok(Self {
            templates,
            bindings: envelope.bindings,
        })
    }
    pub(crate) fn bound_revision(&self, workspace: &str) -> Result<Option<&RevisionSnapshot>> {
        self.bindings
            .get(&workspace_identity(workspace))
            .map(|reference| {
                self.templates
                    .get(&(reference.id.clone(), reference.revision))
                    .ok_or_else(|| {
                        AppError::new("TemplateConflict", "模板修订不存在，请重新加载模板库")
                    })
            })
            .transpose()
    }
}

impl Library {
    pub fn load(path: &Path, fallback: &Template) -> Result<Self> {
        if !path.exists() {
            return Ok(Self {
                templates: vec![fallback.clone()],
                bindings: BTreeMap::new(),
                revision_high_water: BTreeMap::new(),
            });
        }
        if std::fs::metadata(path)?.len() > 16 * 1024 * 1024 {
            return Err(AppError::new("TemplateLimit", "模板库超过 16 MiB"));
        }
        Self::from_bytes(&std::fs::read(path)?)
    }
    /// Validate the exact snapshot read by the write freshness check.
    pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.len() > 16 * 1024 * 1024 {
            return Err(AppError::new("TemplateLimit", "模板库超过 16 MiB"));
        }
        let mut library: Self = serde_json::from_slice(bytes)?;
        if library.templates.is_empty()
            || library.templates.len() > 128
            || library.bindings.len() > 1000
            || library.revision_high_water.len() > 4096
        {
            return Err(AppError::new("InvalidTemplate", "模板库为空或超过容量"));
        }
        let mut keys = std::collections::HashSet::new();
        for t in &mut library.templates {
            *t = config::parse_template(&serde_json::to_value(&*t)?)?;
            let revision = library.revision_high_water.entry(t.id.clone()).or_default();
            *revision = (*revision).max(t.revision);
            if !keys.insert((t.id.clone(), t.revision)) {
                return Err(AppError::new("InvalidTemplate", "模板修订重复"));
            }
        }
        for binding in library.bindings.values() {
            library.resolve(binding)?;
        }
        Ok(library)
    }
    pub fn resolve(&self, reference: &TemplateRef) -> Result<Template> {
        self.templates
            .iter()
            .find(|t| t.id == reference.id && t.revision == reference.revision)
            .cloned()
            .ok_or_else(|| AppError::new("TemplateConflict", "模板修订不存在，请重新加载模板库"))
    }
    pub fn is_bound(&self, workspace: &str) -> bool {
        self.bindings.contains_key(&workspace_identity(workspace))
    }
    pub fn bound(&self, workspace: &str, fallback: &Template) -> Result<Template> {
        self.bindings
            .get(&workspace_identity(workspace))
            .map(|r| self.resolve(r))
            .unwrap_or_else(|| Ok(fallback.clone()))
    }
    pub fn save(
        &self,
        path: &Path,
        value: serde_json::Value,
        expected_revision: u32,
    ) -> Result<(Self, Template)> {
        let _lock = library_lock(path)?;
        let latest = Self::load(path, &self.templates[0])?;
        let (next, t) = latest.prepare_save(value, expected_revision)?;
        persist_library(path, &next)?;
        Ok((next, t))
    }
    /// Prepare an immutable revision; the migration Module persists it with the files.
    pub fn prepare_save(&self, value: serde_json::Value, expected_revision: u32) -> Result<(Self, Template)> {
        let mut t = config::parse_template(&value)?;
        let latest = self;
        let current = latest
            .templates
            .iter()
            .filter(|v| v.id == t.id)
            .map(|v| v.revision)
            .max()
            .unwrap_or(0);
        if current != expected_revision {
            return Err(AppError::new(
                "TemplateConflict",
                "模板已更新，请重新加载后再编辑",
            ));
        }
        let mut next = latest.clone();
        if next.templates.len() >= 128 {
            return Err(AppError::new(
                "TemplateLimit",
                "模板库已达到 128 个修订的上限，请导出归档后管理配置",
            ));
        }
        if !next.revision_high_water.contains_key(&t.id) && next.revision_high_water.len() >= 4096 {
            return Err(AppError::new("TemplateLimit", "模板身份记录达到容量上限"));
        }
        t.revision = current
            .max(*next.revision_high_water.get(&t.id).unwrap_or(&0))
            .checked_add(1)
            .ok_or_else(|| AppError::new("TemplateLimit", "模板版本过多"))?;
        next.revision_high_water.insert(t.id.clone(), t.revision);
        next.templates.push(t.clone());
        Ok((next, t))
    }
    /// Delete one unbound revision, preserving identity high-water marks and bindings.
    pub fn remove(
        &self,
        path: &Path,
        reference: &TemplateRef,
        protected: &[TemplateRef],
    ) -> Result<Self> {
        let _lock = library_lock(path)?;
        let mut next = Self::load(path, &self.templates[0])?;
        next.resolve(reference)?;
        if protected.contains(reference) || next.bindings.values().any(|r| r == reference) {
            return Err(AppError::new(
                "TemplateInUse",
                "模板修订正在使用，请先为相关工作区选择其他修订",
            ));
        }
        if next.templates.len() <= 1 {
            return Err(AppError::new("TemplateInUse", "至少保留一个模板修订"));
        }
        next.templates
            .retain(|t| t.id != reference.id || t.revision != reference.revision);
        persist_library(path, &next)?;
        Ok(next)
    }
    pub fn bind(&self, path: &Path, workspace: &str, reference: TemplateRef) -> Result<Self> {
        let _lock = library_lock(path)?;
        let latest = Self::load(path, &self.templates[0])?;
        latest.resolve(&reference)?;
        let key = workspace_identity(workspace);
        if workspace.len() > 32 * 1024 * 1024
            || (!latest.bindings.contains_key(&key) && latest.bindings.len() >= 1000)
        {
            return Err(AppError::new("TemplateLimit", "工作区模板绑定超过容量"));
        }
        let mut next = latest;
        next.bindings.insert(key, reference);
        persist_library(path, &next)?;
        Ok(next)
    }
}
pub fn workspace_identity(workspace: &str) -> String {
    format!("{:x}", Sha256::digest(workspace.as_bytes()))
}
pub(crate) fn library_lock(path: &Path) -> Result<FileLock> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    FileLock::acquire(&path.with_extension("json.lock"), true, "TemplateConflict", "模板库正在被另一窗口修改，请稍后重试")
}

fn persist_library(path: &Path, library: &Library) -> Result<()> {
    let data = serde_json::to_vec_pretty(library)?;
    if data.len() > 16 * 1024 * 1024 {
        return Err(AppError::new("TemplateLimit", "模板库超过 16 MiB"));
    }
    config::atomic_write(path, &data)
}
/// Display-only differences are safe for a physical file shared by multiple workspaces.
pub fn compatible(a: &Template, b: &Template) -> bool {
    let schema = |t: &Template| -> BTreeMap<String, String> {
        t.fields
            .iter()
            .map(|f| {
                (
                    f.key.clone(),
                    format!(
                        "{}:{}:{}:{:?}",
                        f.kind,
                        f.required,
                        f.min_items.unwrap_or(0),
                        f.options
                            .iter()
                            .map(|o| &o.value)
                            .collect::<std::collections::BTreeSet<_>>()
                    ),
                )
            })
            .collect()
    };
    a.minimum_duration_ms == b.minimum_duration_ms && schema(a) == schema(b)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn template() -> Template {
        config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap()).unwrap()
    }
    #[test]
    fn loading_v3_library_preserves_file_and_bound_revision() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let mut old: serde_json::Value = serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap();
        old["schemaVersion"] = 3.into();
        old["revision"] = 7.into();
        old["ui"]["groups"][0]["layout"] =
            serde_json::json!({"mode":"auto", "labelPlacement":"top"});
        let reference = TemplateRef {
            id: old["id"].as_str().unwrap().into(),
            revision: 7,
        };
        let source = serde_json::to_vec(&serde_json::json!({
            "templates": [old], "bindings": { workspace_identity("workspace"): reference }
        }))
        .unwrap();
        std::fs::write(&path, &source).unwrap();
        let loaded = Library::load(&path, &template()).unwrap();
        let bound = loaded.bound("workspace", &template()).unwrap();
        assert_eq!(bound.schema_version, 4);
        assert_eq!(TemplateRef::from(&bound), reference);
        assert_eq!(
            bound.ui.unwrap().groups[0].items[0]
                .label_placement
                .as_deref(),
            Some("top")
        );
        assert_eq!(std::fs::read(path).unwrap(), source);
    }
    #[test]
    fn delete_preserves_bound_revisions_and_never_reuses_deleted_identity() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let t = template();
        let first = Library::load(&path, &t).unwrap();
        assert!(!first.is_bound("workspace"));
        assert_eq!(first.bound("workspace", &t).unwrap().revision, t.revision);
        assert!(!first.is_bound("workspace"));
        let (library, two) = first
            .save(&path, serde_json::to_value(&t).unwrap(), 1)
            .unwrap();
        let mut library = library
            .bind(&path, "workspace", TemplateRef::from(&two))
            .unwrap();
        assert!(Library::load(&path, &t).unwrap().is_bound("workspace"));
        assert!(!library.is_bound("new-workspace"));
        assert_eq!(
            library
                .remove(&path, &TemplateRef::from(&two), &[])
                .unwrap_err()
                .code,
            "TemplateInUse"
        );
        library = library
            .bind(&path, "workspace", TemplateRef::from(&t))
            .unwrap();
        assert_eq!(
            library
                .remove(&path, &TemplateRef::from(&two), &[TemplateRef::from(&two)])
                .unwrap_err()
                .code,
            "TemplateInUse"
        );
        let next = library
            .remove(&path, &TemplateRef::from(&two), &[])
            .unwrap();
        assert_eq!(next.templates.len(), 1);
        assert!(Library::load(&path, &t)
            .unwrap()
            .resolve(&TemplateRef::from(&two))
            .is_err());
        assert!(next.remove(&path, &TemplateRef::from(&t), &[]).is_err());
        assert!(library
            .remove(&path, &TemplateRef::from(&two), &[])
            .is_err());
        let (_, three) = next
            .save(&path, serde_json::to_value(&t).unwrap(), 1)
            .unwrap();
        assert_eq!(three.revision, 3);
        let mut value = serde_json::to_value(&three).unwrap();
        value["ui"]["groups"][0]["items"][0]["showLabel"] = false.into();
        assert_eq!(
            config::parse_template(&value).unwrap().ui.unwrap().groups[0].items[0].show_label,
            Some(false)
        );
        value["ui"]["groups"][0]["items"][0]["labelPlacement"] = "invalid".into();
        assert!(config::parse_template(&value).is_err());
    }
    #[test]
    fn revisions_bindings_and_failed_writes_preserve_previous_state() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("templates.json");
        let t = template();
        let library = Library::load(&path, &t).unwrap();
        let (library, next) = library
            .save(&path, serde_json::to_value(&t).unwrap(), 1)
            .unwrap();
        assert_eq!(next.revision, 2);
        assert!(library
            .save(&path, serde_json::to_value(&t).unwrap(), 1)
            .is_err());
        let library = library
            .bind(&path, "workspace", TemplateRef::from(&next))
            .unwrap();
        assert_eq!(
            Library::load(&path, &t)
                .unwrap()
                .bound("workspace", &t)
                .unwrap()
                .revision,
            2
        );
        assert_eq!(library.bound("other", &t).unwrap().revision, 1);
        let bad_path = dir.path().join("missing-file").join("child");
        std::fs::write(dir.path().join("missing-file"), "file").unwrap();
        assert!(library
            .save(&bad_path, serde_json::to_value(&next).unwrap(), 2)
            .is_err());
        assert_eq!(library.templates.len(), 2);
    }
    #[test]
    fn layout_changes_are_compatible_but_changed_option_values_are_not() {
        let a = template();
        let mut b = a.clone();
        b.fields[0].label = "新标题".into();
        b.ui.as_mut().unwrap().groups[0].items.reverse();
        assert!(compatible(&a, &b));
        b.fields[1].options[0].value = "other".into();
        assert!(!compatible(&a, &b));
    }
    #[test]
    fn stale_library_cannot_overwrite_a_new_revision() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let t = template();
        let first = Library::load(&path, &t).unwrap();
        let stale = first.clone();
        first
            .save(&path, serde_json::to_value(&t).unwrap(), 1)
            .unwrap();
        assert_eq!(
            stale
                .save(&path, serde_json::to_value(&t).unwrap(), 1)
                .unwrap_err()
                .code,
            "TemplateConflict"
        );
        assert_eq!(Library::load(&path, &t).unwrap().templates.len(), 2);
    }
    #[test]
    fn validates_control_compatibility_and_group_coverage() {
        let t = template();
        let mut value = serde_json::to_value(&t).unwrap();
        value["ui"]["groups"][0]["items"][0]["widget"] = "checkbox".into();
        assert!(config::parse_template(&value).is_err());
        let mut value = serde_json::to_value(&t).unwrap();
        value["ui"]["groups"][0]["items"]
            .as_array_mut()
            .unwrap()
            .pop();
        assert!(config::parse_template(&value).is_err());
        let mut value = serde_json::to_value(&t).unwrap();
        value["fields"][0]["default"] = "".into();
        assert!(config::parse_template(&value).is_ok());
    }
}

#[cfg(all(test, unix))]
mod lock_lifetime_tests {
    use super::*;

    #[test]
    fn library_lock_releases_when_scope_ends_even_if_a_handle_is_inherited() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("templates.json");
        let guard = library_lock(&path).unwrap();
        // dup has the same shared open-file description as a child during fork/exec.
        let inherited = guard.duplicate_for_test().unwrap();
        assert!(library_lock(&path).is_err());
        drop(guard);
        let next = library_lock(&path).expect("scope exit must release the lock before all duplicate handles close");
        drop(inherited);
        drop(next);
    }
}
