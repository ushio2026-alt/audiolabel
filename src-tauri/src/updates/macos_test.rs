// Exercise Tauri's real bundle swap without installing or launching AudioLabel.
use super::*;
use serde_json::json;
use std::{fs, path::Path, process::Command};

#[test]
#[ignore = "Requires npm ci and the macOS tar utility"]
fn signed_update_replaces_only_the_temporary_bundle() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let bundle = root.join("AudioLabel.app");
    let binary = bundle.join("Contents/MacOS/AudioLabel");
    fs::create_dir_all(binary.parent().unwrap()).unwrap();
    fs::write(&binary, "updated").unwrap();
    let archive = root.join("update.app.tar.gz");
    assert!(Command::new("/usr/bin/tar")
        .current_dir(root)
        .env("COPYFILE_DISABLE", "1")
        .arg("-czf")
        .arg(&archive)
        .arg("AudioLabel.app")
        .status()
        .unwrap()
        .success());
    fs::write(&binary, "original").unwrap();

    let cli =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../node_modules/@tauri-apps/cli/tauri.js");
    let signer = |args: &[&str]| {
        assert!(Command::new("node")
            .current_dir(root)
            .arg(&cli)
            .arg("signer")
            .args(args)
            .output()
            .unwrap()
            .status
            .success());
    };
    signer(&["generate", "--ci", "-w", "test.key"]);
    signer(&[
        "sign",
        "-f",
        "test.key",
        "-p",
        "",
        "--app-version",
        "1.2.3",
        "update.app.tar.gz",
    ]);
    let key = fs::read_to_string(root.join("test.key.pub")).unwrap();
    let sig = fs::read_to_string(root.join("update.app.tar.gz.sig")).unwrap();
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey":key.trim(),"requireSignedVersion":true}),
    );
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    assert_eq!(
        tauri_plugin_updater::extract_path_from_executable(&binary).unwrap(),
        bundle
    );
    let update = app
        .updater_builder()
        .executable_path(&binary)
        .endpoints(vec![https("https://example.org/latest.json").unwrap()])
        .unwrap()
        .build()
        .unwrap()
        .restore_update(json!({
            "version":"1.2.3","url":"https://example.org/update.app.tar.gz","signature":sig.trim()
        }))
        .unwrap()
        .unwrap();
    let bytes = fs::read(archive).unwrap();
    let mut modified = bytes.clone();
    modified[0] ^= 1;
    assert!(matches!(
        update.install(modified),
        Err(tauri_plugin_updater::Error::Minisign(_))
    ));
    assert_eq!(fs::read_to_string(&binary).unwrap(), "original");
    update.install(bytes).unwrap();
    assert_eq!(fs::read_to_string(&binary).unwrap(), "updated");
}
