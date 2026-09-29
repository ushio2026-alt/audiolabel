//! Read-only compatibility check against user-selected WAV files or a directory.
use audiolabel_core::{audio, audio_cache::AudioCache};
use std::{path::PathBuf, time::Instant};
fn main() {
    let path = PathBuf::from(std::env::args().nth(1).expect("WAV path or directory"));
    let mut paths = if path.is_dir() {
        std::fs::read_dir(path)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("wav")))
            .collect::<Vec<_>>()
    } else {
        vec![path]
    };
    paths.sort();
    let full = std::env::args().any(|v| v == "--full");
    let mut failures = 0;
    for path in paths {
        let start = Instant::now();
        let result = if full {
            AudioCache::default().open(&path, 128, 2048).map(|(a, _)| a)
        } else {
            audio::load(&path, 128)
        };
        match result {
            Ok(audio) => {
                let tail = audio
                    .reader()
                    .and_then(|mut reader| reader.read(audio.frame_count().saturating_sub(16), 16));
                match tail {
                    Ok(_) => println!(
                        "{} OK channels={} rate={} frames={} streamed={} elapsed_ms={:.1}",
                        path.file_name().unwrap().to_string_lossy(),
                        audio.channels,
                        audio.sample_rate,
                        audio.frame_count(),
                        audio.stream.is_some(),
                        start.elapsed().as_secs_f64() * 1000.0
                    ),
                    Err(e) => {
                        failures += 1;
                        println!("{} FAIL {} {}", path.display(), e.code, e.message);
                    }
                }
            }
            Err(e) => {
                failures += 1;
                println!(
                    "{} FAIL {} {}",
                    path.file_name().unwrap().to_string_lossy(),
                    e.code,
                    e.message
                );
            }
        }
    }
    assert_eq!(failures, 0, "WAV open failures");
}
