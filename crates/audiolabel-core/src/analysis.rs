//! Viewport analysis with a per-open-file, bounded cache of FFT columns.
use crate::{audio::AudioData, AppError, Result};
use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    sync::Arc,
};

const DEFAULT_FFT_SIZE: usize = 4096;
const MAX_MAGNITUDES: usize = 32 * 1024 * 1024;
const CACHE_BYTES: usize = 64 * 1024 * 1024;
const FLOOR_DB: f32 = -160.0;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spectrum {
    pub columns: usize,
    pub bins: usize,
    /// Padded transform length, used to map bins to frequency.
    pub fft_size: usize,
    pub window_size: usize,
    pub zero_padding: usize,
    pub first_center: f64,
    pub frame_step: f64,
    pub floor_db: f32,
    pub ceiling_db: f32,
    /// 8-bit bounded transport; at most 0.314 dB rounding error.
    pub magnitudes: Vec<u8>,
    pub sampled_overview: bool,
    pub resolution_limited: bool,
}
#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisWork {
    pub computed_columns: usize,
    pub reused_columns: usize,
    pub cache_bytes: usize,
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
    pub work: AnalysisWork,
}
#[derive(Clone, Copy)]
pub struct AnalysisRequest {
    pub start: f64,
    pub end: f64,
    pub pixels: usize,
    pub spectral: bool,
    pub window_size: usize,
    pub zero_padding: usize,
}
struct Transform {
    key: (usize, usize),
    window: Vec<f32>,
    normalization: f32,
    fft: Arc<dyn Fft<f32>>,
    buffer: Vec<Complex<f32>>,
    scratch: Vec<Complex<f32>>,
}
/// A session owns the immutable source, plans, LRU and cancellation boundary.
/// It is replaced on successful file open, never shared across workspaces/files.
pub struct Analyzer {
    audio: AudioData,
    transform: Option<Transform>,
    columns: BTreeMap<usize, Arc<Vec<u8>>>,
    lru: VecDeque<usize>,
    bytes: usize,
    peaks: crate::peak_cache::PeakCache,
}
impl Analyzer {
    pub fn new(audio: AudioData) -> Self {
        Self {
            audio,
            transform: None,
            columns: BTreeMap::new(),
            lru: VecDeque::new(),
            bytes: 0,
            peaks: Default::default(),
        }
    }
    pub fn analyze(
        &mut self,
        request: AnalysisRequest,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<Analysis> {
        let AnalysisRequest {
            start,
            end,
            pixels,
            spectral,
            window_size,
            zero_padding,
        } = request;
        check()?;
        if ![1024, 2048, 4096, 8192].contains(&window_size) || ![1, 2].contains(&zero_padding) {
            return Err(AppError::new(
                "InvalidFFT",
                "FFT 窗口必须为 1024、2048、4096 或 8192，补零倍数必须为 1 或 2",
            ));
        }
        if !start.is_finite()
            || !end.is_finite()
            || start < 0.0
            || end <= start
            || end > self.audio.duration() + 1e-9
        {
            return Err(AppError::new("InvalidView", "分析范围必须位于当前音频内"));
        }
        let first = (start * self.audio.sample_rate as f64).floor() as usize;
        let last =
            ((end * self.audio.sample_rate as f64).ceil() as usize).min(self.audio.frame_count());
        if first >= last {
            return Err(AppError::new("InvalidView", "分析范围内没有采样帧"));
        }
        // Opening a reader checks streamed-file identity even on an all-cache-hit request.
        let mut reader = self.audio.reader()?;
        let count = last - first;
        let width = pixels.clamp(32, 4096);
        let tracks = if self.audio.channels > 1 { self.audio.channels as usize + 1 } else { 1 };
        let peaks = self.peaks.peaks(&mut reader, first..last, width.min(count), self.audio.frame_count(), tracks, check)?;
        let mut result = peaks
            .into_iter()
            .map(|peaks| Analysis {
                start: first as f64 / self.audio.sample_rate as f64,
                end: last as f64 / self.audio.sample_rate as f64,
                peaks,
                spectrum: None,
                channel_analyses: Vec::new(),
                work: AnalysisWork::default(),
            })
            .collect::<Vec<_>>();
        let mut work = AnalysisWork::default();
        if spectral {
            let fft_size = window_size * zero_padding;
            let bins = fft_size / 2 + 1;
            let tracks = self.audio.channels as usize;
            let max_columns = width.min(MAX_MAGNITUDES / tracks / bins).max(4);
            // Anchor to a sample lattice so overlapping pans reuse identical frames.
            // Use the view span, not outward-rounded endpoints: a fractional pan
            // must not switch the entire FFT lattice by a single sample. Three
            // guard columns cover rounding and both outside viewport edges.
            let span_frames = ((end - start) * self.audio.sample_rate as f64).round().max(1.0) as usize;
            let hop = span_frames.div_ceil(max_columns - 3).max(1);
            let first_center = first / hop * hop;
            let last_center = last.div_ceil(hop) * hop;
            let columns = (last_center - first_center) / hop + 1;
            if self.transform.as_ref().map(|t| t.key) != Some((window_size, zero_padding)) {
                self.columns.clear();
                self.lru.clear();
                self.bytes = 0;
                let window = (0..window_size)
                    .map(|i| {
                        0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / window_size as f32).cos()
                    })
                    .collect::<Vec<_>>();
                let normalization = window.iter().sum();
                let fft = FftPlanner::<f32>::new().plan_fft_forward(fft_size);
                let scratch = vec![Complex::default(); fft.get_inplace_scratch_len()];
                self.transform = Some(Transform {
                    key: (window_size, zero_padding),
                    window,
                    normalization,
                    fft,
                    buffer: vec![Complex::default(); fft_size],
                    scratch,
                });
            }
            let offset = usize::from(tracks > 1);
            for track in result.iter_mut().skip(offset) {
                track.spectrum = Some(Spectrum {
                    columns,
                    bins,
                    fft_size,
                    window_size,
                    zero_padding,
                    first_center: first_center as f64 / self.audio.sample_rate as f64,
                    frame_step: hop as f64 / self.audio.sample_rate as f64,
                    floor_db: FLOOR_DB,
                    ceiling_db: 0.0,
                    magnitudes: Vec::with_capacity(columns * bins),
                    sampled_overview: hop > window_size / 2,
                    resolution_limited: max_columns < width,
                });
            }
            for col in 0..columns {
                check()?;
                let center = first_center + col * hop;
                let values = if let Some(value) = self.columns.get(&center) {
                    work.reused_columns += 1;
                    self.lru.retain(|&key| key != center);
                    value.clone()
                } else {
                    let window_start = center
                        .saturating_sub(window_size / 2)
                        .min(self.audio.frame_count());
                    let window_end = (center + window_size / 2).min(self.audio.frame_count());
                    // Read/interleave once per center, not once per channel.
                    let block = reader.read(window_start, window_end - window_start)?;
                    let t = self.transform.as_mut().unwrap();
                    let mut values = Vec::with_capacity(bins * tracks);
                    for track in 0..tracks {
                        check()?;
                        let samples = if tracks == 1 {
                            &block.samples
                        } else {
                            &block.source_samples[track]
                        };
                        t.buffer.fill(Complex::default());
                        let padding = (fft_size - window_size) / 2;
                        for (i, &weight) in t.window.iter().enumerate() {
                            let source = center as isize + i as isize - (window_size / 2) as isize;
                            let sample = if source < 0 {
                                0.0
                            } else {
                                samples
                                    .get((source as usize).wrapping_sub(window_start))
                                    .copied()
                                    .unwrap_or(0.0)
                            };
                            t.buffer[padding + i].re = sample * weight;
                        }
                        t.fft.process_with_scratch(&mut t.buffer, &mut t.scratch);
                        for (i, value) in t.buffer[..bins].iter().enumerate() {
                            let factor = if i == 0 || i == bins - 1 { 1.0 } else { 2.0 };
                            let amplitude = value.norm() * factor / t.normalization;
                            let db = (20.0 * amplitude.max(1e-8).log10()).clamp(FLOOR_DB, 0.0);
                            values.push(((db - FLOOR_DB) / -FLOOR_DB * 255.0).round() as u8);
                        }
                    }
                    check()?; // Only publish complete columns after cancellation validation.
                    work.computed_columns += 1;
                    let value = Arc::new(values);
                    self.bytes += value.len();
                    self.columns.insert(center, value.clone());
                    value
                };
                self.lru.push_back(center);
                while self.bytes > CACHE_BYTES {
                    if let Some(old) = self
                        .lru
                        .pop_front()
                        .and_then(|key| self.columns.remove(&key))
                    {
                        self.bytes -= old.len();
                    }
                }
                for (track, analysis) in result.iter_mut().skip(offset).enumerate() {
                    analysis
                        .spectrum
                        .as_mut()
                        .unwrap()
                        .magnitudes
                        .extend_from_slice(&values[track * bins..(track + 1) * bins]);
                }
            }
        }
        check()?;
        let mut primary = result.remove(0);
        primary.channel_analyses = result;
        work.cache_bytes = self.bytes;
        primary.work = work;
        Ok(primary)
    }
}
// Non-session callers keep their existing no-padding contract.
pub fn analyze(
    audio: &AudioData,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
    fft_size: Option<usize>,
) -> Result<Analysis> {
    analyze_with_check(audio, start, end, pixels, spectral, fft_size, &|| Ok(()))
}
pub fn analyze_with_check(
    audio: &AudioData,
    start: f64,
    end: f64,
    pixels: usize,
    spectral: bool,
    fft_size: Option<usize>,
    check: &dyn Fn() -> Result<()>,
) -> Result<Analysis> {
    Analyzer::new(audio.clone()).analyze(
        AnalysisRequest {
            start,
            end,
            pixels,
            spectral,
            window_size: fft_size.unwrap_or(DEFAULT_FFT_SIZE),
            zero_padding: 1,
        },
        check,
    )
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
            stream: None,
            sample_rate: 16000,
            channels: 1,
        }
    }
    #[test]
    fn fractional_pan_keeps_the_same_fft_lattice() {
        let mut analyzer = Analyzer::new(signal(vec![0.0; 16000 * 5]));
        let span = 1022.0 * 17.0 / 16000.0;
        let request = AnalysisRequest { start: 0.0, end: span, pixels: 1024, spectral: true, window_size: 4096, zero_padding: 2 };
        let first = analyzer.analyze(request, &|| Ok(())).unwrap();
        let start = 0.1000001;
        let next = analyzer.analyze(AnalysisRequest { start, end: start + span, ..request }, &|| Ok(())).unwrap();
        assert_eq!(first.spectrum.as_ref().unwrap().frame_step, next.spectrum.as_ref().unwrap().frame_step);
        assert!(next.work.reused_columns > next.work.computed_columns * 8);
    }
    #[test]
    fn four_channel_spectrum_retains_requested_time_detail() {
        let mut audio = signal(vec![0.0; 16000 * 10]);
        audio.channels = 4;
        audio.source_samples = (0..4).map(|_| audio.samples.clone()).collect();
        let result = Analyzer::new(audio).analyze(AnalysisRequest {
            start: 0.0, end: 10.0, pixels: 1024, spectral: true,
            window_size: 4096, zero_padding: 2,
        }, &|| Ok(())).unwrap();
        let columns = result.channel_analyses[0].spectrum.as_ref().unwrap().columns;
        assert!(columns >= 1000, "1024px view received only {columns} time columns");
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
        let db =
            *peak.1 as f32 / 255.0 * (spectrum.ceiling_db - spectrum.floor_db) + spectrum.floor_db;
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
        assert_eq!(result.peaks.len(), 4096);
        let spectrum = result.spectrum.unwrap();
        assert!(spectrum.magnitudes.len() <= MAX_MAGNITUDES);
        assert!(!spectrum.sampled_overview);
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
            assert!(s.columns <= 1024 && s.magnitudes.len() <= MAX_MAGNITUDES);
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

#[cfg(test)]
mod audacity_alignment_tests {
    use super::*;
    use std::cell::Cell;
    fn tone(hz: f32) -> AudioData {
        AudioData {
            samples: Arc::new(
                (0..160000)
                    .map(|i| 0.25 * (std::f32::consts::TAU * hz * i as f32 / 16000.0).sin())
                    .collect(),
            ),
            source_samples: vec![],
            source: None,
            stream: None,
            sample_rate: 16000,
            channels: 1,
        }
    }
    fn request() -> AnalysisRequest {
        AnalysisRequest {
            start: 0.25,
            end: 5.25,
            pixels: 900,
            spectral: true,
            window_size: 4096,
            zero_padding: 2,
        }
    }
    #[test]
    fn waveform_impulse_and_padded_spectrum_have_the_same_time_origin() {
        let mut audio = tone(1000.0);
        let mut samples = vec![0.0; 32000];
        samples[16000] = 1.0;
        audio.samples = Arc::new(samples);
        for padding in [1, 2] {
            let result = Analyzer::new(audio.clone())
                .analyze(
                    AnalysisRequest {
                        start: 0.9,
                        end: 1.1,
                        pixels: 900,
                        spectral: true,
                        window_size: 4096,
                        zero_padding: padding,
                    },
                    &|| Ok(()),
                )
                .unwrap();
            let wave_bin = result.peaks.iter().position(|p| p[1] == 1.0).unwrap();
            let wave_step = (result.end - result.start) / result.peaks.len() as f64;
            let wave_time = result.start + (wave_bin as f64 + 0.5) * wave_step;
            assert!((wave_time - 1.0).abs() <= wave_step / 2.0 + 1.0 / 16000.0);
            let spectrum = result.spectrum.unwrap();
            let center = ((1.0 - spectrum.first_center) / spectrum.frame_step).round() as usize;
            let peak = spectrum
                .magnitudes
                .chunks(spectrum.bins)
                .map(|c| c[4])
                .max()
                .unwrap();
            assert_eq!(spectrum.magnitudes[center * spectrum.bins + 4], peak);
            let spectrum_time = spectrum.first_center + center as f64 * spectrum.frame_step;
            assert!(
                (spectrum_time - wave_time).abs()
                    <= (spectrum.frame_step + wave_step) / 2.0 + 1.0 / 16000.0
            );
        }
    }

    #[test]
    fn padded_and_unpadded_hann_preserve_the_calibrated_tone_level() {
        let mut session = Analyzer::new(tone(1000.0));
        for zero_padding in [1, 2] {
            let r = session
                .analyze(
                    AnalysisRequest {
                        zero_padding,
                        ..request()
                    },
                    &|| Ok(()),
                )
                .unwrap();
            let s = r.spectrum.unwrap();
            assert_eq!(s.window_size, 4096);
            assert_eq!(s.fft_size, 4096 * zero_padding);
            let bin = 256 * zero_padding;
            let value = s.magnitudes[(s.columns / 2) * s.bins + bin];
            let db = s.floor_db + value as f32 / 255.0 * (s.ceiling_db - s.floor_db);
            assert!((db - (-12.0412)).abs() <= 0.314);
            assert!(r.work.computed_columns > 0);
        }
        assert!(session
            .analyze(
                AnalysisRequest {
                    zero_padding: 3,
                    ..request()
                },
                &|| Ok(())
            )
            .is_err());
    }
    #[test]
    fn overlapping_pan_reuses_columns_and_matches_a_fresh_analysis() {
        let audio = tone(1000.0);
        let mut session = Analyzer::new(audio.clone());
        let first = session.analyze(request(), &|| Ok(())).unwrap();
        let panned = AnalysisRequest {
            start: 0.26,
            end: 5.26,
            ..request()
        };
        let next = session.analyze(panned, &|| Ok(())).unwrap();
        assert!(next.work.reused_columns > first.work.computed_columns * 9 / 10);
        assert!(next.work.computed_columns < 10);
        let expected = Analyzer::new(audio).analyze(panned, &|| Ok(())).unwrap();
        assert_eq!(
            next.spectrum.unwrap().magnitudes,
            expected.spectrum.unwrap().magnitudes
        );
        let separate = Analyzer::new(tone(2000.0))
            .analyze(panned, &|| Ok(()))
            .unwrap();
        assert_eq!(separate.work.reused_columns, 0);
        assert!(separate.work.computed_columns > 0);
    }
    #[test]
    fn cancellation_keeps_complete_cached_columns_without_publishing_partial_results() {
        let audio = tone(1000.0);
        let mut session = Analyzer::new(audio.clone());
        let checks = Cell::new(0);
        let result = session.analyze(request(), &|| {
            checks.set(checks.get() + 1);
            if checks.get() > 20 {
                Err(AppError::new("Cancelled", "test"))
            } else {
                Ok(())
            }
        });
        assert_eq!(result.err().unwrap().code, "Cancelled");
        let next = session.analyze(request(), &|| Ok(())).unwrap();
        let fresh = Analyzer::new(audio).analyze(request(), &|| Ok(())).unwrap();
        assert_eq!(
            next.spectrum.unwrap().magnitudes,
            fresh.spectrum.unwrap().magnitudes
        );
        assert!(next.work.cache_bytes <= CACHE_BYTES);
    }
    #[test]
    fn thirty_two_channels_and_padding_stay_within_output_and_cache_budgets() {
        let mut audio = tone(1000.0);
        audio.channels = 32;
        audio.source_samples = (0..32).map(|_| audio.samples.clone()).collect();
        let mut session = Analyzer::new(audio);
        for offset in [0.0, 0.5, 1.0, 2.0] {
            let r = session
                .analyze(
                    AnalysisRequest {
                        start: offset,
                        end: offset + 5.0,
                        window_size: 8192,
                        ..request()
                    },
                    &|| Ok(()),
                )
                .unwrap();
            assert!(
                r.channel_analyses
                    .iter()
                    .map(|a| a.spectrum.as_ref().unwrap().magnitudes.len())
                    .sum::<usize>()
                    <= MAX_MAGNITUDES
            );
            assert!(r.channel_analyses.iter().all(|a| a
                .spectrum
                .as_ref()
                .unwrap()
                .resolution_limited));
            assert!(r.work.cache_bytes <= CACHE_BYTES);
        }
    }
}

#[cfg(test)]
mod peak_cache_tests {
    use super::*;
    #[test]
    fn cached_waveforms_match_exact_reads_across_channels_boundaries_and_revisits() {
        let path = tempfile::NamedTempFile::new().unwrap();
        let mut wav = hound::WavWriter::create(path.path(), hound::WavSpec {
            channels: 4, sample_rate: 16000, bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        }).unwrap();
        for frame in 0..50001usize {
            for channel in 0..4usize {
                wav.write_sample(((frame * 7919 + channel * 1237) % 65536) as i16).unwrap();
            }
        }
        wav.finalize().unwrap();
        let audio = crate::audio::load(path.path(), 0).unwrap();
        let mut analyzer = Analyzer::new(audio.clone());
        for (first, last, pixels) in [(0,50001,1024), (137,49989,4096), (255,257,32), (256,1024,32), (1023,49999,512), (0,50001,1024)] {
            let result = analyzer.analyze(AnalysisRequest { start: first as f64 / 16000.0,
                end: last as f64 / 16000.0, pixels, spectral: false, window_size:4096, zero_padding:1 }, &|| Ok(())).unwrap();
            // Match the actual outward-rounded sample interval returned by the interface.
            let expected = audio.reader().unwrap().peaks((result.start*16000.0).round() as usize,
                (result.end*16000.0).round() as usize, result.peaks.len(), &|| Ok(())).unwrap();
            assert_eq!(result.peaks, expected[0]);
            for (channel, data) in result.channel_analyses.iter().enumerate() { assert_eq!(data.peaks, expected[channel+1]); }
        }
    }
}
