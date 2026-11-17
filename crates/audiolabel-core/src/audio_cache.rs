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
    analyzer: Option<SharedAnalyzer>,
}
pub type SharedAnalyzer = std::sync::Arc<std::sync::Mutex<crate::analysis::Analyzer>>;
#[derive(Default)]
pub struct AudioCache {
    entries: VecDeque<Entry>,
    analysis_budget: usize,
}
impl AudioCache {
    pub fn prepare_with_check(
        &mut self,
        path: &Path,
        max_mib: u64,
        bins: usize,
        analysis_mib: u64,
        check: &dyn Fn() -> Result<()>,
    ) -> Result<(AudioData, AudioSnapshot, SharedAnalyzer)> {
        self.set_analysis_budget(analysis_mib)?;
        let (audio, snapshot) = self.open_with_check(path, max_mib, bins, check)?;
        let entry = self
            .entries
            .iter_mut()
            .find(|entry| entry.path == path)
            .ok_or_else(|| AppError::new("AudioCache", "音频缓存已过期，请重新打开"))?;
        let analyzer = entry
            .analyzer
            .get_or_insert_with(|| {
                let mut analyzer = crate::analysis::Analyzer::new(audio.clone());
                analyzer.set_cache_budget(self.analysis_budget);
                std::sync::Arc::new(std::sync::Mutex::new(analyzer))
            })
            .clone();
        self.trim_analysis(&analyzer)?;
        Ok((audio, snapshot, analyzer))
    }
    pub fn set_analysis_budget(&mut self, mib: u64) -> Result<()> {
        let bytes = (mib.clamp(16, 1024) * 1024 * 1024) as usize;
        if self.analysis_budget != bytes {
            self.analysis_budget = bytes;
            for entry in &self.entries {
                if let Some(analyzer) = &entry.analyzer {
                    analyzer
                        .lock()
                        .map_err(|_| AppError::new("AudioCache", "分析缓存不可用"))?
                        .set_cache_budget(bytes);
                }
            }
        }
        Ok(())
    }
    pub fn trim_analysis(&mut self, active: &SharedAnalyzer) -> Result<()> {
        let sizes = self
            .entries
            .iter()
            .map(|entry| {
                entry
                    .analyzer
                    .as_ref()
                    .map(|a| {
                        a.lock()
                            .map(|a| a.cached_bytes())
                            .map_err(|_| AppError::new("AudioCache", "分析缓存不可用"))
                    })
                    .unwrap_or(Ok(0))
            })
            .collect::<Result<Vec<_>>>()?;
        let mut total: usize = sizes.iter().sum();
        for (entry, bytes) in self.entries.iter_mut().zip(sizes) {
            if total <= self.analysis_budget {
                break;
            }
            if entry
                .analyzer
                .as_ref()
                .is_some_and(|a| !std::sync::Arc::ptr_eq(a, active))
            {
                entry.analyzer = None;
                total -= bytes;
            }
        }
        Ok(())
    }
    /// At most sixteen recent files; PCM buffers, together within max_mib; a failed candidate leaves previous audio usable.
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
        if self.analysis_budget == 0 {
            self.set_analysis_budget(128)?;
        }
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
        let mut analyzer = crate::analysis::Analyzer::new(audio.clone());
        analyzer.set_cache_budget(self.analysis_budget);
        let snapshot = analyzer.snapshot_with_check(bins, check)?;
        let analyzer = std::sync::Arc::new(std::sync::Mutex::new(analyzer));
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
            analyzer: Some(analyzer.clone()),
        });
        self.trim(budget);
        self.trim_analysis(&analyzer)?;
        Ok((audio, snapshot))
    }
    fn trim(&mut self, budget: u64) {
        while self.entries.len() > 16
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

#[cfg(test)]
mod analysis_reuse_tests {
    use super::*;
    use crate::analysis::AnalysisRequest;
    #[test]
    fn returning_to_a_file_reuses_spectral_analysis() {
        let dir = tempfile::tempdir().unwrap();
        let paths = [dir.path().join("a.wav"), dir.path().join("b.wav")];
        for path in &paths {
            let mut wav = hound::WavWriter::create(
                path,
                hound::WavSpec {
                    channels: 1,
                    sample_rate: 16000,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )
            .unwrap();
            for frame in 0..16000 {
                wav.write_sample((frame % 32000) as i16).unwrap();
            }
            wav.finalize().unwrap();
        }
        let mut cache = AudioCache::default();
        for (i, path) in [&paths[0], &paths[1], &paths[0]].into_iter().enumerate() {
            let (_, _, analyzer) = cache
                .prepare_with_check(path, 1, 128, 128, &|| Ok(()))
                .unwrap();
            let result = analyzer
                .lock()
                .unwrap()
                .analyze(
                    AnalysisRequest {
                        start: 0.0,
                        end: 1.0,
                        pixels: 512,
                        spectral: true,
                        window_size: 4096,
                        zero_padding: 2,
                    },
                    &|| Ok(()),
                )
                .unwrap();
            if i == 2 {
                assert_eq!(
                    result.work.computed_columns, 0,
                    "returning to a cached file must not recompute FFT columns"
                );
            }
        }
    }
}

#[cfg(test)]
mod analysis_budget_tests {
    use super::*;
    use crate::analysis::AnalysisRequest;
    #[test]
    fn shared_budget_evicts_inactive_analysis_and_source_changes_invalidate_it() {
        let dir = tempfile::tempdir().unwrap();
        let paths = [dir.path().join("a.wav"), dir.path().join("b.wav")];
        let write = |path: &Path, frames| {
            let mut wav = hound::WavWriter::create(
                path,
                hound::WavSpec {
                    channels: 4,
                    sample_rate: 16000,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )
            .unwrap();
            for _ in 0..frames * 4 {
                wav.write_sample(100i16).unwrap();
            }
            wav.finalize().unwrap();
        };
        for path in &paths {
            write(path, 16000);
        }
        let mut cache = AudioCache::default();
        let request = AnalysisRequest {
            start: 0.,
            end: 1.,
            pixels: 1024,
            spectral: true,
            window_size: 4096,
            zero_padding: 2,
        };
        for path in &paths {
            let (_, _, handle) = cache
                .prepare_with_check(path, 16, 32, 128, &|| Ok(()))
                .unwrap();
            handle.lock().unwrap().analyze(request, &|| Ok(())).unwrap();
            cache.trim_analysis(&handle).unwrap();
        }
        let (_, _, active) = cache
            .prepare_with_check(&paths[1], 16, 32, 16, &|| Ok(()))
            .unwrap();
        cache.trim_analysis(&active).unwrap();
        assert!(
            cache
                .entries
                .iter()
                .filter_map(|e| e.analyzer.as_ref())
                .map(|a| a.lock().unwrap().cached_bytes())
                .sum::<usize>()
                <= 16 * 1024 * 1024
        );
        let (_, _, first) = cache
            .prepare_with_check(&paths[0], 16, 32, 128, &|| Ok(()))
            .unwrap();
        assert!(
            first
                .lock()
                .unwrap()
                .analyze(request, &|| Ok(()))
                .unwrap()
                .work
                .computed_columns
                > 0
        );
        assert!(cache
            .prepare_with_check(&dir.path().join("missing.wav"), 16, 32, 128, &|| Ok(()))
            .is_err());
        let (_, _, same) = cache
            .prepare_with_check(&paths[0], 16, 32, 128, &|| Ok(()))
            .unwrap();
        assert_eq!(
            same.lock()
                .unwrap()
                .analyze(request, &|| Ok(()))
                .unwrap()
                .work
                .computed_columns,
            0
        );
        write(&paths[0], 16001);
        let (_, _, changed) = cache
            .prepare_with_check(&paths[0], 16, 32, 128, &|| Ok(()))
            .unwrap();
        assert!(
            changed
                .lock()
                .unwrap()
                .analyze(request, &|| Ok(()))
                .unwrap()
                .work
                .computed_columns
                > 0
        );
    }
}
