//! File marks belong to a registered audio asset across imports and workspaces.
use super::Database;
use crate::{AppError, Result};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize)]
pub struct Mark {
    pub id: String,
    pub name: String,
    pub icon: String,
}
#[derive(Serialize)]
pub struct Marks {
    pub definitions: Vec<Mark>,
    pub assignments: BTreeMap<String, Vec<String>>,
}
#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Create {
        name: String,
        icon: String,
        file_id: Option<String>,
    },
    Edit {
        id: String,
        name: String,
        icon: String,
    },
    Delete {
        id: String,
    },
    Assign {
        id: String,
        file_id: String,
        selected: bool,
    },
}

fn valid_icon(icon: &str) -> bool {
    #[derive(Deserialize)]
    struct Group {
        icons: Vec<[String; 3]>,
    }
    static ICONS: std::sync::OnceLock<std::collections::HashSet<String>> =
        std::sync::OnceLock::new();
    ICONS
        .get_or_init(|| {
            serde_json::from_str::<Vec<Group>>(include_str!(
                "../../../../config/file-mark-icons.json"
            ))
            .expect("bundled mark icon catalog")
            .into_iter()
            .flat_map(|g| g.icons.into_iter().map(|[id, _, _]| id))
            .collect()
        })
        .contains(icon)
}

