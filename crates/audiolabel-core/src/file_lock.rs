//! Scoped cross-process locks and bounded names for files next to an annotation.
use crate::{AppError, Result};
use fs2::FileExt;
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    path::{Path, PathBuf},
};

/// Releases the OS lock at scope exit even if fork/dup retains the open file description.
#[derive(Debug)]
pub struct FileLock {
    file: File,
}
impl FileLock {
    pub(crate) fn acquire(
        path: &Path,
        exclusive: bool,
        conflict: &str,
        message: &str,
    ) -> Result<Self> {
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path)?;
        loop {
            let result = if exclusive {
                FileExt::try_lock_exclusive(&file)
            } else {
                FileExt::try_lock_shared(&file)
            };
            match result {
                Ok(()) => return Ok(Self { file }),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e)
                    if e.kind() == std::io::ErrorKind::WouldBlock
                        || e.raw_os_error()
                            == Some(fs2::lock_contended_error().raw_os_error().unwrap_or(-1)) =>
                {
                    return Err(AppError::new(conflict, message));
                }
                Err(e) => return Err(e.into()),
            }
        }
    }
    #[cfg(all(test, unix))]
    pub(crate) fn duplicate_for_test(&self) -> std::io::Result<File> {
        FileExt::duplicate(&self.file)
    }
}
impl Drop for FileLock {
    fn drop(&mut self) {
        // Closing one descriptor alone may leave a lock alive in a concurrently spawned child.
        let _ = FileExt::unlock(&self.file);
    }
}

/// Keep existing lock names for compatibility; hash only names that exceed 255 bytes.
/// Hash the filename, not its parent, so directory aliases use the same lock.
pub(crate) fn sidecar_path(path: &Path, suffix: &str) -> PathBuf {
    let name = path.file_name().unwrap_or_default();
    if name.as_encoded_bytes().len() + suffix.len() <= 255 {
        let mut next = name.to_os_string();
        next.push(suffix);
        path.with_file_name(next)
    } else {
        path.with_file_name(format!(
            ".audiolabel-{:x}{suffix}",
            Sha256::digest(name.as_encoded_bytes())
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn long_unicode_names_share_a_bounded_lock_but_different_files_do_not() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("{}.tsv", "很".repeat(80)));
        let lock = sidecar_path(&path, ".audiolabel.lock");
        assert!(lock.file_name().unwrap().as_encoded_bytes().len() <= 255);
        let held = FileLock::acquire(&lock, true, "Busy", "busy").unwrap();
        assert_eq!(
            FileLock::acquire(
                &sidecar_path(&path, ".audiolabel.lock"),
                true,
                "Busy",
                "busy"
            )
            .unwrap_err()
            .code,
            "Busy"
        );
        let other = root.path().join(format!("{}.tsv", "长".repeat(80)));
        let independent = FileLock::acquire(
            &sidecar_path(&other, ".audiolabel.lock"),
            true,
            "Busy",
            "busy",
        )
        .unwrap();
        drop(held);
        FileLock::acquire(&lock, true, "Busy", "busy").unwrap();
        drop(independent);
        assert_eq!(
            sidecar_path(Path::new("labels.tsv"), ".audiolabel.lock"),
            Path::new("labels.tsv.audiolabel.lock")
        );
    }
}
