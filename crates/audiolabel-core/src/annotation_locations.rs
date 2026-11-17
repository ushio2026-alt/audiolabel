//! Bounded directory indexes for annotation lookup; no symlink traversal or writes.
use crate::{AppError, Result};
use std::{
    collections::{HashMap, VecDeque},
    ffi::OsString,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
const MAX_ENTRIES: usize = 50_000;
const MAX_BYTES: usize = 16 * 1024 * 1024;
#[derive(Debug)]
struct Index {
    root: PathBuf,
    depth: usize,
    extension: String,
    created: Instant,
    names: HashMap<OsString, Vec<PathBuf>>,
    bytes: usize,
}
#[derive(Debug, Default)]
pub(crate) struct SearchCache {
    indexes: VecDeque<Index>,
}
impl SearchCache {
    pub fn find(
        &mut self,
        root: &Path,
        depth: usize,
        name: &std::ffi::OsStr,
        extension: &str,
        fresh: bool,
    ) -> Result<Vec<PathBuf>> {
        if depth == 0 {
            let path = root.join(name);
            return Ok(if path.try_exists()? {
                vec![path]
            } else {
                vec![]
            });
        }
        if let Some(i) = self.indexes.iter().position(|index| {
            index.root == root && index.depth == depth && index.extension == extension
        }) {
            let index = self.indexes.remove(i).unwrap();
            if !fresh && index.created.elapsed() < Duration::from_secs(2) {
                let result = index.names.get(name).cloned().unwrap_or_default();
                self.indexes.push_back(index);
                return Ok(result);
            }
        }
        let mut index = Index {
            root: root.into(),
            depth,
            extension: extension.into(),
            created: Instant::now(),
            names: HashMap::new(),
            bytes: 0,
        };
        let mut pending = vec![(root.to_owned(), 0)];
        let mut count = 0;
        while let Some((directory, level)) = pending.pop() {
            let entries = match std::fs::read_dir(&directory) {
                Ok(entries) => entries,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound && level == 0 => {
                    continue
                }
                Err(error) => return Err(error.into()),
            };
            for entry in entries {
                count += 1;
                if count > MAX_ENTRIES {
                    return Err(limit());
                }
                let entry = entry?;
                let kind = entry.file_type()?;
                if kind.is_symlink() {
                    continue;
                }
                let path = entry.path();
                if kind.is_dir() && level < depth {
                    pending.push((path, level + 1));
                } else if kind.is_file() && path.extension().is_some_and(|ext| ext == extension) {
                    let candidates = index.names.entry(entry.file_name()).or_default();
                    // Two candidates are sufficient to prove ambiguity; never choose arbitrarily.
                    if candidates.len() < 2 {
                        index.bytes += path.as_os_str().len() + entry.file_name().len() + 160;
                        if index.bytes > MAX_BYTES {
                            return Err(limit());
                        }
                        candidates.push(path);
                    }
                }
            }
        }
        let result = index.names.get(name).cloned().unwrap_or_default();
        while self.indexes.len() >= 8
            || self.indexes.iter().map(|index| index.bytes).sum::<usize>() + index.bytes > MAX_BYTES
        {
            self.indexes.pop_front();
        }
        self.indexes.push_back(index);
        Ok(result)
    }
}
fn limit() -> AppError {
    AppError::new(
        "AnnotationSearchLimit",
        "标注读取位置超过 50000 项或 16 MiB 索引上限，请缩小目录或读取深度",
    )
}
