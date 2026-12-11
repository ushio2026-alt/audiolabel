use audiolabel_core::{activity::ActivityChanges, config, database::Database, document::{self, Row}};
use std::path::Path;
fn template() -> config::Template {
    config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap()).unwrap()
}
fn row(template: &config::Template, word: &str) -> Row {
    let mut row: Row = template.fields.iter().map(|f| (f.key.clone(), f.default.clone())).collect();
    row.extend([("start_sec".into(), "0.000".into()), ("end_sec".into(), "1.000".into()), ("duration_sec".into(), "1.000".into()), ("wake_word".into(), word.into())]);
    row
}
#[test]
fn committed_changes_preserve_duplicates_edit_values_undo_and_conflicts() {
    let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("a.tsv"); let t = template();
    let empty = document::read_at(&path, &t).unwrap();
    let original = vec![row(&t, "same"), row(&t, "same")];
    let (saved, added) = document::save_with_activity_at(&path, &t, &empty.revision, original, 2.).unwrap();
    assert_eq!((added.before, added.after, added.removed.count, added.added.count), (0, 2, 0, 2));
    let (deleted, changes) = document::save_with_activity_at(&path, &t, &saved.revision, vec![saved.rows[0].clone()], 2.).unwrap();
    assert_eq!((changes.removed.count, changes.added.count), (1, 0));
    let mut edited = deleted.rows.clone(); edited[0].insert("note".into(), "updated note".into());
    let (updated, changes) = document::save_with_activity_at(&path, &t, &deleted.revision, edited, 2.).unwrap();
    assert_eq!((changes.before, changes.after, changes.removed.count, changes.added.count), (1, 1, 1, 1));
    assert_eq!(changes.added.rows[0].fields[0].key, "note");
    assert_eq!(changes.added.rows[0].fields[0].value, "updated note");
    assert_eq!(changes.removed.rows[0].fields[0].value, "");
    let (_, undo) = document::save_with_activity_at(&path, &t, &updated.revision, deleted.rows.clone(), 2.).unwrap();
    assert_eq!(undo.added, changes.removed); assert_eq!(undo.removed, changes.added);
    let bytes = std::fs::read(&path).unwrap();
    assert!(document::save_with_activity_at(&path, &t, &empty.revision, vec![], 2.).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
}
#[test]
fn details_survive_reopen_old_writers_and_pruning_without_changing_v4_tables() {
    let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("index.db"); let t = template();
    let db = Database::open(&path).unwrap(); let id = db.register(Path::new("/fixture/a.wav"), "a.wav").unwrap();
    let changes = ActivityChanges::between(&[], &[row(&t, "word")], &t);
    db.record_annotation_with_changes(&id, "one", 1, "save", &changes, Some(17)).unwrap(); drop(db);
    let db = Database::open(&path).unwrap(); assert_eq!(db.annotation_activity().unwrap()[0].changes, Some(changes));
    assert_eq!(db.annotation_activity().unwrap()[0].ordinal, Some(17));
    db.record_annotation_deletion(&id, "deleted", Some(17)).unwrap();
    assert_eq!(db.annotation_activity().unwrap()[0].ordinal, Some(17));
    let legacy = rusqlite::Connection::open(&path).unwrap();
    assert_eq!(legacy.query_row("PRAGMA user_version", [], |r| r.get::<_,u32>(0)).unwrap(), 4);
    legacy.execute("INSERT INTO annotation_activity(asset_id,action,revision,row_count) VALUES(?1,'legacy','two',2)", [&id]).unwrap();
    assert!(db.annotation_activity().unwrap()[0].changes.is_none());
    assert!(db.annotation_activity().unwrap()[0].ordinal.is_none());
    for i in 0..1000 { db.record_annotation(&id, &i.to_string(), 1, "save").unwrap(); }
    assert_eq!(db.annotation_activity().unwrap().len(), 1000);
    assert_eq!(legacy.query_row("SELECT count(*) FROM annotation_activity_details", [], |r| r.get::<_,usize>(0)).unwrap(), 0);
}
#[test]
fn previews_are_bounded_and_oversized_metadata_cannot_partially_commit() {
    let dir = tempfile::tempdir().unwrap(); let db = Database::open(&dir.path().join("index.db")).unwrap(); let t = template();
    let rows: Vec<_> = (0..10).map(|i| row(&t, &format!("{i}{}", "語".repeat(400)))).collect();
    let mut changes = ActivityChanges::between(&[], &rows, &t);
    assert_eq!(changes.added.count, 10); assert_eq!(changes.added.rows.len(), 3);
    assert!(changes.added.rows.iter().all(|r| r.truncated && r.fields.len() <= 6 && r.fields.iter().all(|f| f.value.chars().count() <= 80)));
    assert!(serde_json::to_vec(&changes).unwrap().len() <= 32768);
    let id = db.register(Path::new("/fixture/a.wav"), "a.wav").unwrap();
    changes.added.rows[0].fields[0].value = "x".repeat(32769);
    assert!(db.record_annotation_with_changes(&id, "bad", 10, "save", &changes, Some(17)).is_err());
    assert!(db.annotation_activity().unwrap().is_empty());
    assert!(db.latest_annotated(&[id]).unwrap().is_none());
}
