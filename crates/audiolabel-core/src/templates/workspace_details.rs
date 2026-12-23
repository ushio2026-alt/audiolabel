//! Display-only workspace summaries. Binding identity and deletion guards stay in Library.
use super::{workspace_identity, Library, TemplateRef};
use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Sources {
    paths: Vec<String>,
    total: usize,
}

impl Sources {
    fn parse(workspace: &str) -> Option<Self> {
        let mut paths: Vec<String> = serde_json::from_str(workspace).ok()?;
        let total = paths.len();
        // Keep a bounded preview even for imports with thousands of files.
        paths.truncate(8);
        let mut bytes = 0;
        paths.truncate(
            paths
                .iter()
                .take_while(|path| {
                    bytes += path.len();
                    bytes <= 4096
                })
                .count(),
        );
        (!paths.is_empty()).then_some(Self { paths, total })
    }
}

#[derive(Serialize)]
pub struct WorkspaceDetail {
    #[serde(flatten)]
    reference: TemplateRef,
    #[serde(flatten)]
    sources: Sources,
    open: bool,
    current: bool,
}

impl Library {
    pub(crate) fn set_binding(&mut self, workspace: &str, reference: TemplateRef) -> Result<()> {
        let key = workspace_identity(workspace);
        if workspace.len() > 32 * 1024 * 1024
            || (!self.bindings.contains_key(&key) && self.bindings.len() >= 1000)
        {
            return Err(AppError::new("TemplateLimit", "工作区模板绑定超过容量"));
        }
        if let Some(sources) = Sources::parse(workspace) {
            self.workspace_sources.insert(key.clone(), sources);
        }
        self.bindings.insert(key, reference);
        Ok(())
    }

    pub fn workspace_details(
        &self,
        token: &str,
        open: &BTreeMap<String, TemplateRef>,
        current: Option<&str>,
        database: &Path,
    ) -> Result<Vec<WorkspaceDetail>> {
        let snapshots = open
            .iter()
            .map(|(workspace, value)| (workspace_identity(workspace), value.clone()))
            .collect();
        if self.usage(&snapshots)?.token != token {
            return Err(AppError::new(
                "TemplateConflict",
                "模板绑定已变化，请重新确认",
            ));
        }
        let mut sources = self.workspace_sources.clone();
        for workspace in open.keys() {
            if let Some(paths) = Sources::parse(workspace) {
                sources.insert(workspace_identity(workspace), paths);
            }
        }
        let current = current.map(workspace_identity);
        let mut missing = self
            .bindings
            .keys()
            .filter(|key| !sources.contains_key(*key))
            .cloned()
            .collect();
        if let Err(error) = resolve_legacy(database, &mut missing, &mut sources) {
            tracing::warn!(code = %error.code, "Workspace preview index unavailable");
        }
        let mut details = Vec::new();
        for (key, reference) in &self.bindings {
            let paths = sources.remove(key).unwrap_or_default();
            if let Some(snapshot) = snapshots.get(key).filter(|snapshot| *snapshot != reference) {
                details.push(WorkspaceDetail {
                    reference: snapshot.clone(),
                    sources: paths.clone(),
                    open: true,
                    current: current.as_ref() == Some(key),
                });
            }
            details.push(WorkspaceDetail {
                reference: reference.clone(),
                sources: paths,
                open: snapshots.contains_key(key),
                current: current.as_ref() == Some(key),
            });
        }
        details.sort_by_key(|detail| (!detail.current, !detail.open));
        Ok(details)
    }
}

// Legacy bindings contain only a digest. Accept exact single-source matches from
// the local SQLite index. Do not traverse the filesystem or infer file groups.
fn resolve_legacy(
    database: &Path,
    missing: &mut std::collections::HashSet<String>,
    sources: &mut BTreeMap<String, Sources>,
) -> Result<()> {
    if missing.is_empty() {
        return Ok(());
    }
    let db = rusqlite::Connection::open_with_flags(
        database,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    for sql in [
        "SELECT path FROM recent_sources LIMIT 40",
        "SELECT path FROM assets ORDER BY path LIMIT 200000",
    ] {
        let mut stmt = db.prepare(sql)?;
        let mut rows = stmt.query([])?;
        let mut previous = std::path::PathBuf::new();
        while let Some(row) = rows.next()? {
            let path: String = row.get(0)?;
            for part in Path::new(&path).ancestors() {
                if previous.starts_with(part) {
                    break;
                }
                let Some(name) = part.to_str() else { continue };
                let key = workspace_identity(&serde_json::to_string(&[name])?);
                if missing.remove(&key) {
                    sources.insert(
                        key,
                        Sources {
                            paths: vec![name.to_owned()],
                            total: 1,
                        },
                    );
                    if missing.is_empty() {
                        return Ok(());
                    }
                }
            }
            previous = path.into();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;

    #[test]
    fn details_distinguish_open_closed_legacy_and_unknown_sources_without_mutating_the_library() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("templates.json");
        let db_path = dir.path().join("index.sqlite3");
        let db = Database::open(&db_path).unwrap();
        let folder = dir.path().join("语音");
        let audio = folder.join("input.wav");
        db.register(&audio, "input.wav").unwrap();
        let t = super::super::tests::template();
        let reference = TemplateRef::from(&t);
        let mut library = Library::load(&file, &t).unwrap();
        for path in [&folder, &audio] {
            let key = workspace_identity(&serde_json::to_string(&[path]).unwrap());
            library.bindings.insert(key, reference.clone());
        }
        library
            .bindings
            .insert("unavailable".to_owned(), reference.clone());
        let workspace = r#"["a.wav","b.wav"]"#;
        library.set_binding(workspace, reference.clone()).unwrap();
        super::super::persist_library(&file, &library).unwrap();
        let library = Library::load(&file, &t).unwrap();
        let before = std::fs::read(&file).unwrap();
        let closed = BTreeMap::new();
        let token = library.usage(&closed).unwrap().token;
        let info = library
            .workspace_details(&token, &closed, None, &db_path)
            .unwrap();
        assert_eq!(info.len(), 4);
        assert!(info.iter().all(|d| !d.open && !d.current));
        assert!(info.iter().any(|d| d.sources.paths == ["a.wav", "b.wav"]));
        assert!(info.iter().any(|d| d.sources.paths.is_empty()));
        for path in [&folder, &audio] {
            assert!(info
                .iter()
                .any(|d| d.sources.paths == [path.to_str().unwrap()]));
        }
        let open = BTreeMap::from([(workspace.to_owned(), reference.clone())]);
        assert!(library
            .workspace_details(&token, &open, None, &db_path)
            .is_err());
        let token = library
            .usage(&BTreeMap::from([(
                workspace_identity(workspace),
                reference,
            )]))
            .unwrap()
            .token;
        let active = library
            .workspace_details(&token, &open, Some(workspace), &db_path)
            .unwrap();
        assert!(active[0].current && active[0].open);
        assert_eq!(active[0].sources.total, 2);
        assert_eq!(std::fs::read(&file).unwrap(), before);
    }
}
