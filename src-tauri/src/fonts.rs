use std::{
    collections::BTreeMap,
    ffi::{c_char, c_int, c_void, CStr},
};

#[derive(serde::Serialize)]
pub struct FontFamily {
    name: String,
    monospace: bool,
}

extern "C" {
    fn al_font_families(
        context: *mut c_void,
        add: extern "C" fn(*mut c_void, *const c_char, c_int),
    ) -> c_int;
}

fn enumerate() -> Result<Vec<FontFamily>, String> {
    extern "C" fn add(context: *mut c_void, name: *const c_char, mono: c_int) {
        if name.is_null() {
            return;
        }
        // Each platform calls this synchronously and keeps the UTF-8 name alive for the call.
        let families = unsafe { &mut *context.cast::<BTreeMap<String, bool>>() };
        if let Ok(name) = unsafe { CStr::from_ptr(name) }.to_str() {
            if !name.is_empty() && name.chars().count() <= 100 {
                *families.entry(name.to_owned()).or_default() |= mono != 0;
            }
        }
    }
    let mut families = BTreeMap::<String, bool>::new();
    let result =
        unsafe { al_font_families((&mut families as *mut BTreeMap<String, bool>).cast(), add) };
    if result == 0 || families.is_empty() {
        return Err("无法读取系统字体".into());
    }
    Ok(families
        .into_iter()
        .map(|(name, monospace)| FontFamily { name, monospace })
        .collect())
}

#[tauri::command]
pub async fn system_fonts() -> Result<Vec<FontFamily>, String> {
    tauri::async_runtime::spawn_blocking(enumerate)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(all(test, any(target_os = "windows", target_os = "macos")))]
mod tests {
    #[test]
    fn lists_installed_families_and_fixed_pitch_faces() {
        let start = std::time::Instant::now();
        let families = super::enumerate().unwrap();
        assert!(families.iter().any(|f| f.monospace));
        assert!(families.iter().any(|f| !f.monospace));
        eprintln!(
            "{} system families in {:?}",
            families.len(),
            start.elapsed()
        );
    }
}
