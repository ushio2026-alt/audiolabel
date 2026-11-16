use audiolabel_core::{
    config::{self, Template},
    document,
    template_migration::{self as migration, Plan, Request},
    templates::{Library, TemplateRef},
    AppError,
};
use std::{
    fs,
    panic::{catch_unwind, AssertUnwindSafe},
    path::PathBuf,
};
struct Fixture {
    dir: tempfile::TempDir,
    root: PathBuf,
    paths: Vec<PathBuf>,
    old: Template,
    target: Template,
    config: serde_json::Value,
    originals: Vec<(PathBuf, Vec<u8>)>,
}
impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("config");
        fs::create_dir(&root).unwrap();
        let old = config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap())
            .unwrap();
        let mut target = old.clone();
        target.fields[0].identity = Some(old.fields[0].key.clone());
        target.fields[0].key = "word".into();
        for g in &mut target.ui.as_mut().unwrap().groups {
            for i in &mut g.items {
                if i.field == old.fields[0].key {
                    i.field = "word".into();
                }
            }
        }
        target.presentation.as_mut().unwrap().primary_field = "word".into();
        let mut config: serde_json::Value = serde_json::from_str(config::DEFAULT_CONFIG).unwrap();
        config["quickAnnotations"] = serde_json::json!([{"id":"q","name":"preset","templateId":old.id,"binding":"Alt+Digit9","values":{"wake_word":""}}]);
        config::atomic_json(&root.join("settings.json"), &config).unwrap();
        let library = Library::load(&root.join("templates.json"), &old).unwrap();
        library
            .bind(
                &root.join("templates.json"),
                "workspace",
                TemplateRef::from(&old),
            )
            .unwrap();
        let mut paths = vec![];
        for extension in ["tsv", "csv", "json"] {
            let path = dir.path().join(format!("labels.{extension}"));
            let row: document::Row = [
                ("start_sec", "0.000000123"),
                ("end_sec", "1.1234567"),
                ("wake_word", ""),
                ("unknown", "中文\t\"quoted\"\nnext"),
            ]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect();
            let fields = row.keys().cloned().collect::<Vec<_>>();
            let format = audiolabel_core::annotation_files::Format::from_path(&path).unwrap();
            let mut bytes = vec![];
            document::write_document(&mut bytes, &format, &fields, &[row]).unwrap();
            fs::write(&path, bytes).unwrap();
            paths.push(path);
        }
        let originals = paths
            .iter()
            .cloned()
            .chain([root.join("settings.json"), root.join("templates.json")])
            .map(|p| {
                let b = fs::read(&p).unwrap();
                (p, b)
            })
            .collect();
        Self {
            dir,
            root,
            paths,
            old,
            target,
            config,
            originals,
        }
    }
    fn plan(&self) -> Plan {
        migration::plan(
            &self.root,
            Request {
                request_id: None,
                workspace: "workspace".into(),
                current: self.old.clone(),
                candidate: Some(serde_json::to_value(&self.target).unwrap()),
                reference: None,
                expected_revision: 1,
                config: self.config.clone(),
                paths: self.paths.clone(),
            },
            |_| Ok(()),
        )
        .unwrap()
    }
    fn unchanged(&self) {
        for (p, b) in &self.originals {
            assert_eq!(fs::read(p).unwrap(), *b, "{}", p.display());
        }
    }
}
#[test]
fn compatible_performance_preferences_survive_template_migration() {
    for performance in [serde_json::json!({}), serde_json::json!({"catalogConcurrency": 8})] {
        let mut f = Fixture::new();
        f.config["performance"] = performance.clone();
        config::atomic_json(&f.root.join("settings.json"), &f.config).unwrap();
        let before = fs::read(f.root.join("settings.json")).unwrap();
        let plan = f.plan();
        assert_eq!(fs::read(f.root.join("settings.json")).unwrap(), before);
        let (template, saved) = migration::execute(plan, |_| Ok(())).unwrap();
        assert_eq!(saved["performance"], performance);
        assert_eq!(config::load_config(&f.root.join("settings.json")).unwrap(), saved);
        for path in &f.paths {
            let doc = document::read_at(path, &template).unwrap();
            assert_eq!(doc.rows[0]["word"], "");
            assert_eq!(doc.rows[0]["start_sec"], "0.000000123");
        }
    }
}

