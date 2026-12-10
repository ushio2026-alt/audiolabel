use super::{AppError, Application, Result};
use base64::Engine;
use std::{
    ffi::{c_char, c_void, CStr, CString},
    os::unix::ffi::OsStrExt,
    path::Path,
};

type Visitor = extern "C" fn(*mut c_void, *const c_char, *const c_char, *const u8, usize, i32);
unsafe extern "C" {
    fn al_linux_applications(
        path: *const c_char,
        selected: *const c_char,
        choose: i32,
        visit: Visitor,
        context: *mut c_void,
    ) -> *mut c_char;
    fn al_linux_free(message: *mut c_char);
}
extern "C" fn collect(
    context: *mut c_void,
    id: *const c_char,
    name: *const c_char,
    png: *const u8,
    size: usize,
    preferred: i32,
) {
    let apps = unsafe { &mut *context.cast::<Vec<Application>>() };
    let icon = if size == 0 {
        String::new()
    } else {
        let data = unsafe { std::slice::from_raw_parts(png, size) };
        format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(data)
        )
    };
    apps.push(Application {
        id: unsafe { CStr::from_ptr(id) }.to_string_lossy().into_owned(),
        name: unsafe { CStr::from_ptr(name) }
            .to_string_lossy()
            .into_owned(),
        icon,
        preferred: preferred != 0,
    });
}
pub fn applications(
    app: tauri::AppHandle,
    path: &Path,
    selected: Option<String>,
    choose: bool,
) -> Result<Vec<Application>> {
    let invalid = |e: std::ffi::NulError| AppError::new("OpenFile", e.to_string());
    let path = CString::new(path.as_os_str().as_bytes()).map_err(invalid)?;
    let selected = selected.map(CString::new).transpose().map_err(invalid)?;
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let mut apps = Vec::<Application>::new();
        let error = unsafe {
            al_linux_applications(
                path.as_ptr(),
                selected.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
                choose.into(),
                collect,
                (&mut apps as *mut Vec<Application>).cast(),
            )
        };
        let result = if error.is_null() {
            apps.sort_by_key(|a| !a.preferred);
            Ok(apps)
        } else {
            let message = unsafe { CStr::from_ptr(error).to_string_lossy().into_owned() };
            unsafe { al_linux_free(error) };
            Err(AppError::new("OpenFile", message))
        };
        let _ = send.send(result);
    })
    .map_err(|e| AppError::new("OpenFile", e.to_string()))?;
    receive
        .recv()
        .map_err(|e| AppError::new("OpenFile", e.to_string()))?
}
