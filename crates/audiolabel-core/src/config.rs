use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, io::Write, path::Path};

pub const DEFAULT_CONFIG: &str = include_str!("../../../config/defaults.json");

/// Hardware-derived limits shared by settings, admission and worker scheduling.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IoConcurrency {
    pub catalog_concurrency: usize,
    pub check_concurrency: usize,
    pub repair_preflight_concurrency: usize,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IoCapabilities {
    pub logical_processors: usize,
    pub max_concurrency: usize,
    pub recommended: IoConcurrency,
}
impl IoCapabilities {
    pub fn detect() -> Self {
        Self::for_processors(std::thread::available_parallelism().map_or(1, |n| n.get()))
    }
    pub fn for_processors(processors: usize) -> Self {
        let logical_processors = processors.max(1);
        let max_concurrency = logical_processors.saturating_sub(1).max(1);
        Self { logical_processors, max_concurrency, recommended: IoConcurrency {
            catalog_concurrency: max_concurrency.div_ceil(2),
            check_concurrency: max_concurrency.div_ceil(4),
            repair_preflight_concurrency: max_concurrency.div_ceil(4),
        } }
    }
    /// Existing preferences may come from a faster machine. Resolve without failing startup.
    pub fn resolve(&self, config: &Value) -> Result<IoConcurrency> {
        let read = |key: &str, fallback: usize| -> Result<usize> {
            match config.get("performance").and_then(|p| p.get(key)) {
                None => Ok(fallback),
                Some(v) => v.as_u64().filter(|n| *n > 0).map(|n| n.min(self.max_concurrency as u64) as usize)
                    .ok_or_else(|| AppError::new("TaskPolicy", "读取并发数必须为正整数")),
            }
        };
        Ok(IoConcurrency {
            catalog_concurrency: read("catalogConcurrency", self.recommended.catalog_concurrency)?,
            check_concurrency: read("checkConcurrency", self.recommended.check_concurrency)?,
            repair_preflight_concurrency: read("repairPreflightConcurrency", self.recommended.repair_preflight_concurrency)?,
        })
    }
    pub fn validate(&self, config: &Value) -> Result<()> {
        for key in ["catalogConcurrency", "checkConcurrency", "repairPreflightConcurrency"] {
            if let Some(value) = config.get("performance").and_then(|p| p.get(key)) {
                if value.as_u64().is_none_or(|n| n == 0 || n > self.max_concurrency as u64) {
                    return Err(AppError::new("TaskPolicy", format!("读取并发数须为 1–{} 的整数（本机硬件上限）", self.max_concurrency)));
                }
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
const SHORTCUT_DEFAULTS: &str = include_str!("../../../config/shortcuts/macos.json");
#[cfg(target_os = "windows")]
const SHORTCUT_DEFAULTS: &str = include_str!("../../../config/shortcuts/windows.json");
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const SHORTCUT_DEFAULTS: &str = include_str!("../../../config/shortcuts/linux.json");

pub const DEFAULT_TEMPLATE: &str = include_str!("../../../config/templates/wake-word.json");
const APP_SCHEMA: &str = include_str!("../../../config/schemas/app.schema.json");
const TEMPLATE_SCHEMA: &str = include_str!("../../../config/schemas/template.schema.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<String>,
    pub label: String,
    pub kind: String,
    pub required: bool,
    #[serde(default)]
    pub multiline: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_items: Option<usize>,
    pub default: String,
    #[serde(default)]
    pub options: Vec<Choice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggestions: Option<Vec<String>>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Choice {
    pub value: String,
    pub label: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    #[serde(default = "initial_revision")]
    pub revision: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ui: Option<TemplateUi>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub presentation: Option<Presentation>,
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub minimum_duration_ms: f64,
    pub time_precision: usize,
    pub fields: Vec<Field>,
}

fn initial_revision() -> u32 {
    1
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TemplateUi {
    pub groups: Vec<TemplateGroup>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateGroup {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_heading: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<TemplateGroupLayout>,
    pub items: Vec<TemplateItem>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateGroupLayout {
    #[serde(default = "single_layout")]
    pub mode: String,
    #[serde(default = "default_columns")]
    pub max_columns: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_placement: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_align: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_align: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
}
fn single_layout() -> String {
    "single".into()
}
fn default_columns() -> u8 {
    2
}
fn left_alignment() -> String {
    "left".into()
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(untagged)]
pub enum LabelWidth { Automatic(String), Pixels(u16) }
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateItem {
    pub field: String,
    pub widget: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_width: Option<LabelWidth>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_placement: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_label: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_align: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Presentation {
    pub primary_field: String,
}
pub fn widgets(kind: &str) -> &[&str] {
    match kind {
        "text" => &["input", "textarea", "combobox"],
        "select" => &["select", "radio", "combobox"],
        "multiselect" => &["checkboxGroup", "multiSelect"],
        "boolean" => &["checkbox", "switch"],
        "tristate" => &["tristate", "radio"],
        _ => &[],
    }
}

/// Stored units stay seconds. Choose enough digits to round-trip source samples,
/// including an end clamped down to the last representable time inside the file.
pub fn saved_time_precision(config: &Value, sample_rate: u32) -> usize {
    if config["annotation"]["timePrecision"].as_str() == Some("samples") {
        ((2.0 * sample_rate.max(1) as f64).log10().ceil() as usize).max(3)
    } else {
        3
    }
}

fn validate(schema_text: &str, value: &Value) -> Result<()> {
    let schema: Value = serde_json::from_str(schema_text)?;
    let validator =
        jsonschema::validator_for(&schema).map_err(|e| AppError::new("Schema", e.to_string()))?;
    // Report paths, not raw user values: configuration may refer to private endpoints.
    let errors: Vec<_> = validator
        .iter_errors(value)
        .take(20)
        .map(|e| {
            let path = e.instance_path.to_string();
            let schema_path = e.schema_path.to_string();
            let rule = schema_path.rsplit('/').next().unwrap_or("schema");
            let location = match &e.kind {
                jsonschema::error::ValidationErrorKind::AdditionalProperties { unexpected } =>
                    unexpected.iter().take(10).map(|key| {
                        format!("{}/{}", path, key.replace('~', "~0").replace('/', "~1"))
                    }).collect::<Vec<_>>().join(", "),
                _ if path.is_empty() => "/".into(),
                _ => path,
            };
            format!("{location} ({rule})")
        })
        .collect();
    if !errors.is_empty() {
        return Err(AppError::new(
            "InvalidConfiguration",
            format!("配置不符合 schema：{}", errors.join(", ")),
        ));
    }
    Ok(())
}
pub fn validate_config(value: &Value) -> Result<()> {
    validate(APP_SCHEMA, value)?;
    crate::annotation_files::AnnotationFiles::from_config(value)?;
    if let Some(path) = value["annotationExport"]["directory"].as_str() {
        let path = std::path::Path::new(path);
        if !path.is_absolute() || path.components().any(|part| matches!(part, std::path::Component::ParentDir)) {
            return Err(AppError::new("InvalidConfiguration", "标注导出目录必须为不含上级跳转的绝对路径"));
        }
    }
    let display = &value["editor"]["display"];
    if display["minFrequency"].as_u64().unwrap_or(0)
        >= display["maxFrequency"].as_u64().unwrap_or(20000)
    {
        return Err(AppError::new(
            "InvalidConfiguration",
            "最低频率必须小于最高频率",
        ));
    }
    for collection in ["providers", "sources"] {
        let mut ids = HashSet::new();
        for item in value[collection].as_array().unwrap() {
            if !ids.insert(item["id"].as_str().unwrap()) {
                return Err(AppError::new("InvalidConfiguration", "扩展 ID 不能重复"));
            }
            if collection == "providers" {
                let url = url::Url::parse(item["baseUrl"].as_str().unwrap())
                    .map_err(|_| AppError::new("InvalidConfiguration", "Provider URL 无效"))?;
                if !["http", "https"].contains(&url.scheme())
                    || url.host_str().is_none()
                    || !url.username().is_empty()
                    || url.password().is_some()
                    || url.query().is_some()
                    || url.fragment().is_some()
                {
                    return Err(AppError::new(
                        "InvalidConfiguration",
                        "Provider URL 必须是无凭证/查询参数的 HTTP(S) 地址",
                    ));
                }
            }
            if let Some(origins) = item["allowedOrigins"].as_array() {
                for origin in origins {
                    let url = url::Url::parse(origin.as_str().unwrap()).map_err(|_| {
                        AppError::new("InvalidConfiguration", "任务来源 origin 无效")
                    })?;
                    if url.scheme() != "https"
                        || url.origin().ascii_serialization() != origin.as_str().unwrap()
                    {
                        return Err(AppError::new(
                            "InvalidConfiguration",
                            "任务来源需填写 HTTPS origin，不含路径",
                        ));
                    }
                }
            }
        }
    }
    let platform: Value = serde_json::from_str(SHORTCUT_DEFAULTS)?;
    let mut defaults = platform["bindings"].clone();
    defaults
        .as_object_mut()
        .unwrap()
        .extend(value["shortcuts"].as_object().unwrap().clone());
    if serde_json::to_vec(&value["quickAnnotations"])?.len() > 1024 * 1024 {
        return Err(AppError::new(
            "InvalidConfiguration",
            "快捷标注配置超过 1 MiB",
        ));
    }
    let mut ids = HashSet::new();
    let presets = value["quickAnnotations"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for preset in &presets {
        if !ids.insert(preset["id"].as_str().unwrap())
            || preset["name"].as_str().unwrap().trim().is_empty()
        {
            return Err(AppError::new(
                "InvalidConfiguration",
                "快捷标注 ID 不能重复，名称不能为空",
            ));
        }
        if preset["values"]
            .as_object()
            .unwrap()
            .keys()
            .any(|key| ["start_sec", "end_sec", "duration_sec"].contains(&key.as_str()))
        {
            return Err(AppError::new(
                "InvalidConfiguration",
                "快捷标注不能预设时间列",
            ));
        }
    }
    let mut bindings: Vec<String> = Vec::new();
    for binding in defaults
        .as_object()
        .unwrap()
        .values()
        .chain(presets.iter().map(|p| &p["binding"]))
    {
        let binding = binding.as_str().unwrap();
        if binding.is_empty() {
            continue;
        }
        let normalized = normalize_shortcut(binding)
            .ok_or_else(|| AppError::new("InvalidConfiguration", "无效快捷键"))?;
        if platform["reserved"].as_array().is_some_and(|reserved| {
            reserved.iter().any(|key| {
                normalize_shortcut(key.as_str().unwrap_or_default())
                    .is_some_and(|key| normalized.split(' ').any(|step| step == key))
            })
        }) {
            return Err(AppError::new(
                "InvalidConfiguration",
                "系统保留快捷键不可覆盖",
            ));
        }
        if bindings
            .iter()
            .any(|key| shortcut_conflict(key, &normalized))
        {
            return Err(AppError::new(
                "InvalidConfiguration",
                "快捷键不能重复或互为前缀",
            ));
        }
        bindings.push(normalized);
    }
    Ok(())
}
fn shortcut_conflict(a: &str, b: &str) -> bool {
    a == b || a.starts_with(&format!("{b} ")) || b.starts_with(&format!("{a} "))
}
fn normalize_shortcut(binding: &str) -> Option<String> {
    let steps: Vec<_> = binding.split(' ').collect();
    if steps.len() > 4 {
        return None;
    }
    steps
        .into_iter()
        .map(normalize_chord)
        .collect::<Option<Vec<_>>>()
        .map(|steps| steps.join(" "))
}
fn normalize_chord(binding: &str) -> Option<String> {
    let mut parts: Vec<_> = binding.split('+').collect();
    let key = parts.pop()?;
    let named = [
        "Space",
        "Enter",
        "Escape",
        "Tab",
        "Backspace",
        "Delete",
        "Insert",
        "Home",
        "End",
        "PageUp",
        "PageDown",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Comma",
        "Period",
        "Slash",
        "Backslash",
        "Semicolon",
        "Quote",
        "BracketLeft",
        "BracketRight",
        "Minus",
        "Equal",
        "Backquote",
    ];
    let valid = named.contains(&key)
        || key
            .strip_prefix("Key")
            .is_some_and(|k| k.len() == 1 && k.as_bytes()[0].is_ascii_uppercase())
        || key
            .strip_prefix("Digit")
            .is_some_and(|k| k.len() == 1 && k.as_bytes()[0].is_ascii_digit())
        || key
            .strip_prefix('F')
            .and_then(|k| k.parse::<u8>().ok())
            .is_some_and(|n| (1..=24).contains(&n) && key == format!("F{n}"));
    let modifiers = ["Control", "Alt", "Shift", "Meta"];
    if !valid
        || parts.iter().any(|p| !modifiers.contains(p))
        || parts.iter().collect::<HashSet<_>>().len() != parts.len()
    {
        return None;
    }
    let mut normalized: Vec<_> = modifiers
        .into_iter()
        .filter(|m| parts.contains(m))
        .collect();
    normalized.push(key);
    Some(normalized.join("+"))
}

pub fn parse_template(value: &Value) -> Result<Template> {
    if serde_json::to_vec(value)?.len() > 512 * 1024 {
        return Err(AppError::new("InvalidTemplate", "模板超过 512 KiB"));
    }
    validate(TEMPLATE_SCHEMA, value)?;
    let mut template: Template = serde_json::from_value(value.clone())?;
    let mut keys: HashSet<&str> = ["start_sec", "end_sec", "duration_sec"]
        .into_iter()
        .collect();
    let mut identities = HashSet::new();
    for field in &mut template.fields {
        if !identities.insert(field.identity.as_deref().unwrap_or(&field.key).to_owned()) {
            return Err(AppError::new("InvalidTemplate", "字段身份重复，请明确重命名来源"));
        }
        // Retire only the placeholder shipped in older environment templates.
        // Do not fill historical row values or change this field's required/default flags.
        if field.identity.as_deref().unwrap_or(&field.key) == "acoustic_environment" && field.kind == "select" {
            field
                .options
                .retain(|o| !(o.value.is_empty() && o.label == "未标注"));
        }
        if !keys.insert(&field.key) {
            return Err(AppError::new(
                "InvalidTemplate",
                format!("字段 {} 重复或使用保留名称", field.key),
            ));
        }
        if ["select", "multiselect"].contains(&field.kind.as_str()) && field.options.is_empty() {
            return Err(AppError::new(
                "InvalidTemplate",
                format!("{}：请添加选项", field.label),
            ));
        }
        let options: HashSet<_> = field.options.iter().map(|o| &o.value).collect();
        if options.len() != field.options.len() {
            return Err(AppError::new(
                "InvalidTemplate",
                format!("{}：选项值重复", field.label),
            ));
        }
        // Empty defaults are valid drafts, even for required fields; saving a row still validates them.
        let mut default_field = field.clone();
        default_field.required = false;
        default_field.min_items = None;
        validate_field(&default_field, &field.default)?;
    }
    let legacy_layout = template.schema_version < 3 || template.ui.is_none();
    if let Some(ui) = &template.ui {
        let mut used = HashSet::new();
        let mut ids = HashSet::new();
        for group in &ui.groups {
            if !ids.insert(&group.id) {
                return Err(AppError::new("InvalidTemplate", "分组 ID 重复"));
            }
            for item in &group.items {
                let field = template
                    .fields
                    .iter()
                    .find(|f| f.key == item.field)
                    .ok_or_else(|| {
                        AppError::new(
                            "InvalidTemplate",
                            format!("分组引用不存在的字段 {}", item.field),
                        )
                    })?;
                if !used.insert(&item.field)
                    || !widgets(&field.kind).contains(&item.widget.as_str())
                {
                    return Err(AppError::new(
                        "InvalidTemplate",
                        format!("{}：字段重复或控件不兼容", field.label),
                    ));
                }
            }
        }
        if used.len() != template.fields.len() {
            return Err(AppError::new(
                "InvalidTemplate",
                "所有字段都需要归入一个分组",
            ));
        }
    } else {
        template.ui = Some(TemplateUi {
            groups: [
                ("content", "标注内容"),
                ("audio", "声音特征"),
                ("notes", "补充说明"),
            ]
            .into_iter()
            .map(|(id, label)| TemplateGroup {
                id: id.into(),
                label: label.into(),
                show_heading: None,
                layout: None,
                items: template
                    .fields
                    .iter()
                    .filter(|f| {
                        let group = if ["boolean", "tristate"].contains(&f.kind.as_str()) {
                            "audio"
                        } else if f.kind == "text" && f.multiline {
                            "notes"
                        } else {
                            "content"
                        };
                        group == id
                    })
                    .map(|f| TemplateItem {
                        label_width: None,
                        label_placement: None,
                        content_align: None,
                        span: None,
                        show_label: None,
                        field: f.key.clone(),
                        widget: if f.kind == "text" && f.multiline {
                            "combobox"
                        } else if f.kind == "select" {
                            "radio"
                        } else {
                            widgets(&f.kind)[0]
                        }
                        .into(),
                        width: if id == "audio" {
                            Some("half".into())
                        } else {
                            None
                        },
                    })
                    .collect(),
            })
            .filter(|g| !g.items.is_empty())
            .collect(),
        });
    }
    if let Some(p) = &template.presentation {
        if !p.primary_field.is_empty()
            && !template
                .fields
                .iter()
                .any(|f| f.key == p.primary_field && ["text", "select"].contains(&f.kind.as_str()))
        {
            return Err(AppError::new(
                "InvalidTemplate",
                "标签主显示字段必须是文本或单选字段",
            ));
        }
    } else {
        template.presentation = Some(Presentation {
            primary_field: template
                .fields
                .iter()
                .find(|f| ["text", "select"].contains(&f.kind.as_str()))
                .map(|f| f.key.clone())
                .unwrap_or_default(),
        });
    }
    let legacy = legacy_layout;
    for group in &mut template.ui.as_mut().unwrap().groups {
        let paired = group
            .items
            .iter()
            .any(|i| i.width.as_deref() == Some("half"));
        let layout = group.layout.get_or_insert_with(|| TemplateGroupLayout {
            mode: if paired { "grid" } else { "single" }.into(),
            max_columns: 2,
            label_placement: None,
            label_align: None,
            control_align: None,
            align: None,
        });
        if layout.mode == "auto" {
            layout.mode = "grid".into();
        }
        layout.align.get_or_insert_with(left_alignment);
        let placement = layout.label_placement.take();
        let alignment = layout.control_align.take().unwrap_or_else(left_alignment);
        layout.label_align = None;
        for item in &mut group.items {
            let old_width = item.width.take();
            item.span.get_or_insert_with(|| {
                if legacy || old_width.is_some() {
                    if old_width.as_deref() == Some("half") {
                        "auto"
                    } else {
                        "full"
                    }
                } else {
                    "auto"
                }
                .into()
            });
            if item.label_placement.as_deref() == Some("hidden") {
                item.show_label = Some(false);
            } else {
                item.show_label.get_or_insert(true);
            }
            if item.label_placement.as_deref() == Some("hidden") {
                item.label_placement = None;
            }
            item.label_placement
                .get_or_insert_with(|| placement.clone().unwrap_or_else(|| {
                    if item.widget == "textarea" { "top".into() } else { left_alignment() }
                }));
            item.content_align.get_or_insert_with(|| alignment.clone());
        }
    }
    template.schema_version = if template.schema_version==5 || template.fields.iter().any(|f|f.identity.is_some()){5}else{4};
    Ok(template)
}
pub fn validate_field(field: &Field, value: &str) -> Result<()> {
    let valid = match field.kind.as_str() {
        "boolean" => ["yes", "no"].contains(&value),
        "tristate" => ["", "yes", "no"].contains(&value),
        "select" => {
            value.is_empty() && !field.required || field.options.iter().any(|o| o.value == value)
        }
        "multiselect" => {
            let values = if value.is_empty() {
                Ok(vec![])
            } else {
                serde_json::from_str::<Vec<String>>(value)
            };
            values.is_ok_and(|v| {
                v.len()
                    >= field
                        .min_items
                        .unwrap_or(0)
                        .max(usize::from(field.required))
                    && v.iter().collect::<HashSet<_>>().len() == v.len()
                    && v.iter()
                        .all(|s| field.options.iter().any(|o| o.value == *s))
            })
        }
        "text" => true,
        _ => false,
    };
    if !valid || (field.required && value.trim().is_empty()) {
        return Err(AppError::new(
            "InvalidField",
            format!("请检查字段：{}", field.label),
        ));
    }
    Ok(())
}
pub fn atomic_json(path: &Path, value: &Value) -> Result<()> {
    let mut data = serde_json::to_vec_pretty(value)?;
    data.push(b'\n');
    atomic_write(path, &data)
}
/// Persist a complete bounded payload, preserving the destination on write failure.
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::new("Io", "无配置目录"))?;
    std::fs::create_dir_all(parent)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    temp.write_all(data)?;
    temp.as_file().sync_all()?;
    temp.persist(path).map_err(|e| AppError::from(e.error))?;
    Ok(())
}
/// Load current preferences while dropping retired icon customization fields.
/// The source file is preserved until the user next saves valid settings.
pub fn load_config(path: &Path) -> Result<Value> {
    normalize_loaded_config(load_or_create(path, DEFAULT_CONFIG)?)
}
/// Share normalization and validation with snapshot-based write checks.
pub(crate) fn normalize_loaded_config(mut value: Value) -> Result<Value> {
    if let Some(appearance) = value.get_mut("appearance").and_then(Value::as_object_mut) {
        for key in ["iconSize", "iconStroke", "iconColor", "customIcons"] {
            appearance.remove(key);
        }
    }
    if let Some(shortcuts) = value.get_mut("shortcuts").and_then(Value::as_object_mut) {
        shortcuts.remove("export");
    }
    // Preserve explicit user bindings and quick-annotation sequences when adding defaults.
    // Only implicit defaults are disabled; intentional conflicts still fail validation.
    let platform: Value = serde_json::from_str(SHORTCUT_DEFAULTS)?;
    for action in ["delete", "focusView", "selectTool", "analysisTools", "gainSettings", "auditionSettings", "centerPlayhead", "snapReferences", "toggleAllChannels"] {
        if action == "delete" && platform["bindings"][action] != "Backspace" { continue; }
        if value["shortcuts"].get(action).is_some() { continue; }
        let binding = normalize_shortcut(platform["bindings"][action].as_str().unwrap()).unwrap();
        let conflict = value["shortcuts"].as_object().into_iter().flat_map(|map| map.values())
            .chain(value["quickAnnotations"].as_array().into_iter().flatten().map(|preset| &preset["binding"]))
            .filter_map(|v| v.as_str().and_then(normalize_shortcut))
            .any(|v| !v.is_empty() && shortcut_conflict(&binding, &v));
        if conflict {
            if let Some(shortcuts) = value.get_mut("shortcuts").and_then(Value::as_object_mut) {
                // An older Mac configuration could already use Backspace elsewhere.
                let fallback = if action == "delete" { "Delete" } else { "" };
                shortcuts.insert(action.into(), Value::String(fallback.into()));
            }
        }
    }
    validate_config(&value)?;
    Ok(value)
}
pub fn load_or_create(path: &Path, default: &str) -> Result<Value> {
    if path.exists() {
        return Ok(serde_json::from_slice(&std::fs::read(path)?)?);
    }
    let value: Value = serde_json::from_str(default)?;
    atomic_json(path, &value)?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn io_limits_follow_hardware_and_migrate_older_preferences() {
        for (cores, maximum, catalog, checks) in [(1,1,1,1), (2,1,1,1), (8,7,4,2), (32,31,16,8), (64,63,32,16)] {
            let policy = IoCapabilities::for_processors(cores);
            assert_eq!(policy.max_concurrency, maximum);
            let mut config: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
            let resolved = policy.resolve(&config).unwrap();
            assert_eq!(resolved.catalog_concurrency, catalog);
            assert_eq!(resolved.check_concurrency, checks);
            config["performance"] = serde_json::json!({"catalogConcurrency": maximum + 1});
            assert!(policy.validate(&config).is_err());
            assert_eq!(policy.resolve(&config).unwrap().catalog_concurrency, maximum);
            config["performance"] = serde_json::json!({"catalogConcurrency": maximum});
            policy.validate(&config).unwrap();
            validate_config(&config).unwrap();
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("settings.json");
            atomic_json(&path, &config).unwrap();
            let restored: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            assert_eq!(policy.resolve(&restored).unwrap(), policy.resolve(&config).unwrap());
            for bad in [serde_json::json!(0), serde_json::json!(1.5)] {
                config["performance"] = serde_json::json!({"checkConcurrency":bad});
                assert!(policy.validate(&config).is_err());
                assert!(validate_config(&config).is_err());
            }
        }
    }
    #[test]
    fn multiline_label_defaults_preserve_explicit_layout() {
        let mut value = serde_json::to_value(parse_template(&serde_json::from_str(DEFAULT_TEMPLATE).unwrap()).unwrap()).unwrap();
        value["ui"]["groups"][0]["items"][0]["widget"] = serde_json::json!("textarea");
        value["ui"]["groups"][0]["items"][0].as_object_mut().unwrap().remove("labelPlacement");
        assert_eq!(parse_template(&value).unwrap().ui.unwrap().groups[0].items[0].label_placement.as_deref(), Some("top"));
        value["ui"]["groups"][0]["items"][0]["labelPlacement"] = serde_json::json!("left");
        assert_eq!(parse_template(&value).unwrap().ui.unwrap().groups[0].items[0].label_placement.as_deref(), Some("left"));
    }
    #[test]
    fn label_width_roundtrips_and_invalid_widths_fail_before_persistence() {
        let mut value = serde_json::to_value(parse_template(&serde_json::from_str(DEFAULT_TEMPLATE).unwrap()).unwrap()).unwrap();
        value["ui"]["groups"][0]["items"][0]["labelWidth"] = serde_json::json!("auto");
        value["ui"]["groups"][0]["items"][1]["labelWidth"] = serde_json::json!(160);
        let parsed = parse_template(&value).unwrap();
        let serialized = serde_json::to_value(parsed).unwrap();
        assert_eq!(serialized["ui"]["groups"][0]["items"][0]["labelWidth"], "auto");
        assert_eq!(serialized["ui"]["groups"][0]["items"][1]["labelWidth"], 160);
        for width in [serde_json::json!(0), serde_json::json!(321), serde_json::json!(100.5), serde_json::json!("wide")] {
            value["ui"]["groups"][0]["items"][0]["labelWidth"] = width;
            assert!(parse_template(&value).is_err());
        }
    }
    #[test]
    fn compatible_performance_preferences_load_without_rewriting_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        for performance in [serde_json::json!({}), serde_json::json!({
            "catalogConcurrency": 8, "checkConcurrency": 4, "repairPreflightConcurrency": 2
        })] {
            let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
            value["performance"] = performance;
            atomic_json(&path, &value).unwrap();
            let before = std::fs::read(&path).unwrap();
            assert_eq!(load_config(&path).unwrap(), value);
            assert_eq!(normalize_loaded_config(value.clone()).unwrap(), value);
            assert_eq!(std::fs::read(&path).unwrap(), before);
        }
    }

    #[test]
    fn root_schema_errors_name_the_field_without_echoing_private_values() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["unexpected"] = "PRIVATE_VALUE_MUST_NOT_APPEAR".into();
        let error = validate_config(&value).unwrap_err();
        assert!(error.message.contains("/unexpected"), "{}", error.message);
        assert!(error.message.contains("additionalProperties"));
        assert!(!error.message.contains("PRIVATE_VALUE_MUST_NOT_APPEAR"));
        value.as_object_mut().unwrap().remove("unexpected");
        value["workspace"]["leftWidth"] = "PRIVATE_VALUE_MUST_NOT_APPEAR".into();
        let error = validate_config(&value).unwrap_err();
        assert!(error.message.contains("/workspace/leftWidth"));
        assert!(!error.message.contains("PRIVATE_VALUE_MUST_NOT_APPEAR"));
    }

    #[test]
    fn invalid_nested_settings_report_the_field_and_preserve_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["annotationExport"]["unexpected"] = "PRIVATE_VALUE_MUST_NOT_APPEAR".into();
        atomic_json(&path, &value).unwrap();
        let original = std::fs::read(&path).unwrap();
        let error = load_config(&path).unwrap_err();
        assert_eq!(error.code, "InvalidConfiguration");
        assert!(error.message.contains("/annotationExport/unexpected (additionalProperties)"));
        assert!(!error.message.contains("PRIVATE_VALUE_MUST_NOT_APPEAR"));
        assert_eq!(std::fs::read(&path).unwrap(), original);
        value["annotationExport"].as_object_mut().unwrap().remove("unexpected");
        atomic_json(&path, &value).unwrap();
        assert_eq!(load_config(&path).unwrap(), value);
    }

    #[test]
    fn viewport_preferences_round_trip_and_legacy_shortcuts_remain_valid() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.json");
        let mut value = load_config(&path).unwrap();
        value["editor"]["viewport"] = serde_json::json!({"wheelZoom":"pinch", "analysisDelayMs":40, "selectionPadding":0.75, "playheadFocus":"center"});
        validate_config(&value).unwrap();
        atomic_json(&path, &value).unwrap();
        assert_eq!(load_config(&path).unwrap(), value);
        for invalid in [serde_json::json!(-1), serde_json::json!(3601), serde_json::json!("1"), Value::Null] {
            value["editor"]["viewport"]["selectionPadding"] = invalid;
            assert!(validate_config(&value).is_err());
        }
        value["editor"].as_object_mut().unwrap().remove("viewport");
        value["shortcuts"]["selectTool"] = "KeyV".into();
        atomic_json(&path, &value).unwrap();
        let original = std::fs::read(&path).unwrap();
        let loaded = load_config(&path).unwrap();
        assert_eq!(loaded["shortcuts"]["selectTool"], "KeyV");
        assert_eq!(loaded["shortcuts"]["focusView"], "");
        assert_eq!(normalize_loaded_config(loaded.clone()).unwrap(), loaded);
        assert_eq!(std::fs::read(&path).unwrap(), original);
        value["shortcuts"] = serde_json::json!({"play":"Shift+KeyV KeyA"});
        let loaded = normalize_loaded_config(value.clone()).unwrap();
        assert_eq!(loaded["shortcuts"]["selectTool"], "");
        assert_eq!(loaded["shortcuts"]["play"], "Shift+KeyV KeyA");
        value["shortcuts"] = serde_json::json!({"selectTool":""});
        value["quickAnnotations"] = serde_json::json!([{"id":"legacy", "name":"Legacy preset", "templateId":"wake-word", "binding":"KeyV KeyA", "values":{}}]);
        let loaded = normalize_loaded_config(value.clone()).unwrap();
        assert_eq!(loaded["shortcuts"]["focusView"], "");
        assert_eq!(loaded["quickAnnotations"], value["quickAnnotations"]);
        value["quickAnnotations"] = serde_json::json!([]);
        value["shortcuts"] = serde_json::json!({"selectTool":"", "focusView":"KeyV", "play":"KeyV"});
        assert!(normalize_loaded_config(value).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_delete_preserves_custom_backspace_bindings() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["shortcuts"]["stop"] = "Backspace KeyA".into();
        let loaded = normalize_loaded_config(value.clone()).unwrap();
        assert_eq!(loaded["shortcuts"]["stop"], "Backspace KeyA");
        assert_eq!(loaded["shortcuts"]["delete"], "Delete");
        value["shortcuts"]["delete"] = "".into();
        assert_eq!(normalize_loaded_config(value).unwrap()["shortcuts"]["delete"], "");
    }

    #[test]
    fn annotation_open_preferences_and_new_tool_shortcuts_accept_legacy_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.json");
        let mut value = load_config(&path).unwrap();
        assert_eq!(value["annotation"]["autoSelectAnnotation"], false);
        assert_eq!(value["annotation"]["autoSelectOrdinal"], 1);
        let annotation = value["annotation"].as_object_mut().unwrap();
        annotation.remove("autoSelectAnnotation");
        annotation.remove("autoSelectOrdinal");
        validate_config(&value).unwrap();
        value["annotation"]["autoSelectAnnotation"] = true.into();
        value["annotation"]["autoSelectOrdinal"] = 3.into();
        value["shortcuts"]["play"] = "Shift+KeyR".into();
        value["shortcuts"]["stop"] = "Shift+KeyG KeyA".into();
        atomic_json(&path, &value).unwrap();
        let loaded = load_config(&path).unwrap();
        assert_eq!(loaded["annotation"], value["annotation"]);
        assert_eq!(loaded["shortcuts"]["analysisTools"], "");
        assert_eq!(loaded["shortcuts"]["gainSettings"], "");
        for invalid in [0, 100001] {
            let mut invalid_config = loaded.clone();
            invalid_config["annotation"]["autoSelectOrdinal"] = invalid.into();
            assert!(validate_config(&invalid_config).is_err());
        }
    }

    #[test]
    fn repeat_click_deselection_is_optional_and_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.json");
        let mut config = load_config(&path).unwrap();
        assert_eq!(config["annotation"]["deselectOnRepeatClick"], false);
        config["annotation"].as_object_mut().unwrap().remove("deselectOnRepeatClick");
        validate_config(&config).unwrap();
        for enabled in [true, false] {
            config["annotation"]["deselectOnRepeatClick"] = enabled.into();
            validate_config(&config).unwrap();
            atomic_json(&path, &config).unwrap();
            assert_eq!(load_config(&path).unwrap()["annotation"]["deselectOnRepeatClick"], enabled);
        }
    }

    #[test]
    fn multichannel_annotation_and_dividers_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.json");
        let mut value = load_config(&path).unwrap();
        assert_eq!(value["annotation"]["selectionChannel"], 1);
        value["annotation"]["selectionChannel"] = 32.into();
        value["editor"] = serde_json::json!({"display": {
            "channelDividerColor": "#123456", "viewDividerColor": null,
            "channelDividerWidth": 6, "viewDividerWidth": 2
        }});
        validate_config(&value).unwrap();
        atomic_json(&path, &value).unwrap();
        assert_eq!(load_config(&path).unwrap(), value);
        for channel in [0, 33] {
            value["annotation"]["selectionChannel"] = channel.into();
            assert!(validate_config(&value).is_err());
        }
        value["annotation"].as_object_mut().unwrap().remove("selectionChannel");
        validate_config(&value).unwrap();
        atomic_json(&path, &value).unwrap();
        for width in [0, 7] {
            value["editor"]["display"]["viewDividerWidth"] = width.into();
            assert!(validate_config(&value).is_err());
        }
    }

    #[test]
    fn marker_preferences_accept_legacy_settings_and_persist_custom_styles() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["editor"] = serde_json::json!({"showOffscreenAnnotations": true});
        validate_config(&value).unwrap();
        value["editor"]["annotationCountFormat"] = "detailed".into();
        value["editor"]["markerStyle"] = serde_json::json!({"opacity": 0, "radius": 14, "maxWidth": 160});
        validate_config(&value).unwrap();
        atomic_json(&path, &value).unwrap();
        assert_eq!(load_or_create(&path, DEFAULT_CONFIG).unwrap(), value);
        for (field, invalid) in [("opacity", 101), ("radius", -1), ("maxWidth", 281)] {
            let mut invalid_config = value.clone();
            invalid_config["editor"]["markerStyle"][field] = invalid.into();
            assert!(validate_config(&invalid_config).is_err());
        }
    }

    #[test]
    fn playback_and_time_preferences_round_trip_and_validate() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        validate_config(&value).unwrap();
        value["editor"] = serde_json::json!({"time": {"format": "clock", "precision": "6", "tickStep": 0.1}});
        value["playback"] = serde_json::json!({"pauseOnSelectionChange": false, "pauseOnAnnotationDialog": true});
        validate_config(&value).unwrap();
        atomic_json(&path, &value).unwrap();
        assert_eq!(load_or_create(&path, DEFAULT_CONFIG).unwrap(), value);
        value["editor"]["time"]["tickStep"] = serde_json::json!(-1);
        assert!(validate_config(&value).is_err());
        value["editor"]["time"]["tickStep"] = serde_json::json!(0.1);
        value["playback"]["pauseOnSelectionChange"] = serde_json::json!("false");
        assert!(validate_config(&value).is_err());
    }