#[test]
fn preserves_unknown_values_historical_empties_times_and_updates_only_on_commit() {
    let f = Fixture::new();
    let plan = f.plan();
    assert_eq!(plan.summary.files, 3);
    assert_eq!(plan.summary.renames[0].to, "word");
    f.unchanged();
    let mut phases = vec![];
    let (t, c) = migration::execute(plan, |p| {
        phases.push((p.phase.clone(), p.completed, p.total));
        Ok(())
    })
    .unwrap();
    for path in &f.paths {
        let doc = document::read_at(path, &t).unwrap();
        assert_eq!(doc.rows[0]["word"], "");
        assert!(!doc.fields.contains(&"wake_word".into()));
        assert_eq!(doc.rows[0]["start_sec"], "0.000000123");
        assert_eq!(doc.rows[0]["unknown"], "中文\t\"quoted\"\nnext");
    }
    assert_eq!(c["quickAnnotations"][0]["values"]["word"], "");
    assert_eq!(
        Library::load(&f.root.join("templates.json"), &f.old)
            .unwrap()
            .bound("workspace", &f.old)
            .unwrap()
            .revision,
        2
    );
    assert!(phases.iter().any(|p| p.0 == "staging"));
    assert_eq!(phases.last().unwrap().0, "done");
    assert!(migration::read_guard(&f.root).is_ok());
}
#[test]
fn every_stage_and_commit_failure_restores_all_original_bytes_and_allows_replanned_retry() {
    for phase in ["staging", "committing", "markingCommitted"] {
        for index in 0..5 {
            let f = Fixture::new();
            let plan = f.plan();
            let result = migration::execute(plan, |p| {
                if p.phase == phase && p.completed == index {
                    Err(AppError::new("Injected", "failure"))
                } else {
                    Ok(())
                }
            });
            if phase == "markingCommitted" {
                assert!(result.is_ok());
                continue;
            }
            assert_eq!(result.unwrap_err().code, "MigrationRolledBack");
            f.unchanged();
            assert!(migration::read_guard(&f.root).is_ok());
            migration::execute(f.plan(), |_| Ok(())).unwrap();
        }
    }
}
#[test]
fn crash_at_staging_committing_or_marker_is_recovered_idempotently() {
    for (phase, index) in [
        ("staging", 1),
        ("committing", 1),
        ("committing", 4),
        ("markingCommitted", 5),
    ] {
        let f = Fixture::new();
        assert!(
            catch_unwind(AssertUnwindSafe(|| migration::execute(f.plan(), |p| {
                if p.phase == phase && p.completed == index {
                    panic!("simulated process interruption");
                }
                Ok(())
            })))
            .is_err()
        );
        assert!(migration::read_guard(&f.root).is_err());
        migration::recover(&f.root, |_| Ok(())).unwrap();
        migration::recover(&f.root, |_| Ok(())).unwrap();
        f.unchanged();
        migration::execute(f.plan(), |_| Ok(())).unwrap();
    }
}
#[test]
fn crash_after_committed_marker_finishes_cleanup_without_reversing_success() {
    let f = Fixture::new();
    assert!(
        catch_unwind(AssertUnwindSafe(|| migration::execute(f.plan(), |p| {
            if p.phase == "committed" {
                panic!("interrupted after decision");
            }
            Ok(())
        })))
        .is_err()
    );
    migration::recover(&f.root, |_| Ok(())).unwrap();
    let t = Library::load(&f.root.join("templates.json"), &f.old)
        .unwrap()
        .bound("workspace", &f.old)
        .unwrap();
    assert_eq!(t.revision, 2);
    assert_eq!(
        document::read_at(&f.paths[0], &t).unwrap().rows[0]["word"],
        ""
    );
}
#[test]
fn recovery_failure_is_visible_blocks_new_work_and_can_be_retried() {
    let f = Fixture::new();
    let result = migration::execute(f.plan(), |p| {
        if (p.phase == "committing" && p.completed == 1)
            || (p.phase == "rollingBack" && p.completed == 0)
        {
            return Err(AppError::new("Injected", "failure"));
        }
        Ok(())
    });
    assert_eq!(result.unwrap_err().code, "MigrationRecoveryRequired");
    assert!(migration::read_guard(&f.root).is_err());
    migration::recover(&f.root, |_| Ok(())).unwrap();
    f.unchanged();
    migration::execute(f.plan(), |_| Ok(())).unwrap();
}
#[test]
fn rollback_never_overwrites_external_changes_and_reports_the_file() {
    let f = Fixture::new();
    let mut new = None;
    let result = migration::execute(f.plan(), |p| {
        if p.phase == "committing" && p.completed == 1 {
            let path = &f.paths[1];
            new = Some(fs::read(path).unwrap());
            fs::write(path, b"external edit").unwrap();
            return Err(AppError::new("Injected", "stop"));
        }
        Ok(())
    });
    assert_eq!(result.unwrap_err().code, "MigrationRecoveryRequired");
    assert_eq!(fs::read(&f.paths[1]).unwrap(), b"external edit");
    assert!(migration::recover(&f.root, |_| Ok(())).is_err());
    fs::write(&f.paths[1], new.unwrap()).unwrap();
    migration::recover(&f.root, |_| Ok(())).unwrap();
    f.unchanged();
}
#[test]
fn conflicts_locks_and_stale_confirmation_fail_without_publishing() {
    let f = Fixture::new();
    let plan = f.plan();
    fs::write(&f.paths[0], b"external").unwrap();
    assert_eq!(
        migration::execute(plan, |_| Ok(())).unwrap_err().code,
        "MigrationConflict"
    );
    assert!(!f.root.join("template-migration.json").exists());
    let f = Fixture::new();
    let plan = f.plan();
    use fs2::FileExt;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(f.paths[0].with_extension("tsv.audiolabel.lock"))
        .unwrap();
    lock.lock_exclusive().unwrap();
    assert_eq!(
        migration::execute(plan, |_| Ok(())).unwrap_err().code,
        "MigrationRolledBack"
    );
    f.unchanged();
}
#[test]
fn source_missing_is_skipped_and_target_column_collision_fails_fast() {
    let f = Fixture::new();
    let missing = f.dir.path().join("missing.txt");
    let mut request = Request {
        request_id: None,
        workspace: "workspace".into(),
        current: f.old.clone(),
        candidate: Some(serde_json::to_value(&f.target).unwrap()),
        reference: None,
        expected_revision: 1,
        config: f.config.clone(),
        paths: vec![missing.clone(), missing.clone()],
    };
    let plan = migration::plan(&f.root, request, |_| Ok(())).unwrap();
    assert_eq!(plan.summary.files, 0);
    migration::execute(plan, |_| Ok(())).unwrap();
    assert!(!missing.exists());
    let f = Fixture::new();
    let path = &f.paths[2];
    let mut data: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    data["fields"].as_array_mut().unwrap().push("word".into());
    data["rows"][0]["word"] = "keep".into();
    fs::write(path, serde_json::to_vec(&data).unwrap()).unwrap();
    request = Request {
        request_id: None,
        workspace: "workspace".into(),
        current: f.old.clone(),
        candidate: Some(serde_json::to_value(&f.target).unwrap()),
        reference: None,
        expected_revision: 1,
        config: f.config.clone(),
        paths: f.paths.clone(),
    };
    assert!(migration::plan(&f.root, request, |_| Ok(()))
        .err()
        .unwrap()
        .message
        .contains("目标列"));
    assert_eq!(data["rows"][0]["word"], "keep");
}
#[test]
fn json_extra_members_and_absent_cells_are_preserved() {
    let f = Fixture::new();
    let path = f.dir.path().join("sparse.json");
    let data = serde_json::json!({"fields":["start_sec","end_sec","wake_word","unknown"],"rows":[{"start_sec":"0","end_sec":"1","unknown":""}],"metadata":{"kept":true}});
    let original = serde_json::to_vec(&data).unwrap();
    let next = document::rename_payload(
        &path,
        &f.old,
        &original,
        &[("wake_word".into(), "word".into())],
    )
    .unwrap();
    let next: serde_json::Value = serde_json::from_slice(&next).unwrap();
    assert!(next["rows"][0].get("word").is_none());
    assert_eq!(next["metadata"], data["metadata"]);
    assert_eq!(next["rows"][0]["unknown"], "");
}
#[test]
fn independent_field_identity_survives_saved_revisions_and_reverse_migration() {
    let f = Fixture::new();
    let library = Library::load(&f.root.join("templates.json"), &f.old).unwrap();
    let (_, target) = library
        .save(
            &f.root.join("templates.json"),
            serde_json::to_value(&f.target).unwrap(),
            1,
        )
        .unwrap();
    let plan = migration::plan(
        &f.root,
        Request {
            request_id: None,
            workspace: "workspace".into(),
            current: f.old.clone(),
            candidate: None,
            reference: Some(TemplateRef::from(&target)),
            expected_revision: 0,
            config: f.config.clone(),
            paths: f.paths.clone(),
        },
        |_| Ok(()),
    )
    .unwrap();
    let (_, config) = migration::execute(plan, |_| Ok(())).unwrap();
    let plan = migration::plan(
        &f.root,
        Request {
            request_id: None,
            workspace: "workspace".into(),
            current: target,
            candidate: None,
            reference: Some(TemplateRef::from(&f.old)),
            expected_revision: 0,
            config,
            paths: f.paths.clone(),
        },
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(plan.summary.renames[0].from, "word");
    migration::execute(plan, |_| Ok(())).unwrap();
    assert_eq!(
        document::read_at(&f.paths[0], &f.old).unwrap().rows[0]["wake_word"],
        ""
    );
}

#[test]
#[ignore]
fn migration_crash_child() {
    let Some(root) = std::env::var_os("AUDIOLABEL_MIGRATION_FIXTURE") else {
        return;
    };
    let root = PathBuf::from(root);
    let config_root = root.join("config");
    let old =
        config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap()).unwrap();
    let candidate: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("candidate.json")).unwrap()).unwrap();
    let plan = migration::plan(
        &config_root,
        Request {
            request_id: None,
            workspace: "workspace".into(),
            current: old,
            candidate: Some(candidate),
            reference: None,
            expected_revision: 1,
            config: config::load_config(&config_root.join("settings.json")).unwrap(),
            paths: ["tsv", "csv", "json"]
                .map(|extension| root.join(format!("labels.{extension}")))
                .to_vec(),
        },
        |_| Ok(()),
    )
    .unwrap();
    let phase = std::env::var("AUDIOLABEL_MIGRATION_CRASH_PHASE").unwrap();
    let index: usize = std::env::var("AUDIOLABEL_MIGRATION_CRASH_INDEX")
        .unwrap()
        .parse()
        .unwrap();
    migration::execute(plan, |p| {
        if phase == "rollingBack" && p.phase == "committing" && p.completed == 3 {
            return Err(AppError::new("Injected", "start rollback"));
        }
        if p.phase == phase && p.completed == index {
            let orphan = root.join(format!(".audiolabel-{}-writing-orphan", p.id));
            fs::write(orphan, b"interrupted temporary output").unwrap();
            std::process::exit(73);
        }
        Ok(())
    })
    .unwrap();
    panic!("the child did not reach its crash point");
}
#[test]
fn actual_process_termination_recovers_file_locks_and_partial_transactions() {
    for (phase, index) in [
        ("staging", 1),
        ("committing", 1),
        ("markingCommitted", 5),
        ("rollingBack", 3),
        ("committed", 5),
    ] {
        let f = Fixture::new();
        fs::write(
            f.dir.path().join("candidate.json"),
            serde_json::to_vec(&f.target).unwrap(),
        )
        .unwrap();
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "--exact", "migration_crash_child"])
            .env("AUDIOLABEL_MIGRATION_FIXTURE", f.dir.path())
            .env("AUDIOLABEL_MIGRATION_CRASH_PHASE", phase)
            .env("AUDIOLABEL_MIGRATION_CRASH_INDEX", index.to_string())
            .output()
            .unwrap();
        assert_eq!(
            result.status.code(),
            Some(73),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        assert!(migration::read_guard(&f.root).is_err());
        migration::recover(&f.root, |_| Ok(())).unwrap();
        if phase == "committed" {
            let next = Library::load(&f.root.join("templates.json"), &f.old)
                .unwrap()
                .bound("workspace", &f.old)
                .unwrap();
            assert_eq!(next.revision, 2);
        } else {
            f.unchanged();
        }
        assert!(!fs::read_dir(f.dir.path()).unwrap().any(|file| file
            .unwrap()
            .file_name()
            .to_string_lossy()
            .contains("writing-orphan")));
        assert!(migration::read_guard(&f.root).is_ok());
    }
}
#[cfg(unix)]
#[test]
fn rollback_preserves_file_permissions_and_rejects_symbolic_link_targets() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    fs::set_permissions(&f.paths[1], fs::Permissions::from_mode(0o640)).unwrap();
    let result = migration::execute(f.plan(), |p| {
        if p.phase == "committing" && p.completed == 2 {
            Err(AppError::new("Injected", "failure"))
        } else {
            Ok(())
        }
    });
    assert_eq!(result.unwrap_err().code, "MigrationRolledBack");
    assert_eq!(
        fs::metadata(&f.paths[1]).unwrap().permissions().mode() & 0o777,
        0o640
    );
    f.unchanged();
    let original = f.paths[0].clone();
    let linked = f.dir.path().join("link.tsv");
    std::os::unix::fs::symlink(&original, &linked).unwrap();
    let request = Request {
        request_id: None,
        workspace: "workspace".into(),
        current: f.old.clone(),
        candidate: Some(serde_json::to_value(&f.target).unwrap()),
        reference: None,
        expected_revision: 1,
        config: f.config.clone(),
        paths: vec![linked],
    };
    assert!(migration::plan(&f.root, request, |_| Ok(())).is_err());
    f.unchanged();
}
#[test]
fn migration_recovery_rejects_damaged_journals_without_changing_data() {
    let f = Fixture::new();
    fs::write(f.root.join("template-migration.json"), b"not json").unwrap();
    assert_eq!(
        migration::recover(&f.root, |_| Ok(())).unwrap_err().code,
        "MigrationRecoveryRequired"
    );
    f.unchanged();
    assert!(migration::read_guard(&f.root).is_err());
}

