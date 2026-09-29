//! Recent decoded audio and overview reuse. Documents are deliberately not cached.
use crate::{
    audio::{self, AudioData, AudioSnapshot},
    AppError, Result,
};
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(PartialEq)]
struct Stamp {
    length: u64,
    modified: SystemTime,
}
fn stamp(path: &Path) -> Result<Stamp> {
    let meta = std::fs::metadata(path)?;
    Ok(Stamp {
        length: meta.len(),
        modified: meta.modified()?,
    })
}
struct Entry {
    path: PathBuf,
    stamp: Stamp,
    audio: AudioData,
    snapshot: AudioSnapshot,
    bins: usize,
}
#[derive(Default)]
pub struct AudioCache {
    entries: VecDeque<Entry>,
}
impl AudioCache {
    /// At most three PCM buffers, together within max_mib; a failed candidate leaves previous audio usable.
    pub fn open(
        &mut self,
        path: &Path,
        max_mib: u64,
        bins: usize,
    ) -> Result<(AudioData, AudioSnapshot)> {
        self.open_with_check(path, max_mib, bins, &|| Ok(()))
    }
    pub fn open_with_check(
        &mut self,
        path: &Path,
        max_mib: u64,
        bins: usize,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<(AudioData, AudioSnapshot)> {
        let bins = bins.clamp(1, 8192);
        let current = stamp(path)?;
        let budget = max_mib.saturating_mul(1024 * 1024);
        self.trim(budget);
        if let Some(index) = self
            .entries
            .iter()
            .position(|e| e.path == path && e.stamp == current)
        {
            let mut entry = self.entries.remove(index).unwrap();
            if entry.bins != bins {
                match entry.audio.snapshot_with_check(bins, check) {
                    Ok(snapshot) => {
                        entry.snapshot = snapshot;
                        entry.bins = bins;
                    }
                    Err(error) => {
                        self.entries.push_back(entry);
                        return Err(error);
                    }
                }
            }
            let result = (entry.audio.clone(), entry.snapshot.clone());
            self.entries.push_back(entry);
            return Ok(result);
        }
        let audio = audio::load_with_check(path, max_mib, check)?;
        let snapshot = audio.snapshot_with_check(bins, check)?;
        if stamp(path)? != current {
            return Err(AppError::new(
                "AudioChanged",
                "音频在读取期间发生变化，请重新打开",
            ));
        }
        self.entries.retain(|e| e.path != path);
        self.entries.push_back(Entry {
            path: path.to_owned(),
            stamp: current,
            audio: audio.clone(),
            snapshot: snapshot.clone(),
            bins,
        });
        self.trim(budget);
        Ok((audio, snapshot))
    }
    fn trim(&mut self, budget: u64) {
        while self.entries.len() > 3
            || self
                .entries
                .iter()
                .map(|e| e.audio.decoded_bytes())
                .sum::<u64>()
                > budget
        {
            self.entries.pop_front();
        }
    }
    pub fn retain(&mut self, keep: impl Fn(&Path) -> bool) {
        self.entries.retain(|e| keep(&e.path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wav(path: &Path, frames: usize) {
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 16000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(path, spec).unwrap();
        for _ in 0..frames {
            writer.write_sample(123i16).unwrap();
        }
        writer.finalize().unwrap();
    }
    #[test]
    fn reuses_pcm_and_invalidates_changed_files_and_released_paths() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.wav");
        wav(&path, 100);
        let mut cache = AudioCache::default();
        let (first, _) = cache.open(&path, 1, 32).unwrap();
        let (same, _) = cache.open(&path, 1, 64).unwrap();
        assert!(std::sync::Arc::ptr_eq(&first.samples, &same.samples));
        wav(&path, 101);
        let (changed, _) = cache.open(&path, 1, 32).unwrap();
        assert_eq!(changed.samples.len(), 101);
        assert!(!std::sync::Arc::ptr_eq(&first.samples, &changed.samples));
        cache.retain(|_| false);
        let (reloaded, _) = cache.open(&path, 1, 32).unwrap();
        assert!(!std::sync::Arc::ptr_eq(&changed.samples, &reloaded.samples));
    }
    #[test]
    fn bounds_memory_and_keeps_previous_audio_on_failed_open() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.wav");
        let b = dir.path().join("b.wav");
        wav(&a, 160_000);
        wav(&b, 160_000);
        let mut cache = AudioCache::default();
        let (first, _) = cache.open(&a, 1, 32).unwrap();
        assert!(cache.open(&dir.path().join("missing.wav"), 1, 32).is_err());
        assert!(std::sync::Arc::ptr_eq(
            &first.samples,
            &cache.open(&a, 1, 32).unwrap().0.samples
        ));
        cache.open(&b, 1, 32).unwrap();
        assert!(!std::sync::Arc::ptr_eq(
            &first.samples,
            &cache.open(&a, 1, 32).unwrap().0.samples
        ));
    }
}
