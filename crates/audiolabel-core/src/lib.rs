pub mod annotation_export;
pub mod annotation_dates;
mod annotation_locations;
mod peak_cache;
pub mod analysis;
pub mod activity;
pub mod analysis_wire;
pub mod annotation_files;
pub mod audio;
pub mod audio_cache;
pub mod rms;
pub mod config;
pub mod checks;
pub mod database;
pub mod document;
pub mod extensions;
pub mod project;
pub mod status_icons;

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
}
impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}
impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for AppError {}
impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        Self::new("Io", e.to_string())
    }
}
impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        Self::new("InvalidConfiguration", e.to_string())
    }
}
impl From<csv::Error> for AppError {
    fn from(e: csv::Error) -> Self {
        Self::new("InvalidDocument", e.to_string())
    }
}
impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        Self::new("Database", e.to_string())
    }
}
pub type Result<T> = std::result::Result<T, AppError>;

pub mod statistics;
pub mod tasks;

pub mod focus;

pub mod templates;
pub mod template_migration;

pub mod file_lock;
