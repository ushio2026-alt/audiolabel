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
pub struct MarkImage {
    pub id: String,
    pub name: String,
    pub data: String,
}
#[derive(Serialize)]
pub struct Marks {
    pub images: Vec<MarkImage>,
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
    AddImage {
        id: String,
        name: String,
        data: String,
    },
    DeleteImage {
        id: String,
    },
    Clear {
        file_id: String,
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

fn validate_image(id: &str, name: &str, data: &str) -> Result<()> {
    use base64::Engine;
    let invalid = || AppError::new("InvalidMarkImage", "自定义图标图片无效");
    let key = id.strip_prefix("custom:").ok_or_else(invalid)?;
    if uuid::Uuid::parse_str(key).is_err()
        || name.is_empty()
        || name.chars().count() > 64
        || name.chars().any(char::is_control)
        || data.len() > 32 * 1024
    {
        return Err(invalid());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(
            data.strip_prefix("data:image/png;base64,")
                .ok_or_else(invalid)?,
        )
        .map_err(|_| invalid())?;
    let decoder =
        png::Decoder::new_with_limits(bytes.as_slice(), png::Limits { bytes: 128 * 1024 });
    let mut reader = decoder.read_info().map_err(|_| invalid())?;
    if reader.info().width != 64
        || reader.info().height != 64
        || reader.info().animation_control.is_some()
    {
        return Err(invalid());
    }
    let mut buffer = vec![0; reader.output_buffer_size()];
    reader.next_frame(&mut buffer).map_err(|_| invalid())?;
    Ok(())
}

impl Database {
    pub fn marked_file_ids(&self, files: &[String]) -> Result<std::collections::HashSet<String>> {
        let mut query = self.connection.prepare("SELECT DISTINCT asset_id FROM file_mark_assignments WHERE asset_id IN (SELECT value FROM json_each(?1))")?;
        let rows = query.query_map([serde_json::to_string(files)?], |row| row.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn file_marks(&self, files: &[String]) -> Result<Marks> {
        let tx = self.connection.unchecked_transaction()?;
        let images = tx
            .prepare("SELECT id,name,data FROM file_mark_images ORDER BY rowid DESC")?
            .query_map([], |r| {
                Ok(MarkImage {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    data: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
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
            images,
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
                || !(valid_icon(icon)
                    || tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM file_mark_images WHERE id=?1)",
                        [icon],
                        |r| r.get(0),
                    )?)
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
            Change::AddImage { id, name, data } => {
                validate_image(&id, name.trim(), &data)?;
                if tx.query_row("SELECT COUNT(*) FROM file_mark_images", [], |r| {
                    r.get::<_, usize>(0)
                })? >= 32
                {
                    return Err(AppError::new("MarkImageLimit", "最多可上传 32 张标记图片"));
                }
                tx.execute(
                    "INSERT INTO file_mark_images(id,name,data) VALUES (?1,?2,?3)",
                    params![id, name.trim(), data],
                )?;
            }
            Change::DeleteImage { id } => {
                if tx.execute("DELETE FROM file_mark_images WHERE id=?1", [&id])? > 0 {
                    tx.execute("UPDATE file_marks SET icon='tag' WHERE icon=?1", [&id])?;
                }
            }
            Change::Clear { file_id } => {
                if !files.contains(&file_id) {
                    return Err(AppError::new("StaleWorkspace", "文件已离开当前工作区"));
                }
                tx.execute(
                    "DELETE FROM file_mark_assignments WHERE asset_id=?1",
                    [&file_id],
                )?;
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
    fn custom_images_survive_reopen_and_clearing_a_file_preserves_other_files() {
        use base64::Engine;
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("index.db");
        let mut db = Database::open(&db_path).unwrap();
        let files: Vec<_> = ["a.wav", "b.wav"]
            .iter()
            .map(|name| db.register(&tmp.path().join(name), name).unwrap())
            .collect();
        let id = format!("custom:{}", uuid::Uuid::new_v4());
        let add_image = |data: String| Change::AddImage {
            id: id.clone(),
            name: "My image".into(),
            data,
        };
        assert!(db
            .change_file_mark(&files, add_image("data:image/png;base64,AAAA".into()))
            .is_err());
        let mut png = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut png, 64, 64);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.write_header()
                .unwrap()
                .write_image_data(&vec![130; 64 * 64 * 4])
                .unwrap();
        }
        let data = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(png)
        );
        db.change_file_mark(&files, add_image(data.clone()))
            .unwrap();
        for name in ["Listen", "Review"] {
            db.change_file_mark(
                &files,
                Change::Create {
                    name: name.into(),
                    icon: id.clone(),
                    file_id: Some(files[0].clone()),
                },
            )
            .unwrap();
        }
        drop(db);
        let mut db = Database::open(&db_path).unwrap();
        let snapshot = db.file_marks(&files).unwrap();
        assert_eq!(snapshot.images[0].data, data);
        let mark = snapshot.definitions[0].id.clone();
        db.change_file_mark(
            &files,
            Change::Assign {
                id: mark.clone(),
                file_id: files[1].clone(),
                selected: true,
            },
        )
        .unwrap();
        assert!(db
            .change_file_mark(
                &files[..1],
                Change::Clear {
                    file_id: files[1].clone()
                }
            )
            .is_err());
        db.change_file_mark(
            &files,
            Change::Clear {
                file_id: files[0].clone(),
            },
        )
        .unwrap();
        db.change_file_mark(&files, Change::DeleteImage { id: id.clone() })
            .unwrap();
        let snapshot = db.file_marks(&files).unwrap();
        assert!(snapshot.images.is_empty());
        assert_eq!(snapshot.definitions.len(), 2);
        assert!(snapshot.definitions.iter().all(|m| m.icon == "tag"));
        assert!(!snapshot.assignments.contains_key(&files[0]));
        assert_eq!(snapshot.assignments[&files[1]], [mark]);
        assert!(db
            .change_file_mark(
                &files,
                Change::Create {
                    name: "Stale".into(),
                    icon: id,
                    file_id: None
                }
            )
            .is_err());
    }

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
