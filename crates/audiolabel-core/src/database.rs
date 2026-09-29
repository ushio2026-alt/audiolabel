use crate::Result;
use rusqlite::{params, Connection};
use std::path::Path;

#[derive(Debug, serde::Serialize)]
pub struct RecentSource {
    pub kind: String,
    pub name: String,
    pub path: String,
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
        if version > 3 {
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
        let tx = self.connection.unchecked_transaction()?;
        let ids = {
            let mut write = tx.prepare("INSERT INTO assets(id,path,display_name,source_id) VALUES(?1,?2,?3,'local') ON CONFLICT(path) DO UPDATE SET display_name=excluded.display_name, seen_at=CURRENT_TIMESTAMP")?;
            let mut read = tx.prepare("SELECT id FROM assets WHERE path=?1")?;
            let mut ids = Vec::with_capacity(assets.len());
            for (path, name) in assets {
                let candidate = uuid::Uuid::new_v4().to_string();
                write.execute(params![candidate, path.to_string_lossy(), name])?;
                ids.push(read.query_row([path.to_string_lossy()], |row| row.get(0))?);
            }
            ids
        };
        tx.commit()?;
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
        tx.execute("DELETE FROM recent_sources WHERE sequence NOT IN (SELECT sequence FROM recent_sources ORDER BY sequence DESC LIMIT 20)", [])?;
        tx.commit()?;
        Ok(())
    }
    pub fn recent_sources(&self) -> Result<Vec<RecentSource>> {
        let mut query = self
            .connection
            .prepare("SELECT kind,name,path FROM recent_sources ORDER BY sequence DESC LIMIT 20")?;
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
    pub fn index_document(&self, id: &str, revision: &str, count: usize) -> Result<()> {
        self.connection.execute("INSERT INTO document_index(asset_id,revision,label_count) VALUES(?1,?2,?3) ON CONFLICT(asset_id) DO UPDATE SET revision=excluded.revision,label_count=excluded.label_count,updated_at=CURRENT_TIMESTAMP", params![id,revision,count as i64])?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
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
