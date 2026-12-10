//! RMS of original PCM samples in a half-open time selection, before monitoring effects.
use crate::{
    audio::{AudioData, BLOCK_FRAMES},
    AppError, Result,
};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RmsMeasurement {
    pub frames: usize,
    pub levels: Vec<f64>,
    pub combined: f64,
}

pub fn measure(
    audio: &AudioData,
    [start, end]: [f64; 2],
    channels: &[usize],
    check: &dyn Fn() -> Result<()>,
) -> Result<RmsMeasurement> {
    if !start.is_finite()
        || !end.is_finite()
        || start < 0.0
        || end <= start
        || end > audio.duration()
    {
        return Err(AppError::new("InvalidRange", "请先选择有效的时间范围。"));
    }
    if channels.is_empty()
        || channels.len() > usize::from(audio.channels)
        || channels
            .iter()
            .enumerate()
            .any(|(i, &c)| c >= usize::from(audio.channels) || channels[..i].contains(&c))
    {
        return Err(AppError::new("InvalidChannels", "请选择有效的源通道。"));
    }
    let frame = |time: f64| {
        ((time * f64::from(audio.sample_rate)).ceil() as usize).min(audio.frame_count())
    };
    let first = frame(start);
    let last = frame(end);
    let frames = last - first;
    if frames == 0 {
        return Err(AppError::new("InvalidRange", "选区内没有采样帧。"));
    }
    let mut energies = vec![0.0; channels.len()];
    let mut reader = audio.reader()?;
    for pos in (first..last).step_by(BLOCK_FRAMES) {
        check()?;
        let count = (last - pos).min(BLOCK_FRAMES);
        let block;
        let (source, offset) = if audio.stream.is_some() {
            block = reader.read(pos, count)?;
            (&block, 0)
        } else {
            (audio, pos)
        };
        for (&channel, energy) in channels.iter().zip(&mut energies) {
            let samples = if source.channels == 1 {
                &source.samples
            } else {
                &source.source_samples[channel]
            };
            *energy += samples[offset..offset + count]
                .iter()
                .map(|&s| f64::from(s).powi(2))
                .sum::<f64>();
        }
    }
    check()?;
    let combined = (energies.iter().sum::<f64>() / frames as f64 / channels.len() as f64).sqrt();
    let levels = energies
        .into_iter()
        .map(|sum| (sum / frames as f64).sqrt())
        .collect();
    Ok(RmsMeasurement {
        frames,
        levels,
        combined,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn uses_channel_energy_before_mixdown_and_reads_only_selected_frames() {
        let audio = AudioData {
            samples: Arc::new(vec![0.0; 4]),
            source_samples: vec![
                Arc::new(vec![1.0, 0.5, -0.5, 0.0]),
                Arc::new(vec![-1.0, -0.25, 0.25, 0.0]),
            ],
            channels: 2,
            sample_rate: 4,
            source: None,
            stream: None,
        };
        let m = measure(&audio, [0.1, 0.75], &[1, 0], &|| Ok(())).unwrap();
        assert_eq!(m.frames, 2);
        assert_eq!(m.levels, [0.25, 0.5]);
        assert_eq!(m.combined, (0.15625_f64).sqrt());
        assert_eq!(
            measure(&audio, [0.75, 1.0], &[1], &|| Ok(()))
                .unwrap()
                .combined,
            0.0
        );
        for ch in [vec![], vec![0, 0], vec![2]] {
            assert!(measure(&audio, [0.0, 1.0], &ch, &|| Ok(())).is_err());
        }
        assert!(measure(&audio, [0.01, 0.02], &[0], &|| Ok(())).is_err());
    }

    #[test]
    fn streamed_and_resident_wav_agree_across_blocks_and_allow_cancellation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tone.wav");
        let rate = 16384;
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: rate,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for i in 0..rate * 3 {
            writer
                .write_sample(if i % 2 == 0 { 16384_i16 } else { -16384_i16 })
                .unwrap();
        }
        writer.finalize().unwrap();
        for budget in [0, 16] {
            let audio = crate::audio::load(&path, budget).unwrap();
            assert_eq!(audio.stream.is_some(), budget == 0);
            let m = measure(&audio, [0.25, 2.75], &[0], &|| Ok(())).unwrap();
            assert_eq!((m.frames, m.combined), (40960, 0.5));
            let checks = std::cell::Cell::new(0);
            assert!(measure(&audio, [0.0, 3.0], &[0], &|| {
                checks.set(checks.get() + 1);
                if checks.get() == 2 {
                    Err(AppError::new("Cancelled", "测量已取消"))
                } else {
                    Ok(())
                }
            })
            .is_err());
        }
    }
}