#[test]
fn long_unicode_filenames_migrate_without_exceeding_artifact_filename_limits() {
    let mut f = Fixture::new();
    let long = f.dir.path().join(format!("{}.tsv", "很".repeat(80)));
    let original = fs::read(&f.paths[0]).unwrap();
    fs::write(&long, &original).unwrap();
    f.paths[0] = long.clone();
    f.originals.push((long.clone(), original));
    let (t, _) = migration::execute(f.plan(), |_| Ok(())).unwrap();
    let doc = document::read_at(&long, &t).unwrap();
    assert_eq!(doc.rows[0]["word"], "");
    let mut rows = doc.rows;
    // Ordinary form saves supply all required fields; this migration fixture began sparse.
    for field in &t.fields {
        if rows[0].get(&field.key).is_none_or(|value| value.is_empty()) {
            rows[0].insert(field.key.clone(), field.default.clone());
        }
    }
    rows[0].insert("word".into(), "edited".into());
    let saved = document::save_at(&long, &t, &doc.revision, rows, 2.0).unwrap();
    assert_eq!(saved.rows[0]["unknown"], "中文\t\"quoted\"\nnext");
    let repaired = document::repair_at(&long, &t, &saved.revision).unwrap();
    assert_eq!(repaired.document.rows[0]["word"], "edited");
    for entry in fs::read_dir(f.dir.path()).unwrap() {
        assert!(entry.unwrap().file_name().as_encoded_bytes().len() <= 255);
    }
    assert!(fs::read_dir(f.dir.path())
        .unwrap()
        .filter_map(|f| f.ok())
        .any(|f| f.file_name().to_string_lossy().ends_with(".old")));
}

