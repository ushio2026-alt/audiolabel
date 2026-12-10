use super::{job, AppError, Result, State};
use audiolabel_core::database::file_marks::{Change, Marks};

#[tauri::command]
pub async fn file_marks(
    state: tauri::State<'_, State>,
    workspace: String,
    change: Option<Change>,
) -> Result<Marks> {
    job(&state, "file_marks", move |r| {
        let (_, ids) = r
            .template_workspaces
            .get(&workspace)
            .ok_or_else(|| AppError::new("StaleWorkspace", "工作区已关闭，请重新打开"))?;
        if let Some(change) = change {
            r.database.change_file_mark(ids, change)?;
        }
        r.database.file_marks(ids)
    })
    .await
}

#[tauri::command]
pub async fn open_file_with(
    app: tauri::AppHandle,
    state: tauri::State<'_, State>,
    file_id: String,
    choose: bool,
) -> Result<()> {
    let path = job(&state, "open_file_with", move |r| r.project.path(&file_id)).await?;
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_file() {
            return Err(AppError::new(
                "MissingFile",
                "文件已移动或不存在，请重新加载列表",
            ));
        }
        #[cfg(target_os = "windows")]
        let path = dunce::simplified(&path).to_owned();
        if !choose {
            return tauri_plugin_opener::open_path(&path, None::<&str>)
                .map_err(|e| AppError::new("OpenFile", e.to_string()));
        }
        choose_application(app, &path)
    })
    .await
    .map_err(|e| AppError::new("OpenFile", e.to_string()))?
}

#[cfg(target_os = "macos")]
fn choose_application(_: tauri::AppHandle, path: &std::path::Path) -> Result<()> {
    use std::process::Command;
    let choice = Command::new("/usr/bin/osascript")
        .args([
            "-e",
            "try",
            "-e",
            "return POSIX path of (choose application as alias)",
            "-e",
            "on error number -128",
            "-e",
            "return \"\"",
            "-e",
            "end try",
        ])
        .output()?;
    if !choice.status.success() {
        return Err(AppError::new(
            "OpenFile",
            String::from_utf8_lossy(&choice.stderr),
        ));
    }
    let app = String::from_utf8_lossy(&choice.stdout);
    let app = app.trim_end_matches(['\r', '\n']);
    if app.is_empty() {
        return Ok(());
    }
    check_launch(
        Command::new("/usr/bin/open")
            .arg("-a")
            .arg(app)
            .arg(path)
            .output()?,
    )
}

#[cfg(target_os = "windows")]
fn choose_application(_: tauri::AppHandle, path: &std::path::Path) -> Result<()> {
    // Hand off to the native Open With dialog and let Windows maintain associations.
    check_launch(
        std::process::Command::new("rundll32.exe")
            .arg("shell32.dll,OpenAs_RunDLL")
            .arg(path)
            .output()?,
    )
}

#[cfg(target_os = "linux")]
fn choose_application(app: tauri::AppHandle, path: &std::path::Path) -> Result<()> {
    use tauri_plugin_dialog::DialogExt;
    let selected = app
        .dialog()
        .file()
        .set_directory("/usr/share/applications")
        .add_filter("Applications", &["desktop"])
        .blocking_pick_file();
    let Some(selected) = selected else {
        return Ok(());
    };
    let desktop = selected
        .into_path()
        .map_err(|e| AppError::new("OpenFile", e.to_string()))?;
    check_launch(
        std::process::Command::new("gio")
            .arg("launch")
            .arg(desktop)
            .arg(path)
            .output()?,
    )
}

fn check_launch(result: std::process::Output) -> Result<()> {
    if result.status.success() {
        Ok(())
    } else {
        Err(AppError::new(
            "OpenFile",
            format!("无法打开文件：{}", String::from_utf8_lossy(&result.stderr)),
        ))
    }
}
