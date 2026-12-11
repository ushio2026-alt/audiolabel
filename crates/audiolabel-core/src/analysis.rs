//! Viewport analysis with a per-open-file, bounded cache of FFT columns.
use crate::{audio::AudioData, AppError, Result};
use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, OnceLock},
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
fn quantize_amplitude(amplitude: f32) -> u8 {
    let db = (20.0 * amplitude.max(1e-8).log10()).clamp(FLOOR_DB, 0.0);
    ((db - FLOOR_DB) / -FLOOR_DB * 255.0).round() as u8
}

// Each bucket spans adjacent positive f32 powers with the same exponent and
// top eight mantissa bits. Only buckets crossing a quantization boundary need
// the original magnitude/log calculation. All transforms share the 27 KiB table.
#[derive(Clone)]
struct SpectrumLevels {
    normalization: f32,
    power_scale: f32,
    buckets: &'static [u16],
}
impl SpectrumLevels {
    const LOW: u32 = (127 - 54) << 23; // 2^-54 is below the -160 dB floor in power.
    const ONE: u32 = 127 << 23;
    const SHIFT: u32 = 15;
    const AMBIGUOUS: u16 = 256;

    fn new(normalization: f32) -> Self {
        static TABLE: OnceLock<Vec<u16>> = OnceLock::new();
        let buckets = TABLE.get_or_init(|| {
            let stride = 1 << Self::SHIFT;
            (Self::LOW..Self::ONE)
                .step_by(stride as usize)
                .map(|bits| {
                    // Pad both ends for f32 rounding in norm_sqr, scaling and sqrt.
                    let low = quantize_amplitude(f32::from_bits(bits - 16).sqrt());
                    let high = quantize_amplitude(f32::from_bits(bits + stride + 16).sqrt());
                    if low == high {
                        u16::from(low)
                    } else {
                        Self::AMBIGUOUS
                    }
                })
                .collect()
        });
        Self {
            normalization,
            power_scale: (2.0 / normalization).powi(2),
            buckets,
        }
    }

    fn interior(&self, value: Complex<f32>) -> u8 {
        let power = value.norm_sqr() * self.power_scale;
        if power < f32::from_bits(Self::LOW) {
            return 0;
        }
        if power >= 1.0 {
            return 255;
        }
        if power.is_finite() {
            let index = (power.to_bits() - Self::LOW) >> Self::SHIFT;
            let level = self.buckets[index as usize];
            if level != Self::AMBIGUOUS {
                return level as u8;
            }
        }
        quantize_amplitude(value.norm() * 2.0 / self.normalization)
    }
}

