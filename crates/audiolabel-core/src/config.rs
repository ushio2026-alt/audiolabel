use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, io::Write, path::Path};

pub const DEFAULT_CONFIG: &str = include_str!("../../../config/defaults.json");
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
    pub label: String,
    pub kind: String,
    pub required: bool,
    #[serde(default)]
    pub multiline: bool,
    pub default: String,
    #[serde(default)]
    pub options: Vec<Choice>,
    #[serde(default)]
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
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub minimum_duration_ms: f64,
    pub time_precision: usize,
    pub fields: Vec<Field>,
}

fn validate(schema_text: &str, value: &Value) -> Result<()> {
    let schema: Value = serde_json::from_str(schema_text)?;
    let validator =
        jsonschema::validator_for(&schema).map_err(|e| AppError::new("Schema", e.to_string()))?;
    // Report paths, not raw user values: configuration may refer to private endpoints.
    let errors: Vec<_> = validator
        .iter_errors(value)
        .map(|e| e.instance_path.to_string())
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
    let mut bindings: Vec<String> = Vec::new();
    for binding in defaults.as_object().unwrap().values() {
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
    validate(TEMPLATE_SCHEMA, value)?;
    let template: Template = serde_json::from_value(value.clone())?;
    let mut keys: HashSet<&str> = ["start_sec", "end_sec", "duration_sec"]
        .into_iter()
        .collect();
    for field in &template.fields {
        if !keys.insert(&field.key) {
            return Err(AppError::new(
                "InvalidConfiguration",
                "模板字段重复或使用保留时间字段",
            ));
        }
        if field.kind == "select"
            && (field.options.is_empty() || !field.options.iter().any(|o| o.value == field.default))
        {
            return Err(AppError::new(
                "InvalidConfiguration",
                "下拉字段需要选项与合法默认值",
            ));
        }
        let options: HashSet<_> = field.options.iter().map(|o| &o.value).collect();
        if options.len() != field.options.len() {
            return Err(AppError::new("InvalidConfiguration", "模板选项值重复"));
        }
        validate_field(field, &field.default)?;
    }
    Ok(template)
}
pub fn validate_field(field: &Field, value: &str) -> Result<()> {
    let valid = match field.kind.as_str() {
        "boolean" => ["yes", "no"].contains(&value),
        "tristate" => ["", "yes", "no"].contains(&value),
        "select" => field.options.iter().any(|o| o.value == value),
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
    let mut value = load_or_create(path, DEFAULT_CONFIG)?;
    if let Some(appearance) = value.get_mut("appearance").and_then(Value::as_object_mut) {
        for key in ["iconSize", "iconStroke", "iconColor", "customIcons"] {
            appearance.remove(key);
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
    fn retired_icon_preferences_do_not_discard_fonts_or_overwrite_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut value: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        value["appearance"] = serde_json::json!({"fontFamily":"Menlo","fontSize":14,"accentColor":"#338855","iconSize":20,"iconStroke":3,"iconColor":"#ffffff","customIcons":{"play":"retired"}});
        atomic_json(&path, &value).unwrap();
        let original = std::fs::read(&path).unwrap();
        let current = load_config(&path).unwrap();
        assert_eq!(current["appearance"], serde_json::json!({"fontFamily":"Menlo","fontSize":14,"accentColor":"#338855"}));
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
}
