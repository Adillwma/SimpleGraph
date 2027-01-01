//! File access. The UI never sends paths: it holds numeric handles to files the
//! user picked, so it cannot read or write anything else.

use serde::Serialize;
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};

#[derive(Default)]
pub struct Files(Mutex<Vec<PathBuf>>);

#[derive(Serialize)]
pub struct Handle {
    id: u32,
    name: String,
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

impl Files {
    pub fn grant(&self, path: PathBuf) -> Handle {
        let mut paths = self.0.lock().unwrap();
        let name = file_name(&path);
        paths.push(path);
        Handle {
            id: paths.len() as u32 - 1,
            name,
        }
    }

    pub fn path(&self, id: u32) -> Result<PathBuf, String> {
        let paths = self.0.lock().unwrap();
        paths
            .get(id as usize)
            .cloned()
            .ok_or_else(|| "That file is no longer open".into())
    }
}

/// The nth candidate name: `fig.csv`, `fig (2).csv`, `fig (3).csv`, ...
fn numbered(path: &Path, n: u32) -> PathBuf {
    if n <= 1 {
        return path.to_path_buf();
    }
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    path.with_file_name(format!("{stem} ({n}){ext}"))
}

/// Adds `ext` when it is missing. The save dialog only confirmed overwriting the name
/// the user typed, so a name we extend must not land on an existing file.
pub fn with_extension(path: PathBuf, ext: &str) -> PathBuf {
    let has = path
        .extension()
        .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(ext));
    if has {
        return path;
    }
    let full = path.with_file_name(format!("{}.{ext}", file_name(&path)));
    (1..)
        .map(|n| numbered(&full, n))
        .find(|p| !p.exists())
        .unwrap()
}

/// Writes to a temporary file first, so a crash or full disk can't destroy the original.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_file_name(format!(".{}.{}.tmp", file_name(path), std::process::id()));
    let result = fs::File::create(&tmp)
        .and_then(|mut f| {
            f.write_all(bytes)?;
            f.sync_all()
        })
        .and_then(|_| fs::rename(&tmp, path));
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Couldn't save {}: {e}", path.display())
    })
}

pub fn write_beside(path: &Path, ext: &str, bytes: &[u8]) -> Result<String, String> {
    let base = path.with_extension(ext);
    for n in 1.. {
        let candidate = numbered(&base, n);
        // `create_new` fails if the file exists, so nothing is ever replaced.
        match fs::File::create_new(&candidate) {
            Ok(mut f) => {
                f.write_all(bytes)
                    .map_err(|e| format!("Couldn't save {}: {e}", candidate.display()))?;
                return Ok(file_name(&candidate));
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                if fs::read(&candidate).is_ok_and(|old| old == bytes) {
                    return Ok(file_name(&candidate)); // same data already saved
                }
            }
            Err(e) => return Err(format!("Couldn't save {}: {e}", candidate.display())),
        }
    }
    unreachable!()
}

pub fn stamp(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let time = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    Ok(format!("{time}-{}", meta.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_never_replaces_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let fig = dir.path().join("run1.png");
        fs::write(dir.path().join("run1.csv"), "PRECIOUS").unwrap();
        assert_eq!(write_beside(&fig, "csv", b"1,2").unwrap(), "run1 (2).csv");
        assert_eq!(
            fs::read_to_string(dir.path().join("run1.csv")).unwrap(),
            "PRECIOUS"
        );
        // Exporting the same data again reuses the identical file.
        assert_eq!(write_beside(&fig, "csv", b"1,2").unwrap(), "run1 (2).csv");
        assert_eq!(write_beside(&fig, "csv", b"1,3").unwrap(), "run1 (3).csv");
    }

    #[test]
    fn missing_extension_is_added_without_clobbering() {
        let dir = tempfile::tempdir().unwrap();
        let p = |n: &str| dir.path().join(n);
        assert_eq!(with_extension(p("a"), "png"), p("a.png"));
        assert_eq!(with_extension(p("a.PNG"), "png"), p("a.PNG"));
        assert_eq!(with_extension(p("v1.5"), "png"), p("v1.5.png"));
        fs::write(p("a.png"), "x").unwrap();
        assert_eq!(with_extension(p("a"), "png"), p("a (2).png"));
    }

    #[test]
    fn write_replaces_content_and_leaves_no_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("p.sgraph");
        write_atomic(&p, b"one").unwrap();
        write_atomic(&p, b"two").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn unknown_handles_are_refused() {
        assert!(Files::default().path(0).is_err());
    }
}