#[test]
fn valid_json_with_a_changed_decision_marker_is_not_trusted() {
    let f = Fixture::new();
    assert!(
        catch_unwind(AssertUnwindSafe(|| migration::execute(f.plan(), |p| {
            if p.phase == "committing" && p.completed == 1 {
                panic!("interruption");
            }
            Ok(())
        })))
        .is_err()
    );
    let path = f.root.join("template-migration.json");
    let original = fs::read(&path).unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&original).unwrap();
    value["journal"]["committed"] = true.into();
    fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
    let before: Vec<_> = f.paths.iter().map(|p| fs::read(p).unwrap()).collect();
    assert_eq!(
        migration::recover(&f.root, |_| Ok(())).unwrap_err().code,
        "MigrationRecoveryRequired"
    );
    assert_eq!(
        f.paths
            .iter()
            .map(|p| fs::read(p).unwrap())
            .collect::<Vec<_>>(),
        before
    );
    fs::write(&path, original).unwrap();
    migration::recover(&f.root, |_| Ok(())).unwrap();
    f.unchanged();
}

#[test]
fn preset_identity_survives_migration_while_closed_workspace_keeps_old_binding() {
    let mut f = Fixture::new();
    f.config["quickAnnotations"][0]["values"]["legacy"] = "untouched".into();
    f.config["quickAnnotations"][0]["fieldIdentities"] =
        serde_json::json!({"orphan": "removed-identity"});
    config::atomic_json(&f.root.join("settings.json"), &f.config).unwrap();
    let path = f.root.join("templates.json");
    Library::load(&path, &f.old)
        .unwrap()
        .bind(&path, "closed-workspace", TemplateRef::from(&f.old))
        .unwrap();
    let (target, config) = migration::execute(f.plan(), |_| Ok(())).unwrap();
    assert_eq!(
        config["quickAnnotations"][0]["fieldIdentities"]["word"],
        "wake_word"
    );
    assert_eq!(config["quickAnnotations"][0]["values"]["word"], "");
    assert_eq!(
        config["quickAnnotations"][0]["values"]["legacy"],
        "untouched"
    );
    assert!(config["quickAnnotations"][0]["fieldIdentities"]
        .get("orphan")
        .is_none());
    assert_eq!(
        Library::load(&path, &f.old)
            .unwrap()
            .bound("closed-workspace", &f.old)
            .unwrap()
            .revision,
        f.old.revision
    );
    let reverse = migration::plan(
        &f.root,
        Request {
            request_id: None,
            workspace: "workspace".into(),
            current: target,
            candidate: None,
            reference: Some(TemplateRef::from(&f.old)),
            expected_revision: 2,
            config,
            paths: f.paths.clone(),
        },
        |_| Ok(()),
    )
    .unwrap();
    let (_, restored) = migration::execute(reverse, |_| Ok(())).unwrap();
    assert_eq!(restored["quickAnnotations"][0]["values"]["wake_word"], "");
    assert_eq!(
        restored["quickAnnotations"][0]["fieldIdentities"]["wake_word"],
        "wake_word"
    );
}