#[derive(Clone)]
struct Transform {
    key: (usize, usize),
    window: Vec<f32>,
    levels: SpectrumLevels,
    fft: Arc<dyn Fft<f32>>,
    buffer: Vec<Complex<f32>>,
    scratch: Vec<Complex<f32>>,
}
/// A session owns the immutable source, plans, LRU and cancellation boundary.
/// Retained for the same immutable file identity; documents and workspace state are never cached here.
pub struct Analyzer {
    audio: AudioData,
    transform: Option<Transform>,
    columns: BTreeMap<usize, Arc<Vec<u8>>>,
    lru: VecDeque<usize>,
    bytes: usize,
    cache_budget: usize,
    workers: usize,
    peaks: crate::peak_cache::PeakCache,
}
impl Transform {
    fn column(
        &mut self,
        reader: &mut crate::audio::FrameReader<'_>,
        audio: &AudioData,
        center: usize,
        check: &(dyn Fn() -> Result<()> + Sync),
    ) -> Result<Arc<Vec<u8>>> {
        let window_size = self.window.len();
        let fft_size = self.buffer.len();
        let bins = fft_size / 2 + 1;
        let frames = audio.frame_count();
        let tracks = audio.channels as usize;
        let window_start = center.saturating_sub(window_size / 2).min(frames);
        let window_end = (center + window_size / 2).min(frames);
        // Stream one bounded window, or borrow the decoded channels directly.
        let streamed;
        let (source, range) = if audio.stream.is_some() {
            streamed = reader.read(window_start, window_end - window_start)?;
            (&streamed, 0..window_end - window_start)
        } else {
            (audio, window_start..window_end)
        };
        let leading_zeros = (window_size / 2).saturating_sub(center);
        let padding = (fft_size - window_size) / 2;
        let weights = &self.window[leading_zeros..leading_zeros + range.len()];
        let mut values = Vec::with_capacity(bins * tracks);
        for track in 0..tracks {
            check()?;
            let channel = if tracks == 1 {
                &source.samples
            } else {
                &source.source_samples[track]
            };
            self.buffer.fill(Complex::default());
            let target = &mut self.buffer[padding + leading_zeros..][..range.len()];
            for ((bin, sample), weight) in
                target.iter_mut().zip(&channel[range.clone()]).zip(weights)
            {
                bin.re = sample * weight;
            }
            self.fft
                .process_with_scratch(&mut self.buffer, &mut self.scratch);
            // DC and Nyquist have single-sided gain 1; interior bins have gain 2.
            let edge =
                |value: Complex<f32>| quantize_amplitude(value.norm() / self.levels.normalization);
            values.push(edge(self.buffer[0]));
            values.extend(
                self.buffer[1..bins - 1]
                    .iter()
                    .map(|&value| self.levels.interior(value)),
            );
            values.push(edge(self.buffer[bins - 1]));
        }
        check()?;
        Ok(Arc::new(values))
    }
}
fn parallel_columns(
    audio: &AudioData,
    transform: &Transform,
    centers: &[usize],
    workers: usize,
    check: &(dyn Fn() -> Result<()> + Sync),
) -> Result<BTreeMap<usize, Arc<Vec<u8>>>> {
    std::thread::scope(|scope| {
        let mut jobs = Vec::new();
        for chunk in centers.chunks(centers.len().div_ceil(workers)) {
            let mut transform = transform.clone();
            jobs.push(
                std::thread::Builder::new()
                    .name("spectrum-fft".into())
                    .spawn_scoped(scope, move || {
                        let mut reader = audio.reader()?;
                        chunk
                            .iter()
                            .map(|&center| {
                                check()?;
                                transform
                                    .column(
                                        &mut reader,
                                        audio,
                                        center,
                                        check,
                                    )
                                    .map(|column| (center, column))
                            })
                            .collect::<Result<Vec<_>>>()
                    })?,
            );
        }
        let mut columns = BTreeMap::new();
        for job in jobs {
            columns.extend(
                job.join()
                    .map_err(|_| AppError::new("Analysis", "并行频谱计算未完成，请重试"))??,
            );
        }
        Ok(columns)
    })
}
/// Automatic mode leaves CPU capacity for playback and interaction; explicit values are hardware bounded.
pub fn analysis_workers(configured: usize) -> usize {
    let processors = std::thread::available_parallelism().map_or(1, |value| value.get());
    if configured == 0 {
        processors.saturating_sub(2).clamp(1, 4)
    } else {
        configured.clamp(1, processors.min(16))
    }
}
impl Analyzer {
    pub fn new(audio: AudioData) -> Self {
        Self {
            audio,
            transform: None,
            columns: BTreeMap::new(),
            lru: VecDeque::new(),
            bytes: 0,
            cache_budget: CACHE_BYTES,
            workers: 1,
            peaks: Default::default(),
        }
    }
    pub fn set_workers(&mut self, configured: usize) {
        self.workers = analysis_workers(configured);
    }
    /// Exact source-channel peak over the half-open selection in source time.
    pub fn selection_peak(&mut self, [start, end]: [f64; 2], check: &dyn Fn() -> Result<()>) -> Result<Option<f32>> {
        let audio = &self.audio;
        if !start.is_finite() || !end.is_finite() || start < 0.0 || end < start {
            return Err(AppError::new("InvalidRange", "选区范围无效"));
        }
        let frames = audio.frame_count();
        let frame = |time: f64| ((time * f64::from(audio.sample_rate)).ceil() as usize).min(frames);
        let range = frame(start)..frame(end);
        if range.is_empty() { return Ok(None); }
        let tracks = if audio.channels > 1 { usize::from(audio.channels) + 1 } else { 1 };
        let peaks = self.peaks.peaks(&mut audio.reader()?, range, 1, frames, tracks, check)?;
        Ok(Some(peaks.into_iter().flatten().flatten().fold(0.0_f32, |peak, sample| peak.max(sample.abs()))))
    }