    #[test]
    fn ruler_selection_round_trips_and_legacy_configs_remain_valid() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        assert_eq!(value["editor"]["rulerSelection"], true);
        value["editor"].as_object_mut().unwrap().remove("rulerSelection");
        validate_config(&value).unwrap();
        for enabled in [false, true] {
            value["editor"]["rulerSelection"] = serde_json::json!(enabled);
            validate_config(&value).unwrap();
            atomic_json(&path, &value).unwrap();
            assert_eq!(load_or_create(&path, DEFAULT_CONFIG).unwrap(), value);
        }
        value["editor"]["rulerSelection"] = serde_json::json!("false");
        assert!(validate_config(&value).is_err());
    }

    #[test]
    fn spectral_settings_validate_bounds_and_keep_legacy_configs() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        validate_config(&value).unwrap();
        value["editor"] = serde_json::json!({"display": {
            "frequencyScale": "mel", "palette": "roseus", "spectrumGain": 20,
            "frequencyGain": 0, "minFrequency": 0, "maxFrequency": 20000, "zeroPadding": 2
        }});
        validate_config(&value).unwrap();
        value["editor"]["display"]["minFrequency"] = serde_json::json!(20000);
        assert!(validate_config(&value).is_err());
        value["editor"]["display"]["minFrequency"] = serde_json::json!(100);
        value["editor"]["display"]["zeroPadding"] = serde_json::json!(3);
        assert!(validate_config(&value).is_err());
    }

    #[test]
    fn system_theme_and_independent_profiles_validate() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["workspace"]["theme"] = serde_json::json!("system");
        value["appearance"] = serde_json::json!({"themes": {
            "light": {"fontSize": 16, "accentColor": null},
            "dark": {"fontSize": 12, "accentColor": "#123456"}
        }});
        validate_config(&value).unwrap();
        value["appearance"]["themes"]["dark"]["fontSize"] = serde_json::json!(200);
        assert!(validate_config(&value).is_err());
    }

    #[test]
    fn statistics_limit_preserves_old_configs_and_rejects_invalid_budgets() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        assert_eq!(value["statistics"]["maxFiles"], 50_000);
        assert_eq!(value["statistics"]["maxGroupFields"], 4);
        for limit in [
            serde_json::json!(0),
            serde_json::json!(13),
            serde_json::json!(1.5),
        ] {
            value["statistics"]["maxGroupFields"] = limit;
            assert!(validate_config(&value).is_err());
        }
        value["statistics"]["maxGroupFields"] = serde_json::json!(12);
        validate_config(&value).unwrap();
        value.as_object_mut().unwrap().remove("statistics");
        validate_config(&value).unwrap();
        for limit in [
            serde_json::json!(0),
            serde_json::json!(500_001),
            serde_json::json!(1.5),
        ] {
            value["statistics"] = serde_json::json!({"maxFiles": limit});
            assert!(validate_config(&value).is_err());
        }
        value["statistics"] = serde_json::json!({"maxFiles": 60_000});
        validate_config(&value).unwrap();
    }
    #[test]
    fn annotation_check_limit_survives_save_reload_and_accepts_legacy_configs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut value = load_config(&path).unwrap();
        assert_eq!(value["annotationChecks"]["maxIssues"], 1000);
        value["annotationChecks"]["maxIssues"] = serde_json::json!(2000);
        validate_config(&value).unwrap();
        atomic_json(&path, &value).unwrap();
        assert_eq!(load_config(&path).unwrap()["annotationChecks"]["maxIssues"], 2000);
        value.as_object_mut().unwrap().remove("annotationChecks");
        validate_config(&value).unwrap();
        for limit in [serde_json::json!(0), serde_json::json!(50001), serde_json::json!(1.5)] {
            value["annotationChecks"] = serde_json::json!({"maxIssues": limit});
            assert!(validate_config(&value).is_err());
        }
    }
    #[test]
    fn retired_icon_preferences_do_not_discard_fonts_or_overwrite_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["appearance"] = serde_json::json!({"fontFamily":"Menlo","fontSize":14,"accentColor":"#338855","iconSize":20,"iconStroke":3,"iconColor":"#ffffff","customIcons":{"play":"retired"}});
        atomic_json(&path, &value).unwrap();
        let original = std::fs::read(&path).unwrap();
        let current = load_config(&path).unwrap();
        assert_eq!(
            current["appearance"],
            serde_json::json!({"fontFamily":"Menlo","fontSize":14,"accentColor":"#338855"})
        );
        assert_eq!(std::fs::read(&path).unwrap(), original);
        validate_config(&current).unwrap();
        assert!(validate_config(&value).is_err());
    }
    #[test]
    fn sequence_bindings_reject_prefixes_and_preserve_legacy_single_keys() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["shortcuts"]["play"] = "KeyG KeyA".into();
        value["shortcuts"]["stop"] = "KeyG KeyB".into();
        validate_config(&value).unwrap();
        value["shortcuts"]["stop"] = "KeyG".into();
        assert!(validate_config(&value).is_err());
        value["shortcuts"]["stop"] = "KeyA KeyB KeyC KeyD KeyE".into();
        assert!(validate_config(&value).is_err());
    }
    #[test]
    fn shortcut_overrides_validate_against_platform_defaults() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["shortcuts"]["play"] = "KeyB".into();
        assert!(validate_config(&value).is_err());
        value["shortcuts"]["play"] = "".into();
        validate_config(&value).unwrap();
        value["shortcuts"]["play"] = "Meta+Control+KeyP".into();
        value["shortcuts"]["annotate"] = "Control+Meta+KeyP".into();
        assert!(validate_config(&value).is_err());
        value["shortcuts"]["annotate"] = "not-a-key".into();
        assert!(validate_config(&value).is_err());
    }
    #[test]
    fn validates_defaults_and_rejects_unknown_keys_and_duplicate_fields() {
        let mut config: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        validate_config(&config).unwrap();
        config["apiKey"] = "secret".into();
        assert!(validate_config(&config).is_err());
        let mut template: Value = serde_json::from_str(DEFAULT_TEMPLATE).unwrap();
        parse_template(&template).unwrap();
        template["fields"][1]["key"] = "wake_word".into();
        assert!(parse_template(&template).is_err());
    }
    #[test]
    fn legacy_environment_placeholder_is_retired_without_rewriting_source_or_empty_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("template.json");
        let mut source: Value = serde_json::from_str(DEFAULT_TEMPLATE).unwrap();
        source["schemaVersion"] = 1.into();
        source.as_object_mut().unwrap().remove("ui");
        let field = source["fields"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|f| f["key"] == "acoustic_environment")
            .unwrap();
        field["required"] = false.into();
        field["options"]
            .as_array_mut()
            .unwrap()
            .insert(0, serde_json::json!({"value":"", "label":"未标注"}));
        atomic_json(&path, &source).unwrap();
        let before = std::fs::read(&path).unwrap();
        let template = parse_template(&load_or_create(&path, DEFAULT_TEMPLATE).unwrap()).unwrap();
        let environment = template
            .fields
            .iter()
            .find(|f| f.key == "acoustic_environment")
            .unwrap();
        assert_eq!(
            environment
                .options
                .iter()
                .map(|o| o.value.as_str())
                .collect::<Vec<_>>(),
            ["quiet", "noisy", "reverberant"]
        );
        assert!(!environment.required);
        assert_eq!(environment.default, "quiet");
        validate_field(environment, "").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), before);
        // Saved v2 snapshots and copies go through the same compatibility path.
        source["schemaVersion"] = 2.into();
        source["id"] = "copied-template".into();
        assert_eq!(parse_template(&source).unwrap().fields[2].options.len(), 3);
    }
    #[test]
    fn form_layout_v4_round_trip_and_version_guards() {
        let raw: Value = serde_json::from_str(DEFAULT_TEMPLATE).unwrap();
        let original = raw.clone();
        let normalized = parse_template(&raw).unwrap();
        assert_eq!(normalized.schema_version, 4);
        assert_eq!(raw, original);
        let mut value = serde_json::to_value(&normalized).unwrap();
        value["ui"]["groups"][0]["layout"] = serde_json::json!({
            "mode":"grid", "maxColumns":3, "align":"center"
        });
        value["ui"]["groups"][0]["items"][0]["showLabel"] = false.into();
        value["ui"]["groups"][0]["items"][0]["span"] = "auto".into();
        let parsed = parse_template(&value).unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value);
        assert_eq!(
            serde_json::to_value(&parsed.fields).unwrap(),
            serde_json::to_value(&normalized.fields).unwrap()
        );
        let mut invalid = value.clone();
        invalid["schemaVersion"] = 2.into();
        assert!(parse_template(&invalid).is_err());
        invalid = value.clone();
        invalid["ui"]["groups"][0]["layout"]["maxColumns"] = 4.into();
        assert!(parse_template(&invalid).is_err());
        invalid = value;
        invalid["ui"]["groups"][0]["layout"]["labelAlign"] = "justify".into();
        assert!(parse_template(&invalid).is_err());
    }
    #[test]
    fn v3_form_layout_migrates_without_mutating_source() {
        let mut raw: Value = serde_json::from_str(DEFAULT_TEMPLATE).unwrap();
        raw["schemaVersion"] = 3.into();
        raw["ui"]["groups"][0]["layout"] = serde_json::json!({"mode":"auto", "labelPlacement":"top", "controlAlign":"center", "labelAlign":"right"});
        raw["ui"]["groups"][0]["items"][0]["labelPlacement"] = "left".into();
        raw["ui"]["groups"][0]["items"][1]["labelPlacement"] = "hidden".into();
        let before = raw.clone();
        let parsed = parse_template(&raw).unwrap();
        let mut migrated = serde_json::to_value(parsed).unwrap();
        assert_eq!(raw, before);
        assert_eq!(
            migrated["ui"]["groups"][0]["layout"],
            serde_json::json!({"mode":"grid","maxColumns":2,"align":"left"})
        );
        let items = migrated["ui"]["groups"][0]["items"].clone();
        assert_eq!(items[0]["labelPlacement"], "left");
        assert_eq!(items[1]["labelPlacement"], "top");
        assert_eq!(items[1]["showLabel"], false);
        assert_eq!(items[2]["contentAlign"], "center");
        for mode in ["single", "flow", "grid"] {
            migrated["ui"]["groups"][0]["layout"]["mode"] = mode.into();
            let again = serde_json::to_value(parse_template(&migrated).unwrap()).unwrap();
            assert_eq!(again["ui"]["groups"][0]["items"], items);
            assert_eq!(again, migrated);
        }
        migrated["schemaVersion"] = 3.into();
        assert!(parse_template(&migrated).is_err());
    }
    #[test]
    fn legacy_template_layout_and_optional_headings_preserve_field_data() {
        let mut value: Value = serde_json::from_str(DEFAULT_TEMPLATE).unwrap();
        value["ui"]["groups"][0]["showHeading"] = true.into();
        let configured = parse_template(&value).unwrap();
        assert_eq!(
            configured.ui.as_ref().unwrap().groups[0].show_heading,
            Some(true)
        );
        let round_trip = serde_json::to_value(&configured).unwrap();
        assert_eq!(round_trip["ui"]["groups"][0]["showHeading"], true);
        value["ui"]["groups"][0]["showHeading"] = "yes".into();
        assert!(parse_template(&value).is_err());
        value.as_object_mut().unwrap().remove("ui");
        value["schemaVersion"] = 1.into();
        let upgraded = parse_template(&value).unwrap();
        let groups = &upgraded.ui.as_ref().unwrap().groups;
        assert_eq!(
            groups.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(),
            ["content", "audio", "notes"]
        );
        assert_eq!(groups[0].items[1].widget, "radio");
        assert!(groups[1]
            .items
            .iter()
            .all(|i| i.span.as_deref() == Some("auto")));
        assert_eq!(
            serde_json::to_value(&upgraded.fields).unwrap(),
            serde_json::to_value(&configured.fields).unwrap()
        );
    }
}

