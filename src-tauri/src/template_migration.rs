//! Desktop adapter: resolve imported identities, publish only after the core transaction.
use super::{job, Runtime, State};
use audiolabel_core::{
    annotation_files::AnnotationFiles,
    config::{self, Template},
    document::Document,
    template_migration as migration,
    templates::{Library, TemplateRef},
    AppError, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{Arc, Mutex};
struct Pending {
    plan: migration::Plan,
    current: Template,
    files: Vec<String>,
}
#[derive(Default)]
pub struct Manager {
    plan: Arc<Mutex<Option<Pending>>>,
    progress: Arc<Mutex<Option<migration::Progress>>>,
}
impl Manager {
    pub fn recovery_error(&self) -> Option<String> {
        self.progress
            .lock()
            .ok()?
            .as_ref()
            .filter(|p| p.phase == "recoveryRequired")
            .and_then(|p| p.error.clone())
    }
    pub fn startup(&self, root: &std::path::Path) {
        let result = migration::recover(root, |p| {
            *self.progress.lock().unwrap() = Some(p.clone());
            Ok(())
        });
        if let Err(error) = result {
            *self.progress.lock().unwrap() = Some(migration::Progress {
                id: "recovery".into(),
                phase: "recoveryRequired".into(),
                completed: 0,
                total: 0,
                error: Some(error.to_string()),
            });
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    template_bound: bool,
    template: Template,
    config: Value,
    document: Option<Document>,
    document_error: Option<String>,
    migration_recovery: Option<String>,
}
fn snapshot(r: &Runtime) -> Applied {
    let (document, document_error) = match &r.loaded {
        Some((id, _)) => match r
            .project
            .path(id)
            .and_then(|audio| r.project.annotation_files().read(&audio, &r.template))
        {
            Ok(doc) => (Some(doc), None),
            Err(e) => (
                None,
                Some(format!("模板已更新，当前文档读取失败，请重新打开：{e}")),
            ),
        },
        None => (None, None),
    };
    Applied {
        template_bound: r.template_bound,
        template: r.template.clone(),
        config: r.config.clone(),
        document,
        document_error,
        migration_recovery: if r.config_dir.join("template-migration.json").exists() {
            Some("迁移已提交，但事务清理未完成，请重试恢复".into())
        } else {
            None
        },
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    request_id: Option<String>,
    workspace: String,
    file_ids: Vec<String>,
    candidate: Option<Value>,
    template: Option<TemplateRef>,
    expected_revision: u32,
}
#[tauri::command]
pub async fn plan_template_migration(
    state: tauri::State<'_, State>,
    manager: tauri::State<'_, Manager>,
    input: Input,
) -> Result<migration::Summary> {
    let Input {
        request_id,
        workspace,
        file_ids,
        candidate,
        template,
        expected_revision,
    } = input;
    if file_ids.len() > 50_000 || file_ids.iter().map(String::len).sum::<usize>() > 32 * 1024 * 1024
    {
        return Err(AppError::new("MigrationScope", "迁移文件范围超过容量上限"));
    }
    let storage = manager.plan.clone();
    let progress = manager.progress.clone();
    job(&state, "plan_template_migration", move |r| {
        *storage
            .lock()
            .map_err(|_| AppError::new("MigrationState", "迁移状态不可用"))? = None;
        let library = Library::load(&r.config_dir.join("templates.json"), &r.default_template)?;
        let next = if let Some(value) = &candidate {
            config::parse_template(value)?
        } else {
            library.resolve(
                template
                    .as_ref()
                    .ok_or_else(|| AppError::new("MigrationInput", "缺少模板"))?,
            )?
        };
        if !file_ids.is_empty() && !r.template_workspaces.contains_key(&workspace) {
            return Err(AppError::new(
                "MigrationScope",
                "工作区已关闭或切换，请重新检查",
            ));
        }
        let current = r
            .template_workspaces
            .get(&workspace)
            .map(|(t, _)| t)
            .unwrap_or(&r.template)
            .clone();
        let renames = migration::renames(&current, &next)?;
        let selected: std::collections::HashSet<_> = file_ids.iter().collect();
        for (key, (other, files)) in &r.template_workspaces {
            if key != &workspace
                && ((!renames.is_empty() && other.id == current.id)
                    || (files.iter().any(|id| selected.contains(id))
                        && !audiolabel_core::templates::compatible(other, &next)))
            {
                return Err(AppError::new(
                    "TemplateConflict",
                    "其他已打开工作区正在使用相关模板或文件，请先关闭该工作区再迁移",
                ));
            }
        }
        if let Some((_, known)) = r.template_workspaces.get(&workspace) {
            let expected: std::collections::HashSet<_> = known.iter().collect();
            if selected != expected {
                return Err(AppError::new(
                    "MigrationScope",
                    "工作区文件列表已变化，请重新检查",
                ));
            }
        }
        let settings = AnnotationFiles::from_config(&r.config)?;
        let paths = file_ids
            .iter()
            .map(|id| r.project.path(id).and_then(|audio| settings.resolve(&audio)))
            .collect::<Result<Vec<_>>>()?;
        if r.active_template_workspace.as_deref() != Some(workspace.as_str()) {
            return Err(AppError::new(
                "MigrationScope",
                "活动工作区已切换，请重新检查",
            ));
        }
        let expected_template = current.clone();
        let expected_files = file_ids.clone();
        let result = migration::plan(
            &r.config_dir,
            migration::Request {
                request_id,
                workspace,
                current,
                candidate,
                reference: template,
                expected_revision,
                config: r.config.clone(),
                paths,
            },
            |p| {
                *progress
                    .lock()
                    .map_err(|_| AppError::new("MigrationState", "迁移进度不可用"))? =
                    Some(p.clone());
                Ok(())
            },
        )?;
        let summary = result.summary.clone();
        *storage
            .lock()
            .map_err(|_| AppError::new("MigrationState", "迁移状态不可用"))? = Some(Pending {
            plan: result,
            current: expected_template,
            files: expected_files,
        });
        Ok(summary)
    })
    .await
}
#[tauri::command]
pub async fn apply_template_migration(
    state: tauri::State<'_, State>,
    manager: tauri::State<'_, Manager>,
    plan_id: String,
) -> Result<Applied> {
    state.player.stop()?;
    let storage = manager.plan.clone();
    let progress = manager.progress.clone();
    job(&state, "apply_template_migration", move |r| {
        let pending = {
            let mut stored = storage
                .lock()
                .map_err(|_| AppError::new("MigrationState", "迁移状态不可用"))?;
            if stored.as_ref().is_none_or(|p| p.plan.summary.id != plan_id) {
                return Err(AppError::new(
                    "MigrationConflict",
                    "计划身份已失效，请重新检查",
                ));
            }
            stored
                .take()
                .ok_or_else(|| AppError::new("MigrationConflict", "计划已失效"))?
        };
        let plan = pending.plan;
        if r.active_template_workspace.as_deref() != Some(plan.workspace.as_str())
            || serde_json::to_value(&r.template)? != serde_json::to_value(&pending.current)?
            || r.template_workspaces
                .get(&plan.workspace)
                .is_none_or(|(_, files)| {
                    files.iter().collect::<std::collections::BTreeSet<_>>()
                        != pending.files.iter().collect()
                })
        {
            return Err(AppError::new(
                "MigrationScope",
                "工作区、文件列表或模板已切换，请重新检查",
            ));
        }
        let workspace = plan.workspace.clone();
        let (template, config) = migration::execute(plan, |p| {
            *progress
                .lock()
                .map_err(|_| AppError::new("MigrationState", "迁移进度不可用"))? = Some(p.clone());
            Ok(())
        })?;
        r.template = template;
        r.template_bound = true;
        r.config = config;
        if let Some((template, _)) = r.template_workspaces.get_mut(&workspace) {
            *template = r.template.clone();
        }
        Ok(snapshot(r))
    })
    .await
}
#[tauri::command]
pub fn template_migration_status(
    manager: tauri::State<'_, Manager>,
) -> Option<migration::Progress> {
    manager.progress.lock().ok().and_then(|p| p.clone())
}
#[tauri::command]
pub async fn recover_template_migration(
    state: tauri::State<'_, State>,
    manager: tauri::State<'_, Manager>,
) -> Result<Applied> {
    let progress = manager.progress.clone();
    job(&state, "recover_template_migration", move |r| {
        if let Err(error) = migration::recover(&r.config_dir, |p| {
            *progress
                .lock()
                .map_err(|_| AppError::new("MigrationState", "迁移进度不可用"))? = Some(p.clone());
            Ok(())
        }) {
            *progress.lock().unwrap() = Some(migration::Progress {
                id: "recovery".into(),
                phase: "recoveryRequired".into(),
                completed: 0,
                total: 0,
                error: Some(error.to_string()),
            });
            return Err(error);
        }
        *progress.lock().unwrap() = Some(migration::Progress {
            id: "recovery".into(),
            phase: "recovered".into(),
            completed: 0,
            total: 0,
            error: None,
        });
        r.config = config::load_config(&r.config_dir.join("settings.json"))?;
        r.project
            .set_annotation_files(AnnotationFiles::from_config(&r.config)?);
        let library = Library::load(&r.config_dir.join("templates.json"), &r.default_template)?;
        for (workspace, (t, _)) in &mut r.template_workspaces {
            *t = library.bound(workspace, &r.default_template)?;
        }
        r.template_bound = r.active_template_workspace.as_ref().is_some_and(|workspace| library.is_bound(workspace));
        let current: TemplateRef = (&r.template).into();
        r.template = if let Some(workspace) = &r.active_template_workspace {
            library.bound(workspace, &r.default_template)?
        } else {
            library
                .resolve(&current)
                .unwrap_or_else(|_| r.default_template.clone())
        };
        Ok(snapshot(r))
    })
    .await
}

#[tauri::command]
pub async fn refresh_template_workspace(
    state: tauri::State<'_, State>,
    workspace: String,
) -> Result<Applied> {
    job(&state, "refresh_template_workspace", move |r| {
        if r.active_template_workspace.as_deref() != Some(workspace.as_str()) {
            return Err(AppError::new("MigrationScope", "工作区已切换，请重新检查"));
        }
        let config = config::load_config(&r.config_dir.join("settings.json"))?;
        let library = Library::load(&r.config_dir.join("templates.json"), &r.default_template)?;
        let template = library.bound(&workspace, &r.default_template)?;
        r.project
            .set_annotation_files(AnnotationFiles::from_config(&config)?);
        r.template_bound = library.is_bound(&workspace);
        r.config = config;
        r.template = template;
        if let Some((template, _)) = r.template_workspaces.get_mut(&workspace) {
            *template = r.template.clone();
        }
        Ok(snapshot(r))
    })
    .await
}
