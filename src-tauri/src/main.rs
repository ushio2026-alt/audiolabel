#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod updates;
mod file_actions;
mod fonts;
mod native_menu;
mod template_migration;
mod log_export;
mod playback;
mod playback_buffer;
mod repair_batch;

use audiolabel_core::annotation_files::AnnotationFiles;
use audiolabel_core::tasks::Priority;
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
use std::sync::atomic::{AtomicU64, Ordering};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::Manager;

struct Runtime {
    write_validator: audiolabel_core::template_migration::WriteValidator,
    config: Value,
    template: Template,
    default_template: Template,
    template_bound: bool,
    template_workspaces: std::collections::BTreeMap<String, (Template, Vec<String>)>,
    active_template_workspace: Option<String>,
    project: Project,
    database: Database,
    loaded: Option<(String, AudioData)>,
    file_level: playback::FileLevel,
    analyzer: Option<Arc<Mutex<audiolabel_core::analysis::Analyzer>>>,
    audio_cache: Arc<Mutex<AudioCache>>,
    config_dir: PathBuf,
    log_dir: PathBuf,
    warnings: Vec<String>,
}
struct State {
    runtime: Arc<Mutex<Runtime>>,
    player: Arc<playback::Player>,
    statistics: audiolabel_core::statistics::Statistics,
    _background_tasks: Arc<audiolabel_core::tasks::TaskPool>,
    commands: audiolabel_core::tasks::TaskGroup,
    audio_tasks: audiolabel_core::tasks::TaskGroup,
    device_tasks: audiolabel_core::tasks::TaskGroup,
    check_tasks: audiolabel_core::tasks::TaskGroup,
    catalog_tasks: audiolabel_core::tasks::TaskGroup,
    export_tasks: audiolabel_core::tasks::TaskGroup,
    repair_preflight_tasks: audiolabel_core::tasks::TaskGroup,
    repair_runs: Arc<repair_batch::Registry>,
    open_generation: Arc<std::sync::atomic::AtomicU64>,
    selection_peak_generation: Arc<AtomicU64>,
    rms_request: Arc<AtomicU64>,
    analysis_generation: Arc<std::sync::atomic::AtomicU64>,
    _log_guard: tracing_appender::non_blocking::WorkerGuard,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ActivatedTemplate {
    template: Template,
    bound: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    template_bound: bool,
    io_capabilities: config::IoCapabilities,
    platform: &'static str,
    architecture: &'static str,
    debug_build: bool,
    config: Value,
    template: Template,
    config_path: String,
    template_path: String,
    log_path: String,
    warnings: Vec<String>,
    agent_available: bool,
    task_source_available: bool,
    activity: Vec<audiolabel_core::database::AnnotationActivity>,
    migration_recovery: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    file_level: playback::FileLevel,
    annotation_modified_ms: Option<u64>,
    audio: AudioSnapshot,
    document: Option<Document>,
    document_error: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    document_error: Option<String>,
    document: Document,
    warnings: Vec<String>,
    activity: Option<Vec<audiolabel_core::database::AnnotationActivity>>,
}

async fn job<T: Send + 'static>(
    state: &State,
    operation: &'static str,
    f: impl FnOnce(&mut Runtime) -> Result<T> + Send + 'static,
) -> Result<T> {
    let runtime = state.runtime.clone();
    state.commands.spawn(0, Priority::Foreground, move |_ctx| {
        static NEXT_REQUEST: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let request_id = NEXT_REQUEST.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let span = tracing::info_span!("command", operation, request_id, process_id = std::process::id());
        let _entered = span.enter();
        tracing::trace!("Command started");
        let start=std::time::Instant::now();
        let mut guard = runtime.lock().map_err(|_|AppError::new("Runtime","运行状态不可用，请重启应用"))?;
        if matches!(operation, "save_labels" | "plan_annotation_repair" | "repair_annotation_format" | "repair_annotation_batch") && !guard.template_bound {
            return Err(AppError::new("TemplateRequired", "请先为当前工作区选择标注模板"));
        }
        let _migration_guard = if matches!(operation,"bootstrap"|"apply_template_migration"|"recover_template_migration"|"repair_annotation_batch") { None }
        else if matches!(operation,"save_labels"|"plan_annotation_repair"|"repair_annotation_format"|"delete_annotation_file"|"save_configuration") {
            let r = &mut *guard;
            Some(r.write_validator.write_guard(&r.config_dir, r.active_template_workspace.as_deref(), &r.template, &r.config)?)
        } else { Some(audiolabel_core::template_migration::read_guard(&guard.config_dir)?) };
        let result=f(&mut guard);
        match &result {
            Ok(_)=>tracing::debug!(operation,elapsed_ms=start.elapsed().as_millis() as u64,"Command completed"),
            Err(e)=>tracing::warn!(operation,error_code=%e.code,elapsed_ms=start.elapsed().as_millis() as u64,"Command failed"),
        }
        result
    })?.await
}
#[tauri::command]
async fn update_native_menu(
    app: tauri::AppHandle,
    state: tauri::State<'_, native_menu::NativeMenus>,
    owner: String,
    revision: u64,
    nodes: Vec<native_menu::Node>,
) -> Result<()> {
    state.update(&app, owner, revision, nodes)
}
#[tauri::command]
async fn clear_native_menu(
    app: tauri::AppHandle,
    state: tauri::State<'_, native_menu::NativeMenus>,
    owner: String,
) -> Result<()> {
    state.clear(&app, &owner)
}

