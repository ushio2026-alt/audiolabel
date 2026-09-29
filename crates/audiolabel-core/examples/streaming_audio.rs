//! Release-mode large-file validation against disposable, sparse 2 GiB PCM.
use audiolabel_core::{analysis, audio};
use std::{
    fs::File,
    io::{Seek, SeekFrom, Write},
    time::Instant,
};
fn main() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("two-gib.wav");
    let bytes = 2_u32 * 1024 * 1024 * 1024;
    let mut file = File::create(&path).unwrap();
    file.write_all(b"RIFF").unwrap();
    file.write_all(&(bytes + 36).to_le_bytes()).unwrap();
    file.write_all(b"WAVEfmt ").unwrap();
    file.write_all(&16_u32.to_le_bytes()).unwrap();
    for value in [1_u16, 1] {
        file.write_all(&value.to_le_bytes()).unwrap();
    }
    for value in [16000_u32, 32000] {
        file.write_all(&value.to_le_bytes()).unwrap();
    }
    for value in [2_u16, 16] {
        file.write_all(&value.to_le_bytes()).unwrap();
    }
    file.write_all(b"data").unwrap();
    file.write_all(&bytes.to_le_bytes()).unwrap();
    file.set_len(44 + bytes as u64).unwrap();
    file.seek(SeekFrom::End(-2)).unwrap();
    file.write_all(&16384_i16.to_le_bytes()).unwrap();
    drop(file);
    let start = Instant::now();
    let audio = audio::load(&path, 16).unwrap();
    println!(
        "open_ms={} resident_bytes={} frames={}",
        start.elapsed().as_secs_f64() * 1000.0,
        audio.decoded_bytes(),
        audio.frame_count()
    );
    let start = Instant::now();
    let overview = audio.snapshot(2048).unwrap();
    assert_eq!(overview.peaks.last().unwrap(), &[0.0, 0.5]);
    println!(
        "exact_overview_ms={} bins={}",
        start.elapsed().as_secs_f64() * 1000.0,
        overview.peaks.len()
    );
    let start = Instant::now();
    let result = analysis::analyze(
        &audio,
        audio.duration() - 0.5,
        audio.duration(),
        1024,
        true,
        Some(4096),
    )
    .unwrap();
    assert_eq!(result.peaks.last().unwrap()[1], 0.5);
    println!(
        "tail_waveform_fft_ms={} spectrum_bytes={}",
        start.elapsed().as_secs_f64() * 1000.0,
        result.spectrum.unwrap().magnitudes.len()
    );
}