#[test]
fn confirmation_observes_empty_missing_and_unchanged_files_in_the_whole_scope() {
    for initial in [
        None,
        Some(""),
        Some("start_sec\tend_sec\tunknown\n0\t1\tkeep\n"),
    ] {
        for phase in ["before", "staging", "markingCommitted"] {
            let mut f = Fixture::new();
            let omitted = f.dir.path().join("previously-unchanged.tsv");
            if let Some(initial) = initial {
                fs::write(&omitted, initial).unwrap();
            }
            f.paths.push(omitted.clone());
            let plan = f.plan();
            let external = b"start_sec\tend_sec\twake_word\n0\t1\texternal\n";
            if phase == "before" {
                fs::write(&omitted, external).unwrap();
            }
            let result = migration::execute(plan, |p| {
                if p.phase == phase && (phase == "markingCommitted" || p.completed == 1) {
                    fs::write(&omitted, external).unwrap();
                }
                Ok(())
            });
            assert!(
                result.is_err(),
                "{initial:?}, {phase}: stale scope committed"
            );
            f.unchanged();
            assert_eq!(fs::read(&omitted).unwrap(), external);
            assert!(migration::read_guard(&f.root).is_ok());
        }
    }
}

#[cfg(unix)]
#[test]
fn journal_directory_sync_failure_reports_pending_recovery_immediately() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    let plan = f.plan();
    fs::set_permissions(&f.root, fs::Permissions::from_mode(0o300)).unwrap();
    if fs::File::open(&f.root).is_ok() {
        // Privileged test runners may bypass directory read permissions.
        fs::set_permissions(&f.root, fs::Permissions::from_mode(0o700)).unwrap();
        return;
    }
    let result = migration::execute(plan, |_| Ok(()));
    fs::set_permissions(&f.root, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(f.root.join("template-migration.json").exists());
    assert_eq!(result.unwrap_err().code, "MigrationRecoveryRequired");
    f.unchanged();
    migration::recover(&f.root, |_| Ok(())).unwrap();
    f.unchanged();
    assert!(migration::read_guard(&f.root).is_ok());
}

