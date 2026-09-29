fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "bootstrap",
            "new_window",
            "import_local",
            "remove_local",
            "open_audio",
            "recent_sources",
            "record_recent_directory",
            "clear_recent_sources",
            "save_labels",
            "export_labels",
            "export_logs",
            "play_audio",
            "stop_audio",
            "playback_status",
            "configure_playback",
            "audio_devices",
            "select_audio_device",
            "save_configuration",
            "analyze_audio",
            "retain_local",
        ]),
    ))
    .expect("Tauri build configuration");
}
