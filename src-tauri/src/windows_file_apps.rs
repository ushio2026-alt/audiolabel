use super::{AppError, Application, Result};
use base64::Engine;
use std::{
    ffi::{c_void, OsStr},
    os::windows::ffi::OsStrExt,
    path::Path,
};

type Visitor = extern "C" fn(*mut c_void, *const u16, *const u16, *const u8, usize, bool);
unsafe extern "C" {
    fn al_windows_handlers(
        file: *const u16,
        selected: *const u16,
        visit: Visitor,
        context: *mut c_void,
    ) -> i32;
    fn al_windows_choose(file: *const u16) -> i32;
}
fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(Some(0)).collect()
}
fn check(result: i32) -> Result<()> {
    if result < 0 {
        Err(AppError::new(
            "OpenFile",
            format!("Windows Shell: HRESULT 0x{:08X}", result as u32),
        ))
    } else {
        Ok(())
    }
}
// The shell owns each NUL-terminated UTF-16 string for the duration of the callback.
unsafe fn owned(ptr: *const u16) -> String {
    let mut n = 0;
    while unsafe { *ptr.add(n) } != 0 {
        n += 1;
    }
    String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(ptr, n) })
}
extern "C" fn collect(
    ctx: *mut c_void,
    id: *const u16,
    name: *const u16,
    png: *const u8,
    size: usize,
    preferred: bool,
) {
    let apps = unsafe { &mut *ctx.cast::<Vec<Application>>() };
    let id = unsafe { owned(id) };
    if apps.iter().any(|a| a.id == id) {
        return;
    }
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
        id,
        name: unsafe { owned(name) },
        icon,
        preferred,
    });
}
pub fn list(file: &Path) -> Result<Vec<Application>> {
    let mut apps = Vec::<Application>::new();
    check(unsafe {
        al_windows_handlers(
            wide(file.as_os_str()).as_ptr(),
            std::ptr::null(),
            collect,
            (&mut apps as *mut Vec<Application>).cast(),
        )
    })?;
    apps.sort_by_key(|a| !a.preferred);
    Ok(apps)
}
pub fn open(file: &Path, selected: Option<&str>) -> Result<()> {
    let file = wide(file.as_os_str());
    if let Some(id) = selected {
        if id.contains('\0') {
            return Err(AppError::new("OpenFile", "无效的应用标识"));
        }
        check(unsafe {
            al_windows_handlers(
                file.as_ptr(),
                wide(OsStr::new(id)).as_ptr(),
                collect,
                std::ptr::null_mut(),
            )
        })
    } else {
        check(unsafe { al_windows_choose(file.as_ptr()) })
    }
}