#[test]
fn stale_process_cannot_write_labels_or_settings_after_another_process_migrates() {
    let mut validator = migration::WriteValidator::default();
    let f = Fixture::new();
    drop(validator.write_guard(&f.root, Some("workspace"), &f.old, &f.config).unwrap());
    let (current, config) = migration::execute(f.plan(), |_| Ok(())).unwrap();
    let snapshots: Vec<_> = f.paths.iter().map(|p| fs::read(p).unwrap()).collect();
    assert_eq!(
        validator.write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap_err()
            .code,
        "TemplateConflict"
    );
    assert_eq!(
        validator.write_guard(&f.root, None, &f.old, &f.config)
            .unwrap_err()
            .code,
        "ConfigurationConflict"
    );
    drop(validator.write_guard(&f.root, Some("workspace"), &current, &config).unwrap());
    assert_eq!(
        f.paths
            .iter()
            .map(|p| fs::read(p).unwrap())
            .collect::<Vec<_>>(),
        snapshots
    );
}

#[test]
fn warm_write_validator_rechecks_expected_state_and_workspace() {
    let f = Fixture::new();
    let path = f.root.join("templates.json");
    let library = Library::load(&path, &f.old).unwrap();
    let (library, next) = library
        .save(&path, serde_json::to_value(&f.target).unwrap(), 1)
        .unwrap();
    library
        .bind(&path, "other", TemplateRef::from(&next))
        .unwrap();
    let mut validator = migration::WriteValidator::default();
    for _ in 0..3 {
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap(),
        );
        assert_eq!(
            validator
                .write_guard(&f.root, Some("other"), &f.old, &f.config)
                .unwrap_err()
                .code,
            "TemplateConflict"
        );
        drop(
            validator
                .write_guard(&f.root, Some("other"), &next, &f.config)
                .unwrap(),
        );
        assert_eq!(
            validator
                .write_guard(&f.root, Some("workspace"), &next, &f.config)
                .unwrap_err()
                .code,
            "TemplateConflict"
        );
        let mut stale = f.config.clone();
        stale["workspace"]["leftWidth"] = 289.into();
        assert_eq!(
            validator
                .write_guard(&f.root, None, &f.old, &stale)
                .unwrap_err()
                .code,
            "ConfigurationConflict"
        );
    }
    // One validator can be reused across configuration roots without leaking a binding.
    let other = Fixture::new();
    drop(
        validator
            .write_guard(&other.root, Some("other"), &other.old, &other.config)
            .unwrap(),
    );
}

#[test]
fn warm_write_validator_preserves_lock_and_pending_recovery_checks() {
    use fs2::FileExt;
    let f = Fixture::new();
    let mut validator = migration::WriteValidator::default();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(f.root.join("template-migration.lock"))
        .unwrap();
    let guard = validator
        .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
        .unwrap();
    assert!(lock.try_lock_exclusive().is_err());
    drop(guard);
    lock.try_lock_exclusive().unwrap();
    assert_eq!(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap_err()
            .code,
        "MigrationBusy"
    );
    // A concurrently spawned process can briefly retain this open file description.
    #[cfg(unix)]
    let inherited = lock.try_clone().unwrap();
    FileExt::unlock(&lock).unwrap();
    drop(lock);
    fs::write(f.root.join("template-migration.json"), b"pending").unwrap();
    assert_eq!(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap_err()
            .code,
        "MigrationRecoveryRequired"
    );
    fs::remove_file(f.root.join("template-migration.json")).unwrap();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    #[cfg(unix)]
    drop(inherited);
}

#[test]
fn warm_write_validator_rejects_invalid_unreadable_and_oversized_snapshots_then_retries() {
    let f = Fixture::new();
    let mut validator = migration::WriteValidator::default();
    for name in ["templates.json", "settings.json"] {
        let path = f.root.join(name);
        let bytes = fs::read(&path).unwrap();
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap(),
        );
        for invalid in [b"{".as_slice(), b"{}".as_slice()] {
            fs::write(&path, invalid).unwrap();
            for _ in 0..2 {
                assert!(validator
                    .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                    .is_err());
            }
        }
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .is_err());
        fs::remove_dir(&path).unwrap();
        let file = fs::File::create(&path).unwrap();
        file.set_len(16 * 1024 * 1024 + 1).unwrap();
        assert!(validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .is_err());
        drop(file);
        fs::write(&path, bytes).unwrap();
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap(),
        );
    }
    f.unchanged();
}

#[test]
fn warm_write_validator_handles_missing_files_and_normalized_settings() {
    let f = Fixture::new();
    let mut validator = migration::WriteValidator::default();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    fs::remove_file(f.root.join("templates.json")).unwrap();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.target, &f.config)
            .unwrap(),
    );
    fs::remove_file(f.root.join("settings.json")).unwrap();
    assert_eq!(
        validator
            .write_guard(&f.root, None, &f.old, &f.config)
            .unwrap_err()
            .code,
        "ConfigurationConflict"
    );
    let defaults = config::load_config(&f.root.join("settings.json")).unwrap();
    drop(
        validator
            .write_guard(&f.root, None, &f.old, &defaults)
            .unwrap(),
    );
    let mut legacy = defaults.clone();
    legacy["shortcuts"]["export"] = "Alt+KeyX".into();
    config::atomic_json(&f.root.join("settings.json"), &legacy).unwrap();
    for _ in 0..2 {
        drop(
            validator
                .write_guard(&f.root, None, &f.old, &defaults)
                .unwrap(),
        );
    }
    let mut expected = serde_json::to_vec_pretty(&legacy).unwrap();
    expected.push(b'\n');
    assert_eq!(fs::read(f.root.join("settings.json")).unwrap(), expected);
}

