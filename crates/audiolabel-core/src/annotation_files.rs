//! Resolves the configured annotation source without touching the audio or migrating old files.
use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::{Path, PathBuf}, collections::{BTreeMap, BTreeSet}, sync::Arc};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    #[default]
    Txt,
    Tsv,
    Csv,
    Json,
}
impl Format {
    pub fn extension(&self) -> &'static str {
        match self {
            Self::Txt => "txt",
            Self::Tsv => "tsv",
            Self::Csv => "csv",
            Self::Json => "json",
        }
    }
    pub fn from_path(path: &Path) -> Result<Self> {
        match path.extension().and_then(|s| s.to_str()) {
            Some("txt") => Ok(Self::Txt),
            Some("tsv") => Ok(Self::Tsv),
            Some("csv") => Ok(Self::Csv),
            Some("json") => Ok(Self::Json),
            _ => Err(AppError::new("InvalidDocument", "不支持的标注文件格式")),
        }
    }
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ReadLocation {
    pub directory: Option<PathBuf>,
    pub depth: usize,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AnnotationFiles {
    pub format: Format,
    pub directory: Option<PathBuf>,
    pub read_locations: Option<Vec<ReadLocation>>,
    pub save_directory: Option<PathBuf>,
    pub preserve_directory_structure: Option<bool>,
    pub directory_depth: Option<usize>,
    #[serde(skip)]
    roots: Arc<BTreeMap<PathBuf, BTreeSet<PathBuf>>>,
    #[serde(skip)]
    conflicts: Arc<BTreeSet<PathBuf>>,
    #[serde(skip)]
    search: std::sync::Arc<std::sync::Mutex<crate::annotation_locations::SearchCache>>,
}
impl PartialEq for AnnotationFiles {
    fn eq(&self, other: &Self) -> bool {
        self.format == other.format
            && self.directory == other.directory
            && self.read_locations == other.read_locations
            && self.save_directory == other.save_directory
            && self.preserve_directory_structure == other.preserve_directory_structure
            && self.directory_depth == other.directory_depth
    }
}
impl Eq for AnnotationFiles {}
impl AnnotationFiles {
    pub fn output_path(&self, audio: &Path) -> PathBuf {
        // Old configurations keep their actual read/write location until explicitly split.
        let directory = if self.read_locations.is_none() && self.save_directory.is_none() {
            &self.directory
        } else {
            &self.save_directory
        };
        if let (Some(directory), Some(preserve)) = (directory, self.preserve_directory_structure) {
            return self.layout_path(audio, directory, preserve, self.roots.get(audio).and_then(|roots| roots.first()).map(PathBuf::as_path));
        }
        Self::grouped_path(audio, directory, &self.format)
    }
    fn layout_path(&self, audio: &Path, directory: &Path, preserve: bool, workspace_root: Option<&Path>) -> PathBuf {
        let mut output = directory.to_path_buf();
        if preserve {
            let parent = audio.parent().unwrap_or(Path::new(""));
            let relative = parent.strip_prefix(workspace_root.unwrap_or(parent)).unwrap_or(Path::new(""));
            let parts: Vec<_> = relative.components().filter_map(|part| match part { std::path::Component::Normal(name) => Some(name), _ => None }).collect();
            for part in parts.iter().skip(parts.len().saturating_sub(self.directory_depth.unwrap_or(1))) { output.push(part); }
        }
        output.join(audio.with_extension(self.format.extension()).file_name().unwrap_or_default())
    }
    /// Root provenance comes from imported workspaces, never guessed from absolute depth.
    /// Rebuild only when configuration or open workspace scopes change, not per file read.
    pub fn with_roots(mut self, roots: BTreeMap<PathBuf, BTreeSet<PathBuf>>) -> Self {
        self.roots = Arc::new(roots);
        let mut targets = BTreeMap::<String, PathBuf>::new();
        let mut conflicts = BTreeSet::new();
        let directory = if self.read_locations.is_none() && self.save_directory.is_none() { self.directory.as_ref() } else { self.save_directory.as_ref() };
        if let (Some(_), Some(directory)) = (self.preserve_directory_structure, directory) {
            for (audio, roots) in self.roots.iter() {
                let output = self.output_path(audio);
                if self.preserve_directory_structure == Some(true) && roots.iter().any(|root| self.layout_path(audio, directory, true, Some(root)) != output) {
                    conflicts.insert(audio.clone());
                }
                // Conservatively protect case-insensitive destinations on every platform.
                let key = output.to_string_lossy().to_lowercase();
                if let Some(other) = targets.insert(key, audio.clone()) {
                    if other != *audio { conflicts.insert(other); conflicts.insert(audio.clone()); }
                }
            }
        }
        self.conflicts = Arc::new(conflicts);
        self
    }
    pub fn with_context_from(self, other: &Self) -> Self { self.with_roots((*other.roots).clone()) }
    fn checked_output_path(&self, audio: &Path) -> Result<PathBuf> {
        if self.conflicts.contains(audio) {
            return Err(AppError::new("AnnotationOutputConflict", "标注保存位置存在同名目标或工作区根目录冲突，请增加保留层级、调整保存目录或关闭冲突工作区"));
        }
        let output = self.output_path(audio);
        self.check_owner(audio, &output)?;
        Ok(output)
    }
    fn owner(&self, audio: &Path, output: &Path) -> Option<(PathBuf, String)> {
        if self.preserve_directory_structure.is_none() || (self.save_directory.is_none() && self.directory.is_none()) { return None; }
        let name = output.file_name()?.to_string_lossy().to_lowercase();
        let marker = output.with_file_name(format!(".{:x}.audiolabel-origin", Sha256::digest(name.as_bytes())));
        let source = audio.canonicalize().unwrap_or_else(|_| audio.to_path_buf());
        let source = source.to_string_lossy();
        let identity = if cfg!(windows) { source.to_lowercase() } else { source.into_owned() };
        Some((marker, format!("audiolabel-source-v1:{:x}", Sha256::digest(identity.as_bytes()))))
    }
    fn check_owner(&self, audio: &Path, output: &Path) -> Result<()> {
        use std::io::Read;
        if let Some((marker, expected)) = self.owner(audio, output) {
            let file = match std::fs::File::open(&marker) {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(error.into()),
            };
            let mut bytes = Vec::new(); file.take(257).read_to_end(&mut bytes)?;
            if bytes.len() > 256 || serde_json::from_slice::<String>(&bytes).ok().as_deref() != Some(&expected) {
                return Err(AppError::new("AnnotationOutputConflict", "保存目标已有其他音频的来源记录或记录损坏，请增加保留层级或更换保存目录"));
            }
        }
        Ok(())
    }
    /// Called inside the destination document lock, immediately before its atomic commit.
    /// A failed final rename keeps the reservation so retries remain safe across processes.
    fn reserve_owner(&self, audio: &Path, output: &Path) -> Result<()> {
        self.check_owner(audio, output)?;
        if let Some((marker, identity)) = self.owner(audio, output) {
            if !marker.try_exists()? { crate::config::atomic_json(&marker, &serde_json::json!(identity))?; }
        }
        Ok(())
    }
    /// Reuse directory discovery within a read-only batch; never inherit old indexes.
    pub fn for_read_batch(&self) -> Self {
        Self { search: Arc::new(std::sync::Mutex::new(crate::annotation_locations::SearchCache::for_batch())), ..self.clone() }
    }
    pub fn resolve(&self, audio: &Path) -> Result<PathBuf> {
        self.resolve_with(audio, false)
    }
    pub fn resolve_fresh(&self, audio: &Path) -> Result<PathBuf> {
        self.resolve_with(audio, true)
    }
    fn resolve_with(&self, audio: &Path, fresh: bool) -> Result<PathBuf> {
        let output = self.checked_output_path(audio)?;
        if output.try_exists()? {
            return Ok(output);
        }
        if self.preserve_directory_structure.is_some() {
            let directory = if self.read_locations.is_none() && self.save_directory.is_none() { &self.directory } else { &self.save_directory };
            let legacy = Self::grouped_path(audio, directory, &self.format);
            if legacy != output && legacy.try_exists()? { return Ok(legacy); }
        }
        let Some(locations) = &self.read_locations else {
            let source = self.path(audio);
            return if self.preserve_directory_structure.is_some() && !source.try_exists()? { Ok(output) } else { Ok(source) };
        };
        let file = audio.with_extension(self.format.extension());
        let name = file
            .file_name()
            .ok_or_else(|| AppError::new("UnsafePath", "音频文件名无效"))?;
        for location in locations {
            let root = location
                .directory
                .as_deref()
                .unwrap_or_else(|| audio.parent().unwrap_or(Path::new("")));
            let candidates = self
                .search
                .lock()
                .map_err(|_| AppError::new("AnnotationSearch", "标注目录索引不可用"))?
                .find(root, location.depth, name, self.format.extension(), fresh)?;
            match candidates.len() {
                0 => {}
                1 => return Ok(candidates[0].clone()),
                _ => {
                    return Err(AppError::new(
                        "AmbiguousAnnotation",
                        format!(
                            "标注读取位置中存在多个同名文件 {}，请缩小读取位置或深度",
                            name.to_string_lossy()
                        ),
                    ))
                }
            }
        }
        Ok(output)
    }
    pub fn read(
        &self,
        audio: &Path,
        template: &crate::config::Template,
    ) -> Result<crate::document::Document> {
        let source = self.resolve_fresh(audio)?;
        let mut document = crate::document::read_at(&source, template)?;
        let output = self.checked_output_path(audio)?;
        if source != output {
            let target = crate::document::read_at(&output, template)?;
            document.revision = format!(
                "locations:{:x}",
                Sha256::digest(format!("{}\0{}", document.revision, target.revision).as_bytes())
            );
        }
        Ok(document)
    }
    pub fn save(
        &self,
        audio: &Path,
        template: &crate::config::Template,
        expected: &str,
        rows: Vec<crate::document::Row>,
        duration: f64,
    ) -> Result<(crate::document::Document, crate::activity::ActivityChanges)> {
        let current = self.read(audio, template)?;
        if current.revision != expected {
            return Err(AppError::new(
                "RevisionConflict",
                "读取源或保存目标已变化，请重新加载；当前草稿仍保留",
            ));
        }
        let output = self.checked_output_path(audio)?;
        let target = crate::document::read_at(&output, template)?;
        let verify = || {
            if self.read(audio, template)?.revision != expected {
                return Err(AppError::new(
                    "RevisionConflict",
                    "保存期间读取源或目标发生变化，未覆盖原文件",
                ));
            }
            self.reserve_owner(audio, &output)
        };
        crate::document::save_with_origin_at(
            &output,
            template,
            &target.revision,
            rows,
            duration,
            Some(crate::document::SaveOrigin {
                document: &current,
                verify: &verify,
            }),
        )
    }
    pub fn from_config(config: &serde_json::Value) -> Result<Self> {
        let value: Self = serde_json::from_value(
            config
                .get("annotation")
                .cloned()
                .unwrap_or(serde_json::json!({})),
        )?;
        for path in value
            .directory
            .iter()
            .chain(value.save_directory.iter())
            .chain(
                value
                    .read_locations
                    .iter()
                    .flatten()
                    .filter_map(|location| location.directory.as_ref()),
            )
        {
            if !path.is_absolute()
                || path
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err(AppError::new(
                    "InvalidConfiguration",
                    "标注读取和保存目录必须为不含 .. 的绝对路径",
                ));
            }
        }
        if value.read_locations.as_ref().is_some_and(|locations| {
            locations.is_empty()
                || locations.len() > 8
                || locations.iter().any(|location| location.depth > 16)
        }) {
            return Err(AppError::new(
                "InvalidConfiguration",
                "标注读取位置为 1–8 项，读取深度为 0–16",
            ));
        }
        if value.directory_depth.is_some_and(|depth| !(1..=16).contains(&depth)) {
            return Err(AppError::new("InvalidConfiguration", "保留目录层级须为 1–16"));
        }
        Ok(value)
    }
    pub fn path(&self, audio: &Path) -> PathBuf {
        Self::grouped_path(audio, &self.directory, &self.format)
    }
    fn grouped_path(audio: &Path, directory: &Option<PathBuf>, format: &Format) -> PathBuf {
        let file = audio.with_extension(format.extension());
        match directory {
            None => file,
            Some(root) => {
                let original_parent = audio.parent().unwrap_or(Path::new(""));
                let parent = original_parent
                    .canonicalize()
                    .unwrap_or_else(|_| original_parent.to_owned());
                let hash = format!(
                    "{:x}",
                    Sha256::digest(parent.as_os_str().as_encoded_bytes())
                );
                let name: String = parent
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .chars()
                    .take(40)
                    .collect();
                root.join(format!("{}-{}", name, &hash[..16]))
                    .join(file.file_name().unwrap())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{config, document};
    fn template() -> config::Template {
        let mut value: config::Template = serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap();
        value.fields.clear();
        value
    }
    #[test]
    fn all_formats_preserve_unknown_columns_quotes_unicode_and_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let t = template();
        for format in [Format::Txt, Format::Tsv, Format::Csv, Format::Json] {
            let path = AnnotationFiles {
                format: format.clone(),
                directory: None,
                ..Default::default()
            }
            .path(&dir.path().join("audio.wav"));
            let fields = vec!["start_sec", "end_sec", "duration_sec", "legacy", "empty"];
            let row: document::Row = [
                ("start_sec", "0.000000123"),
                ("end_sec", "1.5"),
                ("duration_sec", "1.499999877"),
                ("legacy", "中文,\t\"quoted\"\nsecond line"),
                ("empty", ""),
            ]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect();
            let initial = if format == Format::Json {
                serde_json::to_vec(&serde_json::json!({"fields": fields, "rows": [row]})).unwrap()
            } else {
                let mut writer = csv::WriterBuilder::new()
                    .delimiter(if format == Format::Csv { b',' } else { b'\t' })
                    .from_writer(vec![]);
                writer.write_record(&fields).unwrap();
                writer
                    .write_record(fields.iter().map(|f| row.get(*f).unwrap()))
                    .unwrap();
                writer.into_inner().unwrap()
            };
            std::fs::write(&path, &initial).unwrap();
            let original = document::read_at(&path, &t).unwrap();
            assert_eq!(original.rows, vec![row.clone()]);
            let saved =
                document::save_at(&path, &t, &original.revision, original.rows, 2.).unwrap();
            let loaded = document::read_at(&path, &t).unwrap();
            assert_eq!(loaded.rows, vec![row]);
            assert_eq!(loaded.revision, saved.revision);
            assert_eq!(
                document::preview_at(&path).unwrap().content,
                std::fs::read_to_string(&path).unwrap()
            );
            let mut external = std::fs::read(&path).unwrap();
            external.push(b'\n');
            std::fs::write(&path, &external).unwrap();
            assert_eq!(
                document::save_at(&path, &t, &saved.revision, saved.rows, 2.)
                    .unwrap_err()
                    .code,
                "RevisionConflict"
            );
            assert_eq!(std::fs::read(&path).unwrap(), external);
        }
    }
    #[test]
    fn locations_isolate_same_names_and_stale_settings_cannot_overwrite_a_new_target() {
        let dir = tempfile::tempdir().unwrap();
        let audio_a = dir.path().join("a/same.wav");
        let audio_b = dir.path().join("b/same.wav");
        let settings = AnnotationFiles {
            format: Format::Json,
            directory: Some(dir.path().join("labels")),
            ..Default::default()
        };
        assert_ne!(settings.path(&audio_a), settings.path(&audio_b));
        assert_eq!(
            AnnotationFiles::default().path(&audio_a),
            audio_a.with_extension("txt")
        );
        let t = template();
        let old = document::read(&audio_a, &t).unwrap();
        let next = settings.path(&audio_a);
        assert_eq!(
            document::save_at(&next, &t, &old.revision, vec![], 2.)
                .unwrap_err()
                .code,
            "RevisionConflict"
        );
        assert!(!next.exists());
        assert!(!audio_a.with_extension("txt").exists());
        let fresh = document::read_at(&next, &t).unwrap();
        document::save_at(&next, &t, &fresh.revision, vec![], 2.).unwrap();
        assert!(next.exists());
        assert!(!settings.path(&audio_b).exists());
        let blocker = dir.path().join("blocker");
        std::fs::write(&blocker, b"keep").unwrap();
        assert!(document::save_at(&blocker.join("a.json"), &t, "stale", vec![], 2.).is_err());
        assert_eq!(std::fs::read(&blocker).unwrap(), b"keep");
    }
    #[test]
    fn invalid_json_is_never_treated_as_an_empty_document() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.json");
        let t = template();
        for text in [
            r#"{"fields":["start_sec","end_sec"],"rows":[{"start_sec":"0","end_sec":"1","unknown":"x"}]}"#,
            r#"{"fields":["start_sec","start_sec"],"rows":[]}"#,
            r#"{"fields":["start_sec","end_sec"],"rows":[{"start_sec":0,"end_sec":1}]}"#,
        ] {
            std::fs::write(&p, text).unwrap();
            assert!(document::read_at(&p, &t).is_err());
            assert_eq!(std::fs::read_to_string(&p).unwrap(), text);
        }
        assert!(AnnotationFiles::from_config(
            &serde_json::json!({"annotation":{"directory":"relative"}})
        )
        .is_err());
    }
}

#[cfg(test)]
mod integration_tests {
    use super::*;
    use crate::{
        config,
        database::Database,
        project::Project,
        statistics::{Limits, Query, Scope, Statistics, TaskId},
        tasks::TaskPool,
    };
    use std::sync::Arc;
    #[test]
    fn catalog_and_statistics_read_the_configured_source_and_do_not_reuse_txt_cache() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("a.wav");
        let writer = hound::WavWriter::create(
            &audio,
            hound::WavSpec {
                channels: 1,
                sample_rate: 16000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        writer.finalize().unwrap();
        let t: config::Template = serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap();
        std::fs::write(
            audio.with_extension("txt"),
            "start_sec\tend_sec\twake_word\n0\t1\told\n",
        )
        .unwrap();
        let db = Database::open(&dir.path().join("index.db")).unwrap();
        let worker = Statistics::new(Arc::new(TaskPool::new())).unwrap();
        let session = worker.open_session().unwrap();
        for (i, format) in [Format::Txt, Format::Tsv, Format::Csv, Format::Json]
            .into_iter()
            .enumerate()
        {
            let settings = AnnotationFiles {
                format: format.clone(),
                directory: Some(dir.path().join("labels")),
                ..Default::default()
            };
            let path = settings.path(&audio);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            let text = match format {
                Format::Json => {
                    r#"{"fields":["start_sec","end_sec","wake_word"],"rows":[{"start_sec":"0","end_sec":"1","wake_word":"configured"}]}"#
                }
                Format::Csv => "start_sec,end_sec,wake_word\n0,1,configured\n",
                _ => "start_sec\tend_sec\twake_word\n0\t1\tconfigured\n",
            };
            std::fs::write(&path, text).unwrap();
            let mut project = Project::with_annotation_files(settings);
            let files = project
                .import_catalog(vec![audio.display().to_string()], &db, &t)
                .unwrap();
            assert_eq!(files[0].summary.as_ref().unwrap().rows, 1);
            let file_id = files[0].id.clone();
            let template = t.clone();
            let task = TaskId {
                session,
                generation: i as u64 + 1,
            };
            worker
                .start_resolved(
                    task,
                    1,
                    1024,
                    Query { date_range: None, fields: vec!["wake_word".into()],
                        conditions: vec![],
                    },
                    false,
                    move |_| {
                        Ok(Scope {
                            migration_root: None,
                            files: vec![(file_id, path)],
                            template,
                            limits: Limits::default(),
                        })
                    },
                )
                .unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            loop {
                let status = worker.status(task, true);
                if !["running", "queued"].contains(&status.phase.as_str()) {
                    assert_eq!(status.phase, "ready");
                    let report = status.report.unwrap();
                    assert_eq!(report.groups[0].values, vec![Some("configured".into())]);
                    break;
                }
                assert!(std::time::Instant::now() < deadline);
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        }
        assert_eq!(
            std::fs::read_to_string(audio.with_extension("txt")).unwrap(),
            "start_sec\tend_sec\twake_word\n0\t1\told\n"
        );
    }
}

#[cfg(test)]
mod capacity_and_compatibility_tests {
    use super::*;
    use crate::{config, document};
    #[test]
    fn json_expansion_stops_before_replacing_the_saved_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long.json");
        let mut t: config::Template = serde_json::from_str(config::DEFAULT_TEMPLATE).unwrap();
        t.fields.clear();
        let key = "k".repeat(20_000);
        let source = serde_json::json!({"fields":["start_sec","end_sec",key],"rows":[]});
        let original = serde_json::to_vec(&source).unwrap();
        std::fs::write(&path, &original).unwrap();
        let doc = document::read_at(&path, &t).unwrap();
        let row: document::Row = [
            ("start_sec".into(), "0".into()),
            ("end_sec".into(), "1".into()),
            (key, "x".into()),
        ]
        .into_iter()
        .collect();
        let error = document::save_at(&path, &t, &doc.revision, vec![row; 900], 2.).unwrap_err();
        assert_eq!(error.code, "DocumentLimit");
        assert_eq!(std::fs::read(&path).unwrap(), original);
    }
    #[test]
    fn default_advances_but_existing_explicit_preference_and_old_config_file_are_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut config: serde_json::Value = serde_json::from_str(config::DEFAULT_CONFIG).unwrap();
        assert_eq!(config["workspace"]["autoAdvance"], true);
        config["workspace"]["autoAdvance"] = false.into();
        config["annotation"]
            .as_object_mut()
            .unwrap()
            .remove("format");
        config["annotation"]
            .as_object_mut()
            .unwrap()
            .remove("directory");
        config["annotation"]
            .as_object_mut()
            .unwrap()
            .remove("readLocations");
        config["annotation"]
            .as_object_mut()
            .unwrap()
            .remove("saveDirectory");
        for key in ["preserveDirectoryStructure", "directoryDepth"] { config["annotation"].as_object_mut().unwrap().remove(key); }
        config["shortcuts"]["export"] = "KeyA".into();
        let original = serde_json::to_vec(&config).unwrap();
        std::fs::write(&path, &original).unwrap();
        let loaded = config::load_config(&path).unwrap();
        assert_eq!(loaded["workspace"]["autoAdvance"], false);
        assert!(loaded["shortcuts"].get("export").is_none());
        assert_eq!(
            AnnotationFiles::from_config(&loaded).unwrap(),
            AnnotationFiles::default()
        );
        assert_eq!(std::fs::read(&path).unwrap(), original);
    }
}
