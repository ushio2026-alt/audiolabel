//! Resident PCM for small files, seekable bounded decoding for large WAV files.
use crate::{AppError, Result};
use hound::Sample;
use serde::Serialize;
use std::{
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Arc,
    time::SystemTime,
};
pub const BLOCK_FRAMES: usize = 16384;
#[derive(Clone)]
pub struct AudioData {
    pub samples: Arc<Vec<f32>>,
    pub source_samples: Vec<Arc<Vec<f32>>>,
    pub sample_rate: u32,
    pub channels: u16,
    pub source: Option<AudioSourceInfo>,
    pub stream: Option<Arc<WavSource>>,
}
#[derive(Clone)]
pub struct WavSource {
    path: PathBuf,
    frames: usize,
    size: u64,
    modified: SystemTime,
    data_start: u64,
    sample_bytes: u16,
    spec: hound::WavSpec,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSourceInfo {
    pub size_bytes: u64,
    pub format: &'static str,
    pub bits_per_sample: u16,
    pub streamed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSnapshot {
    pub sample_rate: u32,
    pub channels: u16,
    pub frame_count: usize,
    pub duration: f64,
    pub peaks: Vec<[f32; 2]>,
    pub channel_peaks: Vec<Vec<[f32; 2]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<AudioSourceInfo>,
}
fn invalid() -> AppError {
    AppError::new("InvalidAudio", "WAV 数据截断、位宽不支持或包含非有限采样值")
}
impl AudioData {
    pub fn frame_count(&self) -> usize {
        self.stream
            .as_ref()
            .map_or(self.samples.len(), |s| s.frames)
    }
    pub fn decoded_bytes(&self) -> u64 {
        (self.samples.len() + self.source_samples.iter().map(|v| v.len()).sum::<usize>()) as u64 * 4
    }
    pub fn duration(&self) -> f64 {
        self.frame_count() as f64 / self.sample_rate as f64
    }
    pub fn reader(&self) -> Result<FrameReader<'_>> {
        let wav = if let Some(source) = &self.stream {
            let file = File::open(&source.path)?;
            let meta = file.metadata()?;
            if meta.len() != source.size || meta.modified()? != source.modified {
                return Err(AppError::new("AudioChanged", "音频文件已变化，请重新打开"));
            }
            Some(BufReader::with_capacity(256 * 1024, file))
        } else {
            None
        };
        Ok(FrameReader { audio: self, wav })
    }
    pub fn snapshot(&self, bins: usize) -> Result<AudioSnapshot> {
        self.snapshot_with_check(bins, &|| Ok(()))
    }
    pub fn snapshot_with_check(
        &self,
        bins: usize,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<AudioSnapshot> {
        let tracks = self
            .reader()?
            .peaks(0, self.frame_count(), bins.clamp(1, 8192), check)?;
        let mut tracks = tracks.into_iter();
        Ok(AudioSnapshot {
            sample_rate: self.sample_rate,
            channels: self.channels,
            frame_count: self.frame_count(),
            duration: self.duration(),
            source: self.source.clone(),
            peaks: tracks.next().unwrap_or_default(),
            channel_peaks: tracks.collect(),
        })
    }
}
/// Each reader owns its file cursor. No lock, global cursor, or whole-file PCM allocation.
pub struct FrameReader<'a> {
    audio: &'a AudioData,
    wav: Option<BufReader<File>>,
}
impl FrameReader<'_> {
    pub fn read(&mut self, start: usize, count: usize) -> Result<AudioData> {
        if count > BLOCK_FRAMES + 1 || start > self.audio.frame_count() {
            return Err(AppError::new("InvalidRange", "音频读取块超出范围"));
        }
        let count = count.min(self.audio.frame_count() - start);
        if let Some(reader) = &mut self.wav {
            let source = self.audio.stream.as_ref().unwrap();
            let target = source.data_start + start as u64 * self.audio.channels as u64 * source.sample_bytes as u64;
            let current = reader.stream_position()?;
            reader.seek_relative(target as i64 - current as i64)?;
            decode(reader, source.spec, source.sample_bytes, count, &|| Ok(()))
        } else {
            Ok(AudioData {
                samples: Arc::new(self.audio.samples[start..start + count].to_vec()),
                source_samples: self
                    .audio
                    .source_samples
                    .iter()
                    .map(|s| Arc::new(s[start..start + count].to_vec()))
                    .collect(),
                sample_rate: self.audio.sample_rate,
                channels: self.audio.channels,
                source: None,
                stream: None,
            })
        }
    }
    /// Exact extrema, including isolated transients. Memory is independent of duration.
    pub fn peaks(
        &mut self,
        first: usize,
        last: usize,
        width: usize,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<Vec<Vec<[f32; 2]>>> {
        if first >= last || last > self.audio.frame_count() || width == 0 || width > 8192 {
            return Err(AppError::new("InvalidRange", "波形读取范围或峰值数量无效"));
        }
        let count = last - first;
        let width = width.min(count);
        let tracks = if self.audio.channels > 1 {
            self.audio.channels as usize + 1
        } else {
            1
        };
        let mut result = vec![vec![[f32::INFINITY, f32::NEG_INFINITY]; width]; tracks];
        for start in (first..last).step_by(BLOCK_FRAMES) {
            check()?;
            let block = self.read(start, BLOCK_FRAMES.min(last - start))?;
            for (track, values) in std::iter::once(&block.samples)
                .chain(block.source_samples.iter())
                .enumerate()
            {
                // Visit exact time buckets instead of dividing for every sample.
                // A bucket spanning read blocks accumulates into the same extrema.
                let relative = start - first;
                let mut bin = (((relative + 1) as u64 * width as u64 - 1) / count as u64) as usize;
                let mut offset = 0;
                while offset < values.len() {
                    let boundary = ((bin + 1) as u64 * count as u64 / width as u64) as usize;
                    let end = (boundary - relative).min(values.len());
                    let peak = &mut result[track][bin];
                    for &value in &values[offset..end] {
                        peak[0] = peak[0].min(value);
                        peak[1] = peak[1].max(value);
                    }
                    offset = end;
                    bin += 1;
                }
            }
        }
        check()?;
        Ok(result)
    }
}
fn decode(
    reader: &mut BufReader<File>,
    spec: hound::WavSpec,
    sample_bytes: u16,
    frames: usize,
    check: &dyn Fn() -> Result<()>,
) -> Result<AudioData> {
    let mut samples = Vec::with_capacity(frames);
    let mut source_samples = if spec.channels > 1 {
        (0..spec.channels)
            .map(|_| Vec::with_capacity(frames))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    let mut sum = 0.0;
    let mut channel = 0;
    let mut push = |value: f32| -> Result<()> {
        if samples.len() % BLOCK_FRAMES == 0 && channel == 0 {
            check()?;
        }
        if !value.is_finite() {
            return Err(invalid());
        }
        if spec.channels > 1 {
            source_samples[channel].push(value);
        }
        sum += value / spec.channels as f32;
        channel += 1;
        if channel == spec.channels as usize {
            samples.push(sum);
            sum = 0.0;
            channel = 0;
        }
        Ok(())
    };
    let count = frames * spec.channels as usize;
    match spec.sample_format {
        hound::SampleFormat::Float => {
            for _ in 0..count {
                push(
                    f32::read(
                        reader,
                        spec.sample_format,
                        sample_bytes,
                        spec.bits_per_sample,
                    )
                    .map_err(|_| invalid())?,
                )?;
            }
        }
        hound::SampleFormat::Int => {
            let scale = 2_f32.powi(spec.bits_per_sample as i32 - 1);
            for _ in 0..count {
                push(
                    i32::read(
                        reader,
                        spec.sample_format,
                        sample_bytes,
                        spec.bits_per_sample,
                    )
                    .map_err(|_| invalid())? as f32
                        / scale,
                )?;
            }
        }
    }
    if samples.len() != frames {
        return Err(invalid());
    }
    Ok(AudioData {
        samples: Arc::new(samples),
        source_samples: source_samples.into_iter().map(Arc::new).collect(),
        sample_rate: spec.sample_rate,
        channels: spec.channels,
        source: None,
        stream: None,
    })
}
pub fn load(path: &Path, max_mib: u64) -> Result<AudioData> {
    load_with_check(path, max_mib, &|| Ok(()))
}
/// Header-only duration uses the same compatibility rules as decoding.
pub fn probe_duration(path: &Path) -> Result<f64> {
    let (_, source, _) = open_wav(path)?;
    Ok(source.frames as f64 / source.spec.sample_rate as f64)
}
fn open_wav(path: &Path) -> Result<(BufReader<File>, WavSource, Option<String>)> {
    let file = File::open(path)?;
    let meta = file.metadata()?;
    let reader = hound::WavReader::new(BufReader::new(file)).map_err(|_| invalid())?;
    let spec = reader.spec();
    if spec.channels == 0 || spec.channels > 32 || spec.sample_rate == 0 {
        return Err(AppError::new(
            "UnsupportedAudio",
            "WAV 采样率无效或声道数超出 1–32",
        ));
    }
    let mut frames = reader.duration() as usize;
    if frames == 0 {
        return Err(AppError::new("EmptyAudio", "音频为空"));
    }
    // Validate physical length before an apparently valid header becomes a streaming source.
    let mut raw = reader.into_inner();
    let data_start = raw.stream_position()?;
    // Hound exposes decoded bit depth, which can differ from storage width
    // (24-bit PCM in 32-bit containers). Use the actual data chunk width for seeks.
    // Reuse the buffered header. Absolute seek discards it and reads another
    // full buffer for each duration probe in a large catalog.
    raw.seek_relative(-4)?;
    let mut length = [0; 4];
    raw.read_exact(&mut length)?;
    let bytes = u32::from_le_bytes(length) as u64;
    let samples = frames as u64 * spec.channels as u64;
    if bytes % samples != 0 {
        return Err(invalid());
    }
    let sample_bytes = u16::try_from(bytes / samples).map_err(|_| invalid())?;
    if !matches!(
        (sample_bytes, spec.bits_per_sample),
        (1, 8) | (2, 16) | (3, 24) | (4, 24) | (4, 32)
    ) {
        return Err(invalid());
    }
    let mut warning = None;
    if data_start
        .checked_add(bytes)
        .is_none_or(|end| end > meta.len())
    {
        raw.seek(SeekFrom::Start(4))?;
        let mut riff_length = [0; 4];
        raw.read_exact(&mut riff_length)?;
        raw.seek(SeekFrom::Start(data_start))?;
        let available = meta.len().saturating_sub(data_start);
        let frame_bytes = sample_bytes as u64 * spec.channels as u64;
        // Recognize the recorder's paired 2 GiB placeholder lengths. Do not
        // silently accept arbitrary truncated WAVs, empty data or partial frames.
        if bytes != 0x80000000
            || u32::from_le_bytes(riff_length) as u64 != bytes + data_start - 8
            || available == 0
            || available % frame_bytes != 0
        {
            return Err(invalid());
        }
        frames = usize::try_from(available / frame_bytes).map_err(|_| invalid())?;
        warning = Some("WAV 文件头保留了录音占位长度，已按实际完整采样帧读取；原文件未修改".into());
    }
    Ok((
        raw,
        WavSource {
            path: path.to_owned(),
            frames,
            size: meta.len(),
            modified: meta.modified()?,
            data_start,
            sample_bytes,
            spec,
        },
        warning,
    ))
}
pub fn load_with_check(
    path: &Path,
    max_mib: u64,
    check: &dyn Fn() -> Result<()>,
) -> Result<AudioData> {
    check()?;
    let (mut raw, header, warning) = open_wav(path)?;
    let WavSource {
        frames,
        data_start,
        sample_bytes,
        spec,
        ..
    } = header;
    let streamed = frames as u64
        * 4
        * if spec.channels > 1 {
            spec.channels as u64 + 1
        } else {
            1
        }
        > max_mib.saturating_mul(1024 * 1024);
    let mut audio = if streamed {
        AudioData {
            samples: Arc::new(Vec::new()),
            source_samples: Vec::new(),
            sample_rate: spec.sample_rate,
            channels: spec.channels,
            source: None,
            stream: Some(Arc::new(WavSource {
                path: path.to_owned(),
                frames,
                size: header.size,
                modified: header.modified,
                data_start,
                sample_bytes,
                spec,
            })),
        }
    } else {
        decode(&mut raw, spec, sample_bytes, frames, check)?
    };
    audio.source = Some(AudioSourceInfo {
        size_bytes: header.size,
        format: match spec.sample_format {
            hound::SampleFormat::Int => "WAV · PCM",
            hound::SampleFormat::Float => "WAV · IEEE Float",
        },
        bits_per_sample: spec.bits_per_sample,
        streamed,
        warning,
    });
    Ok(audio)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn buffered_duration_probe_and_decode_handle_data_headers_across_buffer_boundaries() {
        let dir = tempfile::tempdir().unwrap();
        for padding in [0usize, 8146, 8148, 8150, 16384] {
            let path = dir.path().join(format!("padding-{padding}.wav"));
            let mut bytes = b"RIFF".to_vec();
            bytes.extend_from_slice(&(48u32 + padding as u32).to_le_bytes());
            bytes.extend_from_slice(b"WAVEfmt ");
            bytes.extend_from_slice(&16u32.to_le_bytes());
            bytes.extend_from_slice(&1u16.to_le_bytes());
            bytes.extend_from_slice(&1u16.to_le_bytes());
            bytes.extend_from_slice(&16000u32.to_le_bytes());
            bytes.extend_from_slice(&32000u32.to_le_bytes());
            bytes.extend_from_slice(&2u16.to_le_bytes());
            bytes.extend_from_slice(&16u16.to_le_bytes());
            bytes.extend_from_slice(b"JUNK");
            bytes.extend_from_slice(&(padding as u32).to_le_bytes());
            bytes.resize(bytes.len() + padding, 0);
            bytes.extend_from_slice(b"data");
            bytes.extend_from_slice(&4u32.to_le_bytes());
            bytes.extend_from_slice(&8192i16.to_le_bytes());
            bytes.extend_from_slice(&(-8192i16).to_le_bytes());
            std::fs::write(&path, bytes).unwrap();
            assert_eq!(probe_duration(&path).unwrap(), 2.0 / 16000.0);
            for budget in [0, 128] {
                let audio = load(&path, budget).unwrap();
                assert_eq!(audio.reader().unwrap().read(0, 2).unwrap().samples.as_slice(), &[0.25, -0.25]);
            }
        }
    }
    #[test]
    fn recorder_placeholder_lengths_use_complete_physical_frames_without_rewriting() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recorder.wav");
        let mut file = File::create(&path).unwrap();
        file.write_all(b"RIFF").unwrap();
        file.write_all(&0x80000024_u32.to_le_bytes()).unwrap();
        file.write_all(b"WAVEfmt ").unwrap();
        file.write_all(&16_u32.to_le_bytes()).unwrap();
        for value in [1_u16, 8] {
            file.write_all(&value.to_le_bytes()).unwrap();
        }
        for value in [16000_u32, 256000] {
            file.write_all(&value.to_le_bytes()).unwrap();
        }
        for value in [16_u16, 16] {
            file.write_all(&value.to_le_bytes()).unwrap();
        }
        file.write_all(b"data").unwrap();
        file.write_all(&0x80000000_u32.to_le_bytes()).unwrap();
        for frame in 0..16 {
            for channel in 0..8 {
                file.write_all(&((frame * 100 + channel) as i16).to_le_bytes())
                    .unwrap();
            }
        }
        drop(file);
        let before = std::fs::read(&path).unwrap();
        for budget in [0, 128] {
            let audio = load(&path, budget).expect("recorder WAV must open");
            assert!(audio.source.as_ref().unwrap().warning.is_some());
            assert_eq!(probe_duration(&path).unwrap(), 0.001);
            assert_eq!(audio.frame_count(), 16);
            assert_eq!(audio.duration(), 0.001);
            let tail = audio.reader().unwrap().read(15, 1).unwrap();
            assert_eq!(tail.source_samples[7][0], 1507.0 / 32768.0);
            assert_eq!(audio.snapshot(8).unwrap().channel_peaks.len(), 8);
        }
        let database = crate::database::Database::open(&dir.path().join("index.sqlite3")).unwrap();
        let template = serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        let files = crate::project::Project::default()
            .import_catalog(vec![path.display().to_string()], &database, &template)
            .unwrap();
        assert_eq!(files[0].summary.as_ref().unwrap().duration, Some(0.001));
        assert_eq!(std::fs::read(&path).unwrap(), before);
        std::fs::write(&path, &before[..before.len() - 1]).unwrap();
        assert!(load(&path, 0).is_err(), "partial channel frames must fail");
        let mut ordinary = before.clone();
        ordinary[4..8].copy_from_slice(&292_u32.to_le_bytes());
        ordinary[40..44].copy_from_slice(&256_u32.to_le_bytes());
        std::fs::write(&path, &ordinary[..ordinary.len() - 16]).unwrap();
        assert!(load(&path, 0).is_err(), "ordinary truncation must fail");
    }
    #[test]
    fn gigabyte_sparse_wav_seeks_without_resident_pcm_and_detects_replacement() {
        use std::io::{SeekFrom, Write};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("large.wav");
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
        let audio = load(&path, 16).unwrap();
        assert!(audio.source.as_ref().unwrap().streamed);
        assert_eq!(audio.frame_count(), bytes as usize / 2);
        assert_eq!(audio.decoded_bytes(), 0);
        let tail = audio
            .reader()
            .unwrap()
            .read(audio.frame_count() - 10, 10)
            .unwrap();
        assert_eq!(&tail.samples[..9], &[0.0; 9]);
        assert_eq!(tail.samples[9], 0.5);
        assert!(audio.reader().unwrap().read(0, BLOCK_FRAMES + 2).is_err());
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(44)
            .unwrap();
        assert_eq!(audio.reader().err().unwrap().code, "AudioChanged");
        assert_eq!(load(&path, 16).err().unwrap().code, "InvalidAudio");
    }
    #[test]
    fn streaming_matches_resident_waveforms_fft_and_boundaries_for_supported_encodings() {
        for (bits, sample_bytes, format) in [
            (8, 1, hound::SampleFormat::Int),
            (16, 2, hound::SampleFormat::Int),
            (24, 3, hound::SampleFormat::Int),
            (24, 4, hound::SampleFormat::Int),
            (32, 4, hound::SampleFormat::Int),
            (32, 4, hound::SampleFormat::Float),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("channels.wav");
            let mut writer = hound::WavWriter::new_with_spec_ex(
                std::io::BufWriter::new(File::create(&path).unwrap()),
                hound::WavSpecEx {
                    spec: hound::WavSpec {
                        channels: 2,
                        sample_rate: 16000,
                        bits_per_sample: bits,
                        sample_format: format,
                    },
                    bytes_per_sample: sample_bytes,
                },
            )
            .unwrap();
            for frame in 0..40000 {
                for channel in 0..2 {
                    let value = if frame == BLOCK_FRAMES || frame == 39999 {
                        if channel == 0 {
                            0.5
                        } else {
                            -0.25
                        }
                    } else {
                        0.0
                    };
                    if format == hound::SampleFormat::Float {
                        writer.write_sample(value).unwrap();
                    } else {
                        writer
                            .write_sample((value * 2_f32.powi(bits as i32 - 1)) as i32)
                            .unwrap();
                    }
                }
            }
            writer.finalize().unwrap();
            let resident = load(&path, 16).unwrap();
            let streamed = load(&path, 0).unwrap();
            assert_eq!(
                serde_json::to_value(resident.snapshot(31).unwrap()).unwrap()["channelPeaks"],
                serde_json::to_value(streamed.snapshot(31).unwrap()).unwrap()["channelPeaks"]
            );
            for (start, end) in [(0.0, 2.5), (1.0, 1.04), (2.49, 2.5)] {
                let a =
                    crate::analysis::analyze(&resident, start, end, 64, true, Some(1024)).unwrap();
                let b =
                    crate::analysis::analyze(&streamed, start, end, 64, true, Some(1024)).unwrap();
                assert_eq!(
                    serde_json::to_value(a).unwrap(),
                    serde_json::to_value(b).unwrap()
                );
            }
            let checks = std::cell::Cell::new(0);
            let result = streamed.snapshot_with_check(32, &|| {
                checks.set(checks.get() + 1);
                if checks.get() > 1 {
                    Err(AppError::new("Cancelled", "test"))
                } else {
                    Ok(())
                }
            });
            assert_eq!(result.err().unwrap().code, "Cancelled");
            assert_eq!(checks.get(), 2);
        }
    }
    #[test]
    fn decoded_budget_includes_all_source_channels() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("eight.wav");
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 8,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for _ in 0..40000 * 8 {
            writer.write_sample(0_i16).unwrap();
        }
        writer.finalize().unwrap();
        assert!(load(&path, 1).unwrap().stream.is_some());
        assert_eq!(load(&path, 1).unwrap().decoded_bytes(), 0);
        assert_eq!(load(&path, 2).unwrap().decoded_bytes(), 40000 * 9 * 4);
    }
    #[test]
    fn eight_channels_keep_independent_waveforms() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("eight.wav");
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 8,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for _ in 0..160 {
            for channel in 0..8 {
                writer.write_sample((channel * 1000) as i16).unwrap();
            }
        }
        writer.finalize().unwrap();
        let audio = load(&path, 1).unwrap();
        assert_eq!(audio.decoded_bytes(), 160 * 9 * 4);
        let snapshot = serde_json::to_value(audio.snapshot(32).unwrap()).unwrap();
        let tracks = snapshot["channelPeaks"]
            .as_array()
            .expect("all source channels must be present");
        assert_eq!(tracks.len(), 8);
        for (channel, track) in tracks.iter().enumerate() {
            assert!(
                (track[0][1].as_f64().unwrap() - channel as f64 * 1000.0 / 32768.0).abs() < 1e-6
            );
        }
    }
    #[test]
    fn peak_partitions_match_exact_slice_extrema_across_blocks_and_storage_modes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("partitions.wav");
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 2,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        let frames = BLOCK_FRAMES * 2 + 17;
        for frame in 0..frames {
            for channel in 0..2 {
                let value = ((frame * 7919 + channel * 3571) % 65536) as i32 - 32768;
                writer.write_sample(value as i16).unwrap();
            }
        }
        writer.finalize().unwrap();
        let resident = load(&path, 128).unwrap();
        let streamed = load(&path, 0).unwrap();
        for (first, last) in [
            (0, frames),
            (13, frames - 9),
            (BLOCK_FRAMES - 3, BLOCK_FRAMES + 7),
            (1, 4),
        ] {
            for requested in [1, 7, 1024, 8192] {
                let width = requested.min(last - first);
                let expected = std::iter::once(&resident.samples)
                    .chain(resident.source_samples.iter())
                    .map(|samples| {
                        (0..width)
                            .map(|bin| {
                                let begin = first + bin * (last - first) / width;
                                let end = first + (bin + 1) * (last - first) / width;
                                let slice = &samples[begin..end];
                                [
                                    slice.iter().copied().fold(f32::INFINITY, f32::min),
                                    slice.iter().copied().fold(f32::NEG_INFINITY, f32::max),
                                ]
                            })
                            .collect::<Vec<_>>()
                    })
                    .collect::<Vec<_>>();
                for audio in [&resident, &streamed] {
                    assert_eq!(
                        audio
                            .reader()
                            .unwrap()
                            .peaks(first, last, width, &|| Ok(()))
                            .unwrap(),
                        expected
                    );
                }
            }
        }
        let checks = std::cell::Cell::new(0);
        let result = resident.reader().unwrap().peaks(0, frames, 1024, &|| {
            checks.set(checks.get() + 1);
            if checks.get() == 2 {
                Err(AppError::new("Cancelled", "test"))
            } else {
                Ok(())
            }
        });
        assert_eq!(result.unwrap_err().code, "Cancelled");
        assert_eq!(checks.get(), 2);
    }
    #[test]
    fn overview_transients_stay_in_their_equal_time_partition() {
        let audio = AudioData {
            samples: Arc::new(vec![0., 0., 0., 1., 0., 0., 0., 0., 0., -1.]),
            sample_rate: 10,
            channels: 1,
            source_samples: Vec::new(),
            source: None,
            stream: None,
        };
        assert_eq!(
            audio.snapshot(3).unwrap().peaks,
            vec![[0., 0.], [0., 1.], [-1., 0.]]
        );
    }
    #[test]
    fn decodes_stereo_and_preserves_peak_extrema() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.wav");
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(&path, spec).unwrap();
        for v in [32767_i16, 32767, -32768, -32768, 0, 0] {
            writer.write_sample(v).unwrap();
        }
        writer.finalize().unwrap();
        let audio = load(&path, 16).unwrap();
        assert_eq!(audio.samples.len(), 3);
        let snapshot = serde_json::to_value(audio.snapshot(1).unwrap()).unwrap();
        assert_eq!(
            snapshot["source"]["sizeBytes"],
            std::fs::metadata(&path).unwrap().len()
        );
        assert_eq!(snapshot["source"]["format"], "WAV · PCM");
        assert_eq!(snapshot["source"]["bitsPerSample"], 16);
        assert_eq!(audio.snapshot(1).unwrap().peaks[0][0], -1.0);
        assert!(audio.snapshot(1).unwrap().peaks[0][1] > 0.99);
    }
}
