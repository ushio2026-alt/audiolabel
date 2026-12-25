fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=native/mac_open_with.m");
        println!("cargo:rerun-if-changed=native/mac_fonts.m");
        cc::Build::new().file("native/mac_open_with.m").file("native/mac_fonts.m").flag("-fobjc-arc").compile("al_open_with");
        println!("cargo:rustc-link-lib=framework=CoreText");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=CoreServices");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=native/windows_open_with.cpp");
        println!("cargo:rerun-if-changed=native/windows_fonts.cpp");
        cc::Build::new().cpp(true).file("native/windows_open_with.cpp").file("native/windows_fonts.cpp").compile("al_shell_handlers");
        for lib in ["shell32", "shlwapi", "ole32", "uuid", "gdiplus", "user32", "gdi32", "dwrite"] { println!("cargo:rustc-link-lib={lib}"); }
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rerun-if-changed=native/linux_open_with.c");
        println!("cargo:rerun-if-changed=native/linux_fonts.c");
        let gtk = pkg_config::Config::new().probe("gtk+-3.0").expect("GTK 3 development files");
        cc::Build::new().file("native/linux_open_with.c").file("native/linux_fonts.c").includes(gtk.include_paths).compile("al_gtk_applications");
    }
    // The Tauri version references this manifest; invalidate incremental builds too.
    println!("cargo:rerun-if-changed=../package.json");
    // Tauri codegen caches icon bytes in OUT_DIR; track their sources as well.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "check_app_update",
            "install_app_update",
            "bootstrap",
            "system_fonts",
            "update_native_menu",
            "clear_native_menu",
            "list_templates",
            "template_usage",
            "template_workspace_details",
            "export_template",
            "save_template",
            "delete_template",
            "activate_template",
            "plan_template_migration",
            "apply_template_migration",
            "template_migration_status",
            "recover_template_migration",
            "refresh_template_workspace",
            "new_window",
            "import_local",
            "remove_local",
            "file_marks",
            "open_file_with",
            "file_applications",
            "reveal_file",
            "open_audio",
            "recent_sources",
            "record_recent_directory",
            "clear_recent_sources",
            "save_labels",
            "first_available_audio",
            "latest_annotated",
            "preview_annotation_format",
            "plan_annotation_repair",
            "repair_annotation_format",
            "repair_annotation_batch",
            "cancel_annotation_repair",
            "plan_annotation_deletion",
            "delete_annotation_file",

            "preview_labels",
            "check_annotations",
            "read_file_summaries",
            "export_logs",
            "export_workspace_annotations",
            "play_audio",
            "stop_audio",
            "playback_status",
            "measure_rms",
            "cancel_rms",
            "measure_selection_peak",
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
