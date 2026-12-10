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
    application: Option<String>,
    locale: Option<String>,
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
        if !choose && application.is_none() {
            return tauri_plugin_opener::open_path(&path, None::<&str>)
                .map_err(|e| AppError::new("OpenFile", e.to_string()));
        }
        #[cfg(target_os = "macos")]
        {
            let _ = app;
            mac::open(&path, application, locale.as_deref() == Some("zh-CN"))
        }
        #[cfg(target_os = "windows")]
        {
            let _ = (app, locale);
            windows::open(&path, application.as_deref())
        }
        #[cfg(target_os = "linux")]
        {
            let _ = locale;
            linux::applications(app, &path, application, choose).map(|_| ())
        }
    })
    .await
    .map_err(|e| AppError::new("OpenFile", e.to_string()))?
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Application {
    id: String,
    name: String,
    icon: String,
    preferred: bool,
}

#[tauri::command]
pub async fn file_applications(
    app: tauri::AppHandle,
    state: tauri::State<'_, State>,
    file_id: String,
) -> Result<Vec<Application>> {
    let path = job(&state, "file_applications", move |r| {
        r.project.path(&file_id)
    })
    .await?;
    #[cfg(not(target_os = "linux"))]
    let _ = app;
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || mac::list(&path))
        .await
        .map_err(|e| AppError::new("OpenFile", e.to_string()))?;
    #[cfg(target_os = "windows")]
    return tauri::async_runtime::spawn_blocking(move || windows::list(dunce::simplified(&path)))
        .await
        .map_err(|e| AppError::new("OpenFile", e.to_string()))?;
    #[cfg(target_os = "linux")]
    return tauri::async_runtime::spawn_blocking(move || {
        linux::applications(app, &path, None, false)
    })
    .await
    .map_err(|e| AppError::new("OpenFile", e.to_string()))?;
}
#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::{
        ffi::{c_char, CStr, CString},
        os::unix::ffi::OsStrExt,
        path::Path,
        process::Command,
    };

    unsafe extern "C" {
        fn al_application_list(path: *const c_char) -> *mut c_char;
        fn al_choose_application(path: *const c_char, chinese: bool) -> *mut c_char;
        fn al_handles_file(path: *const c_char, application: *const c_char) -> bool;
        fn al_free_string(data: *mut c_char);
    }
    fn take_string(ptr: *mut c_char) -> Option<String> {
        if ptr.is_null() {
            return None;
        }
        // Native functions return owned, NUL-terminated UTF-8 strings.
        let value = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
        unsafe { al_free_string(ptr) };
        Some(value)
    }
    fn path_arg(path: &Path) -> Result<CString> {
        CString::new(path.as_os_str().as_bytes())
            .map_err(|e| AppError::new("OpenFile", e.to_string()))
    }
    pub fn list(path: &Path) -> Result<Vec<Application>> {
        let path = path_arg(path)?;
        let json = take_string(unsafe { al_application_list(path.as_ptr()) })
            .ok_or_else(|| AppError::new("OpenFile", "无法读取系统应用"))?;
        Ok(serde_json::from_str(&json)?)
    }
    pub fn open(file: &Path, application: Option<String>, chinese: bool) -> Result<()> {
        let path = path_arg(file)?;
        let selected = if let Some(app) = application {
            let candidate = path_arg(Path::new(&app))?;
            if !unsafe { al_handles_file(path.as_ptr(), candidate.as_ptr()) } {
                return Err(AppError::new("OpenFile", "应用关联已变化，请重新打开菜单"));
            }
            app
        } else {
            let Some(app) = take_string(unsafe { al_choose_application(path.as_ptr(), chinese) })
            else {
                return Ok(());
            };
            app
        };
        check_launch(
            Command::new("/usr/bin/open")
                .arg("-a")
                .arg(selected)
                .arg(file)
                .output()?,
        )
    }
}

#[cfg(target_os = "windows")]
#[path = "windows_file_apps.rs"]
mod windows;

#[cfg(target_os = "linux")]
#[path = "linux_file_apps.rs"]
mod linux;

#[cfg(target_os = "macos")]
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
