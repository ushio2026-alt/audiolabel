//! Resolves the configured annotation source without touching the audio or migrating old files.
use crate::{AppError, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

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
pub struct AnnotationFiles {
    pub format: Format,
    pub directory: Option<PathBuf>,
}
impl AnnotationFiles {
    pub fn from_config(config: &serde_json::Value) -> Result<Self> {
        let value: Self = serde_json::from_value(
            config
                .get("annotation")
                .cloned()
                .unwrap_or(serde_json::json!({})),
        )?;
        if value.directory.as_ref().is_some_and(|p| {
            !p.is_absolute()
                || p.components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
        }) {
            return Err(AppError::new(
                "InvalidConfiguration",
                "标注保存目录必须为不含 .. 的绝对路径",
            ));
        }
        Ok(value)
    }
    pub fn path(&self, audio: &Path) -> PathBuf {
        let file = audio.with_extension(self.format.extension());
        match &self.directory {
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
                    Query {
                        fields: vec!["wake_word".into()],
                        conditions: vec![],
                    },
                    false,
                    move |_| {
                        Ok(Scope {
                            migration_root:None,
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
