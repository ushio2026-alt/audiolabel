#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod log_export;
mod playback;

use audiolabel_core::{
    audio::{AudioData, AudioSnapshot},
    audio_cache::AudioCache,
    config::{self, Template},
    database::Database,
    document::{self, Document, Row},
    project::{FileItem, Project},
    AppError, Result,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::Manager;

struct Runtime {
    config: Value,
    template: Template,
    project: Project,
    database: Database,
    loaded: Option<(String, AudioData)>,
    audio_cache: AudioCache,
    config_dir: PathBuf,
    log_dir: PathBuf,
    warnings: Vec<String>,
}
struct State {
    runtime: Arc<Mutex<Runtime>>,
    player: Arc<playback::Player>,
    _log_guard: tracing_appender::non_blocking::WorkerGuard,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    platform: &'static str,
    config: Value,
    template: Template,
    config_path: String,
    template_path: String,
    log_path: String,
    warnings: Vec<String>,
    agent_available: bool,
    task_source_available: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    audio: AudioSnapshot,
    document: Option<Document>,
    document_error: Option<String>,
}
#[derive(Serialize)]
struct Saved {
    document: Document,
    warnings: Vec<String>,
}

async fn job<T: Send + 'static>(
    state: &State,
    operation: &'static str,
    f: impl FnOnce(&mut Runtime) -> Result<T> + Send + 'static,
) -> Result<T> {
    let runtime = state.runtime.clone();
    tauri::async_runtime::spawn_blocking(move || {
        static NEXT_REQUEST: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let request_id = NEXT_REQUEST.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let span = tracing::info_span!("command", operation, request_id, process_id = std::process::id());
        let _entered = span.enter();
        tracing::trace!("Command started");
        let start=std::time::Instant::now();
        let mut guard = runtime.lock().map_err(|_|AppError::new("Runtime","运行状态不可用，请重启应用"))?;
        let result=f(&mut guard);
        match &result {
            Ok(_)=>tracing::debug!(operation,elapsed_ms=start.elapsed().as_millis() as u64,"Command completed"),
            Err(e)=>tracing::warn!(operation,error_code=%e.code,elapsed_ms=start.elapsed().as_millis() as u64,"Command failed"),
        }
        result
    }).await.map_err(|_| {
        tracing::error!(operation, "Background command terminated unexpectedly");
        AppError::new("Runtime","后台任务异常")
    })?
}
#[tauri::command]
async fn bootstrap(state: tauri::State<'_, State>) -> Result<Bootstrap> {
    job(&state, "bootstrap", |r| {
        Ok(Bootstrap {
            platform: std::env::consts::OS,
            config: r.config.clone(),
            template: r.template.clone(),
            config_path: r.config_dir.join("settings.json").display().to_string(),
            template_path: r.config_dir.join("template.json").display().to_string(),
            log_path: r.log_dir.display().to_string(),
            warnings: r.warnings.clone(),
            agent_available: false,
            task_source_available: false,
        })
    })
    .await
}
#[tauri::command]
async fn import_local(state: tauri::State<'_, State>, paths: Vec<String>) -> Result<Vec<FileItem>> {
    state.player.stop()?;
    job(&state, "import_local", move |r| {
        let enabled = r.config["sources"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["kind"] == "local" && s["enabled"] == true);
        if !enabled {
            return Err(AppError::new("SourceDisabled", "本地输入源已在配置中关闭"));
        }
        let catalog = r.project.import_catalog(paths, &r.database, &r.template)?;

        tracing::info!(
            event = "project.imported",
            file_count = catalog.len(),
            "Local source imported"
        );
        Ok(catalog)
    })
    .await
}
#[tauri::command]
async fn remove_local(state: tauri::State<'_, State>, file_id: String) -> Result<Vec<FileItem>> {
    state.player.stop()?;
    job(&state, "remove_local", move |r| {
        let removed = r.project.path(&file_id)?;
        r.project.remove(&file_id)?;
        r.audio_cache.retain(|path| path != removed);
        if r.loaded.as_ref().is_some_and(|(id, _)| *id == file_id) {
            r.loaded = None;
        }
        Ok(r.project.catalog(&r.template))
    })
    .await
}
#[tauri::command]
async fn recent_sources(
    state: tauri::State<'_, State>,
) -> Result<Vec<audiolabel_core::database::RecentSource>> {
    job(&state, "recent_sources", |r| r.database.recent_sources()).await
}
#[tauri::command]
async fn record_recent_directory(
    state: tauri::State<'_, State>,
    path: String,
) -> Result<Vec<audiolabel_core::database::RecentSource>> {
    job(&state, "record_recent_directory", move |r| {
        r.database.record_directory(std::path::Path::new(&path))?;
        r.database.recent_sources()
    })
    .await
}
#[tauri::command]
async fn clear_recent_sources(state: tauri::State<'_, State>) -> Result<()> {
    job(&state, "clear_recent_sources", |r| {
        r.database.clear_recent_sources()
    })
    .await
}
#[tauri::command]
async fn open_audio(state: tauri::State<'_, State>, file_id: String) -> Result<Opened> {
    state.player.stop()?;
    job(&state, "open_audio", move |r| {
        let path = r.project.path(&file_id)?;
        let (audio, snapshot) = r.audio_cache.open(
            &path,
            r.config["audio"]["maxDecodedMiB"].as_u64().unwrap(),
            r.config["audio"]["waveformBins"].as_u64().unwrap() as usize,
        )?;
        let (document, document_error) = match document::read(&path, &r.template) {
            Ok(doc) => (Some(doc), None),
            Err(e) => (None, Some(e.message)),
        };
        r.database.record_visit(&file_id)?;
        r.loaded = Some((file_id, audio));
        Ok(Opened {
            audio: snapshot,
            document,
            document_error,
        })
    })
    .await
}
#[tauri::command]
async fn save_labels(
    state: tauri::State<'_, State>,
    file_id: String,
    expected_revision: String,
    rows: Vec<Row>,
) -> Result<Saved> {
    job(&state, "save_labels", move |r| {
        let (_, audio) = r
            .loaded
            .as_ref()
            .filter(|(id, _)| *id == file_id)
            .ok_or_else(|| AppError::new("StaleSession", "请重新打开要保存的音频"))?;
        if audio.channels != 1 {
            return Err(AppError::new(
                "MultichannelReadOnly",
                "多通道文件仅支持查看和试听；标注仅支持单通道文件。",
            ));
        }
        let path = r.project.path(&file_id)?;
        let document = document::save(
            &path,
            &r.template,
            &expected_revision,
            rows,
            audio.duration(),
        )?;
        let mut warnings = vec![];
        if r.database
            .index_document(&file_id, &document.revision, document.rows.len())
            .is_err()
        {
            warnings.push("标注已保存，数据库缓存更新失败".into());
            tracing::warn!(
                event = "index.failed",
                "Committed document index will need rebuilding"
            );
        }
        Ok(Saved { document, warnings })
    })
    .await
}
#[tauri::command]
async fn export_logs(state: tauri::State<'_, State>, path: String) -> Result<log_export::Exported> {
    job(&state, "export_logs", move |r| {
        log_export::export(&r.log_dir, std::path::Path::new(&path))
    })
    .await
}
#[tauri::command]
async fn export_labels(
    state: tauri::State<'_, State>,
    file_id: String,
    expected_revision: String,
    path: String,
) -> Result<()> {
    job(&state, "export_labels", move |r| {
        let source = r.project.path(&file_id)?;
        let destination = std::path::PathBuf::from(path);
        if !destination
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            return Err(AppError::new("InvalidExport", "导出目标必须是 .json 文件"));
        }
        let document = document::read(&source, &r.template)?;
        if document.revision != expected_revision {
            return Err(AppError::new(
                "Conflict",
                "标注已被外部修改，请重新加载后导出",
            ));
        }
        let value = serde_json::json!({
            "fileName": source.file_name().unwrap_or_default().to_string_lossy(),
            "fields": document.fields,
            "rows": document.rows
        });
        config::atomic_json(&destination, &value)
    })
    .await
}
#[tauri::command]
async fn play_audio(
    state: tauri::State<'_, State>,
    file_id: String,
    start: f64,
    end: f64,
    channels: Option<Vec<usize>>,
) -> Result<()> {
    let audio = {
        let runtime = state
            .runtime
            .lock()
            .map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
        runtime
            .loaded
            .as_ref()
            .filter(|(id, _)| *id == file_id)
            .ok_or_else(|| AppError::new("StaleSession", "音频尚未加载"))?
            .1
            .clone()
    };
    let player = state.player.clone();
    tauri::async_runtime::spawn_blocking(move || {
        player.play(audio, start, end, channels.unwrap_or_default())
    })
    .await
    .map_err(|_| AppError::new("Playback", "播放任务异常终止"))?
}
#[tauri::command]
async fn audio_devices(
    state: tauri::State<'_, State>,
    rescan: bool,
) -> Result<playback::DeviceList> {
    let player = state.player.clone();
    tauri::async_runtime::spawn_blocking(move || player.list_devices(rescan))
        .await
        .map_err(|_| AppError::new("Playback", "设备扫描任务异常终止"))?
}
#[tauri::command]
async fn select_audio_device(state: tauri::State<'_, State>, id: Option<String>) -> Result<()> {
    let player = state.player.clone();
    tauri::async_runtime::spawn_blocking(move || player.select_device(id))
        .await
        .map_err(|_| AppError::new("Playback", "设备选择任务异常终止"))?
}
#[tauri::command]
fn stop_audio(state: tauri::State<'_, State>) -> Result<()> {
    state.player.stop()
}
#[tauri::command]
fn configure_playback(state: tauri::State<'_, State>, value: playback::Mix) -> Result<()> {
    state.player.configure(value)
}
#[tauri::command]
fn playback_status(state: tauri::State<'_, State>) -> playback::Status {
    state.player.status()
}
/// A separate process owns each window's runtime, player and bounded audio cache.
#[tauri::command]
fn new_window() -> Result<()> {
    let executable =
        std::env::current_exe().map_err(|e| AppError::new("NewWindow", e.to_string()))?;
    let mut child = std::process::Command::new(executable)
        .spawn()
        .map_err(|e| AppError::new("NewWindow", e.to_string()))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
async fn save_configuration(state: tauri::State<'_, State>, value: Value) -> Result<()> {
    job(&state, "save_configuration", move |r| {
        config::validate_config(&value)?;
        config::atomic_json(&r.config_dir.join("settings.json"), &value)?;
        if r.config.get("audio") != value.get("audio") {
            r.audio_cache = AudioCache::default();
        }
        r.config = value;
        tracing::info!(
            event = "configuration.saved",
            "Configuration saved; log filter takes effect on restart"
        );
        Ok(())
    })
    .await
}

#[tauri::command]
async fn analyze_audio(
    state: tauri::State<'_, State>,
    file_id: String,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
    fft_size: Option<usize>,
) -> Result<audiolabel_core::analysis::Analysis> {
    let audio = {
        let r = state
            .runtime
            .lock()
            .map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
        r.loaded
            .as_ref()
            .filter(|(id, _)| *id == file_id)
            .map(|(_, audio)| audio.clone())
            .ok_or_else(|| AppError::new("StaleSession", "请重新打开要分析的音频"))?
    };
    tauri::async_runtime::spawn_blocking(move || {
        audiolabel_core::analysis::analyze(&audio, start, end, pixels, spectral, fft_size)
    })
    .await
    .map_err(|_| AppError::new("Analysis", "音频分析失败，请重试"))?
}

#[tauri::command]
async fn retain_local(state: tauri::State<'_, State>, file_ids: Vec<String>) -> Result<()> {
    job(&state, "retain_local", move |r| {
        let keep: std::collections::HashSet<_> = file_ids.into_iter().collect();
        r.project.retain(&keep);
        r.audio_cache
            .retain(|path| r.project.contains_path(path));
        if r.loaded.as_ref().is_some_and(|(id, _)| !keep.contains(id)) {
            r.loaded = None;
        }
        Ok(())
    })
    .await
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                window.set_decorations(true)?;
                window.set_title_bar_style(tauri::TitleBarStyle::Overlay)?;
            }
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            let log_dir = app.path().app_log_dir()?;
            for path in [&config_dir, &data_dir, &log_dir] {
                std::fs::create_dir_all(path)?;
            }
            let mut warnings = vec![];
            let config = match config::load_config(&config_dir.join("settings.json")) {
                Ok(v) => v,
                Err(_) => {
                    warnings.push("配置文件无效，原文件已保留，本次使用默认配置".into());
                    serde_json::from_str(config::DEFAULT_CONFIG)?
                }
            };
            let template = match config::load_or_create(
                &config_dir.join("template.json"),
                config::DEFAULT_TEMPLATE,
            )
            .and_then(|v| config::parse_template(&v))
            {
                Ok(v) => v,
                Err(_) => {
                    warnings.push("标注模板无效，原文件已保留，本次使用默认模板".into());
                    config::parse_template(&serde_json::from_str(config::DEFAULT_TEMPLATE)?)?
                }
            };
            let appender = tracing_appender::rolling::Builder::new()
                .rotation(tracing_appender::rolling::Rotation::DAILY)
                .filename_prefix("runtime")
                .filename_suffix("jsonl")
                .max_log_files(config["logging"]["retainedFiles"].as_u64().unwrap() as usize)
                .build(&log_dir)?;
            let (writer, guard) = tracing_appender::non_blocking(appender);
            let filter = config["logging"]["level"].as_str().unwrap().to_lowercase();
            tracing_subscriber::fmt()
                .json()
                .with_writer(writer)
                .with_env_filter(filter)
                .with_target(true)
                .try_init()
                .map_err(|e| e.to_string())?;
            tracing::info!(
                event = "app.started",
                version = env!("CARGO_PKG_VERSION"),
                "AudioLabel started"
            );
            for warning in &warnings {
                tracing::warn!(event = "configuration.fallback", message = %warning);
            }
            let runtime = Runtime {
                config,
                template,
                project: Project::default(),
                database: Database::open(&data_dir.join("index.sqlite3"))?,
                loaded: None,
                audio_cache: AudioCache::default(),
                config_dir,
                log_dir,
                warnings,
            };
            app.manage(State {
                runtime: Arc::new(Mutex::new(runtime)),
                player: Arc::new(playback::Player::new()),
                _log_guard: guard,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            import_local,
            remove_local,
            open_audio,
            recent_sources,
            record_recent_directory,
            clear_recent_sources,
            save_labels,
            export_labels,
            export_logs,
            play_audio,
            stop_audio,
            playback_status,
            configure_playback,
            audio_devices,
            select_audio_device,
            save_configuration,
            new_window,
            analyze_audio,
            retain_local
        ])
        .run(tauri::generate_context!())
        .expect("Unable to run AudioLabel");
}