    /// Build the opening overview through the same exact peak cache used by later viewports.
    pub fn snapshot_with_check(
        &mut self,
        bins: usize,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<crate::audio::AudioSnapshot> {
        let audio = self.audio.clone();
        let frames = audio.frame_count();
        if frames == 0 {
            return Err(AppError::new("InvalidRange", "波形读取范围或峰值数量无效"));
        }
        let tracks = if audio.channels > 1 {
            audio.channels as usize + 1
        } else {
            1
        };
        let peaks = self.peaks.peaks(
            &mut audio.reader()?,
            0..frames,
            bins.clamp(1, 8192),
            frames,
            tracks,
            check,
        )?;
        let mut peaks = peaks.into_iter();
        Ok(crate::audio::AudioSnapshot {
            sample_rate: audio.sample_rate,
            channels: audio.channels,
            frame_count: frames,
            duration: audio.duration(),
            source: audio.source.clone(),
            peaks: peaks.next().unwrap_or_default(),
            channel_peaks: peaks.collect(),
        })
    }
    pub fn cached_bytes(&self) -> usize {
        self.bytes + self.columns.len() * 112 + self.peaks.cached_bytes()
    }
    pub fn set_cache_budget(&mut self, bytes: usize) {
        self.cache_budget = bytes * 4 / 5;
        self.peaks.set_budget(bytes / 5);
        self.trim_columns();
    }
    fn trim_columns(&mut self) {
        while self.bytes + self.columns.len() * 112 > self.cache_budget {
            if let Some(old) = self.lru.pop_front() {
                if let Some(column) = self.columns.remove(&old) {
                    self.bytes -= column.len();
                }
            } else {
                break;
            }
        }
    }
    pub fn analyze(
        &mut self,
        request: AnalysisRequest,
        check: &(dyn Fn() -> Result<()> + Sync),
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
        if ![256, 512, 1024, 2048, 4096, 8192, 16384].contains(&window_size) || ![1, 2].contains(&zero_padding) {
            return Err(AppError::new(
                "InvalidFFT",
                "FFT 窗口必须为 256 至 16384 之间的二次幂，补零倍数必须为 1 或 2",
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
        let audio = self.audio.clone();
        let mut reader = audio.reader()?;
        let count = last - first;
        let width = pixels.clamp(32, 4096);
        let tracks = if self.audio.channels > 1 {
            self.audio.channels as usize + 1
        } else {
            1
        };
        let peaks = self.peaks.peaks(
            &mut reader,
            first..last,
            width.min(count),
            self.audio.frame_count(),
            tracks,
            check,
        )?;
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
            let span_frames = ((end - start) * self.audio.sample_rate as f64)
                .round()
                .max(1.0) as usize;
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
                    levels: SpectrumLevels::new(normalization),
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
            let missing = (0..columns)
                .map(|col| first_center + col * hop)
                .filter(|center| !self.columns.contains_key(center))
                .collect::<Vec<_>>();
            let mut prepared = if self.workers > 1 && missing.len() >= 32 {
                parallel_columns(
                    &audio,
                    self.transform.as_ref().unwrap(),
                    &missing,
                    self.workers,
                    check,
                )?
            } else {
                BTreeMap::new()
            };
            for col in 0..columns {
                check()?;
                let center = first_center + col * hop;
                let values = if let Some(value) = self.columns.get(&center) {
                    work.reused_columns += 1;
                    self.lru.retain(|&key| key != center);
                    value.clone()
                } else {
                    let value = match prepared.remove(&center) {
                        Some(value) => value,
                        None => self.transform.as_mut().unwrap().column(
                            &mut reader,
                            &audio,
                            center,
                            check,
                        )?,
                    };
                    check()?; // Only publish complete columns after cancellation validation.
                    work.computed_columns += 1;
                    self.bytes += value.len();
                    self.columns.insert(center, value.clone());
                    value
                };
                self.lru.push_back(center);
                self.trim_columns();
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
    check: &(dyn Fn() -> Result<()> + Sync),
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
    fn fast_spectrum_levels_match_reference_near_every_rounding_boundary() {
        let levels = SpectrumLevels::new(511.99997);
        for index in 0..255 {
            let db = FLOOR_DB + (index as f32 + 0.5) * -FLOOR_DB / 255.0;
            let radius = 10_f32.powf(db / 20.0) * levels.normalization / 2.0;
            for offset in [-65536, -32, -2, -1, 0, 1, 2, 32, 65536] {
                let r = f32::from_bits((radius.to_bits() as i32 + offset) as u32);
                for (re, im) in [(r, 0.0), (0.6 * r, -0.8 * r), (-r, r)] {
                    let value = Complex::new(re, im);
                    assert_eq!(
                        levels.interior(value),
                        quantize_amplitude(value.norm() * 2.0 / levels.normalization)
                    );
                }
            }
        }
        assert_eq!(levels.interior(Complex::new(0.0, 0.0)), 0);
        assert_eq!(levels.interior(Complex::new(f32::MAX, 0.0)), 255);
    }

    #[test]
    fn selection_peak_uses_exact_source_frames_and_channels() {
        let mut left = vec![0.125; 1024];
        left[767] = -0.75;
        left[768] = 1.0;
        left[769] = 0.0;
        let right = left.iter().map(|v| -v).collect();
        let mut data = signal(vec![0.0; 1024]);
        data.channels = 2;
        data.sample_rate = 1024;
        data.source_samples = vec![Arc::new(left), Arc::new(right)];
        let mut analyzer = Analyzer::new(data);
        let mut peak = |a: f64, b: f64| analyzer.selection_peak([a / 1024.0, b / 1024.0], &|| Ok(())).unwrap();
        assert_eq!(peak(0.1, 767.0), Some(0.125));
        assert_eq!(peak(0.1, 767.5), Some(0.75));
        assert_eq!(peak(767.5, 769.0), Some(1.0));
        assert_eq!(peak(769.0, 770.0), Some(0.0));
        assert_eq!(peak(769.1, 769.9), None);
    }

    #[test]
    fn fractional_pan_keeps_the_same_fft_lattice() {
        let mut analyzer = Analyzer::new(signal(vec![0.0; 16000 * 5]));
        let span = 1022.0 * 17.0 / 16000.0;
        let request = AnalysisRequest {
            start: 0.0,
            end: span,
            pixels: 1024,
            spectral: true,
            window_size: 4096,
            zero_padding: 2,
        };
        let first = analyzer.analyze(request, &|| Ok(())).unwrap();
        let start = 0.1000001;
        let next = analyzer
            .analyze(
                AnalysisRequest {
                    start,
                    end: start + span,
                    ..request
                },
                &|| Ok(()),
            )
            .unwrap();
        assert_eq!(
            first.spectrum.as_ref().unwrap().frame_step,
            next.spectrum.as_ref().unwrap().frame_step
        );
        assert!(next.work.reused_columns > next.work.computed_columns * 8);
    }
    #[test]
    fn four_channel_spectrum_retains_requested_time_detail() {
        let mut audio = signal(vec![0.0; 16000 * 10]);
        audio.channels = 4;
        audio.source_samples = (0..4).map(|_| audio.samples.clone()).collect();
        let result = Analyzer::new(audio)
            .analyze(
                AnalysisRequest {
                    start: 0.0,
                    end: 10.0,
                    pixels: 1024,
                    spectral: true,
                    window_size: 4096,
                    zero_padding: 2,
                },
                &|| Ok(()),
            )
            .unwrap();
        let columns = result.channel_analyses[0]
            .spectrum
            .as_ref()
            .unwrap()
            .columns;
        assert!(
            columns >= 1000,
            "1024px view received only {columns} time columns"
        );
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
        for size in [256, 512, 1024, 2048, 4096, 8192, 16384] {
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
    use std::sync::atomic::{AtomicUsize, Ordering};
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
        let checks = AtomicUsize::new(0);
        let result = session.analyze(request(), &|| {
            if checks.fetch_add(1, Ordering::Relaxed) >= 20 {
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
        let mut wav = hound::WavWriter::create(
            path.path(),
            hound::WavSpec {
                channels: 4,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for frame in 0..50001usize {
            for channel in 0..4usize {
                wav.write_sample(((frame * 7919 + channel * 1237) % 65536) as i16)
                    .unwrap();
            }
        }
        wav.finalize().unwrap();
        let audio = crate::audio::load(path.path(), 0).unwrap();
        let mut analyzer = Analyzer::new(audio.clone());
        for (first, last, pixels) in [
            (0, 50001, 1024),
            (137, 49989, 4096),
            (255, 257, 32),
            (256, 1024, 32),
            (1023, 49999, 512),
            (0, 50001, 1024),
        ] {
            let result = analyzer
                .analyze(
                    AnalysisRequest {
                        start: first as f64 / 16000.0,
                        end: last as f64 / 16000.0,
                        pixels,
                        spectral: false,
                        window_size: 4096,
                        zero_padding: 1,
                    },
                    &|| Ok(()),
                )
                .unwrap();
            // Match the actual outward-rounded sample interval returned by the interface.
            let expected = audio
                .reader()
                .unwrap()
                .peaks(
                    (result.start * 16000.0).round() as usize,
                    (result.end * 16000.0).round() as usize,
                    result.peaks.len(),
                    &|| Ok(()),
                )
                .unwrap();
            assert_eq!(result.peaks, expected[0]);
            for (channel, data) in result.channel_analyses.iter().enumerate() {
                assert_eq!(data.peaks, expected[channel + 1]);
            }
        }
    }
}

#[cfg(test)]
mod parallel_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    #[test]
    fn parallel_spectrum_is_byte_identical_for_streamed_boundaries_and_cancel_does_not_publish() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("parallel.wav");
        let mut wav = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 3,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for frame in 0..32001 {
            for channel in 0..3 {
                wav.write_sample(((frame * (channel + 1)) % 32000) as i16)
                    .unwrap();
            }
        }
        wav.finalize().unwrap();
        let audio = crate::audio::load(&path, 0).unwrap();
        let request = AnalysisRequest {
            start: 0.,
            end: audio.duration(),
            pixels: 128,
            spectral: true,
            window_size: 4096,
            zero_padding: 2,
        };
        let mut serial = Analyzer::new(audio.clone());
        let expected = serial.analyze(request, &|| Ok(())).unwrap();
        let mut parallel = Analyzer::new(audio.clone());
        parallel.set_workers(4);
        let actual = parallel.analyze(request, &|| Ok(())).unwrap();
        for (a, b) in actual
            .channel_analyses
            .iter()
            .zip(&expected.channel_analyses)
        {
            assert_eq!(a.peaks, b.peaks);
            assert_eq!(
                a.spectrum.as_ref().unwrap().magnitudes,
                b.spectrum.as_ref().unwrap().magnitudes
            );
        }
        assert_eq!(
            parallel
                .analyze(request, &|| Ok(()))
                .unwrap()
                .work
                .computed_columns,
            0
        );
        let mut cold = Analyzer::new(audio.clone());
        cold.set_workers(4);
        cold.snapshot_with_check(128, &|| Ok(())).unwrap();
        let calls = AtomicUsize::new(0);
        assert_eq!(
            cold.analyze(request, &|| {
                if (analysis_workers(4) == 1
                    || std::thread::current().name() == Some("spectrum-fft"))
                    && calls.fetch_add(1, Ordering::Relaxed) > 20
                {
                    Err(AppError::new("Cancelled", "test"))
                } else {
                    Ok(())
                }
            })
            .err()
            .unwrap()
            .code,
            "Cancelled"
        );
        let recovered = cold.analyze(request, &|| Ok(())).unwrap();
        for (a, b) in recovered
            .channel_analyses
            .iter()
            .zip(&expected.channel_analyses)
        {
            assert_eq!(
                a.spectrum.as_ref().unwrap().magnitudes,
                b.spectrum.as_ref().unwrap().magnitudes
            );
        }
        for bins in [32, 333, 2048] {
            let direct = audio.snapshot(bins).unwrap();
            let cached = parallel.snapshot_with_check(bins, &|| Ok(())).unwrap();
            assert_eq!(direct.peaks, cached.peaks);
            assert_eq!(direct.channel_peaks, cached.channel_peaks);
        }
    }
}