#[test]
#[ignore]
fn freshness_external_writer_child() {
    let Some(root) = std::env::var_os("AUDIOLABEL_FRESHNESS_FIXTURE") else {
        return;
    };
    let root = PathBuf::from(root);
    let name = std::env::var("AUDIOLABEL_FRESHNESS_FILE").unwrap();
    let path = root.join(&name);
    let before = fs::metadata(&path).unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    if name == "settings.json" {
        value["workspace"]["leftWidth"] = 289.into();
    } else {
        value["templates"][0]["fields"][0]["default"] = "机器机器".into();
    }
    let mut bytes = serde_json::to_vec_pretty(&value).unwrap();
    bytes.push(b'\n');
    assert_eq!(bytes.len() as u64, before.len());
    // Atomic replacement by another process, deliberately keeping length and mtime.
    config::atomic_write(&path, &bytes).unwrap();
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(before.modified().unwrap()))
        .unwrap();
}

#[test]
fn warm_write_validator_detects_other_process_same_size_same_mtime_changes() {
    for name in ["settings.json", "templates.json"] {
        let f = Fixture::new();
        let path = f.root.join(name);
        let value: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        config::atomic_json(&path, &value).unwrap();
        let before = fs::metadata(&path).unwrap();
        let mut validator = migration::WriteValidator::default();
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap(),
        );
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "--exact", "freshness_external_writer_child"])
            .env("AUDIOLABEL_FRESHNESS_FIXTURE", &f.root)
            .env("AUDIOLABEL_FRESHNESS_FILE", name)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{} {}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        let after = fs::metadata(&path).unwrap();
        assert_eq!(before.len(), after.len());
        assert_eq!(before.modified().unwrap(), after.modified().unwrap());
        let expected_code = if name == "settings.json" {
            "ConfigurationConflict"
        } else {
            "TemplateConflict"
        };
        assert_eq!(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap_err()
                .code,
            expected_code
        );
        let current = Library::load(&f.root.join("templates.json"), &f.old)
            .unwrap()
            .bound("workspace", &f.old)
            .unwrap();
        let config = config::load_config(&f.root.join("settings.json")).unwrap();
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &current, &config)
                .unwrap(),
        );
        // Even after a successful refresh, the old runtime must still be rejected.
        assert_eq!(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap_err()
                .code,
            expected_code
        );
    }
}


#[test]
fn lazy_validation_defers_unused_revision_rules_but_checks_it_when_bound() {
    let f = Fixture::new();
    let path = f.root.join("templates.json");
    let mut library: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let mut other = serde_json::to_value(&f.old).unwrap();
    other["revision"] = 2.into();
    let valid_other = other.clone();
    other["fields"][0]["kind"] = "not-a-widget-type".into();
    library["templates"].as_array_mut().unwrap().push(other);
    let other_key = audiolabel_core::templates::workspace_identity("other");
    library["bindings"][&other_key] = serde_json::json!({"id": f.old.id, "revision": 2});
    config::atomic_json(&path, &library).unwrap();
    let mut validator = migration::WriteValidator::default();
    // Cold and warm checks allow a healthy workspace, without trusting the other body.
    for _ in 0..2 {
        let _guard = validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap();
        let before = document::read_at(&f.paths[0], &f.old).unwrap();
        let saved = document::save_at(
            &f.paths[0],
            &f.old,
            &before.revision,
            before.rows.clone(),
            2.0,
        )
        .unwrap();
        assert_eq!(saved.rows[0]["wake_word"], "");
        assert_eq!(saved.rows[0]["unknown"], before.rows[0]["unknown"]);
    }
    let selected = config::parse_template(&valid_other).unwrap();
    assert!(validator
        .write_guard(&f.root, Some("other"), &selected, &f.config)
        .is_err());
    // General library/migration loaders must retain full validation.
    assert!(Library::load(&path, &f.old).is_err());
    let mut incomplete = serde_json::json!({"id": f.old.id, "revision": 2});
    library["templates"][1] = incomplete.clone();
    config::atomic_json(&path, &library).unwrap();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    assert!(validator
        .write_guard(&f.root, Some("other"), &selected, &f.config)
        .is_err());
    incomplete = valid_other;
    library["templates"][1] = incomplete;
    config::atomic_json(&path, &library).unwrap();
    drop(
        validator
            .write_guard(&f.root, Some("other"), &selected, &f.config)
            .unwrap(),
    );
}

