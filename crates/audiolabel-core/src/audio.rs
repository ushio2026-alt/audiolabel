use crate::{AppError, Result};
use serde::Serialize;
use std::{path::Path, sync::Arc};

#[derive(Clone)]
pub struct AudioData {
    pub samples: Arc<Vec<f32>>,
    pub source_samples: Vec<Arc<Vec<f32>>>,
    pub sample_rate: u32,
    pub channels: u16,
    pub source: Option<AudioSourceInfo>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSourceInfo {
    pub size_bytes: u64,
    pub format: &'static str,
    pub bits_per_sample: u16,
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
impl AudioData {
    pub fn decoded_bytes(&self) -> u64 {
        (self.samples.len() + self.source_samples.iter().map(|v| v.len()).sum::<usize>()) as u64 * 4
    }
    pub fn duration(&self) -> f64 {
        self.samples.len() as f64 / self.sample_rate as f64
    }
    pub fn snapshot(&self, bins: usize) -> AudioSnapshot {
        // Equal time partitions also cover the final partial bin without time drift.
        let width = bins.clamp(1, 8192).min(self.samples.len());
        let peaks = (0..width)
            .map(|i| {
                let start = i * self.samples.len() / width;
                let end = (i + 1) * self.samples.len() / width;
                self.samples[start..end]
                    .iter()
                    .fold([1.0_f32, -1.0_f32], |[lo, hi], s| [lo.min(*s), hi.max(*s)])
            })
            .collect();
        AudioSnapshot {
            sample_rate: self.sample_rate,
            channels: self.channels,
            frame_count: self.samples.len(),
            duration: self.duration(),
            source: self.source.clone(),
            peaks,
            channel_peaks: self
                .source_samples
                .iter()
                .map(|samples| {
                    (0..width)
                        .map(|i| {
                            samples[i * samples.len() / width..(i + 1) * samples.len() / width]
                                .iter()
                                .fold([1.0_f32, -1.0_f32], |[lo, hi], &s| [lo.min(s), hi.max(s)])
                        })
                        .collect()
                })
                .collect(),
        }
    }
}
pub fn load(path: &Path, max_mib: u64) -> Result<AudioData> {
    let file = std::fs::File::open(path)
        .map_err(|_| AppError::new("UnsupportedAudio", "无法读取 WAV；请检查文件编码或完整性"))?;
    let size_bytes = file
        .metadata()
        .map_err(|_| AppError::new("UnsupportedAudio", "无法读取 WAV；请检查文件编码或完整性"))?
        .len();
    let reader = hound::WavReader::new(std::io::BufReader::new(file))
        .map_err(|_| AppError::new("UnsupportedAudio", "无法读取 WAV；请检查文件编码或完整性"))?;
    let spec = reader.spec();
    if spec.channels == 0 || spec.channels > 32 || spec.sample_rate == 0 {
        return Err(AppError::new(
            "UnsupportedAudio",
            "WAV 采样率无效或声道数超出 1–32",
        ));
    }
    let frames = reader.duration() as usize;
    if frames == 0 {
        return Err(AppError::new("EmptyAudio", "音频为空"));
    }
    if frames as u64
        * 4
        * (if spec.channels > 1 {
            spec.channels as u64 + 1
        } else {
            1
        })
        > max_mib.saturating_mul(1024 * 1024)
    {
        return Err(AppError::new(
            "AudioTooLarge",
            "当前版本的解码内存上限不足；可调整 audio.maxDecodedMiB，大文件分块读取将在后续提供",
        ));
    }
    let mut samples = Vec::with_capacity(frames);
    let mut source_samples: Vec<Vec<f32>> = if spec.channels > 1 {
        (0..spec.channels)
            .map(|_| Vec::with_capacity(frames))
            .collect()
    } else {
        Vec::new()
    };
    let mut sum = 0.0_f32;
    let mut channel = 0_u16;
    let mut push = |value: f32| -> Result<()> {
        if !value.is_finite() {
            return Err(AppError::new("InvalidAudio", "音频包含非有限采样值"));
        }
        if spec.channels > 1 {
            source_samples[channel as usize].push(value);
        }
        sum += value / spec.channels as f32;
        channel += 1;
        if channel == spec.channels {
            samples.push(sum);
            sum = 0.0;
            channel = 0;
        }
        Ok(())
    };
    match spec.sample_format {
        hound::SampleFormat::Float => {
            for value in reader.into_samples::<f32>() {
                push(value.map_err(|_| AppError::new("InvalidAudio", "WAV 数据截断"))?)?;
            }
        }
        hound::SampleFormat::Int => {
            let scale = 2_f32.powi(spec.bits_per_sample as i32 - 1);
            for value in reader.into_samples::<i32>() {
                push(
                    value.map_err(|_| AppError::new("InvalidAudio", "WAV 数据截断或位宽不支持"))?
                        as f32
                        / scale,
                )?;
            }
        }
    }
    if samples.len() != frames {
        return Err(AppError::new("InvalidAudio", "WAV 帧数不完整"));
    }
    Ok(AudioData {
        samples: Arc::new(samples),
        source_samples: source_samples.into_iter().map(Arc::new).collect(),
        sample_rate: spec.sample_rate,
        channels: spec.channels,
        source: Some(AudioSourceInfo {
            size_bytes,
            format: match spec.sample_format {
                hound::SampleFormat::Int => "WAV · PCM",
                hound::SampleFormat::Float => "WAV · IEEE Float",
            },
            bits_per_sample: spec.bits_per_sample,
        }),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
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
        assert_eq!(load(&path, 1).err().unwrap().code, "AudioTooLarge");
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
        let snapshot = serde_json::to_value(audio.snapshot(32)).unwrap();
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
    fn overview_transients_stay_in_their_equal_time_partition() {
        let audio = AudioData {
            samples: Arc::new(vec![0., 0., 0., 1., 0., 0., 0., 0., 0., -1.]),
            sample_rate: 10,
            channels: 1,
            source_samples: Vec::new(),
            source: None,
        };
        assert_eq!(audio.snapshot(3).peaks, vec![[0., 0.], [0., 1.], [-1., 0.]]);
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
        let snapshot = serde_json::to_value(audio.snapshot(1)).unwrap();
        assert_eq!(
            snapshot["source"]["sizeBytes"],
            std::fs::metadata(&path).unwrap().len()
        );
        assert_eq!(snapshot["source"]["format"], "WAV · PCM");
        assert_eq!(snapshot["source"]["bitsPerSample"], 16);
        assert_eq!(audio.snapshot(1).peaks[0][0], -1.0);
        assert!(audio.snapshot(1).peaks[0][1] > 0.99);
    }
}
