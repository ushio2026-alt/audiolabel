pub mod file_marks;
use crate::Result;
use rusqlite::{params, Connection};
use std::path::Path;

#[derive(Debug, serde::Serialize)]
pub struct RecentSource {
    pub kind: String,
    pub name: String,
    pub path: String,
}
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationActivity {
    pub id: i64, pub file_id: String, pub file_name: String, pub path: String,
    pub action: String, pub time: String, pub rows: usize,
    pub changes: Option<crate::activity::ActivityChanges>,
    pub ordinal: Option<u32>,
}
const ACTIVITY_SELECT: &str = "SELECT h.sequence,a.id,a.display_name,a.path,h.action,h.saved_at,h.row_count,d.summary,n.ordinal
    FROM annotation_activity h JOIN assets a ON a.id=h.asset_id
    LEFT JOIN annotation_activity_details d ON d.sequence=h.sequence
    LEFT JOIN annotation_activity_ordinals n ON n.sequence=h.sequence";

fn activity_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AnnotationActivity> {
    Ok(AnnotationActivity {
        id: row.get(0)?, file_id: row.get(1)?, file_name: row.get(2)?, path: row.get(3)?,
        action: row.get(4)?, time: row.get(5)?, rows: row.get(6)?,
        changes: row.get::<_, Option<String>>(7)?.and_then(|value| serde_json::from_str(&value).ok()),
        ordinal: row.get(8)?,
    })
}

fn record_ordinal(tx: &rusqlite::Transaction<'_>, sequence: i64, ordinal: Option<u32>) -> Result<()> {
    if let Some(number) = ordinal.filter(|n| *n > 0) {
        tx.execute("INSERT INTO annotation_activity_ordinals(sequence,ordinal) VALUES(?1,?2)", params![sequence, number])?;
    }
    Ok(())
}

