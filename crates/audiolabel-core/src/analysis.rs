//! Bounded viewport analysis; raw PCM never leaves this module.
use crate::{audio::AudioData, AppError, Result};
use rustfft::{num_complex::Complex, FftPlanner};
use serde::Serialize;

const DEFAULT_FFT_SIZE: usize = 4096;
const MAX_MAGNITUDES: usize = 1024 * 1024;
const FLOOR_DB: f32 = -100.0;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spectrum {
    pub columns: usize,
    pub bins: usize,
    pub fft_size: usize,
    /// True sample positions, not an image stretched to the viewport.
    pub first_center: f64,
    pub frame_step: f64,
    pub floor_db: f32,
    pub ceiling_db: f32,
    /// Column-major magnitude, 0..255 maps to floor_db..ceiling_db.
    pub magnitudes: Vec<u8>,
    pub sampled_overview: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub start: f64,
    pub end: f64,
    pub peaks: Vec<[f32; 2]>,
    pub spectrum: Option<Spectrum>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub channel_analyses: Vec<Analysis>,
}

pub fn analyze(
    audio: &AudioData,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
    fft_size: Option<usize>,
) -> Result<Analysis> {
    let mut result = analyze_signal(
        audio,
        start,
        end,
        pixels,
        spectral && audio.source_samples.is_empty(),
        fft_size,
        MAX_MAGNITUDES,
    )?;
    for samples in &audio.source_samples {
        let channel = AudioData {
            samples: samples.clone(),
            source_samples: Vec::new(),
            source: None,
            sample_rate: audio.sample_rate,
            channels: 1,
        };
        result.channel_analyses.push(analyze_signal(
            &channel,
            start,
            end,
            pixels,
            spectral,
            fft_size,
            MAX_MAGNITUDES / audio.source_samples.len(),
        )?);
    }
    Ok(result)
}
fn analyze_signal(
    audio: &AudioData,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
    fft_size: Option<usize>,
    magnitude_budget: usize,
) -> Result<Analysis> {
    let fft_size = fft_size.unwrap_or(DEFAULT_FFT_SIZE);
    if ![1024, 2048, 4096, 8192].contains(&fft_size) {
        return Err(AppError::new(
            "InvalidFFT",
            "FFT 长度必须为 1024、2048、4096 或 8192",
        ));
    }
    if !start.is_finite()
        || !end.is_finite()
        || start < 0.0
        || end <= start
        || end > audio.duration() + 1e-9
    {
        return Err(AppError::new("InvalidView", "分析范围必须位于当前音频内"));
    }
    let first = (start * audio.sample_rate as f64).floor() as usize;
    let last = ((end * audio.sample_rate as f64).ceil() as usize).min(audio.samples.len());
    if first >= last {
        return Err(AppError::new("InvalidView", "分析范围内没有采样帧"));
    }
    let count = last - first;
    let width = pixels.clamp(32, 1024).min(count);
    let peaks = (0..width)
        .map(|i| {
            let a = first + i * count / width;
            let b = first + (i + 1) * count / width;
            audio.samples[a..b]
                .iter()
                .fold([f32::INFINITY, f32::NEG_INFINITY], |[lo, hi], &s| {
                    [lo.min(s), hi.max(s)]
                })
        })
        .collect();
    let spectrum = spectral.then(|| {
        let bins = fft_size / 2 + 1;
        let max_columns = width.clamp(4, 384).min(magnitude_budget / bins);
        let hop = 128.max(count.div_ceil(max_columns - 2));
        let first_center = first / hop * hop;
        let last_center = last.div_ceil(hop) * hop;
        let columns = (last_center - first_center) / hop + 1;
        let window: Vec<f32> = (0..fft_size)
            .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / fft_size as f32).cos())
            .collect();
        let normalization: f32 = window.iter().sum();
        let fft = FftPlanner::<f32>::new().plan_fft_forward(fft_size);
        let mut buffer = vec![Complex::default(); fft_size];
        let mut scratch = vec![Complex::default(); fft.get_inplace_scratch_len()];
        let mut magnitudes = Vec::with_capacity(columns * bins);
        for column in 0..columns {
            let center = first_center + column * hop;
            for (i, value) in buffer.iter_mut().enumerate() {
                let source = center as isize + i as isize - (fft_size / 2) as isize;
                let sample = if source >= 0 {
                    audio.samples.get(source as usize).copied().unwrap_or(0.0)
                } else {
                    0.0
                };
                *value = Complex::new(sample * window[i], 0.0);
            }
            fft.process_with_scratch(&mut buffer, &mut scratch);
            for (i, value) in buffer[..bins].iter().enumerate() {
                let factor = if i == 0 || i == bins - 1 { 1.0 } else { 2.0 };
                let amplitude = value.norm() * factor / normalization;
                let db = (20.0 * amplitude.max(1e-5).log10()).clamp(FLOOR_DB, 0.0);
                magnitudes.push(((db - FLOOR_DB) / -FLOOR_DB * 255.0).round() as u8);
            }
        }
        Spectrum {
            columns,
            bins,
            fft_size,
            first_center: first_center as f64 / audio.sample_rate as f64,
            frame_step: hop as f64 / audio.sample_rate as f64,
            floor_db: FLOOR_DB,
            ceiling_db: 0.0,
            magnitudes,
            sampled_overview: hop > 128,
        }
    });
    Ok(Analysis {
        start: first as f64 / audio.sample_rate as f64,
        end: last as f64 / audio.sample_rate as f64,
        peaks,
        spectrum,
        channel_analyses: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    fn signal(samples: Vec<f32>) -> AudioData {
        AudioData {
            samples: Arc::new(samples),
            source_samples: Vec::new(),
            source: None,
            sample_rate: 16000,
            channels: 1,
        }
    }
    #[test]
    fn all_source_spectra_remain_distinct_with_a_shared_budget() {
        let mut audio = signal(vec![0.0; 16000]);
        audio.channels = 8;
        audio.source_samples = (1..=8)
            .map(|channel| {
                Arc::new(
                    (0..16000)
                        .map(|i| {
                            0.5 * (std::f32::consts::TAU * (channel * 500) as f32 * i as f32
                                / 16000.0)
                                .sin()
                        })
                        .collect(),
                )
            })
            .collect();
        for fft in [1024, 8192] {
            let result = analyze(&audio, 0.0, 1.0, 1024, true, Some(fft)).unwrap();
            assert_eq!(result.channel_analyses.len(), 8);
            assert!(
                result
                    .channel_analyses
                    .iter()
                    .map(|a| a.spectrum.as_ref().unwrap().magnitudes.len())
                    .sum::<usize>()
                    <= MAX_MAGNITUDES
            );
            for (index, track) in result.channel_analyses.iter().enumerate() {
                let s = track.spectrum.as_ref().unwrap();
                let middle = s.columns / 2 * s.bins;
                let peak = s.magnitudes[middle..middle + s.bins]
                    .iter()
                    .enumerate()
                    .max_by_key(|(_, v)| *v)
                    .unwrap()
                    .0;
                assert_eq!(peak, (index + 1) * 500 * fft / 16000);
            }
        }
    }
    #[test]
    fn tone_has_correct_frequency_and_amplitude() {
        let audio = signal(
            (0..16000)
                .map(|i| 0.5 * (std::f32::consts::TAU * 1000.0 * i as f32 / 16000.0).sin())
                .collect(),
        );
        let result = analyze(&audio, 0.1, 0.9, 200, true, Some(1024)).unwrap();
        let spectrum = result.spectrum.unwrap();
        let column = &spectrum.magnitudes[spectrum.bins * 10..spectrum.bins * 11];
        let peak = column
            .iter()
            .enumerate()
            .max_by_key(|(_, value)| *value)
            .unwrap();
        assert_eq!(peak.0, 64); // 1000 Hz / (16000 / 1024)
        let db = *peak.1 as f32 / 255.0 * 100.0 - 100.0;
        assert!((db + 6.0206).abs() < 0.4);
    }
    #[test]
    fn silence_short_files_and_budgets() {
        let short = analyze(
            &signal(vec![0.0; 3]),
            0.0,
            3.0 / 16000.0,
            usize::MAX,
            true,
            Some(1024),
        )
        .unwrap();
        assert_eq!(short.peaks.len(), 3);
        assert!(short.spectrum.unwrap().magnitudes.iter().all(|&v| v == 0));
        let long = signal(vec![0.0; 160000]);
        let result = analyze(&long, 0.0, 10.0, usize::MAX, true, Some(1024)).unwrap();
        assert_eq!(result.peaks.len(), 1024);
        let spectrum = result.spectrum.unwrap();
        assert!(spectrum.magnitudes.len() <= MAX_MAGNITUDES);
        assert!(spectrum.sampled_overview);
        assert!(analyze(&long, f64::NAN, 1.0, 100, true, Some(1024)).is_err());
        assert!(analyze(&long, 2.0, 1.0, 100, true, Some(1024)).is_err());
        assert!(analyze(&long, 0.0, 11.0, 100, true, Some(1024)).is_err());
    }
    #[test]
    fn viewport_peaks_preserve_transients() {
        let mut data = vec![0.0; 16000];
        data[8000] = 1.0;
        let result = analyze(&signal(data), 0.4, 0.6, 32, false, Some(1024)).unwrap();
        assert!(result.peaks.iter().any(|p| p[1] == 1.0));
        assert!(result.spectrum.is_none());
    }
    #[test]
    fn configurable_fft_centers_preserve_absolute_time_and_budget() {
        let mut samples = vec![0.0; 32000];
        samples[16000] = 1.0;
        let audio = signal(samples);
        for size in [1024, 2048, 4096, 8192] {
            let result = analyze(&audio, 0.90001, 1.10003, 700, true, Some(size)).unwrap();
            assert!(result.peaks.iter().any(|p| p[1] == 1.0));
            let s = result.spectrum.unwrap();
            assert_eq!(s.fft_size, size);
            assert_eq!(s.bins, size / 2 + 1);
            assert!(s.columns <= 384 && s.magnitudes.len() <= MAX_MAGNITUDES);
            assert!(s.first_center <= result.start);
            assert!(s.first_center + (s.columns - 1) as f64 * s.frame_step >= result.end);
            // Quantized dB values may plateau around the peak of a long Hann window.
            // The frame centered on the impulse must be a maximum, not necessarily the last maximum.
            let centered = ((1.0 - s.first_center) / s.frame_step).round() as usize;
            let strongest = (0..s.columns)
                .map(|col| s.magnitudes[col * s.bins + 4])
                .max()
                .unwrap();
            assert_eq!(s.magnitudes[centered * s.bins + 4], strongest);
            assert!(
                (s.first_center + centered as f64 * s.frame_step - 1.0).abs()
                    <= s.frame_step / 2.0 + 1e-9
            );
        }
        assert_eq!(
            analyze(&audio, 0.0, 2.0, 384, true, None)
                .unwrap()
                .spectrum
                .unwrap()
                .fft_size,
            4096
        );
        assert!(analyze(&audio, 0.0, 1.0, 384, true, Some(1234)).is_err());
    }
}
