//! Bounded, transactional focus journal, separate from annotation truth and the asset index.
use crate::{AppError, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    minutes: u32,
    reminder_minutes: u32,
    toast_seconds: u32,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Event {
    at: u64,
    kind: String,
    file_id: Option<String>,
    workspace_id: Option<String>,
    added: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    edited: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    deleted: Option<u32>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Record {
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    timer_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    timer_ordinal: Option<u32>,
    workspace_id: String,
    workspace_name: String,
    started_at: u64,
    updated_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at: Option<u64>,
    #[serde(default)]
    workspaces: std::collections::BTreeMap<String, String>,
    status: String,
    settings: Settings,
    elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    running_since: Option<u64>,
    events: Vec<Event>,
}
fn invalid() -> AppError {
    AppError::new("InvalidFocusRecord", "专注记录无效或超过容量上限")
}
impl Record {
    fn validate(&self) -> Result<()> {
        let s = &self.settings;
        if self.id.is_empty()
            || self.id.len() > 100
            || self
                .timer_id
                .as_ref()
                .is_some_and(|id| id.is_empty() || id.len() > 100)
            || self.timer_ordinal.is_some_and(|ordinal| ordinal == 0)
            || self.timer_id.is_some() != self.timer_ordinal.is_some()
            || self.workspace_id.len() > 200
            || self.workspace_name.len() > 8192
            || !(1..=180).contains(&s.minutes)
            || s.reminder_minutes > 180
            || !(1..=60).contains(&s.toast_seconds)
            || self.elapsed_ms > u64::from(s.minutes) * 60000
            || self.updated_at < self.started_at
            || self
                .ended_at
                .is_some_and(|v| v < self.started_at || v != self.updated_at)
            || self
                .running_since
                .is_some_and(|v| v < self.started_at || v > self.updated_at)
            || !["running", "paused", "complete", "stopped", "interrupted"]
                .contains(&self.status.as_str())
            || self.events.is_empty()
            || self.events.len() > 10002
        {
            return Err(invalid());
        }
        if self.workspaces.len() > 10000
            || self
                .workspaces
                .iter()
                .any(|(id, name)| id.len() > 200 || name.len() > 8192)
        {
            return Err(invalid());
        }
        let mut previous = self.started_at;
        for e in &self.events {
            if e.at < previous
                || e.at > self.updated_at
                || !["start", "pause", "resume", "complete", "stop", "save"]
                    .contains(&e.kind.as_str())
                || e.file_id.as_ref().is_some_and(|id| id.len() > 200)
                || e.workspace_id
                    .as_ref()
                    .is_some_and(|id| !self.workspaces.contains_key(id))
                || (e.kind == "save"
                    && (e.file_id.as_ref().is_none_or(|id| id.is_empty()) || e.added.is_none()))
            {
                return Err(invalid());
            }
            previous = e.at;
        }
        Ok(())
    }
}
pub struct Journal {
    connection: Connection,
}
impl Journal {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.busy_timeout(std::time::Duration::from_secs(3))?;
        connection.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, started INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL);")?;
        Ok(Self { connection })
    }
    pub fn save(&self, record: Record) -> Result<()> {
        record.validate()?;
        let body = serde_json::to_string(&record)?;
        if body.len() > 1024 * 1024 {
            return Err(invalid());
        }
        let tx = self.connection.unchecked_transaction()?;
        tx.execute("INSERT INTO records VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated, body=excluded.body WHERE excluded.updated >= records.updated", params![record.id,record.started_at,record.updated_at,body])?;
        tx.execute("DELETE FROM records WHERE id NOT IN (SELECT id FROM records ORDER BY started DESC, id DESC LIMIT 100)", [])?;
        // Hard total payload budget; retain newest records whose cumulative size fits 8 MiB.
        tx.execute("DELETE FROM records WHERE id IN (SELECT id FROM (SELECT id, SUM(length(CAST(body AS BLOB))) OVER (ORDER BY started DESC, id DESC) AS bytes FROM records) WHERE bytes > 8388608)", [])?;
        tx.commit()?;
        Ok(())
    }
    pub fn load(&self) -> Result<Vec<Record>> {
        let mut stmt = self
            .connection
            .prepare("SELECT body FROM records ORDER BY started DESC, id DESC LIMIT 100")?;
        let mut total = 0;
        let mut out = Vec::new();
        for body in stmt.query_map([], |row| row.get::<_, String>(0))? {
            let body = body?;
            total += body.len();
            if total > 8 * 1024 * 1024 || body.len() > 1024 * 1024 {
                return Err(invalid());
            }
            let record: Record = serde_json::from_str(&body)?;
            record.validate()?;
            out.push(record);
        }
        Ok(out)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn record(id: &str, at: u64) -> Record {
        serde_json::from_value(serde_json::json!({"id":id,"workspaceId":"workspace-1","workspaceName":"测试", "startedAt":at,"updatedAt":at,"status":"running","settings":{"minutes":25,"reminderMinutes":5,"toastSeconds":8},"elapsedMs":0,"runningSince":at,"events":[{"kind":"start","at":at}]})).unwrap()
    }
    #[test]
    fn journal_preserves_independent_timer_identity_and_legacy_records() {
        let dir = tempfile::tempdir().unwrap();
        let journal = Journal::open(&dir.path().join("focus.sqlite3")).unwrap();
        journal.save(record("legacy", 100)).unwrap();
        let mut first = record("first", 200);
        first.timer_id = Some("timer-a".into());
        first.timer_ordinal = Some(1);
        journal.save(first).unwrap();
        let mut second = record("second", 300);
        second.timer_id = Some("timer-b".into());
        second.timer_ordinal = Some(2);
        journal.save(second).unwrap();
        let records = journal.load().unwrap();
        assert_eq!(records[0].timer_id.as_deref(), Some("timer-b"));
        assert_eq!(records[1].timer_id.as_deref(), Some("timer-a"));
        assert_eq!(records[2].timer_id, None);
        let mut invalid = record("bad", 400);
        invalid.timer_id = Some("timer-a".into());
        assert!(journal.save(invalid).is_err());
    }
    #[test]
    fn journal_roundtrip_invalid_write_and_old_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("focus.sqlite3");
        let journal = Journal::open(&path).unwrap();
        let mut r = record("one", 100);
        r.updated_at = 200;
        journal.save(r).unwrap();
        journal.save(record("one", 100)).unwrap();
        let mut invalid = record("one", 100);
        invalid.settings.toast_seconds = 0;
        assert!(journal.save(invalid).is_err());
        drop(journal);
        let records = Journal::open(&path).unwrap().load().unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].updated_at, 200);
    }
    #[test]
    fn journal_preserves_workspace_breakdowns_and_rejects_unknown_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let journal = Journal::open(&dir.path().join("focus.sqlite3")).unwrap();
        let mut r = record("one", 100);
        r.workspaces.insert("window:a".into(), "同名工作区".into());
        r.workspaces.insert("window:b".into(), "同名工作区".into());
        for id in ["window:a", "window:b"] {
            r.events.push(Event {
                at: 100,
                kind: "save".into(),
                file_id: Some("same-file".into()),
                workspace_id: Some(id.into()),
                added: Some(1),
                edited: Some(2),
                deleted: Some(3),
            });
        }
        journal.save(r.clone()).unwrap();
        r.events[1].workspace_id = Some("unknown".into());
        assert!(journal.save(r).is_err());
        let loaded = journal.load().unwrap();
        assert_eq!(loaded[0].workspaces.len(), 2);
        assert_eq!(loaded[0].events.len(), 3);
        assert_eq!(loaded[0].events[1].edited, Some(2));
        assert_eq!(loaded[0].events[1].deleted, Some(3));
        assert_eq!(
            loaded[0].events[1].workspace_id.as_deref(),
            Some("window:a")
        );
    }
    #[test]
    fn journal_retains_newest_hundred_and_independent_sessions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("focus.sqlite3");
        let a = Journal::open(&path).unwrap();
        let b = Journal::open(&path).unwrap();
        for i in 0..105 {
            if i % 2 == 0 { &a } else { &b }
                .save(record(&i.to_string(), i))
                .unwrap();
        }
        let records = a.load().unwrap();
        assert_eq!(records.len(), 100);
        assert_eq!(records[0].started_at, 104);
        assert_eq!(records[99].started_at, 5);
    }
}