pub struct Database {
    connection: Connection,
}
impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.busy_timeout(std::time::Duration::from_secs(3))?;
        connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;
        let version: u32 = connection.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > 4 {
            return Err(crate::AppError::new(
                "DatabaseVersion",
                "数据库来自更新版本，拒绝降级写入",
            ));
        }
        if version == 0 {
            connection.execute_batch("BEGIN IMMEDIATE;
              CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, source_id TEXT NOT NULL, seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
              CREATE TABLE document_index (asset_id TEXT PRIMARY KEY REFERENCES assets(id), revision TEXT NOT NULL, label_count INTEGER NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
              PRAGMA user_version=1; COMMIT;")?;
        }
        if version < 2 {
            connection.execute_batch("BEGIN IMMEDIATE;
              CREATE TABLE recent_files (sequence INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT NOT NULL UNIQUE REFERENCES assets(id));
              PRAGMA user_version=2; COMMIT;")?;
        }
        if version < 3 {
            connection.execute_batch("BEGIN IMMEDIATE;
              CREATE TABLE recent_sources (sequence INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK(kind IN ('file','directory')), name TEXT NOT NULL, path TEXT NOT NULL, UNIQUE(kind,path));
              INSERT INTO recent_sources(kind,name,path) SELECT 'file',a.display_name,a.path FROM recent_files r JOIN assets a ON a.id=r.asset_id ORDER BY r.sequence ASC;
              DROP TABLE recent_files;
              PRAGMA user_version=3; COMMIT;")?;
        }
        if version < 4 {
            let tx = connection.unchecked_transaction()?;
            tx.execute_batch("CREATE TABLE annotation_activity(sequence INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT NOT NULL REFERENCES assets(id), action TEXT NOT NULL, revision TEXT NOT NULL, row_count INTEGER NOT NULL, saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
              CREATE TABLE annotation_recency(asset_id TEXT PRIMARY KEY REFERENCES assets(id), sequence INTEGER NOT NULL);
              PRAGMA user_version=4;")?;
            // Older versions retained only the latest successful save per file.
            // Recover those records honestly; no guessed edit details or visit timestamps.
            let has_index: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='document_index')", [], |row| row.get(0))?;
            if has_index {
                tx.execute_batch("INSERT INTO annotation_activity(asset_id,action,revision,row_count,saved_at) SELECT asset_id,'历史保存记录',revision,label_count,strftime('%Y-%m-%dT%H:%M:%fZ',updated_at) FROM document_index ORDER BY updated_at,asset_id;
                  INSERT INTO annotation_recency(asset_id,sequence) SELECT asset_id,sequence FROM annotation_activity;
                  DELETE FROM annotation_activity WHERE sequence NOT IN (SELECT sequence FROM annotation_activity ORDER BY sequence DESC LIMIT 1000);
                  ")?;
            }
            tx.commit()?;
        }
        // Additive optional metadata: v0.0.6 can still read/write the base v4 tables.
        // Old writers leave details absent; deleting old history also prunes details.
        connection.execute_batch("CREATE TABLE IF NOT EXISTS annotation_activity_ordinals (
            sequence INTEGER PRIMARY KEY REFERENCES annotation_activity(sequence) ON DELETE CASCADE,
            ordinal INTEGER NOT NULL CHECK(ordinal>0)
        );
        CREATE TABLE IF NOT EXISTS annotation_activity_details (
            sequence INTEGER PRIMARY KEY REFERENCES annotation_activity(sequence) ON DELETE CASCADE,
            summary TEXT NOT NULL CHECK(length(CAST(summary AS BLOB)) <= 32768)
        );")?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS file_mark_images(id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS file_marks(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, icon TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS file_mark_assignments(asset_id TEXT NOT NULL REFERENCES assets(id), mark_id TEXT NOT NULL REFERENCES file_marks(id), PRIMARY KEY(asset_id,mark_id));")?;
        Ok(Self { connection })
    }
    pub fn register(&self, path: &Path, name: &str) -> Result<String> {
        Ok(self
            .register_batch(&[(path.to_owned(), name.to_owned())])?
            .remove(0))
    }
    /// All identities commit together; callers never manage transactions or partial rollback.
    pub(crate) fn register_batch(
        &self,
        assets: &[(std::path::PathBuf, String)],
    ) -> Result<Vec<String>> {
        self.register_batch_with_progress(assets, |_| {})
    }
    pub(crate) fn register_batch_with_progress(
        &self,
        assets: &[(std::path::PathBuf, String)],
        mut notify: impl FnMut(usize),
    ) -> Result<Vec<String>> {
        notify(0);
        let tx = self.connection.unchecked_transaction()?;
        let ids = {
            let mut write = tx.prepare("INSERT INTO assets(id,path,display_name,source_id) VALUES(?1,?2,?3,'local') ON CONFLICT(path) DO UPDATE SET display_name=excluded.display_name, seen_at=CURRENT_TIMESTAMP")?;
            let mut read = tx.prepare("SELECT id FROM assets WHERE path=?1")?;
            let mut ids = Vec::with_capacity(assets.len());
            for (path, name) in assets {
                let candidate = uuid::Uuid::new_v4().to_string();
                write.execute(params![candidate, path.to_string_lossy(), name])?;
                ids.push(read.query_row([path.to_string_lossy()], |row| row.get(0))?);
                // Do not report the stage complete until the transaction commits.
                if ids.len() < assets.len() { notify(ids.len()); }
            }
            ids
        };
        tx.commit()?;
        notify(ids.len());
        Ok(ids)
    }
    /// Called only after audio decode succeeds; registration alone never counts as a visit.
    pub fn record_visit(&self, id: &str) -> Result<()> {
        let (name, path): (String, String) = self.connection.query_row(
            "SELECT display_name,path FROM assets WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        self.record_source("file", &name, &path)
    }
    pub fn record_directory(&self, path: &Path) -> Result<()> {
        let path = path.canonicalize()?;
        if !path.is_dir() {
            return Err(crate::AppError::new(
                "InvalidDirectory",
                "最近访问的目录已失效",
            ));
        }
        let name = path
            .file_name()
            .unwrap_or(path.as_os_str())
            .to_string_lossy();
        self.record_source("directory", &name, &path.to_string_lossy())
    }
    fn record_source(&self, kind: &str, name: &str, path: &str) -> Result<()> {
        let tx = self.connection.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM recent_sources WHERE kind=?1 AND path=?2",
            params![kind, path],
        )?;
        tx.execute(
            "INSERT INTO recent_sources(kind,name,path) VALUES(?1,?2,?3)",
            params![kind, name, path],
        )?;
        tx.execute("DELETE FROM recent_sources WHERE kind=?1 AND sequence NOT IN (SELECT sequence FROM recent_sources WHERE kind=?1 ORDER BY sequence DESC LIMIT 20)", [kind])?;
        tx.commit()?;
        Ok(())
    }
    pub fn recent_sources(&self) -> Result<Vec<RecentSource>> {
        let mut query = self
            .connection
            .prepare("SELECT kind,name,path FROM recent_sources ORDER BY sequence DESC LIMIT 40")?;
        let rows = query.query_map([], |row| {
            Ok(RecentSource {
                kind: row.get(0)?,
                name: row.get(1)?,
                path: row.get(2)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }
    /// Clears only navigation history; asset identities and source files remain untouched.
    pub fn clear_recent_sources(&self) -> Result<()> {
        self.connection.execute("DELETE FROM recent_sources", [])?;
        Ok(())
    }
    /// Call only after the source file committed; audit/index failure must not misreport a file write as failed.
    pub fn record_annotation(&self, id: &str, revision: &str, count: usize, action: &str) -> Result<()> {
        self.record_annotation_details(id, revision, count, action, None, None).map(|_| ())
    }
    pub fn record_annotation_with_changes(&self, id: &str, revision: &str, count: usize, action: &str, changes: &crate::activity::ActivityChanges, ordinal: Option<u32>) -> Result<()> {
        self.record_annotation_details(id, revision, count, action, Some(changes), ordinal).map(|_| ())
    }
    fn record_annotation_details(&self, id: &str, revision: &str, count: usize, action: &str, changes: Option<&crate::activity::ActivityChanges>, ordinal: Option<u32>) -> Result<i64> {
        if action.is_empty() || action.len() > 128 { return Err(crate::AppError::new("InvalidActivity", "操作描述无效")); }
        let tx = self.connection.unchecked_transaction()?;
        tx.execute("INSERT INTO annotation_activity(asset_id,action,revision,row_count) VALUES(?1,?2,?3,?4)", params![id,action,revision,count as i64])?;
        let sequence = tx.last_insert_rowid();
        record_ordinal(&tx, sequence, ordinal)?;
        if let Some(changes) = changes {
            tx.execute("INSERT INTO annotation_activity_details(sequence,summary) VALUES(?1,?2)", params![sequence, serde_json::to_string(changes)?])?;
        }
        tx.execute("INSERT INTO annotation_recency(asset_id,sequence) VALUES(?1,?2) ON CONFLICT(asset_id) DO UPDATE SET sequence=excluded.sequence",params![id,sequence])?;
        tx.execute("DELETE FROM annotation_activity WHERE sequence NOT IN (SELECT sequence FROM annotation_activity ORDER BY sequence DESC LIMIT 1000)",[])?;
        tx.commit()?;
        Ok(sequence)
    }
    /// A conversion returns its new audit entry, not the entire 1000-entry history per file.
    pub fn record_annotation_entry(&self, id: &str, revision: &str, count: usize, action: &str, ordinal: Option<u32>) -> Result<AnnotationActivity> {
        let sequence = self.record_annotation_details(id, revision, count, action, None, ordinal)?;
        Ok(self.connection.query_row(&format!("{ACTIVITY_SELECT} WHERE h.sequence=?1"), [sequence], activity_row)?)
    }
    /// Disk deletion already committed; a cache failure is reported as a warning by the caller.
    pub fn record_annotation_deletion(&self, id: &str, revision: &str, ordinal: Option<u32>) -> Result<()> {
        let tx = self.connection.unchecked_transaction()?;
        tx.execute("DELETE FROM document_index WHERE asset_id=?1", [id])?;
        tx.execute("DELETE FROM annotation_recency WHERE asset_id=?1", [id])?;
        tx.execute("INSERT INTO annotation_activity(asset_id,action,revision,row_count) VALUES(?1,'删除标注文件',?2,0)", params![id,revision])?;
        record_ordinal(&tx, tx.last_insert_rowid(), ordinal)?;
        tx.execute("DELETE FROM annotation_activity WHERE sequence NOT IN (SELECT sequence FROM annotation_activity ORDER BY sequence DESC LIMIT 1000)", [])?;
        tx.commit()?;
        Ok(())
    }
    pub fn annotation_activity(&self) -> Result<Vec<AnnotationActivity>> {
        let mut query = self.connection.prepare(&format!("{ACTIVITY_SELECT} ORDER BY h.sequence DESC LIMIT 1000"))?;
        let rows = query.query_map([], activity_row)?;
        Ok(rows.collect::<std::result::Result<Vec<_>,_>>()?)
    }
    /// Recency is retained independently from the bounded operation-history list.
    pub fn annotated_files(&self, ids: &[String]) -> Result<Vec<String>> {
        if ids.len() > crate::annotation_export::MAX_FILES { return Err(crate::AppError::new("ExportLimit", "导出最多 100000 个文件")); }
        let mut query = self.connection.prepare("SELECT asset_id FROM annotation_recency WHERE asset_id IN (SELECT value FROM json_each(?1)) ORDER BY asset_id")?;
        let rows = query.query_map([serde_json::to_string(ids)?], |row| row.get(0))?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }
    pub fn latest_annotated(&self, ids: &[String]) -> Result<Option<String>> {
        if ids.len() > 50000 { return Err(crate::AppError::new("ActivityLimit", "最近标注查询最多 50000 个文件")); }
        use rusqlite::OptionalExtension;
        Ok(self.connection.query_row("SELECT asset_id FROM annotation_recency WHERE asset_id IN (SELECT value FROM json_each(?1)) ORDER BY sequence DESC LIMIT 1", [serde_json::to_string(ids)?], |r| r.get(0)).optional()?)
    }
    pub fn index_document(&self, id: &str, revision: &str, count: usize) -> Result<()> {
        self.connection.execute("INSERT INTO document_index(asset_id,revision,label_count) VALUES(?1,?2,?3) ON CONFLICT(asset_id) DO UPDATE SET revision=excluded.revision,label_count=excluded.label_count,updated_at=CURRENT_TIMESTAMP", params![id,revision,count as i64])?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conversion_history_delta_is_the_committed_entry_and_preserves_full_history() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("index.db")).unwrap();
        let id = db.register(Path::new("/fixture/a.wav"), "a.wav").unwrap();
        db.record_annotation(&id, "one", 1, "保存").unwrap();
        let entry = db.record_annotation_entry(&id, "two", 2, "转换", Some(9)).unwrap();
        assert_eq!(entry.ordinal, Some(9));
        assert_eq!(entry.file_id, id); assert_eq!(entry.rows, 2); assert_eq!(entry.action, "转换");
        let history = db.annotation_activity().unwrap();
        assert_eq!(history.len(), 2); assert_eq!(history[0].id, entry.id);
        assert_eq!(db.latest_annotated(std::slice::from_ref(&id)).unwrap(), Some(id));
        assert!(db.record_annotation_entry("missing", "bad", 0, "转换", None).is_err());
        assert_eq!(db.annotation_activity().unwrap().len(), 2);
    }
    #[test]
    fn v3_recovers_only_known_latest_saves_and_migration_is_idempotent() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("old.sqlite3");
        let db = Database::open(&path).unwrap();
        let id = db.register(Path::new("/fixture/old.wav"), "old.wav").unwrap();
        db.index_document(&id, "old-revision", 4).unwrap();
        db.connection.execute_batch("DROP TABLE annotation_activity; DROP TABLE annotation_recency; PRAGMA user_version=3;").unwrap();
        drop(db);
        for _ in 0..2 {
            let db = Database::open(&path).unwrap();
            let list = db.annotation_activity().unwrap();
            assert_eq!(list.len(), 1); assert_eq!(list[0].rows, 4); assert_eq!(list[0].action, "历史保存记录");
            assert_eq!(db.latest_annotated(std::slice::from_ref(&id)).unwrap(), Some(id.clone()));
        }
    }
    #[test]
    fn annotation_history_and_workspace_recency_survive_reopen_and_pruning() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("history.sqlite3");
        let db = Database::open(&path).unwrap();
        let a = db.register(Path::new("/fixture/a.wav"), "a.wav").unwrap();
        let b = db.register(Path::new("/fixture/b.wav"), "b.wav").unwrap();
        db.record_visit(&b).unwrap();
        assert_eq!(db.latest_annotated(&[a.clone(), b.clone()]).unwrap(), None);
        db.record_annotation(&a, "rev-a", 3, "新增标注").unwrap();
        assert!(db.record_annotation("missing", "bad", 0, "删除标注").is_err());
        for _ in 0..1001 { db.record_annotation(&b, "rev-b", 2, "修改标注").unwrap(); }
        drop(db);
        let db = Database::open(&path).unwrap();
        let activity = db.annotation_activity().unwrap();
        assert_eq!(activity.len(), 1000);
        assert_eq!(activity[0].file_name, "b.wav"); assert_eq!(activity[0].rows, 2); assert_eq!(activity[0].action, "修改标注");
        assert!(activity[0].time.ends_with('Z'));
        assert_eq!(db.latest_annotated(&[a.clone(), b.clone()]).unwrap(), Some(b));
        assert_eq!(db.latest_annotated(std::slice::from_ref(&a)).unwrap(), Some(a));
        assert_eq!(db.latest_annotated(&[]).unwrap(), None);
    }
    #[test]
    fn deletion_clears_index_and_recency_but_preserves_audit_and_other_files() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("delete.sqlite3");
        let db = Database::open(&path).unwrap();
        let a = db.register(Path::new("/fixture/a.wav"), "a.wav").unwrap();
        let b = db.register(Path::new("/fixture/b.wav"), "b.wav").unwrap();
        for id in [&a, &b] { db.record_annotation(id, "saved", 1, "新增标注").unwrap(); db.index_document(id, "saved", 1).unwrap(); }
        db.record_annotation_deletion(&b, "empty", None).unwrap();
        assert_eq!(db.latest_annotated(&[a.clone(), b.clone()]).unwrap(), Some(a));
        let activity = db.annotation_activity().unwrap();
        assert_eq!(activity[0].action, "删除标注文件"); assert_eq!(activity[0].rows, 0); assert_eq!(activity.len(), 3);
        let count: i64 = db.connection.query_row("SELECT count(*) FROM document_index WHERE asset_id=?1", [&b], |r| r.get(0)).unwrap();
        assert_eq!(count, 0);
        drop(db);
        assert_eq!(Database::open(&path).unwrap().latest_annotated(&[b]).unwrap(), None);
    }
    #[test]
    fn recent_visits_are_persistent_deduplicated_and_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        let db = Database::open(&path).unwrap();
        let first = db.register(Path::new("/first.wav"), "first.wav").unwrap();
        assert!(db.recent_sources().unwrap().is_empty());
        db.record_visit(&first).unwrap();
        for i in 0..25 {
            let name = format!("{i}.wav");
            let id = db.register(Path::new(&format!("/{name}")), &name).unwrap();
            db.record_visit(&id).unwrap();
        }
        db.record_visit(&first).unwrap();
        db.record_visit(&first).unwrap();
        assert!(db.record_visit("missing-id").is_err());
        drop(db);
        let list = Database::open(&path).unwrap().recent_sources().unwrap();
        assert_eq!(list.len(), 20);
        assert_eq!(list[0].path, "/first.wav");
        assert_eq!(list[1].name, "24.wav");
        assert_eq!(list[19].name, "6.wav");
    }
    #[test]
    fn directory_history_survives_many_audio_visits() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("index.db")).unwrap();
        let source = dir.path().join("中文录音 & 测试");
        std::fs::create_dir(&source).unwrap();
        db.record_directory(&source).unwrap();
        for i in 0..25 {
            let name = format!("语音 {i}.wav");
            let id = db.register(&source.join(&name), &name).unwrap();
            db.record_visit(&id).unwrap();
        }
        let recent = db.recent_sources().unwrap();
        assert_eq!(recent.iter().filter(|s| s.kind == "file").count(), 20);
        let directory = recent.iter().find(|s| s.kind == "directory").expect("directory retained independently");
        assert_eq!(directory.name, "中文录音 & 测试");
        assert!(directory.path.ends_with("中文录音 & 测试"));
    }
    #[test]
    fn migrates_existing_catalog_without_inventing_visits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        let connection = Connection::open(&path).unwrap();
        connection.execute_batch("CREATE TABLE assets(id TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE,display_name TEXT NOT NULL,source_id TEXT NOT NULL,seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); INSERT INTO assets(id,path,display_name,source_id) VALUES('old','/old.wav','old.wav','local'); PRAGMA user_version=1;").unwrap();
        drop(connection);
        let db = Database::open(&path).unwrap();
        assert!(db.recent_sources().unwrap().is_empty());
        db.record_visit("old").unwrap();
        assert_eq!(db.recent_sources().unwrap()[0].name, "old.wav");
    }
    #[test]
    fn directories_and_files_share_history_and_clear_preserves_assets() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        let audio = dir.path().join("a.wav");
        std::fs::write(&audio, b"read-only source").unwrap();
        let db = Database::open(&path).unwrap();
        let id = db.register(&audio, "a.wav").unwrap();
        db.record_visit(&id).unwrap();
        db.record_directory(dir.path()).unwrap();
        db.record_directory(dir.path()).unwrap();
        assert!(db.record_directory(&audio).is_err());
        let list = db.recent_sources().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].kind, "directory");
        assert_eq!(
            list[0].path,
            dir.path().canonicalize().unwrap().to_string_lossy()
        );
        assert_eq!(list[1].kind, "file");
        db.clear_recent_sources().unwrap();
        drop(db);
        let db = Database::open(&path).unwrap();
        assert!(db.recent_sources().unwrap().is_empty());
        assert_eq!(db.register(&audio, "a.wav").unwrap(), id);
        assert_eq!(std::fs::read(&audio).unwrap(), b"read-only source");
    }
    #[test]
    fn v2_history_migrates_in_visit_order() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        let connection = Connection::open(&path).unwrap();
        connection.execute_batch("CREATE TABLE assets(id TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE,display_name TEXT NOT NULL); CREATE TABLE recent_files(sequence INTEGER PRIMARY KEY,asset_id TEXT); INSERT INTO assets VALUES('a','/a.wav','a.wav'),('b','/b.wav','b.wav'); INSERT INTO recent_files VALUES(1,'b'),(2,'a'); PRAGMA user_version=2;").unwrap();
        drop(connection);
        let list = Database::open(&path).unwrap().recent_sources().unwrap();
        assert_eq!(
            list.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(),
            vec!["a.wav", "b.wav"]
        );
        assert!(list.iter().all(|v| v.kind == "file"));
    }
    #[test]
    fn file_identity_survives_database_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        let first = Database::open(&path)
            .unwrap()
            .register(Path::new("/test.wav"), "test.wav")
            .unwrap();
        let db = Database::open(&path).unwrap();
        assert_eq!(
            first,
            db.register(Path::new("/test.wav"), "test.wav").unwrap()
        );
        db.index_document(&first, "revision", 3).unwrap();
    }
}
