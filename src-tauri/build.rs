fn main() {
    // The Tauri version references this manifest; invalidate incremental builds too.
    println!("cargo:rerun-if-changed=../package.json");
    // Tauri codegen caches icon bytes in OUT_DIR; track their sources as well.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "bootstrap",
            "list_templates",
            "export_template",
            "save_template",
            "delete_template",
            "activate_template",
            "new_window",
            "import_local",
            "remove_local",
            "reveal_file",
            "open_audio",
            "recent_sources",
            "record_recent_directory",
            "clear_recent_sources",
            "save_labels",
            "latest_annotated",
            "preview_annotation_format",
            "plan_annotation_repair",
            "repair_annotation_format",

            "preview_labels",
            "check_annotations",
            "export_logs",
            "play_audio",
            "stop_audio",
            "playback_status",
            "configure_playback",
            "audio_devices",
            "select_audio_device",
            "save_configuration",
            "import_status_icon",
            "read_status_icon",
            "load_focus_records",
            "save_focus_record",
            "analyze_audio",
            "cancel_audio_analysis",
            "retain_local",
            "open_statistics_session",
            "close_statistics_session",
            "set_statistics_active",
            "start_statistics",
            "statistics_status",
            "cancel_statistics",
        ]),
    ))
    .expect("Tauri build configuration");
}