#[tauri::command]
async fn bootstrap(state: tauri::State<'_, State>, migration: tauri::State<'_, template_migration::Manager>) -> Result<Bootstrap> {
    let migration_recovery=migration.recovery_error();
    let io_capabilities = config::IoCapabilities::detect();
    job(&state, "bootstrap", move |r| {
        let mut warnings = r.warnings.clone();
        let activity = r.database.annotation_activity().unwrap_or_else(|_| { warnings.push("操作历史读取失败，请重启后重试".into()); vec![] });
        Ok(Bootstrap {
            template_bound: r.template_bound,
            io_capabilities,
            platform: std::env::consts::OS,
            architecture: std::env::consts::ARCH,
            debug_build: cfg!(debug_assertions),
            migration_recovery,
            config: r.config.clone(),
            template: r.template.clone(),
            config_path: r.config_dir.join("settings.json").display().to_string(),
            template_path: r.config_dir.join("templates.json").display().to_string(),
            log_path: r.log_dir.display().to_string(),
            warnings,
            agent_available: false,
            task_source_available: false,
            activity,
        })
    })
    .await
}
#[tauri::command]
async fn export_template(state: tauri::State<'_, State>, path: String, value: Value) -> Result<()> {
    job(&state, "export_template", move |_| {
        let template = config::parse_template(&value)?;
        let path = std::path::Path::new(&path);
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        {
            return Err(AppError::new(
                "InvalidExport",
                "模板导出目标必须为 JSON 文件",
            ));
        }
        config::atomic_json(path, &serde_json::to_value(template)?)
    })
    .await
}
#[tauri::command]
async fn list_templates(state: tauri::State<'_, State>) -> Result<Vec<Template>> {
    job(&state, "list_templates", |r| {
        Ok(audiolabel_core::templates::Library::load(
            &r.config_dir.join("templates.json"),
            &r.default_template,
        )?
        .templates)
    })
    .await
}
#[tauri::command]
async fn save_template(
    state: tauri::State<'_, State>,
    value: Value,
    expected_revision: u32,
) -> Result<Template> {
    job(&state, "save_template", move |r| {
        let path = r.config_dir.join("templates.json");
        let library = audiolabel_core::templates::Library::load(&path, &r.default_template)?;
        let (_, saved) = library.save(&path, value, expected_revision)?;
        Ok(saved)
    })
    .await
}
fn open_template_snapshots(
    r: &Runtime,
) -> std::collections::BTreeMap<String, audiolabel_core::templates::TemplateRef> {
    r.template_workspaces
        .iter()
        .map(|(workspace, (template, _))| {
            (
                audiolabel_core::templates::workspace_identity(workspace),
                template.into(),
            )
        })
        .collect()
}

#[tauri::command]
async fn template_usage(
    state: tauri::State<'_, State>,
) -> Result<audiolabel_core::templates::TemplateUsage> {
    job(&state, "template_usage", |r| {
        let path = r.config_dir.join("templates.json");
        let library = audiolabel_core::templates::Library::load(&path, &r.default_template)?;
        library.usage(&open_template_snapshots(r))
    })
    .await
}

#[tauri::command]
async fn template_workspace_details(
    state: tauri::State<'_, State>,
    app: tauri::AppHandle,
    token: String,
) -> Result<Vec<audiolabel_core::templates::WorkspaceDetail>> {
    let (library, open, active) = job(&state, "template_workspace_details", |r| {
        let library = audiolabel_core::templates::Library::load(
            &r.config_dir.join("templates.json"),
            &r.default_template,
        )?;
        let open = r.template_workspaces.iter()
            .map(|(key, (template, _))| (key.clone(), template.into()))
            .collect();
        Ok((library, open, r.active_template_workspace.clone()))
    }).await?;
    let database = app.path().app_data_dir()
        .map_err(|e| AppError::new("Database", e.to_string()))?.join("index.sqlite3");
    // Historical path lookup must not hold the audio runtime lock.
    tauri::async_runtime::spawn_blocking(move || {
        library.workspace_details(&token, &open, active.as_deref(), &database)
    }).await.map_err(|e| AppError::new("TemplateDetails", e.to_string()))?
}