impl Database {
    pub fn marked_file_ids(&self, files: &[String]) -> Result<std::collections::HashSet<String>> {
        let mut query = self.connection.prepare("SELECT DISTINCT asset_id FROM file_mark_assignments WHERE asset_id IN (SELECT value FROM json_each(?1))")?;
        let rows = query.query_map([serde_json::to_string(files)?], |row| row.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn file_marks(&self, files: &[String]) -> Result<Marks> {
        let tx = self.connection.unchecked_transaction()?;
        let definitions = tx
            .prepare("SELECT id,name,icon FROM file_marks ORDER BY rowid")?
            .query_map([], |r| {
                Ok(Mark {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    icon: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut assignments = BTreeMap::<String, Vec<String>>::new();
        {
            let mut query = tx.prepare("SELECT asset_id, mark_id FROM file_mark_assignments WHERE asset_id IN (SELECT value FROM json_each(?1)) ORDER BY asset_id,mark_id")?;
            let mut rows = query.query([serde_json::to_string(files)?])?;
            while let Some(row) = rows.next()? {
                assignments
                    .entry(row.get(0)?)
                    .or_default()
                    .push(row.get(1)?);
            }
        }
        tx.commit()?;
        Ok(Marks {
            definitions,
            assignments,
        })
    }

    pub fn change_file_mark(&mut self, files: &[String], change: Change) -> Result<()> {
        let tx = self
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let assign = |file: &str, mark: &str, selected: bool| -> Result<()> {
            if !files.iter().any(|f| f == file) {
                return Err(AppError::new("StaleWorkspace", "文件已离开当前工作区"));
            }
            if selected {
                tx.execute(
                    "INSERT INTO file_mark_assignments VALUES (?1,?2) ON CONFLICT DO NOTHING",
                    params![file, mark],
                )?;
            } else {
                tx.execute(
                    "DELETE FROM file_mark_assignments WHERE asset_id=?1 AND mark_id=?2",
                    params![file, mark],
                )?;
            }
            Ok(())
        };
        let validate = |name: &str, icon: &str, id: &str| -> Result<()> {
            if name.is_empty()
                || name.chars().count() > 64
                || name.chars().any(char::is_control)
                || !valid_icon(icon)
            {
                return Err(AppError::new(
                    "InvalidMark",
                    "请选择有效图标并输入 1–64 个字符的标记名称",
                ));
            }
            if tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM file_marks WHERE name=?1 COLLATE NOCASE AND id<>?2)",
                params![name, id],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(AppError::new("DuplicateMark", "标记名称已存在"));
            }
            Ok(())
        };
        match change {
            Change::Create {
                name,
                icon,
                file_id,
            } => {
                let id = uuid::Uuid::new_v4().to_string();
                validate(name.trim(), &icon, &id)?;
                if tx.query_row("SELECT COUNT(*) FROM file_marks", [], |r| {
                    r.get::<_, usize>(0)
                })? >= 64
                {
                    return Err(AppError::new("MarkLimit", "最多可创建 64 个文件标记"));
                }
                tx.execute(
                    "INSERT INTO file_marks VALUES (?1,?2,?3)",
                    params![id, name.trim(), icon],
                )?;
                if let Some(file) = file_id {
                    assign(&file, &id, true)?;
                }
            }
            Change::Edit { id, name, icon } => {
                validate(name.trim(), &icon, &id)?;
                if tx.execute(
                    "UPDATE file_marks SET name=?1,icon=?2 WHERE id=?3",
                    params![name.trim(), icon, id],
                )? == 0
                {
                    return Err(AppError::new("MissingMark", "标记已不存在"));
                }
            }
            Change::Delete { id } => {
                tx.execute("DELETE FROM file_mark_assignments WHERE mark_id=?1", [&id])?;
                tx.execute("DELETE FROM file_marks WHERE id=?1", [&id])?;
            }
            Change::Assign {
                id,
                file_id,
                selected,
            } => assign(&file_id, &id, selected)?,
        }
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        annotation_export::{copy_files, Scope, Settings},
        project::Project,
    };
    use std::{fs, path::Path};

    #[test]
    fn mark_edits_persist_and_only_authorized_originals_are_copied() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("audio");
        fs::create_dir(&root).unwrap();
        let recording = vec![12; 9 * 1024 * 1024];
        fs::write(root.join("first.wav"), &recording).unwrap();
        fs::write(root.join("first.txt"), b"original\r\n").unwrap();
        fs::write(root.join("second.wav"), b"without annotations").unwrap();
        fs::write(root.join("third.wav"), b"unmarked").unwrap();
        let path = dir.path().join("db");
        let mut db = Database::open(&path).unwrap();
        let mut project = Project::default();
        let files = project
            .import_files_with_progress(vec![root.display().to_string()], &db, |_| {})
            .unwrap();
        let ids: Vec<_> = files.iter().map(|f| f.id.clone()).collect();
        let first = files.iter().find(|f| f.name == "first.wav").unwrap();
        let second = files.iter().find(|f| f.name == "second.wav").unwrap();
        let key = serde_json::to_string(&[&root]).unwrap();
        project.register_workspace(
            key.clone(),
            ids.iter().map(|id| project.path(id).unwrap()).collect(),
        );
        let create = |file_id: String| Change::Create {
            name: "Review".into(),
            icon: "flag".into(),
            file_id: Some(file_id),
        };
        assert!(db.change_file_mark(&ids, create("foreign".into())).is_err());
        assert!(db.file_marks(&ids).unwrap().definitions.is_empty());
        db.change_file_mark(&ids, create(first.id.clone())).unwrap();
        let mark = db.file_marks(&ids).unwrap().definitions.remove(0);
        assert!(db
            .change_file_mark(&ids, create(second.id.clone()))
            .is_err());
        db.change_file_mark(
            &ids,
            Change::Edit {
                id: mark.id.clone(),
                name: "复核".into(),
                icon: "star".into(),
            },
        )
        .unwrap();
        db.change_file_mark(
            &ids,
            Change::Assign {
                id: mark.id.clone(),
                file_id: second.id.clone(),
                selected: true,
            },
        )
        .unwrap();
        drop(db);
        let mut db = Database::open(&path).unwrap();
        let snapshot = db.file_marks(std::slice::from_ref(&first.id)).unwrap();
        assert_eq!(snapshot.definitions[0].name, "复核");
        assert_eq!(snapshot.definitions[0].icon, "star");
        assert_eq!(snapshot.assignments.len(), 1);
        let sources = project
            .annotation_export_sources(&key, &ids, Scope::Marked, &db)
            .unwrap();
        let result =
            copy_files(sources, &Settings::default(), dir.path(), || Ok(()), |_| {}).unwrap();
        assert_eq!(result.files, 3);
        for name in ["first.wav", "first.txt", "second.wav"] {
            assert_eq!(
                fs::read(root.join(name)).unwrap(),
                fs::read(Path::new(&result.path).join(name)).unwrap()
            );
        }
        assert!(!Path::new(&result.path).join("third.wav").exists());
        db.change_file_mark(
            &ids,
            Change::Assign {
                id: mark.id,
                file_id: first.id.clone(),
                selected: false,
            },
        )
        .unwrap();
        assert!(!db
            .file_marks(&ids)
            .unwrap()
            .assignments
            .contains_key(&first.id));
        let id = snapshot.definitions[0].id.clone();
        db.change_file_mark(
            &ids,
            Change::Edit {
                id: id.clone(),
                name: "复核".into(),
                icon: "🎧".into(),
            },
        )
        .unwrap();
        db.change_file_mark(&ids[..1], Change::Delete { id })
            .unwrap();
        let cleaned = db.file_marks(&ids).unwrap();
        assert!(cleaned.definitions.is_empty() && cleaned.assignments.is_empty());
        assert!(root.join("second.wav").exists());
    }
}
