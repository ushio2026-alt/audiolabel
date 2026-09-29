//! Extension seams intentionally have no network execution in the first milestone.
use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum InputLocator {
    Local { paths: Vec<String> },
    TaskUrl { url: String, source_id: String },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetDescriptor {
    pub source_id: String,
    pub external_task_id: Option<String>,
    pub display_name: String,
    pub media_type: String,
    /// Materialized audio path: future remote adapters download to managed cache first.
    pub local_path: std::path::PathBuf,
}
pub trait InputSource: Send + Sync {
    fn resolve(&self, locator: &InputLocator) -> Result<Vec<AssetDescriptor>>;
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequest {
    pub request_id: String,
    pub provider_id: String,
    pub task: String,
    pub context: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProposal {
    pub request_id: String,
    pub provider_id: String,
    pub model: String,
    pub expected_revision: String,
    pub edits: Value,
}
/// Future adapters return proposals, never directly mutate documents or execute shell tools.
pub trait AgentProvider: Send + Sync {
    fn propose(&self, request: &AgentRequest) -> Result<AgentProposal>;
}
pub fn validate_task_url(raw: &str, origins: &[String]) -> Result<url::Url> {
    let url = url::Url::parse(raw).map_err(|_| AppError::new("InvalidSource", "任务 URL 无效"))?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !origins.contains(&url.origin().ascii_serialization())
    {
        return Err(AppError::new(
            "InvalidSource",
            "任务 URL 不属于配置的 HTTPS 来源",
        ));
    }
    Ok(url)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_url_requires_exact_origin() {
        let origins = vec!["https://tasks.example.com".into()];
        assert!(validate_task_url("https://tasks.example.com/tasks/42", &origins).is_ok());
        assert!(validate_task_url("https://tasks.example.com.evil.test/42", &origins).is_err());
        assert!(validate_task_url("file:///etc/passwd", &origins).is_err());
    }
}