#[test]
fn lazy_validation_rejects_ambiguous_index_and_dangling_bindings_in_any_workspace() {
    let f = Fixture::new();
    let path = f.root.join("templates.json");
    let original: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let mut cases = Vec::new();
    let mut duplicate = original.clone();
    duplicate["templates"]
        .as_array_mut()
        .unwrap()
        .push(original["templates"][0].clone());
    cases.push(duplicate);
    let mut dangling = original.clone();
    dangling["bindings"]["unused-workspace"] = serde_json::json!({"id": f.old.id, "revision": 99});
    cases.push(dangling);
    let mut missing_identity = original.clone();
    missing_identity["templates"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({"revision": 2}));
    cases.push(missing_identity);
    let mut invalid_identity = original.clone();
    invalid_identity["templates"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({"id":"", "revision": 2}));
    cases.push(invalid_identity);
    let mut empty = original.clone();
    empty["templates"] = serde_json::json!([]);
    cases.push(empty);
    let mut too_many = original.clone();
    too_many["templates"] = serde_json::Value::Array(
        (1..=129)
            .map(|revision| serde_json::json!({"id":"unused", "revision":revision}))
            .collect(),
    );
    cases.push(too_many);
    let mut validator = migration::WriteValidator::default();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    for value in cases {
        config::atomic_json(&path, &value).unwrap();
        assert!(validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .is_err());
        config::atomic_json(&path, &original).unwrap();
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
                .unwrap(),
        );
    }
}

#[test]
fn lazy_validation_rechecks_same_revision_body_after_unrelated_changes() {
    let f = Fixture::new();
    let path = f.root.join("templates.json");
    let mut value: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let mut other = value["templates"][0].clone();
    other["revision"] = 2.into();
    value["templates"].as_array_mut().unwrap().push(other);
    config::atomic_json(&path, &value).unwrap();
    let mut validator = migration::WriteValidator::default();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    value["templates"][1]["name"] = "unrelated change".into();
    config::atomic_json(&path, &value).unwrap();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
    let original = value["templates"][0].clone();
    value["templates"][0]["fields"][0]["default"] = "changed".into();
    config::atomic_json(&path, &value).unwrap();
    assert_eq!(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap_err()
            .code,
        "TemplateConflict"
    );
    // A malformed current body must not reuse the previously validated revision number.
    value["templates"][0]["fields"] = serde_json::json!([]);
    config::atomic_json(&path, &value).unwrap();
    assert!(validator
        .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
        .is_err());
    value["templates"][0] = original;
    config::atomic_json(&path, &value).unwrap();
    drop(
        validator
            .write_guard(&f.root, Some("workspace"), &f.old, &f.config)
            .unwrap(),
    );
}

#[test]
fn lazy_validation_preserves_legacy_revision_default_and_normalization() {
    let f = Fixture::new();
    let path = f.root.join("templates.json");
    let mut value: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    value["templates"][0]
        .as_object_mut()
        .unwrap()
        .remove("revision");
    value["templates"][0].as_object_mut().unwrap().remove("ui");
    let expected = config::parse_template(&value["templates"][0]).unwrap();
    config::atomic_json(&path, &value).unwrap();
    let full = Library::load(&path, &f.old)
        .unwrap()
        .bound("workspace", &f.old)
        .unwrap();
    assert_eq!(
        serde_json::to_value(full).unwrap(),
        serde_json::to_value(&expected).unwrap()
    );
    let mut validator = migration::WriteValidator::default();
    for _ in 0..2 {
        drop(
            validator
                .write_guard(&f.root, Some("workspace"), &expected, &f.config)
                .unwrap(),
        );
    }
}

#[test]
fn native_canonical_configuration_root_accepts_read_guards_and_planning() {
    let f = Fixture::new();
    let root = f.root.canonicalize().unwrap();
    let guard = migration::read_guard(&root).expect("native canonical root must be usable, including Windows verbatim prefixes");
    drop(guard);
    f.plan();
    f.unchanged();
}

#[test]
fn already_renamed_documents_keep_target_values_when_applying_a_new_template() {
    let f = Fixture::new();
    // A schema-sync tool has already converted one file, but not the workspace binding.
    let path = &f.paths[0];
    let mut doc = document::read_for_check(path, &f.old).unwrap();
    doc.rows[0].insert("wake_word".into(), "keep target value".into());
    let mut original = Vec::new();
    document::write_document(&mut original, &audiolabel_core::annotation_files::Format::Tsv, &doc.fields, &doc.rows).unwrap();
    let converted = document::rename_payload(path, &f.old, &original, &[("wake_word".into(), "word".into())]).unwrap();
    fs::write(path, &converted).unwrap();
    let plan = f.plan();
    assert_eq!(fs::read(path).unwrap(), converted, "planning is read-only");
    migration::execute(plan, |_| Ok(())).unwrap();
    assert_eq!(fs::read(path).unwrap(), converted, "already-renamed data must be byte-identical");
    for path in &f.paths {
        let doc = document::read_for_check(path, &f.target).unwrap();
        assert!(doc.fields.contains(&"word".into()));
        assert!(!doc.fields.contains(&"wake_word".into()));
        assert_eq!(doc.rows[0]["word"], if path == &f.paths[0] { "keep target value" } else { "" });
    }
}
