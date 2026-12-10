use crate::{
    database::Database,
    extensions::{AssetDescriptor, InputLocator, InputSource},
    AppError, Result,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::PathBuf,
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileItem {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_path: Option<String>,
    pub id: String,
    pub name: String,
    pub path: String,
    pub source_id: String,
    pub summary: Option<FileSummary>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSummary {
    pub annotation_modified_ms: Option<u64>,
    pub rows: usize,
    pub duration: Option<f64>,
    pub error: Option<String>,
}
/// Counts describe the current stage, never an estimated overall percentage.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportPhase { Scanning, Indexing, Reading }
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub phase: ImportPhase,
    pub completed: usize,
    pub total: Option<usize>,
    pub discovered: usize,
}
#[derive(Default)]
pub struct Project {
    files: HashMap<String, PathBuf>,
    annotation_files: crate::annotation_files::AnnotationFiles,
    workspace_roots: HashMap<String, Vec<(PathBuf, PathBuf)>>,
}
pub struct LocalSource;
impl LocalSource {
    pub fn paths(locator: &InputLocator) -> Result<Vec<PathBuf>> {
        Self::paths_with_progress(locator, |_, _| {})
    }
    fn paths_with_progress(locator: &InputLocator, mut notify: impl FnMut(usize, usize)) -> Result<Vec<PathBuf>> {
        let InputLocator::Local { paths } = locator else {
            return Err(AppError::new(
                "UnsupportedSource",
                "该版本尚未启用任务服务器适配器",
            ));
        };
        let mut found = BTreeSet::new();
        let mut visited = 0;
        notify(0, 0);
        for raw in paths {
            let path = PathBuf::from(raw).canonicalize()?;
            if path.is_dir() {
                for entry in walkdir::WalkDir::new(&path).follow_links(false) {
                    let entry = entry
                        .map_err(|_| AppError::new("SourceRead", "目录扫描失败，请检查访问权限"))?;
                    if entry.file_type().is_file() && is_wav(entry.path()) {
                        // The root is canonical and WalkDir does not follow symlinks.
                        // Avoid opening every WAV again just to canonicalize it (costly on Windows).
                        found.insert(entry.path().to_path_buf());
                    }
                    visited += 1;
                    notify(visited, found.len());
                }
            } else if is_wav(&path) {
                found.insert(path);
                visited += 1;
                notify(visited, found.len());
            } else {
                return Err(AppError::new("UnsupportedAudio", "当前版本仅支持 WAV 文件"));
            }
        }
        if found.is_empty() {
            return Err(AppError::new("EmptySource", "未找到 WAV 文件"));
        }
        Ok(found.into_iter().collect())
    }
}
fn is_wav(path: &std::path::Path) -> bool {
    path.extension()
        .is_some_and(|s| s.to_string_lossy().eq_ignore_ascii_case("wav"))
}
impl InputSource for LocalSource {
    fn resolve(&self, locator: &InputLocator) -> Result<Vec<AssetDescriptor>> {
        Ok(Self::paths(locator)?
            .into_iter()
            .map(|p| AssetDescriptor {
                source_id: "local".into(),
                external_task_id: None,
                display_name: p.file_name().unwrap_or_default().to_string_lossy().into(),
                media_type: "audio/wav".into(),
                local_path: p,
            })
            .collect())
    }
}
impl Project {
    pub fn with_annotation_files(
        annotation_files: crate::annotation_files::AnnotationFiles,
    ) -> Self {
        Self {
            annotation_files,
            ..Self::default()
        }
    }
    pub fn annotation_files(&self) -> &crate::annotation_files::AnnotationFiles { &self.annotation_files }
    pub fn set_annotation_files(&mut self, value: crate::annotation_files::AnnotationFiles) {
        self.annotation_files = value.with_context_from(&self.annotation_files);
    }
    pub fn register_workspace(&mut self, workspace: String, audio: Vec<PathBuf>) {
        let sources: Vec<PathBuf> = serde_json::from_str::<Vec<String>>(&workspace).unwrap_or_default().into_iter()
            .map(|path| { let path = PathBuf::from(path); path.canonicalize().unwrap_or(path) }).collect();
        let roots: Vec<_> = audio.into_iter().map(|path| {
            let root = sources.iter().filter(|source| **source != path && path.starts_with(source)).max_by_key(|source| source.components().count())
                .cloned().unwrap_or_else(|| path.parent().unwrap_or(std::path::Path::new("")).to_path_buf());
            (path, root)
        }).collect();
        if self.workspace_roots.get(&workspace) == Some(&roots) { return; }
        self.workspace_roots.insert(workspace, roots);
        self.refresh_roots();
    }
    pub fn annotation_export_sources(&self, workspace: &str, authorized: &[String], scope: crate::annotation_export::Scope, db: &Database) -> Result<Vec<crate::annotation_export::Source>> {
        use crate::annotation_export::{Scope, Source, MAX_FILES};
        if authorized.len() > MAX_FILES { return Err(AppError::new("ExportLimit", "导出最多 100000 个文件")); }
        let roots = self.workspace_roots(workspace)?;
        let saved = match scope { Scope::Saved => Some(db.annotated_files(authorized)?.into_iter().collect::<std::collections::HashSet<_>>()), Scope::Marked => Some(db.marked_file_ids(authorized)?), Scope::All => None };
        let locations = self.annotation_files.for_read_batch();
        let mut sources = Vec::new();
        let mut path_bytes = 0;
        for id in authorized {
            let audio = self.path(id)?;
            let workspace_root = roots.get(&audio).ok_or_else(|| AppError::new("StaleWorkspace", "工作区文件已变化，请重新打开后导出"))?.clone();
            if saved.as_ref().is_some_and(|ids| !ids.contains(id)) { continue; }
            let labels = locations.resolve(&audio)?;
            if matches!(scope, Scope::Marked) {
                path_bytes += audio.as_os_str().len() * 2 + workspace_root.as_os_str().len();
                sources.push(Source { audio: audio.clone(), labels: audio.clone(), workspace_root: workspace_root.clone() });
            }
            path_bytes += audio.as_os_str().len() + labels.as_os_str().len() + workspace_root.as_os_str().len();
            if path_bytes > 32 * 1024 * 1024 { return Err(AppError::new("ExportLimit", "导出路径超过容量，请缩小范围")); }
            if labels.try_exists()? { sources.push(Source { audio, labels, workspace_root }); }
        }
        Ok(sources)
    }
    fn workspace_roots(&self, workspace: &str) -> Result<BTreeMap<PathBuf, PathBuf>> {
        let roots = self.workspace_roots.get(workspace).ok_or_else(|| AppError::new("StaleWorkspace", "工作区已关闭，请重新打开后导出"))?;
        Ok(roots.iter().cloned().collect())
    }
    pub fn retain_workspaces(&mut self, workspaces: &[String]) {
        let before = self.workspace_roots.len();
        self.workspace_roots.retain(|key, _| workspaces.contains(key));
        if before != self.workspace_roots.len() { self.refresh_roots(); }
    }
    fn refresh_roots(&mut self) {
        let mut roots = BTreeMap::<PathBuf, BTreeSet<PathBuf>>::new();
        let known: std::collections::HashSet<_> = self.files.values().collect();
        for (audio, root) in self.workspace_roots.values().flatten() {
            if known.contains(audio) { roots.entry(audio.clone()).or_default().insert(root.clone()); }
        }
        self.annotation_files = self.annotation_files.clone().with_roots(roots);
    }
    pub fn catalog_for(
        &self,
        template: &crate::config::Template,
        settings: &crate::annotation_files::AnnotationFiles,
    ) -> Vec<FileItem> {
        self.catalog_with(template, settings)
    }
    pub fn import(&mut self, paths: Vec<String>, db: &Database) -> Result<Vec<FileItem>> {
        self.import_with_progress(paths, db, &mut |_| {})
    }
    fn import_with_progress(&mut self, paths: Vec<String>, db: &Database, notify: &mut impl FnMut(ImportProgress)) -> Result<Vec<FileItem>> {
        let started = std::time::Instant::now();
        let assets: Vec<_> = LocalSource::paths_with_progress(&InputLocator::Local { paths }, |completed, discovered| {
            notify(ImportProgress { phase: ImportPhase::Scanning, completed, total: None, discovered });
        })?.into_iter().map(|path| {
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            (path, name)
        }).collect();
        let total = assets.len();
        tracing::info!(event = "project.scan.completed", files = total, elapsed_ms = started.elapsed().as_millis() as u64);
        let indexing = std::time::Instant::now();
        let ids = db.register_batch_with_progress(&assets, |completed| {
            notify(ImportProgress { phase: ImportPhase::Indexing, completed, total: Some(total), discovered: total });
        })?;
        tracing::info!(event = "project.index.completed", files = total, elapsed_ms = indexing.elapsed().as_millis() as u64);
        let mut next = self.files.clone();
        for (id, (path, _)) in ids.into_iter().zip(assets) {
            next.insert(id, path);
        }
        self.files = next;
        Ok(self.items())
    }
    /// Publish the complete, sorted file list without waiting for per-file metadata.
    /// Summaries can be read separately after the workspace becomes usable.
    pub fn import_files_with_progress(&mut self, paths: Vec<String>, db: &Database, mut notify: impl FnMut(ImportProgress)) -> Result<Vec<FileItem>> {
        let directories: Vec<_> = paths.iter().map(PathBuf::from).filter(|path| path.is_dir()).collect();
        let sources = paths.iter().map(|path| PathBuf::from(path).canonicalize()).collect::<std::io::Result<Vec<_>>>()?;
        let mut batch = Self::with_annotation_files(self.annotation_files.clone());
        let mut files = batch.import_with_progress(paths, db, &mut notify)?;
        for file in &mut files {
            let audio = PathBuf::from(&file.path);
            if let Some(root) = sources.iter().filter(|source| audio.starts_with(source)).max_by_key(|source| source.components().count()) {
                let relative = if *root == audio { PathBuf::from(&file.name) } else { audio.strip_prefix(root).unwrap().to_path_buf() };
                let key = if sources.len() > 1 {
                    let group = if *root == audio { root.parent().unwrap_or(root) } else { root.as_path() };
                    PathBuf::from(group.file_name().unwrap_or_default()).join(relative)
                } else { relative };
                file.sort_path = Some(key.to_string_lossy().replace('\\', "/"));
            }
        }
        for directory in directories { db.record_directory(&directory)?; }
        self.files.extend(batch.files);
        Ok(files)
    }
    pub fn summarize(mut item: FileItem, template: &crate::config::Template, settings: &crate::annotation_files::AnnotationFiles) -> FileItem {
        let path = std::path::Path::new(&item.path);
        let header = crate::audio::probe_duration(path).map_err(|error| error.message);
        let labels = settings.resolve(path);
        let annotation_modified_ms = labels.as_ref().ok().and_then(|path| crate::annotation_dates::modified_ms(path));
        let doc = labels.and_then(|labels| crate::document::read_limited_at(&labels, template, 4 * 1024 * 1024));
        item.summary = Some(FileSummary {
            annotation_modified_ms,
            rows: doc.as_ref().map(|d| d.rows.len()).unwrap_or(0),
            duration: header.as_ref().ok().copied(),
            error: header.err().or_else(|| doc.err().map(|e| e.message)),
        });
        item
    }
    /// Publish a completed import and return only this batch's catalog. Existing authorization survives failure.
    pub fn import_catalog(
        &mut self,
        paths: Vec<String>,
        db: &Database,
        template: &crate::config::Template,
    ) -> Result<Vec<FileItem>> {
        self.import_catalog_with_progress(paths, db, template, |_| {})
    }
    pub fn import_catalog_with_progress(
        &mut self,
        paths: Vec<String>,
        db: &Database,
        template: &crate::config::Template,
        mut notify: impl FnMut(ImportProgress),
    ) -> Result<Vec<FileItem>> {
        let mut batch = Self::with_annotation_files(self.annotation_files.clone());
        batch.import_with_progress(paths, db, &mut notify)?;
        let catalog = batch.catalog_with_progress(template, &batch.annotation_files, &mut notify);
        self.files.extend(batch.files);
        Ok(catalog)
    }
    pub fn retain(&mut self, ids: &std::collections::HashSet<String>) {
        let before = self.files.len();
        self.files.retain(|id, _| ids.contains(id));
        if before != self.files.len() { self.refresh_roots(); }
    }
    pub fn contains_path(&self, path: &std::path::Path) -> bool {
        self.files.values().any(|p| p == path)
    }
    pub fn items(&self) -> Vec<FileItem> {
        let mut items: Vec<_> = self
            .files
            .iter()
            .map(|(id, path)| FileItem {
                sort_path: None,
                id: id.clone(),
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into(),
                path: path.to_string_lossy().into(),
                source_id: "local".into(),
                summary: None,
            })
            .collect();
        items.sort_by(|a, b| a.path.cmp(&b.path));
        items
    }
    /// Header/TSV-only catalog: no decoded PCM retained, one bounded document at a time.
    pub fn catalog(&self, template: &crate::config::Template) -> Vec<FileItem> {
        self.catalog_with(template, &self.annotation_files)
    }
    fn catalog_with(
        &self,
        template: &crate::config::Template,
        settings: &crate::annotation_files::AnnotationFiles,
    ) -> Vec<FileItem> {
        self.catalog_with_progress(template, settings, &mut |_| {})
    }
    fn catalog_with_progress(
        &self,
        template: &crate::config::Template,
        settings: &crate::annotation_files::AnnotationFiles,
        notify: &mut impl FnMut(ImportProgress),
    ) -> Vec<FileItem> {
        let items = self.items();
        let total = items.len();
        notify(ImportProgress { phase: ImportPhase::Reading, completed: 0, total: Some(total), discovered: total });
        items.into_iter().enumerate()
            .map(|(index, mut item)| {
                item = Self::summarize(item, template, settings);
                notify(ImportProgress { phase: ImportPhase::Reading, completed: index + 1, total: Some(total), discovered: total });
                item
            })
            .collect()
    }
    pub fn remove(&mut self, id: &str) -> Result<Vec<FileItem>> {
        self.path(id)?;
        self.files.remove(id);
        self.refresh_roots();
        Ok(self.items())
    }
    pub fn path(&self, id: &str) -> Result<PathBuf> {
        self.files
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::new("UnknownAsset", "请先导入此文件"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn export_rebuilds_read_indexes_for_each_batch_and_keeps_ambiguity_checks() {
        use crate::annotation_export::Scope;
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("audio"); let input = dir.path().join("input");
        std::fs::create_dir(&audio).unwrap(); std::fs::create_dir(&input).unwrap();
        std::fs::write(audio.join("one.wav"), b"audio").unwrap();
        std::fs::write(input.join("one.txt"), b"label").unwrap();
        let locations = crate::annotation_files::AnnotationFiles::from_config(&serde_json::json!({"annotation":{"readLocations":[{"directory":input,"depth":1}]}})).unwrap();
        let mut project = Project::with_annotation_files(locations);
        let db = Database::open(&dir.path().join("index.db")).unwrap();
        let files = project.import(vec![audio.to_string_lossy().into()], &db).unwrap();
        let ids: Vec<_> = files.iter().map(|f|f.id.clone()).collect();
        let workspace = serde_json::to_string(&vec![&audio]).unwrap();
        project.register_workspace(workspace.clone(), ids.iter().map(|id|project.path(id).unwrap()).collect());
        assert_eq!(project.annotation_export_sources(&workspace, &ids, Scope::All, &db).unwrap().len(), 1);
        std::fs::create_dir(input.join("nested")).unwrap();
        std::fs::write(input.join("nested/one.txt"), b"ambiguous").unwrap();
        assert_eq!(project.annotation_export_sources(&workspace, &ids, Scope::All, &db).err().unwrap().code, "AmbiguousAnnotation");
    }
    #[test]
    fn exports_saved_or_all_annotations_with_workspace_authorization_and_persistent_history() {
        use crate::annotation_export::Scope;
        let dir = tempfile::tempdir().unwrap(); let root = dir.path().join("workspace"); let other = dir.path().join("other");
        std::fs::create_dir(&root).unwrap(); std::fs::create_dir(&other).unwrap();
        for (folder, name) in [(&root,"saved"),(&root,"input"),(&root,"edited"),(&root,"missing"),(&other,"foreign")] {
            std::fs::write(folder.join(format!("{name}.wav")), b"audio").unwrap();
            if name != "missing" { std::fs::write(folder.join(format!("{name}.txt")), b"original bytes").unwrap(); }
        }
        let db_path = dir.path().join("index.db"); let db = Database::open(&db_path).unwrap();
        let mut project = Project::default();
        let files = project.import_files_with_progress(vec![root.to_string_lossy().into()], &db, |_| {}).unwrap();
        let foreign = project.import_files_with_progress(vec![other.to_string_lossy().into()], &db, |_| {}).unwrap().remove(0);
        let ids: Vec<_> = files.iter().map(|f| f.id.clone()).collect();
        let key = serde_json::to_string(&vec![&root]).unwrap();
        project.register_workspace(key.clone(), ids.iter().map(|id| project.path(id).unwrap()).collect());
        let saved = files.iter().find(|f| f.name == "saved.wav").unwrap();
        db.record_annotation(&saved.id,"revision",1,"新增标注").unwrap();
        let edited = files.iter().find(|f| f.name == "edited.wav").unwrap();
        db.record_annotation(&edited.id,"edited",1,"修改标注 1").unwrap();
        // Audit-history truncation does not remove eligibility for saved-file export.
        for _ in 0..1002 { db.record_annotation(&foreign.id,"revision",1,"修改标注").unwrap(); }
        drop(db); let db = Database::open(&db_path).unwrap();
        let recent = project.annotation_export_sources(&key,&ids,Scope::Saved,&db).unwrap();
        assert_eq!(recent.len(),2);
        for name in ["saved.txt", "edited.txt"] { assert!(recent.iter().any(|source| source.labels.ends_with(name))); }
        assert_eq!(project.annotation_export_sources(&key,&ids,Scope::All,&db).unwrap().len(),3);
        assert!(project.annotation_export_sources(&key,&[foreign.id],Scope::All,&db).is_err());
        project.retain_workspaces(&[]);
        assert!(project.annotation_export_sources(&key,&ids,Scope::All,&db).is_err());
    }
    #[test]
    fn directory_import_records_source_including_drag_drop() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("中文目录");
        std::fs::create_dir(&source).unwrap();
        std::fs::write(source.join("语音.wav"), b"header read happens later").unwrap();
        let db = Database::open(&dir.path().join("index.db")).unwrap();
        let mut project = Project::default();
        std::fs::create_dir(source.join("子目录")).unwrap();
        std::fs::write(source.join("子目录/语音.wav"), b"header read happens later").unwrap();
        let files = project.import_files_with_progress(vec![source.to_string_lossy().into()], &db, |_| {}).unwrap();
        let keys: BTreeSet<_> = files.iter().map(|file| file.sort_path.as_deref().unwrap()).collect();
        assert_eq!(keys, BTreeSet::from(["语音.wav", "子目录/语音.wav"]));
        let recent = db.recent_sources().unwrap();
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].kind, "directory");
        assert_eq!(recent[0].name, "中文目录");
        assert!(project.import_files_with_progress(vec![dir.path().join("missing").to_string_lossy().into()], &db, |_| {}).is_err());
        assert_eq!(db.recent_sources().unwrap().len(), 1);
    }
    #[test]
    fn file_list_is_available_before_metadata_and_failed_import_keeps_authorization() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("index.db")).unwrap();
        let template = serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        let settings = crate::annotation_files::AnnotationFiles::default();
        let audio = dir.path().join("a.wav");
        std::fs::write(&audio, b"invalid audio").unwrap();
        let mut project = Project::default();
        let mut phases = vec![];
        let files = project.import_files_with_progress(vec![dir.path().to_string_lossy().into()], &db, |p| phases.push(p.phase)).unwrap();
        assert_eq!(files.len(), 1);
        assert!(files[0].summary.is_none());
        assert!(!phases.contains(&ImportPhase::Reading));
        assert_eq!(project.path(&files[0].id).unwrap(), audio.canonicalize().unwrap());
        let summary = Project::summarize(files[0].clone(), &template, &settings);
        assert!(summary.summary.unwrap().error.is_some());
        assert!(project.import_files_with_progress(vec![dir.path().join("missing").to_string_lossy().into()], &db, |_| {}).is_err());
        assert_eq!(project.items().len(), 1);
        assert_eq!(std::fs::read(audio).unwrap(), b"invalid audio");
    }
    #[test]
    fn import_progress_tracks_discovery_deduplication_and_read_errors() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("index.sqlite3")).unwrap();
        let template = serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        let nested = dir.path().join("nested");
        std::fs::create_dir(&nested).unwrap();
        let a = dir.path().join("a.wav");
        let b = nested.join("b.WAV");
        std::fs::write(&a, b"bad audio").unwrap();
        std::fs::write(&b, b"bad audio").unwrap();
        std::fs::write(nested.join("ignored.txt"), b"not audio").unwrap();
        let mut project = Project::default();
        let mut updates = Vec::new();
        let files = project.import_catalog_with_progress(
            vec![dir.path().display().to_string(), a.display().to_string()], &db, &template,
            |progress| updates.push(progress),
        ).unwrap();
        assert_eq!(files.len(), 2, "overlapping source paths must not inflate totals");
        assert!(files.iter().all(|f| f.summary.as_ref().unwrap().error.is_some()));
        let scans: Vec<_> = updates.iter().filter(|p| p.phase == ImportPhase::Scanning).collect();
        assert!(scans.iter().all(|p| p.total.is_none()));
        assert!(scans.last().unwrap().completed > 2);
        assert_eq!(scans.last().unwrap().discovered, 2);
        for phase in [ImportPhase::Indexing, ImportPhase::Reading] {
            let steps: Vec<_> = updates.iter().filter(|p| p.phase == phase).collect();
            assert_eq!(steps.first().unwrap().completed, 0);
            assert_eq!(steps.last().unwrap().completed, 2);
            assert!(steps.iter().all(|p| p.total == Some(2)));
            assert!(steps.windows(2).all(|pair| pair[0].completed <= pair[1].completed));
        }
        assert_eq!(updates.last().unwrap().phase, ImportPhase::Reading);
        let before = project.items().len();
        updates.clear();
        assert!(project.import_catalog_with_progress(vec![nested.join("missing").display().to_string()], &db, &template, |p| updates.push(p)).is_err());
        assert_eq!(project.items().len(), before);
        assert!(updates.iter().all(|p| p.phase == ImportPhase::Scanning));
    }
    #[test]
    fn index_failure_never_reports_completion_or_publishes_partial_import() {
        let dir = tempfile::tempdir().unwrap();
        let index = dir.path().join("index.sqlite3");
        let db = Database::open(&index).unwrap();
        let inspect = rusqlite::Connection::open(&index).unwrap();
        inspect.execute_batch("CREATE TRIGGER reject_b BEFORE INSERT ON assets WHEN NEW.display_name='b.wav' BEGIN SELECT RAISE(ABORT, 'test failure'); END;").unwrap();
        for name in ["a.wav", "b.wav"] { std::fs::write(dir.path().join(name), b"audio").unwrap(); }
        let template = serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        let mut project = Project::default();
        let mut updates = Vec::new();
        assert!(project.import_catalog_with_progress(vec![dir.path().display().to_string()], &db, &template, |p| updates.push(p)).is_err());
        assert!(project.items().is_empty());
        assert!(!updates.iter().any(|p| p.phase == ImportPhase::Reading || p.total == Some(p.completed)));
        let count: usize = inspect.query_row("SELECT COUNT(*) FROM assets", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 0);
    }
    #[test]
    fn failed_batch_does_not_leave_partial_database_identities() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("index.sqlite3");
        let db = Database::open(&path).unwrap();
        let inspect = rusqlite::Connection::open(&path).unwrap();
        inspect.execute_batch("CREATE TRIGGER reject_b BEFORE INSERT ON assets WHEN NEW.display_name='b.wav' BEGIN SELECT RAISE(ABORT, 'test failure'); END;").unwrap();
        let a = dir.path().join("a.wav");
        let b = dir.path().join("b.wav");
        std::fs::write(&a, b"a").unwrap();
        std::fs::write(&b, b"b").unwrap();
        let mut project = Project::default();
        assert!(project
            .import(vec![a.display().to_string(), b.display().to_string()], &db)
            .is_err());
        assert!(project.items().is_empty());
        let count: usize = inspect
            .query_row("SELECT COUNT(*) FROM assets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            count, 0,
            "failed import must roll back database identities as well as project state"
        );
    }
    #[test]
    fn catalog_import_returns_only_new_batch_and_owns_authorization() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("index.sqlite3")).unwrap();
        let t = serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        let a = dir.path().join("a.wav");
        let b = dir.path().join("b.wav");
        std::fs::write(&a, b"bad audio").unwrap();
        std::fs::write(&b, b"bad audio").unwrap();
        let mut p = Project::default();
        let first = p
            .import_catalog(vec![a.display().to_string()], &db, &t)
            .unwrap();
        let second = p
            .import_catalog(vec![b.display().to_string()], &db, &t)
            .unwrap();
        assert_eq!(second.len(), 1);
        assert!(second[0].summary.as_ref().unwrap().error.is_some());
        assert_eq!(p.items().len(), 2);
        assert!(p
            .import_catalog(
                vec![dir.path().join("missing.wav").display().to_string()],
                &db,
                &t
            )
            .is_err());
        assert_eq!(p.items().len(), 2);
        p.retain(&[first[0].id.clone()].into_iter().collect());
        assert!(p.path(&second[0].id).is_err());
        assert!(p.contains_path(&a.canonicalize().unwrap()));
        assert!(!p.contains_path(&b.canonicalize().unwrap()));
        assert!(b.exists());
    }
    #[test]
    fn additions_are_atomic_and_removal_keeps_sources() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("index.sqlite3")).unwrap();
        let a = dir.path().join("a.wav");
        let b = dir.path().join("b.wav");
        std::fs::write(&a, b"fixture-a").unwrap();
        std::fs::write(&b, b"fixture-b").unwrap();
        let mut project = Project::default();
        let first = project.import(vec![a.display().to_string()], &db).unwrap()[0]
            .id
            .clone();
        assert_eq!(
            project
                .import(vec![b.display().to_string()], &db)
                .unwrap()
                .len(),
            2
        );
        assert!(project
            .import(
                vec![dir.path().join("missing.wav").display().to_string()],
                &db
            )
            .is_err());
        assert_eq!(project.items().len(), 2);
        assert_eq!(project.remove(&first).unwrap().len(), 1);
        assert_eq!(std::fs::read(a).unwrap(), b"fixture-a");
        assert!(project.path(&first).is_err());
    }
    #[test]
    fn catalog_reads_headers_and_distinguishes_valid_and_broken_labels() {
        let dir = tempfile::tempdir().unwrap();
        let template: crate::config::Template =
            serde_json::from_str(crate::config::DEFAULT_TEMPLATE).unwrap();
        let mut project = Project::default();
        for name in ["a", "b", "c"] {
            let path = dir.path().join(format!("{name}.wav"));
            let mut writer = hound::WavWriter::create(
                &path,
                hound::WavSpec {
                    channels: 1,
                    sample_rate: 16000,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )
            .unwrap();
            for _ in 0..1600 {
                writer.write_sample(0_i16).unwrap();
            }
            writer.finalize().unwrap();
            project.files.insert(name.into(), path);
        }
        std::fs::write(
            crate::document::label_path(&project.files["c"]),
            b"invalid\tcolumns\n",
        )
        .unwrap();
        let catalog = project.catalog(&template);
        assert_eq!(catalog[0].summary.as_ref().unwrap().duration, Some(0.1));
        assert_eq!(catalog[0].summary.as_ref().unwrap().rows, 0);
        assert!(catalog[0].summary.as_ref().unwrap().error.is_none());
        assert!(catalog[2].summary.as_ref().unwrap().error.is_some());
    }
}
