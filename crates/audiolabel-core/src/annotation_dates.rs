//! Filesystem timestamps are metadata, never inferred from the annotation text.
use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::UNIX_EPOCH};
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateWindow { pub start_ms: u64, pub end_ms: u64 }
impl DateWindow {
    pub fn validate(&self) -> Result<()> {
        if self.start_ms >= self.end_ms || self.end_ms > 253_402_300_800_000 {
            return Err(AppError::new("DateRange", "日期筛选范围无效"));
        }
        Ok(())
    }
    pub fn contains(&self, timestamp: Option<u64>) -> bool {
        timestamp.is_some_and(|value| value >= self.start_ms && value < self.end_ms)
    }
}
pub fn modified_ms(path: &Path) -> Option<u64> {
    read_modified_ms(path).ok().flatten()
}
pub fn read_modified_ms(path: &Path) -> Result<Option<u64>> {
    let metadata = match std::fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    Ok(metadata.modified()?.duration_since(UNIX_EPOCH).ok().and_then(|time| time.as_millis().try_into().ok()))
}