#[tauri::command]
async fn delete_template(
    state: tauri::State<'_, State>,
    references: Vec<audiolabel_core::templates::TemplateRef>,
    confirmation: Option<String>,
) -> Result<Vec<Template>> {
    job(&state, "delete_template", move |r| {
        let path = r.config_dir.join("templates.json");
        let library = audiolabel_core::templates::Library::load(&path, &r.default_template)?;
        let next = library.remove_many(
            &path,
            &references,
            &open_template_snapshots(r),
            confirmation.as_deref(),
        )?;
        Ok(next.templates)
    })
    .await
}
#[tauri::command]
async fn activate_template(
    state: tauri::State<'_, State>,
    workspace: String,
    file_ids: Vec<String>,
    template: Option<audiolabel_core::templates::TemplateRef>,
) -> Result<ActivatedTemplate> {
    job(&state, "activate_template", move |r| {
        let _current = if template.is_some() {
            Some(r.write_validator.write_guard(&r.config_dir, Some(&workspace), &r.template, &r.config)?)
        } else { None };
        let path = r.config_dir.join("templates.json");
        let library = audiolabel_core::templates::Library::load(&path, &r.default_template)?;
        let next = match &template {
            Some(reference) => library.resolve(reference)?,
            None => library.bound(&workspace, &r.default_template)?,
        };
        for id in &file_ids {
            r.project.path(id)?;
        }
        let selected: std::collections::HashSet<&str> =
            file_ids.iter().map(String::as_str).collect();
        for (key, (other, files)) in &r.template_workspaces {
            if key != &workspace && library.is_bound(key)
                && files.iter().any(|id| selected.contains(id.as_str()))
                && !audiolabel_core::templates::compatible(other, &next)
            {
                return Err(AppError::new(
                    "TemplateConflict",
                    "同一文件已在其他工作区绑定不同的数据模板，请先关闭该工作区",
                ));
            }
        }
        if r.template_bound && template.is_some() && !audiolabel_core::template_migration::renames(&r.template,&next)?.is_empty() { return Err(AppError::new("TemplateMigrationRequired","字段 key 已变化，请通过模板管理器确认工作区迁移")); }
        let bound = template.is_some() || library.is_bound(&workspace);
        if let Some(reference) = template {
            library.bind(&path, &workspace, reference)?;
        }
        r.project.register_workspace(workspace.clone(), file_ids.iter().map(|id| r.project.path(id)).collect::<Result<Vec<_>>>()?);
        r.active_template_workspace=Some(workspace.clone());
        r.template_workspaces
            .insert(workspace, (next.clone(), file_ids));
        r.template = next.clone();
        r.template_bound = bound;
        Ok(ActivatedTemplate { template: next, bound })
    })
    .await
}
#[tauri::command]
async fn import_local(state: tauri::State<'_, State>, paths: Vec<String>, on_progress: tauri::ipc::Channel<audiolabel_core::project::ImportProgress>) -> Result<Vec<FileItem>> {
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
        let mut last = std::time::Instant::now();
        let mut phase = None;
        let catalog = r.project.import_files_with_progress(paths, &r.database, |progress| {
            let boundary = phase != Some(progress.phase) || progress.total == Some(progress.completed);
            if boundary || last.elapsed() >= std::time::Duration::from_millis(100) {
                phase = Some(progress.phase);
                last = std::time::Instant::now();
                // Losing a UI observer must not abort or partially publish an import.
                let _ = on_progress.send(progress);
            }
        })?;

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
async fn reveal_file(state: tauri::State<'_, State>, file_id: String) -> Result<()> {
    let path = job(&state, "reveal_file", move |r| r.project.path(&file_id)).await?;
    // Resolve imported identities under the runtime lock, but never hold it while
    // waiting for Finder, Explorer or the desktop's D-Bus file manager.
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_file() {
            return Err(AppError::new(
                "MissingFile",
                "文件已移动或不存在，请重新加载列表",
            ));
        }
        tauri_plugin_opener::reveal_item_in_dir(&path)
            .map_err(|e| AppError::new("RevealFile", format!("无法打开文件所在位置：{e}")))
    })
    .await
    .map_err(|e| AppError::new("RevealFile", e.to_string()))?
}
#[tauri::command]
async fn remove_local(state: tauri::State<'_, State>, file_id: String) -> Result<Vec<FileItem>> {
    state.player.stop()?;
    job(&state, "remove_local", move |r| {
        let removed = r.project.path(&file_id)?;
        r.project.remove(&file_id)?;
        r.audio_cache.lock().unwrap().retain(|path| path != removed);
        if r.loaded.as_ref().is_some_and(|(id, _)| *id == file_id) {
            r.loaded = None;
            r.analyzer = None;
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
    state.rms_request.store(0, Ordering::SeqCst);
    state.selection_peak_generation.fetch_add(1, Ordering::SeqCst);
    state.analysis_generation.fetch_add(1, Ordering::SeqCst);
    let generation = state.open_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let epoch = state.open_generation.clone();
    let id = file_id.clone();
    let (path, cache, settings) = job(&state, "prepare_audio", move |r| {
        Ok((
            r.project.path(&id)?,
            r.audio_cache.clone(),
            r.config["audio"].clone(),
        ))
    })
    .await?;
    let expected_settings = settings.clone();
    let expected_path = path.clone();
    let (audio, snapshot, analyzer) = state
        .audio_tasks
        .spawn(0, Priority::Foreground, move |ctx| {
            let check = || {
                ctx.checkpoint()?;
                if epoch.load(Ordering::SeqCst) != generation {
                    return Err(AppError::new("Cancelled", "音频打开请求已替换"));
                }
                Ok(())
            };
            check()?;
            cache
                .lock()
                .map_err(|_| AppError::new("AudioCache", "音频缓存不可用"))?
                .prepare_with_check(
                    &path,
                    settings["maxDecodedMiB"].as_u64().unwrap(),
                    settings["waveformBins"].as_u64().unwrap() as usize,
                    settings["maxAnalysisMiB"].as_u64().unwrap_or(128),
                    &check,
                )
        })?
        .await?;
    let epoch = state.open_generation.clone();
    job(&state, "open_audio", move |r| {
        if epoch.load(Ordering::SeqCst) != generation
            || r.config["audio"] != expected_settings
            || r.project.path(&file_id)? != expected_path
        {
            return Err(AppError::new("StaleSession", "音频打开请求已过期，请重试"));
        }
        let (document, document_error) = match r.project.annotation_files().read(
            &expected_path,
            &r.template,
        ) {
            Ok(doc) => (Some(doc), None),
            Err(e) => (None, Some(e.message)),
        };
        r.database.record_visit(&file_id)?;
        r.analyzer = Some(analyzer);
        r.file_level = playback::FileLevel::from_snapshot(generation, &snapshot);
        r.loaded = Some((file_id, audio));
        Ok(Opened {
            file_level: r.file_level,
            annotation_modified_ms: r.project.annotation_files().resolve(&expected_path).ok().and_then(|path| audiolabel_core::annotation_dates::modified_ms(&path)),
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
    template: audiolabel_core::templates::TemplateRef,
    action: Option<String>,
    ordinal: Option<u32>,
) -> Result<Saved> {
    job(&state, "save_labels", move |r| {
        if audiolabel_core::templates::TemplateRef::from(&r.template) != template {
            return Err(AppError::new(
                "TemplateConflict",
                "模板已切换，请重新打开标注后保存",
            ));
        }
        let (_, audio) = r
            .loaded
            .as_ref()
            .filter(|(id, _)| *id == file_id)
            .ok_or_else(|| AppError::new("StaleSession", "请重新打开要保存的音频"))?;
        let path = r.project.path(&file_id)?;
        let mut save_template = r.template.clone();
        save_template.time_precision = config::saved_time_precision(&r.config, audio.sample_rate);
        let (document, changes) = r.project.annotation_files().save(
            &path,
            &save_template,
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
        let action = action.filter(|s| !s.trim().is_empty() && s.len() <= 128).unwrap_or_else(|| "保存标注".into());
        let activity = record_activity(r, &file_id, &document, &action, &changes, ordinal, &mut warnings);
        Ok(Saved { document, document_error: None, warnings, activity })
    })
    .await
}
fn record_activity(r: &Runtime, file_id: &str, document: &Document, action: &str, changes: &audiolabel_core::activity::ActivityChanges, ordinal: Option<u32>, warnings: &mut Vec<String>) -> Option<Vec<audiolabel_core::database::AnnotationActivity>> {
    match r.database.record_annotation_with_changes(file_id, &document.revision, document.rows.len(), action, changes, ordinal).and_then(|_| r.database.annotation_activity()) {
        Ok(activity) => Some(activity),
        Err(_) => { warnings.push("文件已保存，但操作历史持久化失败".into()); None }
    }
}
/// Only inspect imported file identities. Release the runtime before touching the filesystem.
#[tauri::command]
async fn first_available_audio(state: tauri::State<'_, State>, file_ids: Vec<String>) -> Result<Option<String>> {
    let paths = job(&state, "first_available_audio", move |r| {
        if file_ids.len() > 128 { return Err(AppError::new("FileLimit", "单次定位最多检查 128 个文件")); }
        file_ids.into_iter().map(|id| Ok((r.project.path(&id)?, id))).collect::<Result<Vec<_>>>()
    }).await?;
    tauri::async_runtime::spawn_blocking(move || {
        for (path, id) in paths {
            match std::fs::metadata(path) {
                Ok(info) if info.is_file() => return Ok(Some(id)),
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.into()),
                _ => {}
            }
        }
        Ok(None)
    }).await.map_err(|e| AppError::new("FileLookup", e.to_string()))?
}
#[tauri::command]
async fn latest_annotated(state: tauri::State<'_, State>, file_ids: Vec<String>) -> Result<Option<String>> {
    job(&state, "latest_annotated", move |r| r.database.latest_annotated(&file_ids)).await
}
#[tauri::command]
async fn preview_annotation_format(state: tauri::State<'_, State>, value: Value, format: audiolabel_core::annotation_files::Format, row: Row) -> Result<String> {
    job(&state, "preview_annotation_format", move |_| {
        let template = config::parse_template(&value)?;
        let fields = document::headers(&template);
        let row: Row = fields.iter().map(|f| (f.clone(), row.get(f).cloned().unwrap_or_default())).collect();
        if row.values().map(String::len).sum::<usize>() > 65536 { return Err(AppError::new("PreviewLimit", "预览内容超过 64 KiB")); }
        let mut bytes = Vec::new();
        document::write_document(&mut bytes, &format, &fields, &[row])?;
        String::from_utf8(bytes).map_err(|_| AppError::new("InvalidDocument", "预览编码无效"))
    }).await
}
#[tauri::command]
async fn plan_annotation_repair(state: tauri::State<'_, State>, file_id: String, template: audiolabel_core::templates::TemplateRef) -> Result<document::RepairPlan> {
    let runtime = state.runtime.clone();
    state.repair_preflight_tasks.spawn(file_id.len() + 256, Priority::Background, move |context| {
        let (path, current, root) = {
            let r = runtime.lock().map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
            if audiolabel_core::templates::TemplateRef::from(&r.template) != template { return Err(AppError::new("TemplateConflict", "模板已切换，请重新检查")); }
            (r.project.annotation_files().resolve_fresh(&r.project.path(&file_id)?)?, r.template.clone(), r.config_dir.clone())
        };
        context.checkpoint()?;
        let _guard = audiolabel_core::template_migration::read_guard(&root)?;
        document::plan_repair(&path, &current)
    })?.await
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairSaved { document: Document, backup: String, warnings: Vec<String>, activity: Option<Vec<audiolabel_core::database::AnnotationActivity>>, activity_delta: Option<audiolabel_core::database::AnnotationActivity> }
#[tauri::command]
async fn repair_annotation_format(state: tauri::State<'_, State>, file_id: String, template: audiolabel_core::templates::TemplateRef, expected_revision: String, ordinal: Option<u32>) -> Result<RepairSaved> {
    job(&state, "repair_annotation_format", move |r| repair_one(r, &file_id, &template, &expected_revision, ordinal)).await
}
fn repair_one(r: &mut Runtime, file_id: &str, template: &audiolabel_core::templates::TemplateRef, expected_revision: &str, ordinal: Option<u32>) -> Result<RepairSaved> {
    if audiolabel_core::templates::TemplateRef::from(&r.template) != *template { return Err(AppError::new("TemplateConflict", "模板已切换，请重新检查")); }
    let mut result = document::repair_at(&r.project.annotation_files().resolve_fresh(&r.project.path(file_id)?)?, &r.template, expected_revision)?;
    result.document = r.project.annotation_files().read(&r.project.path(file_id)?, &r.template)?;
    let mut warnings = vec![];
    if r.database.index_document(file_id, &result.document.revision, result.document.rows.len()).is_err() { warnings.push("标注已转换，数据库缓存更新失败".into()); }
    let activity_delta = match r.database.record_annotation_entry(file_id, &result.document.revision, result.document.rows.len(), "修复为模板格式", ordinal) {
        Ok(entry) => Some(entry),
        Err(_) => { warnings.push("文件已保存，但操作历史持久化失败".into()); None }
    };
    Ok(RepairSaved { document: result.document, backup: result.backup, warnings, activity: None, activity_delta })
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepairInput { file_id: String, expected_revision: String, ordinal: Option<u32> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairItem {
    file_id: String, rows: usize, document: Option<Document>, backup: String,
    warnings: Vec<String>, activity_delta: Option<audiolabel_core::database::AnnotationActivity>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairReply { results: Vec<RepairItem>, error: Option<AppError>, failed_file_id: Option<String>, stopped: bool }
#[tauri::command]
async fn repair_annotation_batch(state: tauri::State<'_, State>, entries: Vec<RepairInput>, template: audiolabel_core::templates::TemplateRef, active_file_id: Option<String>, request_id: String, on_progress: tauri::ipc::Channel<serde_json::Value>) -> Result<RepairReply> {
    if entries.is_empty() || entries.len() > 64 || entries.iter().map(|e| &e.file_id).collect::<std::collections::HashSet<_>>().len() != entries.len() {
        return Err(AppError::new("RepairLimit", "每批须为 1–64 个不同文件"));
    }
    let run = state.repair_runs.start(request_id)?;
    // This operation takes its write guard per file, rather than one guard for
    // the whole chunk: externally changed template/config must stop later writes.
    job(&state, "repair_annotation_batch", move |r| {
        for entry in &entries { r.project.path(&entry.file_id)?; }
        let outcome = run.execute(entries.len(), |index| {
            let _guard = r.write_validator.write_guard(&r.config_dir, r.active_template_workspace.as_deref(), &r.template, &r.config)?;
            let entry = &entries[index];
            let result = repair_one(r, &entry.file_id, &template, &entry.expected_revision, entry.ordinal)?;
            Ok(RepairItem {
                file_id: entry.file_id.clone(), rows: result.document.rows.len(),
                document: if active_file_id.as_deref() == Some(entry.file_id.as_str()) { Some(result.document) } else { None },
                backup: result.backup, warnings: result.warnings, activity_delta: result.activity_delta,
            })
        }, |items| serde_json::to_value(items).is_ok_and(|value| on_progress.send(value).is_ok()));
        let (failed_file_id, error) = match outcome.failure { Some((index, error)) => (Some(entries[index].file_id.clone()), Some(error)), None => (None, None) };
        Ok(RepairReply { results: outcome.results, error, failed_file_id, stopped: outcome.stopped })
    }).await
}
#[tauri::command]
fn cancel_annotation_repair(state: tauri::State<'_, State>, request_id: String) -> bool {
    state.repair_runs.cancel(&request_id)
}

#[tauri::command]
async fn export_workspace_annotations(state: tauri::State<'_, State>, workspace: String, scope: audiolabel_core::annotation_export::Scope, destination: Option<String>, on_progress: tauri::ipc::Channel<audiolabel_core::annotation_export::Progress>) -> Result<audiolabel_core::annotation_export::Exported> {
    let (sources, settings, target) = job(&state, "prepare_workspace_export", move |r| {
        let (_, authorized) = r.template_workspaces.get(&workspace).ok_or_else(|| AppError::new("StaleWorkspace", "工作区已关闭，请重新打开后导出"))?;
        let settings: audiolabel_core::annotation_export::Settings = serde_json::from_value(r.config.get("annotationExport").cloned().unwrap_or(serde_json::json!({})))?;
        let target = destination.map(std::path::PathBuf::from).or_else(|| settings.directory.clone()).ok_or_else(|| AppError::new("ExportDirectory", "请先选择标注导出目录"))?;
        let sources = r.project.annotation_export_sources(&workspace, authorized, scope, &r.database)?;
        Ok((sources, settings, target))
    }).await?;
    let input_bytes = sources.iter().map(|s| s.audio.as_os_str().len() + s.labels.as_os_str().len() + s.workspace_root.as_os_str().len() + 64).sum();
    state.export_tasks.spawn(input_bytes, Priority::Background, move |context| {
        let mut last = std::time::Instant::now();
        let mut phase = None;
        audiolabel_core::annotation_export::copy_files(sources, &settings, &target, || context.checkpoint(), |progress| {
            if phase != Some(progress.phase) || progress.completed == progress.total || last.elapsed() >= std::time::Duration::from_millis(100) {
                phase = Some(progress.phase);
                last = std::time::Instant::now();
                // UI observation must not determine whether an authorized file copy commits.
                let _ = on_progress.send(progress);
            }
        })
    })?.await
}
#[tauri::command]
async fn export_logs(state: tauri::State<'_, State>, path: String) -> Result<log_export::Exported> {
    job(&state, "export_logs", move |r| {
        log_export::export(&r.log_dir, std::path::Path::new(&path))
    })
    .await
}
#[tauri::command]
async fn plan_annotation_deletion(state: tauri::State<'_, State>, file_id: String) -> Result<document::DeletePlan> {
    job(&state, "plan_annotation_deletion", move |r| {
        document::plan_delete_at(&r.project.annotation_files().resolve_fresh(&r.project.path(&file_id)?)?)
    }).await
}
#[tauri::command]
async fn delete_annotation_file(state: tauri::State<'_, State>, file_id: String, expected_path: String, expected_revision: String, ordinal: Option<u32>) -> Result<Saved> {
    job(&state, "delete_annotation_file", move |r| {
        let path = r.project.annotation_files().resolve_fresh(&r.project.path(&file_id)?)?;
        let deleted = document::delete_at(&path, &r.template, &expected_path, &expected_revision)?;
        let mut warnings = vec![];
        let (document, document_error) = match r.project.annotation_files().read(&r.project.path(&file_id)?, &r.template) {
            Ok(document) => {
                if document.revision != deleted.revision { warnings.push("已删除指定文件；已加载下一个读取位置的标注".into()); }
                (document, None)
            },
            Err(error) => {
                warnings.push(format!("指定文件已删除，但后续读取失败：{}", error.message));
                (deleted.clone(), Some(error.message))
            }
        };
        let activity = match r.database.record_annotation_deletion(&file_id, &deleted.revision, ordinal).and_then(|_| r.database.index_document(&file_id, &document.revision, document.rows.len())).and_then(|_| r.database.annotation_activity()) {
            Ok(value) => Some(value),
            Err(_) => { warnings.push("标注文件已删除，数据库缓存或操作历史更新失败".into()); None }
        };
        Ok(Saved { document, document_error, warnings, activity })
    }).await
}
#[tauri::command]
async fn preview_labels(
    state: tauri::State<'_, State>,
    file_id: String,
) -> Result<document::FilePreview> {
    job(&state, "preview_labels", move |r| {
        document::preview_at(
            &r.project.annotation_files().resolve_fresh(&r.project.path(&file_id)?)?,
        )
    })
    .await
}
/// Small batches amortize IPC without retaining documents or blocking the runtime mutex.
#[tauri::command]
async fn read_file_summaries(state: tauri::State<'_, State>, workspace: String, file_ids: Vec<String>) -> Result<Vec<FileItem>> {
    if file_ids.is_empty() || file_ids.len() > 256 { return Err(AppError::new("SummaryLimit", "每批摘要须为 1–256 个文件")); }
    let queued = std::time::Instant::now();
    let runtime = state.runtime.clone();
    state.catalog_tasks.spawn(file_ids.iter().map(String::len).sum::<usize>() + 256, Priority::Background, move |context| {
        let started = std::time::Instant::now();
        let queue_ms = queued.elapsed().as_millis() as u64;
        let (items, template, settings, root) = {
            let r = runtime.lock().map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
            let (template, _) = r.template_workspaces.get(&workspace).ok_or_else(|| AppError::new("StaleWorkspace", "工作区已关闭或尚未绑定模板"))?;
            let items = file_ids.into_iter().map(|id| {
                let path = r.project.path(&id)?;
                Ok(FileItem { sort_path: None, id, name: path.file_name().unwrap_or_default().to_string_lossy().into(), path: path.to_string_lossy().into(), source_id: "local".into(), summary: None })
            }).collect::<Result<Vec<_>>>()?;
            (items, template.clone(), r.project.annotation_files().clone(), r.config_dir.clone())
        };
        let _guard = audiolabel_core::template_migration::read_guard(&root)?;
        let count = items.len();
        let result = items.into_iter().map(|item| {
            context.checkpoint()?;
            Ok(Project::summarize(item, &template, &settings))
        }).collect();
        tracing::info!(event = "project.summaries.batch", files = count, queue_ms, elapsed_ms = started.elapsed().as_millis() as u64);
        result
    })?.await
}
#[tauri::command]
async fn check_annotations(
    state: tauri::State<'_, State>,
    file_id: String,
    template: audiolabel_core::templates::TemplateRef,
    options: audiolabel_core::checks::Options,
) -> Result<audiolabel_core::checks::Report> {
    options.validate()?;
    let runtime = state.runtime.clone();
    state.check_tasks.spawn(file_id.len() + 256, Priority::Background, move |context| {
        let (audio, labels, current, migration_root) = {
            let r = runtime.lock().map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
            let current_ref: audiolabel_core::templates::TemplateRef = (&r.template).into();
            if current_ref != template { return Err(AppError::new("StaleTemplate", "模板已切换，请重新检查")); }
            let audio = r.project.path(&file_id)?;
            let labels = r.project.annotation_files().resolve_fresh(&audio)?;
            (audio, labels, r.template.clone(),r.config_dir.clone())
        };
        context.checkpoint()?;
        let _migration_guard=audiolabel_core::template_migration::read_guard(&migration_root)?;
        // File I/O is outside the runtime lock and never decodes PCM or touches playback.
        audiolabel_core::checks::inspect(&audio, &labels, &current, &options)
    })?.await
}
#[tauri::command]
async fn play_audio(
    state: tauri::State<'_, State>,
    file_id: String,
    start: f64,
    end: f64,
    channels: Option<Vec<usize>>,
) -> Result<()> {
    if channels.as_ref().is_some_and(Vec::is_empty) {
        return Err(AppError::new("NoChannelsSelected", "请至少选择一个通道后播放。"));
    }
    let (audio, level) = {
        let runtime = state
            .runtime
            .lock()
            .map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
        let _migration_guard=audiolabel_core::template_migration::read_guard(&runtime.config_dir)?;
        let audio = runtime
            .loaded
            .as_ref()
            .filter(|(id, _)| *id == file_id)
            .ok_or_else(|| AppError::new("StaleSession", "音频尚未加载"))?
            .1
            .clone();
        (audio, runtime.file_level)
    };
    let player = state.player.clone();
    state
        .device_tasks
        .spawn(0, Priority::Foreground, move |_| {
            player.play(audio, level, start, end, channels.unwrap_or_default())
        })?
        .await
}
#[tauri::command]
async fn audio_devices(
    state: tauri::State<'_, State>,
    rescan: bool,
    host: Option<String>,
) -> Result<playback::DeviceList> {
    let player = state.player.clone();
    state
        .device_tasks
        .spawn(0, Priority::Foreground, move |_| {
            player.list_devices(rescan, host.as_deref())
        })?
        .await
}
#[tauri::command]
async fn select_audio_device(state: tauri::State<'_, State>, id: Option<String>) -> Result<()> {
    let player = state.player.clone();
    state
        .device_tasks
        .spawn(0, Priority::Foreground, move |_| player.select_device(id))?
        .await
}
#[tauri::command]
fn stop_audio(state: tauri::State<'_, State>) -> Result<()> {
    state.player.stop()
}
#[tauri::command]
fn cancel_rms(state: tauri::State<'_, State>, request_id: u64) {
    let _ = state.rms_request.compare_exchange(request_id, 0, Ordering::SeqCst, Ordering::SeqCst);
}

#[tauri::command]
async fn measure_rms(state: tauri::State<'_, State>, generation: u64, selection: [f64; 2], channels: Vec<usize>,
    request_id: u64, on_started: tauri::ipc::Channel<()>) -> Result<audiolabel_core::rms::RmsMeasurement> {
    let active = state.rms_request.clone();
    let audio = {
        let r = state.runtime.lock().map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
        let (_, audio) = r.loaded.as_ref().filter(|_| r.file_level.generation == generation)
            .ok_or_else(|| AppError::new("StaleSession", "请重新打开要分析的音频"))?;
        active.store(request_id, Ordering::SeqCst);
        audio.clone()
    };
    on_started.send(()).map_err(|_| AppError::new("Cancelled", "测量已取消"))?;
    state.audio_tasks.spawn(0, Priority::Foreground, move |ctx| {
        audiolabel_core::rms::measure(&audio, selection, &channels, &|| {
            ctx.checkpoint()?;
            if active.load(Ordering::SeqCst) == request_id { Ok(()) }
            else { Err(AppError::new("Cancelled", "测量已取消")) }
        })
    })?.await
}

#[tauri::command]
async fn measure_selection_peak(state: tauri::State<'_, State>, generation: u64, selection: [f64; 2]) -> Result<Option<f32>> {
    let epoch = state.selection_peak_generation.clone();
    let (analyzer, cache, request) = {
        let r = state.runtime.lock().map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
        let analyzer = r.analyzer.as_ref().filter(|_| r.loaded.is_some() && r.file_level.generation == generation)
            .ok_or_else(|| AppError::new("StaleSession", "请重新打开要分析的音频"))?;
        (analyzer.clone(), r.audio_cache.clone(), epoch.fetch_add(1, Ordering::SeqCst) + 1)
    };
    let player = state.player.clone();
    state.audio_tasks.spawn(0, Priority::Foreground, move |ctx| {
        let check = || {
            ctx.checkpoint()?;
            if epoch.load(Ordering::SeqCst) != request {
                return Err(AppError::new("Cancelled", "选区峰值请求已替换"));
            }
            Ok(())
        };
        check()?;
        let peak = analyzer.lock().map_err(|_| AppError::new("Analysis", "音频分析缓存不可用"))?
            .selection_peak(selection, &check);
        cache.lock().map_err(|_| AppError::new("AudioCache", "分析缓存不可用"))?.trim_analysis(&analyzer)?;
        let peak = peak?;
        player.set_selection_level(peak.map(|peak| playback::SelectionLevel { generation, selection, peak }), &check)?;
        Ok(peak)
    })?.await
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
async fn load_focus_records(
    state: tauri::State<'_, State>,
) -> Result<Vec<audiolabel_core::focus::Record>> {
    job(&state, "load_focus_records", |r| {
        audiolabel_core::focus::Journal::open(&r.config_dir.join("focus.sqlite3"))?.load()
    })
    .await
}
#[tauri::command]
async fn save_focus_record(
    state: tauri::State<'_, State>,
    record: audiolabel_core::focus::Record,
) -> Result<()> {
    job(&state, "save_focus_record", move |r| {
        audiolabel_core::focus::Journal::open(&r.config_dir.join("focus.sqlite3"))?.save(record)
    })
    .await
}
#[tauri::command]
async fn import_status_icon(request: tauri::ipc::Request<'_>, state: tauri::State<'_, State>) -> Result<String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) if bytes.len() <= 15 * 1024 * 1024 => bytes.clone(),
        _ => return Err(AppError::new("InvalidStatusIcon", "图标文件不能超过 15MB")),
    };
    job(&state, "import_status_icon", move |r| audiolabel_core::status_icons::import(&r.config_dir, &bytes)).await
}
#[tauri::command]
async fn read_status_icon(asset: String, state: tauri::State<'_, State>) -> Result<tauri::ipc::Response> {
    job(&state, "read_status_icon", move |r| {
        Ok(tauri::ipc::Response::new(audiolabel_core::status_icons::read(&r.config_dir, &asset)?))
    }).await
}
#[tauri::command]
async fn save_configuration(state: tauri::State<'_, State>, value: Value) -> Result<Value> {
    let groups = (state.catalog_tasks.clone(), state.check_tasks.clone(), state.repair_preflight_tasks.clone());
    job(&state, "save_configuration", move |r| {
        config::validate_config(&value)?;
        if !updates::valid_preferences(&value) {
            return Err(AppError::new("InvalidConfiguration", "请填写不含凭据、查询参数或片段的 HTTPS 更新清单地址。"));
        }
        let policy = config::IoCapabilities::detect();
        policy.validate(&value)?;
        let limits = policy.resolve(&value)?;
        let files = AnnotationFiles::from_config(&value)?.with_context_from(r.project.annotation_files());
        let changed = files != AnnotationFiles::from_config(&r.config)?;
        // Read the candidate document before publishing settings: bad sources preserve the old state.
        let mut refreshed = serde_json::json!({});
        if changed {
            if let Some((id, _)) = &r.loaded {
                refreshed["document"] = serde_json::to_value(files.read(
                    &r.project.path(id)?,
                    &r.template,
                )?)?;
            }
            refreshed["files"] = serde_json::to_value(r.project.catalog_for(&r.template, &files))?;
        }
        config::atomic_json(&r.config_dir.join("settings.json"), &value)?;
        // Persist first: a failed save must leave running task limits unchanged.
        groups.0.set_concurrency(limits.catalog_concurrency)?;
        groups.1.set_concurrency(limits.check_concurrency)?;
        groups.2.set_concurrency(limits.repair_preflight_concurrency)?;
        r.project.set_annotation_files(files);
        if r.config["audio"]["maxDecodedMiB"] != value["audio"]["maxDecodedMiB"] || r.config["audio"]["waveformBins"] != value["audio"]["waveformBins"] {
            r.audio_cache = Arc::new(Mutex::new(AudioCache::default()));
        }
        {
            let mut cache = r.audio_cache.lock().map_err(|_| AppError::new("AudioCache", "分析缓存不可用"))?;
            cache.set_analysis_budget(value["audio"]["maxAnalysisMiB"].as_u64().unwrap_or(128))?;
            if let Some(active) = &r.analyzer {
                // The active analyzer can outlive decoded-cache replacement until reopen.
                active.lock().map_err(|_| AppError::new("AudioCache", "分析缓存不可用"))?
                    .set_cache_budget((value["audio"]["maxAnalysisMiB"].as_u64().unwrap_or(128) * 1024 * 1024) as usize);
                cache.trim_analysis(active)?;
            }
        }
        r.config = value;
        tracing::info!(
            event = "configuration.saved",
            "Configuration saved; log filter takes effect on restart"
        );
        Ok(refreshed)
    })
    .await
}

#[tauri::command]
fn cancel_audio_analysis(state: tauri::State<'_, State>) {
    state.analysis_generation.fetch_add(1, Ordering::SeqCst);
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
    zero_padding: Option<usize>,
) -> Result<tauri::ipc::Response> {
    let (analyzer, cache, workers) = {
        let r = state
            .runtime
            .lock()
            .map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
        let analyzer = r.loaded
            .as_ref()
            .filter(|(id, _)| *id == file_id)
            .and_then(|_| r.analyzer.clone())
            .ok_or_else(|| AppError::new("StaleSession", "请重新打开要分析的音频"))?;
        (analyzer, r.audio_cache.clone(), r.config["audio"]["analysisThreads"].as_u64().unwrap_or(0) as usize)
    };
    let generation = state.analysis_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let epoch = state.analysis_generation.clone();
    state
        .audio_tasks
        .spawn(0, Priority::Foreground, move |ctx| {
            let analysis = {
                let mut worker = analyzer.lock().map_err(|_| AppError::new("Analysis", "音频分析缓存不可用"))?;
                worker.set_workers(workers);
                worker.analyze(
                    audiolabel_core::analysis::AnalysisRequest {
                        start,
                        end,
                        pixels,
                        spectral,
                        window_size: fft_size.unwrap_or(4096),
                        zero_padding: zero_padding.unwrap_or(1),
                    },
                    &|| {
                        ctx.checkpoint()?;
                        if epoch.load(Ordering::SeqCst) != generation {
                            return Err(AppError::new("Cancelled", "分析请求已替换"));
                        }
                        Ok(())
                    },
                )
            };
            cache.lock().map_err(|_| AppError::new("AudioCache", "分析缓存不可用"))?.trim_analysis(&analyzer)?;
            ctx.checkpoint()?;
            let packet = audiolabel_core::analysis_wire::encode(analysis?)?;
            ctx.checkpoint()?;
            if epoch.load(Ordering::SeqCst) != generation {
                return Err(AppError::new("Cancelled", "分析请求已替换"));
            }
            Ok(tauri::ipc::Response::new(packet))
        })?
        .await
}

#[tauri::command]
fn open_statistics_session(state: tauri::State<'_, State>) -> Result<u64> {
    state.statistics.open_session()
}
#[tauri::command]
fn close_statistics_session(state: tauri::State<'_, State>, session: u64) {
    state.statistics.close_session(session);
}
#[tauri::command]
fn set_statistics_active(
    state: tauri::State<'_, State>,
    session: u64,
    revision: u64,
    active: bool,
) {
    state.statistics.set_active(session, revision, active);
}
#[tauri::command]
fn start_statistics(
    state: tauri::State<'_, State>,
    session: u64,
    generation: u64,
    file_ids: Vec<String>,
    query: audiolabel_core::statistics::Query,
    refresh: bool,
) -> Result<()> {
    let runtime = state.runtime.clone();
    let input_bytes = file_ids.iter().map(|id| id.len() + 32).sum();
    state.statistics.start_resolved(
        audiolabel_core::statistics::TaskId {
            session,
            generation,
        },
        file_ids.len(),
        input_bytes,
        query,
        refresh,
        move |context| {
            let r = runtime
                .lock()
                .map_err(|_| AppError::new("Runtime", "运行状态不可用"))?;
            let limits = audiolabel_core::statistics::Limits {
                max_files: r.config["statistics"]["maxFiles"]
                    .as_u64()
                    .map(|n| n as usize)
                    .unwrap_or(audiolabel_core::statistics::DEFAULT_MAX_FILES),
                max_group_fields: r.config["statistics"]["maxGroupFields"]
                    .as_u64()
                    .map(|n| n as usize)
                    .unwrap_or(audiolabel_core::statistics::DEFAULT_MAX_GROUP_FIELDS),
            };
            audiolabel_core::statistics::validate_scope_size(file_ids.len(), limits.max_files)?;
            let mut scope_bytes = 0usize;
            let mut files = Vec::new();
            for (index, id) in file_ids.into_iter().enumerate() {
                if index % 256 == 0 {
                    context.checkpoint()?;
                }
                let path = r.project.path(&id)?;
                scope_bytes = scope_bytes.saturating_add(id.len() + path.as_os_str().len() + 128);
                if scope_bytes > 32 * 1024 * 1024 {
                    return Err(AppError::new(
                        "StatisticsLimit",
                        "统计文件路径超过 32 MiB，请缩小范围",
                    ));
                }
                files.push((id, r.project.annotation_files().resolve(&path)?));
            }
            Ok(audiolabel_core::statistics::Scope {
                migration_root:Some(r.config_dir.clone()),
                files,
                template: r.template.clone(),
                limits,
            })
        },
    )
}
#[tauri::command]
fn statistics_status(
    state: tauri::State<'_, State>,
    session: u64,
    generation: u64,
    include_report: bool,
) -> audiolabel_core::statistics::Snapshot {
    state.statistics.status(
        audiolabel_core::statistics::TaskId {
            session,
            generation,
        },
        include_report,
    )
}
#[tauri::command]
fn cancel_statistics(state: tauri::State<'_, State>, session: u64, generation: u64) {
    state
        .statistics
        .cancel(audiolabel_core::statistics::TaskId {
            session,
            generation,
        });
}

#[tauri::command]
async fn retain_local(
    state: tauri::State<'_, State>,
    file_ids: Vec<String>,
    workspaces: Option<Vec<String>>,
) -> Result<()> {
    job(&state, "retain_local", move |r| {
        let keep: std::collections::HashSet<_> = file_ids.into_iter().collect();
        r.project.retain(&keep);
        r.template_workspaces.retain(|key, (_, files)| {
            files.retain(|id| keep.contains(id));
            workspaces.as_ref().map_or(!files.is_empty(),|keys| keys.contains(key))
        });
        r.project.retain_workspaces(&r.template_workspaces.keys().cloned().collect::<Vec<_>>());
        if r.active_template_workspace.as_ref().is_some_and(|key| !r.template_workspaces.contains_key(key)) {
            r.active_template_workspace = None;
            r.template_bound = false;
            r.template = r.default_template.clone();
        }
        r.audio_cache
            .lock()
            .unwrap()
            .retain(|path| r.project.contains_path(path));
        if r.loaded.as_ref().is_some_and(|(id, _)| !keep.contains(id)) {
            r.loaded = None;
            r.analyzer = None;
        }
        Ok(())
    })
    .await
}

fn main() {
    tauri::Builder::default()
        .manage(native_menu::NativeMenus::default())
        .on_menu_event(|app, event| {
            if let Some(action) = app.state::<native_menu::NativeMenus>().action(event.id().as_ref()) {
                if let Err(error) = tauri::Emitter::emit_to(app, "main", "native-menu-action", action) {
                    tracing::warn!(event = "native_menu.dispatch_failed", message = %error);
                }
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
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
            let migration=template_migration::Manager::default();
            migration.startup(&config_dir);
            let mut warnings = vec![];
            if let Some(error)=migration.recovery_error(){warnings.push(error);}
            app.manage(migration);
            let mut config = match config::load_config(&config_dir.join("settings.json")) {
                Ok(v) => v,
                Err(error) => {
                    warnings.push(format!("配置文件无效，原文件已保留，本次使用默认配置；{}", error.message));
                    serde_json::from_str(config::DEFAULT_CONFIG)?
                }
            };
            let io_policy = config::IoCapabilities::detect();
            if io_policy.validate(&config).is_err() {
                config["performance"] = serde_json::to_value(io_policy.resolve(&config)?)?;
                warnings.push("读取并发配置超过本机硬件上限，已按本机能力调整".into());
            }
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
            // Once migrated, the library owns immutable snapshots. The legacy file is import-only.
            let template = match audiolabel_core::templates::Library::load(
                &config_dir.join("templates.json"),
                &template,
            ) {
                Ok(library) => library.templates[0].clone(),
                Err(_) => {
                    warnings.push(
                        "模板库无效，原文件已保留；模板管理暂不可用，请修复配置后重试".into(),
                    );
                    template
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
            let annotation_files = AnnotationFiles::from_config(&config)?;
            let runtime = Runtime {
                write_validator: Default::default(),
                config,
                default_template: template.clone(),
                template_bound: false,
                template_workspaces: Default::default(),
                active_template_workspace:None,
                template,
                project: Project::with_annotation_files(annotation_files),
                database: Database::open(&data_dir.join("index.sqlite3"))?,
                loaded: None,
                file_level: Default::default(),
                analyzer: None,
                audio_cache: Arc::new(Mutex::new(AudioCache::default())),
                config_dir,
                log_dir,
                warnings,
            };
            let background_tasks = Arc::new(audiolabel_core::tasks::TaskPool::new());
            let limits = config::IoCapabilities::detect().resolve(&runtime.config)?;
            app.manage(State {
                runtime: Arc::new(Mutex::new(runtime)),
                player: Arc::new(playback::Player::new(background_tasks.clone())),
                commands: background_tasks.group(1)?,
                export_tasks: background_tasks.group(1)?,
                audio_tasks: background_tasks.group(2)?,
                device_tasks: background_tasks.group(1)?,
                // Bound disk reads separately from CPU workers and foreground commands.
                check_tasks: background_tasks.group(limits.check_concurrency)?,
                catalog_tasks: background_tasks.group(limits.catalog_concurrency)?,
                repair_preflight_tasks: background_tasks.group(limits.repair_preflight_concurrency)?,
                repair_runs: Arc::new(repair_batch::Registry::default()),
                open_generation: Arc::new(AtomicU64::new(0)),
                rms_request: Arc::new(AtomicU64::new(0)),
                selection_peak_generation: Arc::new(AtomicU64::new(0)),
                analysis_generation: Arc::new(AtomicU64::new(0)),
                statistics: audiolabel_core::statistics::Statistics::new(background_tasks.clone())?,
                _background_tasks: background_tasks,
                _log_guard: guard,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::check_app_update,
            updates::install_app_update,
            update_native_menu,
            clear_native_menu,
            bootstrap,
            list_templates,
            template_usage,
            template_workspace_details,
            export_template,
            save_template,
            delete_template,
            activate_template,
            template_migration::plan_template_migration,
            template_migration::apply_template_migration,
            template_migration::template_migration_status,
            template_migration::recover_template_migration,
            template_migration::refresh_template_workspace,
            import_local,
            remove_local,
            file_actions::file_marks,
            file_actions::open_file_with,
            file_actions::file_applications,
            fonts::system_fonts,
            reveal_file,
            open_audio,
            recent_sources,
            record_recent_directory,
            clear_recent_sources,
            save_labels,
            first_available_audio,
            latest_annotated,
            preview_annotation_format,
            plan_annotation_repair,
            repair_annotation_format,
            repair_annotation_batch,
            cancel_annotation_repair,

            preview_labels,
            plan_annotation_deletion,
            delete_annotation_file,
            check_annotations,
            read_file_summaries,
            export_logs,
            export_workspace_annotations,
            play_audio,
            stop_audio,
            playback_status,
            measure_rms,
            cancel_rms,
            measure_selection_peak,
            configure_playback,
            audio_devices,
            select_audio_device,
            save_configuration,
            import_status_icon,
            read_status_icon,
            load_focus_records,
            save_focus_record,
            new_window,
            analyze_audio,
            cancel_audio_analysis,
            retain_local,
            open_statistics_session,
            close_statistics_session,
            set_statistics_active,
            start_statistics,
            statistics_status,
            cancel_statistics
        ])
        .run(tauri::generate_context!())
        .expect("Unable to run AudioLabel");
}
