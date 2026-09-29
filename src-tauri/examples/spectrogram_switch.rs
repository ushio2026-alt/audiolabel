//! Actual WebView IPC/paint benchmark. Reads WAV fixtures only; never opens label documents.
use audiolabel_core::{
    analysis::{AnalysisRequest, Analyzer},
    audio, Result,
};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Instant,
};
use tauri::Manager;
struct Bench {
    files: Vec<PathBuf>,
    analyzer: Arc<Mutex<Option<Analyzer>>>,
}
#[tauri::command]
async fn open_audio(state: tauri::State<'_, Bench>, file_id: String) -> Result<serde_json::Value> {
    let audio = audio::load(&state.files[file_id.parse::<usize>().unwrap()], 128)?;
    let snapshot = audio.snapshot(1024)?;
    *state.analyzer.lock().unwrap() = Some(Analyzer::new(audio));
    Ok(serde_json::json!({"audio": snapshot, "document": null, "documentError": null}))
}
#[tauri::command]
async fn analyze_audio(
    state: tauri::State<'_, Bench>,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
    fft_size: usize,
    zero_padding: usize,
) -> Result<tauri::ipc::Response> {
    let analyzer = state.analyzer.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let now = Instant::now();
        let result = analyzer.lock().unwrap().as_mut().unwrap().analyze(
            AnalysisRequest {
                start,
                end,
                pixels,
                spectral,
                window_size: fft_size,
                zero_padding,
            },
            &|| Ok(()),
        );
        println!(
            "native_analysis_ms={:.3}",
            now.elapsed().as_secs_f64() * 1000.0
        );
        let packet = audiolabel_core::analysis_wire::encode(result?)?;
        Ok(tauri::ipc::Response::new(packet))
    })
    .await
    .unwrap()
}
#[tauri::command]
fn cancel_audio_analysis() {}
#[tauri::command]
fn bootstrap(app: tauri::AppHandle, report: serde_json::Value) {
    let report = serde_json::to_string_pretty(&report).unwrap();
    println!("{report}");
    if let Ok(path) = std::env::var("AUDIOLABEL_BENCH_OUTPUT") {
        std::fs::write(path, report).unwrap();
    }
    app.exit(0);
}
fn main() {
    let root = std::env::args().nth(1).expect("WAV directory argument");
    let mut files = std::fs::read_dir(root)
        .unwrap()
        .map(|v| v.unwrap().path())
        .filter(|p| p.extension().is_some_and(|v| v.eq_ignore_ascii_case("wav")))
        .collect::<Vec<_>>();
    files.sort();
    files.truncate(3);
    assert_eq!(files.len(), 3);
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows[0].url =
        tauri::WebviewUrl::App("docs/validation/spectrogram-switch-2026-09-28/index.html".into());
    context.config_mut().app.windows[0].title = "AudioLabel — spectral switch benchmark".into();
    tauri::Builder::default()
        .manage(Bench {
            files,
            analyzer: Arc::new(Mutex::new(None)),
        })
        .invoke_handler(tauri::generate_handler![
            open_audio,
            analyze_audio,
            cancel_audio_analysis,
            bootstrap
        ])
        .setup(|app| {
            app.get_webview_window("main").unwrap().set_focus()?;
            Ok(())
        })
        .run(context)
        .unwrap();
}
