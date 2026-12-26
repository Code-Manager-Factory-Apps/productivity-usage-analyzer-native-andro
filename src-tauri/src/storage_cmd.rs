use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::Manager;

static TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

const MAX_STORAGE_BYTES: usize = 32 * 1024 * 1024; // 32 MiB cap for local JSON collections
const MAX_EXPORT_BYTES: usize = 64 * 1024 * 1024; // 64 MiB cap for exported reports

/// Validates that a storage filename is a strict allowlisted `<name>.json` identifier
/// with no path separators, traversal segments, leading dots, or control characters.
pub fn validate_storage_filename(filename: &str) -> Result<&str, String> {
    if filename.is_empty() || filename.len() > 68 {
        return Err("Storage filename length out of bounds".to_string());
    }
    if filename.starts_with('.') || filename.contains("..") {
        return Err("Path traversal or hidden filename is not allowed".to_string());
    }
    if filename.contains('/') || filename.contains('\\') || filename.contains('\0') {
        return Err("Path separators and null bytes are not allowed".to_string());
    }
    let stem = filename
        .strip_suffix(".json")
        .ok_or_else(|| "Storage filename must end with .json".to_string())?;
    if stem.is_empty()
        || !stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(
            "Storage filename stem may only contain ASCII letters, digits, '_' and '-'".to_string(),
        );
    }
    Ok(filename)
}

/// Validates that an export filename is a strict allowlisted `<name>.{json,html,pdf}`
/// with no path separators, traversal segments, or leading dots.
pub fn validate_export_filename(filename: &str) -> Result<&str, String> {
    if filename.is_empty() || filename.len() > 128 {
        return Err("Export filename length out of bounds".to_string());
    }
    if filename.starts_with('.') || filename.contains("..") {
        return Err("Path traversal or hidden export filename is not allowed".to_string());
    }
    if filename.contains('/') || filename.contains('\\') || filename.contains('\0') {
        return Err("Path separators and null bytes are not allowed".to_string());
    }
    let has_allowed_ext = filename.ends_with(".json")
        || filename.ends_with(".html")
        || filename.ends_with(".pdf");
    if !has_allowed_ext {
        return Err("Export filename must end with .json, .html, or .pdf".to_string());
    }
    let valid_chars = filename
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.');
    if !valid_chars {
        return Err("Export filename contains disallowed characters".to_string());
    }
    Ok(filename)
}

/// Resolves `filename` inside `base_dir` and enforces canonical containment and non-symlink guards.
pub fn resolve_guarded_path(base_dir: &Path, filename: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(base_dir)
        .map_err(|e| format!("Failed to prepare base directory: {e}"))?;
    let base_canon = fs::canonicalize(base_dir)
        .map_err(|e| format!("Failed to canonicalize base directory: {e}"))?;

    let candidate = base_canon.join(filename);
    let parent = candidate
        .parent()
        .ok_or_else(|| "Resolved path has no parent".to_string())?;
    let parent_canon = fs::canonicalize(parent)
        .map_err(|e| format!("Failed to canonicalize parent directory: {e}"))?;

    if parent_canon != base_canon {
        return Err("Canonical parent directory mismatch".to_string());
    }

    if let Ok(meta) = fs::symlink_metadata(&candidate) {
        if meta.file_type().is_symlink() {
            return Err("Refusing to follow symlink in storage directory".to_string());
        }
        let target_canon = fs::canonicalize(&candidate)
            .map_err(|e| format!("Failed to canonicalize target file: {e}"))?;
        if !target_canon.starts_with(&base_canon) {
            return Err("Resolved target escapes base directory".to_string());
        }
    }

    Ok(candidate)
}

