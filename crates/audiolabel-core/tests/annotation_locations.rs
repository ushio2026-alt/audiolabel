use audiolabel_core::{annotation_files::AnnotationFiles, config};
use serde_json::json;
use std::path::Path;
fn template() -> config::Template {
    let mut t: config::Template = serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap();
    t.fields.clear();
    t
}
fn labels(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(
        path,
        format!("start_sec\tend_sec\tduration_sec\tlegacy\tempty\n0\t1\t1.000\t{text}\t\n"),
    )
    .unwrap();
}
fn settings(input: &Path, output: &Path, depth: usize) -> AnnotationFiles {
    AnnotationFiles::from_config(&json!({"annotation":{"readLocations":[{"directory":input,"depth":depth}],"saveDirectory":output}})).unwrap()
}
#[test]
fn ordered_depth_search_reports_ambiguity_and_output_takes_priority() {
    let d = tempfile::tempdir().unwrap();
    let audio = d.path().join("audio/same.wav");
    let first = d.path().join("first");
    let second = d.path().join("second");
    let output = d.path().join("output");
    labels(&first.join("nested/same.txt"), "first");
    labels(&second.join("same.txt"), "second");
    let make = |depth| {
        AnnotationFiles::from_config(&json!({"annotation":{"readLocations":[{"directory":first,"depth":depth},{"directory":second,"depth":0}],"saveDirectory":output}})).unwrap()
    };
    assert_eq!(
        make(0).read(&audio, &template()).unwrap().rows[0]["legacy"],
        "second"
    );
    let s = make(1);
    assert_eq!(
        s.read(&audio, &template()).unwrap().rows[0]["legacy"],
        "first"
    );
    labels(&first.join("another/same.txt"), "ambiguous");
    assert_eq!(
        s.read(&audio, &template()).unwrap_err().code,
        "AmbiguousAnnotation"
    );
    labels(&s.output_path(&audio), "saved");
    assert_eq!(
        s.read(&audio, &template()).unwrap().rows[0]["legacy"],
        "saved"
    );
    std::fs::write(s.output_path(&audio), "invalid\n").unwrap();
    assert!(
        s.read(&audio, &template()).is_err(),
        "invalid output must not fall back to stale input"
    );
}
#[test]
fn first_save_preserves_unknown_columns_and_source_and_uses_output_on_reopen() {
    let d = tempfile::tempdir().unwrap();
    let audio = d.path().join("audio/same.wav");
    let input = d.path().join("input");
    let s = settings(&input, &d.path().join("output"), 0);
    let t = template();
    let source = input.join("same.txt");
    labels(&source, "原始值");
    let before = std::fs::read(&source).unwrap();
    let current = s.read(&audio, &t).unwrap();
    let mut rows = current.rows.clone();
    rows[0].insert("legacy".into(), "修改值".into());
    let (saved, _) = s
        .save(&audio, &t, &current.revision, rows.clone(), 2.)
        .unwrap();
    assert_eq!(saved.rows, rows);
    assert!(saved.fields.contains(&"empty".into()));
    assert_eq!(std::fs::read(&source).unwrap(), before);
    assert_eq!(
        std::fs::read_dir(&input).unwrap().count(),
        1,
        "read-only input needs no lock or backup files"
    );
    assert_eq!(s.read(&audio, &t).unwrap().revision, saved.revision);
    labels(&source, "旧源更新");
    assert_eq!(s.read(&audio, &t).unwrap().rows, rows);
    s.save(&audio, &t, &saved.revision, saved.rows, 2.).unwrap();
    assert_ne!(
        s.output_path(&audio),
        s.output_path(&d.path().join("other/same.wav"))
    );
}
#[test]
fn changed_input_or_new_output_rejects_stale_first_save() {
    for target_changes in [false, true] {
        let d = tempfile::tempdir().unwrap();
        let audio = d.path().join("audio/same.wav");
        let input = d.path().join("input");
        let s = settings(&input, &d.path().join("output"), 0);
        let t = template();
        let source = input.join("same.txt");
        labels(&source, "before");
        let draft = s.read(&audio, &t).unwrap();
        let changed = if target_changes {
            s.output_path(&audio)
        } else {
            source.clone()
        };
        labels(&changed, "external");
        let original = std::fs::read(&changed).unwrap();
        assert_eq!(
            s.save(&audio, &t, &draft.revision, draft.rows, 2.)
                .unwrap_err()
                .code,
            "RevisionConflict"
        );
        assert_eq!(std::fs::read(&changed).unwrap(), original);
        if !target_changes {
            assert!(!s.output_path(&audio).exists());
        }
    }
}
#[test]
fn failed_output_retains_input_and_legacy_config_keeps_exact_grouped_path() {
    let d = tempfile::tempdir().unwrap();
    let audio = d.path().join("audio/same.wav");
    let input = d.path().join("input");
    labels(&input.join("same.txt"), "keep");
    let output = d.path().join("output");
    let s = settings(&input, &output, 0);
    let t = template();
    let draft = s.read(&audio, &t).unwrap();
    std::fs::write(&output, "block").unwrap();
    assert!(s.save(&audio, &t, &draft.revision, draft.rows, 2.).is_err());
    assert_eq!(std::fs::read_to_string(&output).unwrap(), "block");
    assert!(std::fs::read_to_string(input.join("same.txt"))
        .unwrap()
        .contains("keep"));
    let legacy = AnnotationFiles::from_config(&json!({"annotation":{"directory":input}})).unwrap();
    labels(&legacy.path(&audio), "legacy");
    assert_eq!(legacy.output_path(&audio), legacy.path(&audio));
    assert_eq!(legacy.read(&audio, &t).unwrap().rows[0]["legacy"], "legacy");
}
#[test]
fn fresh_open_rechecks_cached_directory_and_respects_audio_relative_locations() {
    let d = tempfile::tempdir().unwrap();
    let audio = d.path().join("same.wav");
    let input = d.path().join("input");
    let s = settings(&input, &d.path().join("output"), 1);
    labels(&input.join("a/same.txt"), "first");
    assert!(s.resolve(&audio).unwrap().ends_with("a/same.txt"));
    labels(&input.join("b/same.txt"), "second");
    assert_eq!(
        s.resolve_fresh(&audio).unwrap_err().code,
        "AmbiguousAnnotation"
    );
    let relative=AnnotationFiles::from_config(&json!({"annotation":{"readLocations":[{"directory":null,"depth":0}],"saveDirectory":d.path().join("saved")}})).unwrap();
    labels(&audio.with_extension("txt"), "sibling");
    assert_eq!(
        relative.read(&audio, &template()).unwrap().rows[0]["legacy"],
        "sibling"
    );
}