#[cfg(test)]
mod save_precision_tests {
    use super::*;
    #[test]
    fn saves_milliseconds_by_default_and_uses_source_resolution_when_requested() {
        let defaults: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        assert_eq!(saved_time_precision(&defaults, 48000), 3);
        assert_eq!(saved_time_precision(&serde_json::json!({}), 48000), 3);
        let mut config = defaults;
        config["annotation"]["timePrecision"] = "samples".into();
        validate_config(&config).unwrap();
        for (rate, digits) in [
            (8000, 5),
            (16000, 5),
            (44100, 5),
            (48000, 5),
            (96000, 6),
            (192000, 6),
        ] {
            assert_eq!(saved_time_precision(&config, rate), digits);
        }
        config["annotation"]["timePrecision"] = "nanoseconds".into();
        assert!(validate_config(&config).is_err());
    }
}

#[cfg(test)]
mod quick_annotation_tests {
    use super::*;
    #[test]
    fn quick_save_mode_roundtrips_and_accepts_legacy_omission() {
        let mut config: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        assert_eq!(config["annotation"]["quickSaveMode"], "direct");
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        for mode in ["direct", "confirm"] {
            config["annotation"]["quickSaveMode"] = mode.into();
            validate_config(&config).unwrap();
            atomic_json(&path, &config).unwrap();
            assert_eq!(load_config(&path).unwrap()["annotation"]["quickSaveMode"], mode);
        }
        config["annotation"].as_object_mut().unwrap().remove("quickSaveMode");
        validate_config(&config).unwrap();
        for invalid in [serde_json::json!("auto"), serde_json::json!(false), Value::Null] {
            config["annotation"]["quickSaveMode"] = invalid;
            assert!(validate_config(&config).is_err());
        }
    }
    #[test]
    fn validates_quick_annotation_config_and_conflicts_before_writing() {
        let mut config: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        config["quickAnnotations"] = serde_json::json!([{
            "id": "quick-1", "name": "常用内容", "templateId": "wake-word",
            "binding": "Alt+Digit9", "values": {"wake_word": "你好机器人"}
        }]);
        validate_config(&config).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        atomic_json(&path, &config).unwrap();
        assert_eq!(
            load_config(&path).unwrap()["quickAnnotations"],
            config["quickAnnotations"]
        );
        let original = config.clone();
        for binding in ["KeyB", "invalid"] {
            config["quickAnnotations"][0]["binding"] = binding.into();
            assert!(validate_config(&config).is_err());
        }
        config = original.clone();
        let mut another = config["quickAnnotations"][0].clone();
        another["id"] = "quick-2".into();
        another["binding"] = "Alt+Digit9 KeyA".into();
        config["quickAnnotations"]
            .as_array_mut()
            .unwrap()
            .push(another);
        assert!(validate_config(&config).is_err());
        config = original.clone();
        config["quickAnnotations"][0]["values"]["start_sec"] = "0".into();
        assert!(validate_config(&config).is_err());
        config = original;
        config["quickAnnotations"][0]["name"] = "  ".into();
        assert!(validate_config(&config).is_err());
    }
    #[test]
    fn status_icons_are_bounded_and_survive_configuration_roundtrip() {
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["fileStatusIcons"] = serde_json::json!({"pending": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAABaElEQVR4nO3OMREAAAgAIfuX1hgM/lGAmc1rPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg+EOpMRh3LDgw/hAAAAAElFTkSuQmCC"});
        value["markerIcon"] = value["fileStatusIcons"]["pending"].clone();
        validate_config(&value).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        atomic_json(&path, &value).unwrap();
        let saved = load_config(&path).unwrap();
        assert_eq!(saved["fileStatusIcons"], value["fileStatusIcons"]);
        assert_eq!(saved["markerIcon"], value["markerIcon"]);
        value["markerIcon"] = "https://example.com/invalid".into();
        assert!(validate_config(&value).is_err());
        value["markerIcon"] = Value::Null;
        for invalid in ["https://example.com/icon.png".to_string(), "data:image/svg+xml;base64,PHN2Zz4=".to_string(), "A".repeat(100001)] {
            value["fileStatusIcons"]["pending"] = invalid.into();
            assert!(validate_config(&value).is_err());
        }
        value["fileStatusIcons"] = serde_json::json!({});
        validate_config(&value).unwrap();
    }

}

#[cfg(test)]
mod status_icon_size_tests {
    use super::*;
    #[test]
    fn bounds_icon_size_and_roundtrips_valid_sizes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut config: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        validate_config(&config).unwrap();
        for size in [12, 16, 24] {
            config["fileStatusIconSize"] = size.into();
            validate_config(&config).unwrap();
            atomic_json(&path, &config).unwrap();
            assert_eq!(load_config(&path).unwrap()["fileStatusIconSize"], size);
        }
        for size in [serde_json::json!(11), serde_json::json!(25), serde_json::json!(16.5)] {
            config["fileStatusIconSize"] = size;
            assert!(validate_config(&config).is_err());
            assert_eq!(load_config(&path).unwrap()["fileStatusIconSize"], 24);
        }
    }
}