/// Atomically writes `bytes` to `base_dir/filename` using a sibling temp file + sync + rename.
pub fn atomic_write_in_dir(
    base_dir: &Path,
    filename: &str,
    bytes: &[u8],
    max_bytes: usize,
) -> Result<PathBuf, String> {
    if bytes.len() > max_bytes {
        return Err(format!("Payload exceeds maximum allowed size ({max_bytes} bytes)"));
    }
    let target = resolve_guarded_path(base_dir, filename)?;
    let parent = target
        .parent()
        .ok_or_else(|| "Target path has no parent".to_string())?;

    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(".tmp.{}.{}.{}", filename, std::process::id(), seq);
    let tmp_path = parent.join(tmp_name);

    let write_res = (|| -> Result<(), String> {
        let mut file = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temporary file: {e}"))?;
        file.write_all(bytes)
            .map_err(|e| format!("Failed to write temporary file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Failed to sync temporary file: {e}"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = fs::rename(&tmp_path, &target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to atomically commit file: {err}"));
    }

    Ok(target)
}

pub fn read_storage_in_dir(base_dir: &Path, filename: &str) -> Result<Option<String>, String> {
    validate_storage_filename(filename)?;
    let target = resolve_guarded_path(base_dir, filename)?;
    if !target.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read storage file: {e}"))?;
    Ok(Some(content))
}

pub fn write_storage_in_dir(
    base_dir: &Path,
    filename: &str,
    contents: &str,
) -> Result<(), String> {
    validate_storage_filename(filename)?;
    atomic_write_in_dir(base_dir, filename, contents.as_bytes(), MAX_STORAGE_BYTES)?;
    Ok(())
}

pub fn delete_storage_in_dir(base_dir: &Path, filename: &str) -> Result<bool, String> {
    validate_storage_filename(filename)?;
    let target = resolve_guarded_path(base_dir, filename)?;
    if !target.exists() {
        return Ok(false);
    }
    fs::remove_file(&target).map_err(|e| format!("Failed to delete storage file: {e}"))?;
    Ok(true)
}

pub fn write_export_in_dir(
    exports_dir: &Path,
    filename: &str,
    bytes: &[u8],
) -> Result<String, String> {
    validate_export_filename(filename)?;
    let path = atomic_write_in_dir(exports_dir, filename, bytes, MAX_EXPORT_BYTES)?;
    Ok(path.to_string_lossy().into_owned())
}

fn app_storage_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Unable to resolve app_data_dir: {e}"))?;
    Ok(base.join("storage"))
}

fn app_exports_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Unable to resolve app_data_dir: {e}"))?;
    Ok(base.join("exports"))
}

#[tauri::command]
pub fn read_storage_file(app: tauri::AppHandle, filename: String) -> Result<Option<String>, String> {
    let dir = app_storage_dir(&app)?;
    read_storage_in_dir(&dir, &filename)
}

#[tauri::command]
pub fn write_storage_file(
    app: tauri::AppHandle,
    filename: String,
    contents: String,
) -> Result<(), String> {
    let dir = app_storage_dir(&app)?;
    write_storage_in_dir(&dir, &filename, &contents)
}

#[tauri::command]
pub fn delete_storage_file(app: tauri::AppHandle, filename: String) -> Result<bool, String> {
    let dir = app_storage_dir(&app)?;
    delete_storage_in_dir(&dir, &filename)
}

#[tauri::command]
pub fn write_export_file(
    app: tauri::AppHandle,
    filename: String,
    contents: String,
) -> Result<String, String> {
    let dir = app_exports_dir(&app)?;
    write_export_in_dir(&dir, &filename, contents.as_bytes())
}

#[tauri::command]
pub fn write_export_bytes(
    app: tauri::AppHandle,
    filename: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let dir = app_exports_dir(&app)?;
    write_export_in_dir(&dir, &filename, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(label: &str) -> PathBuf {
        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "cadencelens_storage_test_{}_{}_{}",
            label,
            std::process::id(),
            seq
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn rejects_path_traversal_and_bad_filenames() {
        let dir = temp_test_dir("traversal");
        let bad_names = [
            "../secret.json",
            "..\\secret.json",
            "sub/file.json",
            "sub\\file.json",
            ".hidden.json",
            "sessions.txt",
            "sessions.json\0.bak",
            "",
            "bad space.json",
        ];

        for name in bad_names {
            assert!(
                validate_storage_filename(name).is_err(),
                "expected filename rejection for {name:?}"
            );
            assert!(
                write_storage_in_dir(&dir, name, "{}").is_err(),
                "expected write rejection for {name:?}"
            );
            assert!(
                read_storage_in_dir(&dir, name).is_err(),
                "expected read rejection for {name:?}"
            );
            assert!(
                delete_storage_in_dir(&dir, name).is_err(),
                "expected delete rejection for {name:?}"
            );
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_write_read_and_delete_roundtrip() {
        let dir = temp_test_dir("roundtrip");
        let name = "sessions_v1.json";

        assert_eq!(read_storage_in_dir(&dir, name).unwrap(), None);

        write_storage_in_dir(&dir, name, r#"{"hello":"world"}"#).unwrap();
        assert_eq!(
            read_storage_in_dir(&dir, name).unwrap().as_deref(),
            Some(r#"{"hello":"world"}"#)
        );

        assert!(delete_storage_in_dir(&dir, name).unwrap());
        assert!(!delete_storage_in_dir(&dir, name).unwrap());
        assert_eq!(read_storage_in_dir(&dir, name).unwrap(), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_helper_validates_extensions_and_writes_canonically() {
        let dir = temp_test_dir("export");
        assert!(write_export_in_dir(&dir, "../escape.pdf", b"bad").is_err());
        assert!(write_export_in_dir(&dir, "script.sh", b"bad").is_err());

        let out_path = write_export_in_dir(&dir, "report-2026.pdf", b"%PDF-1.4\n").unwrap();
        assert!(out_path.ends_with("report-2026.pdf"));
        assert_eq!(fs::read(&out_path).unwrap(), b"%PDF-1.4\n");

        let _ = fs::remove_dir_all(&dir);
    }
}
