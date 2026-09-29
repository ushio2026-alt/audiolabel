//! Repeatable native analysis benchmark; synthetic files live only in a temporary directory.
use audiolabel_core::{analysis, audio};
use std::time::Instant;
fn main() {
    let dir = tempfile::tempdir().unwrap();
    for channels in [1_u16, 8, 32] {
        let path = dir.path().join(format!("{channels}.wav"));
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for frame in 0..160000 {
            for channel in 0..channels {
                let tone =
                    (std::f32::consts::TAU * (400 + 100 * channel as u32) as f32 * frame as f32
                        / 16000.0)
                        .sin();
                writer.write_sample((tone * 8000.0) as i16).unwrap();
            }
        }
        writer.finalize().unwrap();
        for budget in [128, 0] {
            let audio = audio::load(&path, budget).unwrap();
            for padding in [1, 2] {
                let mut session = analysis::Analyzer::new(audio.clone());
                let mut times = Vec::new();
                let mut serialization = Vec::new();
                let mut bytes = 0;
                let mut work = (0, 0);
                let mut cold = 0.0;
                for i in 0..11 {
                    let start = Instant::now();
                    let value = session
                        .analyze(
                            analysis::AnalysisRequest {
                                start: i as f64 * 0.01,
                                end: 5.0 + i as f64 * 0.01,
                                pixels: 900,
                                spectral: true,
                                window_size: 4096,
                                zero_padding: padding,
                            },
                            &|| Ok(()),
                        )
                        .unwrap();
                    let elapsed = start.elapsed().as_secs_f64() * 1000.0;
                    bytes = value
                        .spectrum
                        .iter()
                        .chain(
                            value
                                .channel_analyses
                                .iter()
                                .filter_map(|a| a.spectrum.as_ref()),
                        )
                        .map(|s| s.magnitudes.len())
                        .sum::<usize>();
                    work = (value.work.computed_columns, value.work.reused_columns);
                    if i == 0 {
                        cold = elapsed;
                    } else {
                        times.push(elapsed);
                    }
                    let start = Instant::now();
                    let serialized = serde_json::to_vec(&value).unwrap();
                    std::hint::black_box(serialized);
                    serialization.push(start.elapsed().as_secs_f64() * 1000.0);
                }
                times.sort_by(f64::total_cmp);
                serialization.sort_by(f64::total_cmp);
                println!("channels={channels} streamed={} padding={padding} cold_ms={cold:.3} pan_p50_ms={:.3} pan_p90_ms={:.3} serialize_p50_ms={:.3} spectrum_bytes={bytes} last_computed={} last_reused={}", budget == 0, times[5], times[9], serialization[5], work.0, work.1);
            }
        }
    }
}
