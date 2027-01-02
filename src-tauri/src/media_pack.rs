//! Pure-Rust streaming media pack manager:
//! - Manifest schema & SHA-256 integrity validation
//! - Low-memory streaming ZIP / directory extraction (64 KiB buffer)
//! - Atomic staging swap with automatic rollback preserving any prior pack
//! - Path-traversal-safe asset lookup & HTTP Range slicing for `vantage-pack://`
//!
//! Kept free of `tauri` types so it can be unit-tested directly with `cargo test`.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

pub const MEDIA_PACK_SCHEMA_VERSION: u32 = 1;
pub const MEDIA_PACK_ID: &str = "vantage-media-pack";
pub const LEGACY_MEDIA_PACK_ID: &str = "wanjing-media-pack";
pub const PACK_DIR_NAME: &str = "media-pack";
pub const STAGING_DIR_NAME: &str = "media-pack.staging";
pub const BACKUP_DIR_NAME: &str = "media-pack.prev";
pub const TEMP_ZIP_NAME: &str = "media-pack.import.tmp.zip";

const COPY_BUF_SIZE: usize = 64 * 1024;
const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_RANGE_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const MAX_IPC_IMAGE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFileEntry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestCounts {
    pub cards: usize,
    pub thumbs: usize,
    pub pdfs: usize,
    pub total_files: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPackManifest {
    pub schema_version: u32,
    pub pack_id: String,
    pub pack_version: String,
    #[serde(default)]
    pub generated_at: String,
    pub counts: ManifestCounts,
    pub total_bytes: u64,
    pub root_sha256: String,
    pub files: Vec<ManifestFileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPackStatus {
    pub ready: bool,
    pub state: String, // "missing" | "ready" | "corrupted"
    pub pack_version: Option<String>,
    pub schema_version: Option<u32>,
    pub root_sha256: Option<String>,
    pub cards: usize,
    pub thumbs: usize,
    pub pdfs: usize,
    pub total_files: usize,
    pub total_bytes: u64,
    pub install_dir: String,
    pub platform: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub stage: String, // "preparing" | "validating" | "extracting" | "committing" | "done"
    pub current: usize,
    pub total: usize,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOpenResult {
    pub ok: bool,
    pub mode: String, // "protocol" | "system" | "android_external_hint"
    pub file_path: Option<String>,
    pub rel_path: String,
    pub page: u32,
    pub message: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AssetSliceResponse {
    pub status: u16,
    pub content_type: &'static str,
    pub content_range: Option<String>,
    pub total_size: u64,
    pub body: Vec<u8>,
}

pub fn pack_root(base_dir: &Path) -> PathBuf {
    base_dir.join(PACK_DIR_NAME)
}

pub fn percent_decode_utf8(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("incomplete percent encoding".to_string());
            }
            let hi = hex_val(bytes[i + 1]).ok_or_else(|| "invalid hex in percent encoding".to_string())?;
            let lo = hex_val(bytes[i + 2]).ok_or_else(|| "invalid hex in percent encoding".to_string())?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "invalid UTF-8 in URI path".to_string())
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Sanitize a pack-relative path (cards/*, thumbs/*, assets/*, or optionally manifest.json).
pub fn sanitize_rel_path(raw: &str, allow_manifest: bool) -> Option<String> {
    if raw.is_empty() || raw.contains('\0') || raw.contains('\\') {
        return None;
    }
    let mut s = raw.trim();
    while let Some(rest) = s.strip_prefix("./") {
        s = rest;
    }
    while let Some(rest) = s.strip_prefix('/') {
        s = rest;
    }
    if let Some(rest) = s.strip_prefix("tts_pack/") {
        s = rest;
    }
    if s.is_empty() {
        return None;
    }
    let mut parts = Vec::new();
    for seg in s.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return None;
        }
        if seg.bytes().any(|b| b < 0x20 || b == 0x7f) {
            return None;
        }
        parts.push(seg);
    }
    let norm = parts.join("/");
    if allow_manifest && norm == "manifest.json" {
        return Some(norm);
    }
    if norm.starts_with("cards/") || norm.starts_with("thumbs/") || norm.starts_with("assets/") {
        return Some(norm);
    }
    None
}

pub fn mime_type_for_path(rel_path: &str) -> &'static str {
    let lower = rel_path.to_ascii_lowercase();
    if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".pdf") {
        "application/pdf"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

pub fn compute_manifest_root_sha256(files: &[ManifestFileEntry]) -> String {
    let mut sorted: Vec<&ManifestFileEntry> = files.iter().collect();
    sorted.sort_by(|a, b| a.path.cmp(&b.path));
    let mut hasher = Sha256::new();
    for item in sorted {
        let line = format!("{}:{}:{}\n", item.path, item.size, item.sha256.to_ascii_lowercase());
        hasher.update(line.as_bytes());
    }
    bytes_to_hex(&hasher.finalize())
}

pub fn validate_manifest(manifest: &MediaPackManifest) -> Result<(), String> {
    if manifest.schema_version != MEDIA_PACK_SCHEMA_VERSION {
        return Err(format!(
            "不支持的资源包格式版本 schemaVersion={}（当前客户端支持 v{}）",
            manifest.schema_version, MEDIA_PACK_SCHEMA_VERSION
        ));
    }
    if manifest.pack_id != MEDIA_PACK_ID && manifest.pack_id != LEGACY_MEDIA_PACK_ID {
        return Err(format!("资源包标识不匹配：{}", manifest.pack_id));
    }
    if manifest.pack_version.trim().is_empty() {
        return Err("manifest.json 缺少 packVersion".to_string());
    }
    if manifest.files.is_empty() {
        return Err("manifest.json 文件清单为空".to_string());
    }
    if !is_valid_sha256_hex(&manifest.root_sha256) {
        return Err("manifest.json 缺少有效的 rootSha256".to_string());
    }

    let mut seen = HashSet::with_capacity(manifest.files.len());
    let mut cards = 0usize;
    let mut thumbs = 0usize;
    let mut pdfs = 0usize;
    let mut total_bytes = 0u64;

    for item in &manifest.files {
        let norm = sanitize_rel_path(&item.path, false)
            .ok_or_else(|| format!("清单包含非法路径：{}", item.path))?;
        if norm != item.path {
            return Err(format!("清单路径未规范化：{}", item.path));
        }
        if !seen.insert(norm.clone()) {
            return Err(format!("清单包含重复文件：{}", norm));
        }
        if !is_valid_sha256_hex(&item.sha256) {
            return Err(format!("清单 SHA-256 格式无效：{}", norm));
        }
        total_bytes = total_bytes
            .checked_add(item.size)
            .ok_or_else(|| "资源包总字节数溢出".to_string())?;
        if norm.starts_with("cards/") {
            cards += 1;
        } else if norm.starts_with("thumbs/") {
            thumbs += 1;
        } else if norm.starts_with("assets/") && norm.to_ascii_lowercase().ends_with(".pdf") {
            pdfs += 1;
        }
    }

    if manifest.counts.total_files != seen.len()
        || manifest.counts.cards != cards
        || manifest.counts.thumbs != thumbs
        || manifest.counts.pdfs != pdfs
    {
        return Err("manifest.json 文件计数与清单不一致".to_string());
    }
    if manifest.total_bytes != total_bytes {
        return Err("manifest.json 总大小与清单不一致".to_string());
    }

    let computed_root = compute_manifest_root_sha256(&manifest.files);
    if computed_root != manifest.root_sha256.to_ascii_lowercase() {
        return Err("manifest.json 根校验值 rootSha256 不匹配，文件可能已损坏".to_string());
    }

    Ok(())
}

fn hash_file_streaming(path: &Path) -> Result<(u64, String), String> {
    let mut file = File::open(path).map_err(|e| format!("无法打开文件 {}: {}", path.display(), e))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; COPY_BUF_SIZE];
    let mut total = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("读取文件失败 {}: {}", path.display(), e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    Ok((total, bytes_to_hex(&hasher.finalize())))
}

fn stream_copy_and_hash<R: Read>(
    reader: &mut R,
    dest_path: &Path,
    expected_size: u64,
    expected_sha256: &str,
    buf: &mut [u8],
) -> Result<u64, String> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建目录失败 {}: {}", parent.display(), e))?;
    }
    let mut out = File::create(dest_path)
        .map_err(|e| format!("创建文件失败 {}: {}", dest_path.display(), e))?;
    let mut hasher = Sha256::new();
    let mut written = 0u64;
    loop {
        let n = reader
            .read(buf)
            .map_err(|e| format!("读取归档流失败: {}", e))?;
        if n == 0 {
            break;
        }
        written += n as u64;
        if written > expected_size {
            return Err(format!(
                "文件大小超出清单声明（期望 {} 字节）",
                expected_size
            ));
        }
        hasher.update(&buf[..n]);
        out.write_all(&buf[..n])
            .map_err(|e| format!("写入文件失败 {}: {}", dest_path.display(), e))?;
    }
    out.flush()
        .map_err(|e| format!("刷新文件失败 {}: {}", dest_path.display(), e))?;
    if written != expected_size {
        return Err(format!(
            "文件大小不匹配（期望 {} 字节，实际 {} 字节）",
            expected_size, written
        ));
    }
    let actual_sha = bytes_to_hex(&hasher.finalize());
    if actual_sha != expected_sha256.to_ascii_lowercase() {
        return Err("文件 SHA-256 校验失败，资源包可能下载不完整或已损坏".to_string());
    }
    Ok(written)
}

fn missing_status(install_dir: &Path, state: &str, error: Option<String>) -> MediaPackStatus {
    MediaPackStatus {
        ready: false,
        state: state.to_string(),
        pack_version: None,
        schema_version: None,
        root_sha256: None,
        cards: 0,
        thumbs: 0,
        pdfs: 0,
        total_files: 0,
        total_bytes: 0,
        install_dir: install_dir.to_string_lossy().into_owned(),
        platform: std::env::consts::OS.to_string(),
        error,
    }
}

/// Inspect the installed media pack inside `base_dir/media-pack`.
/// - `verify_hashes = false`: fast metadata & file-size check (startup).
/// - `verify_hashes = true`: full streaming SHA-256 verification of every file.
pub fn inspect_installed_pack(base_dir: &Path, verify_hashes: bool) -> MediaPackStatus {
    let dir = pack_root(base_dir);
    let manifest_path = dir.join("manifest.json");
    if !manifest_path.is_file() {
        return missing_status(&dir, "missing", None);
    }

    let raw = match fs::read_to_string(&manifest_path) {
        Ok(s) => s,
        Err(e) => return missing_status(&dir, "corrupted", Some(format!("无法读取 manifest.json: {}", e))),
    };
    let manifest: MediaPackManifest = match serde_json::from_str(&raw) {
        Ok(m) => m,
        Err(e) => return missing_status(&dir, "corrupted", Some(format!("manifest.json 解析失败: {}", e))),
    };
    if let Err(err) = validate_manifest(&manifest) {
        return missing_status(&dir, "corrupted", Some(err));
    }

    for item in &manifest.files {
        let p = dir.join(&item.path);
        match fs::metadata(&p) {
            Ok(meta) if meta.is_file() && meta.len() == item.size => {
                if verify_hashes {
                    match hash_file_streaming(&p) {
                        Ok((sz, sha)) if sz == item.size && sha == item.sha256.to_ascii_lowercase() => {}
                        Ok(_) => {
                            return missing_status(
                                &dir,
                                "corrupted",
                                Some(format!("文件校验失败：{}", item.path)),
                            );
                        }
                        Err(e) => return missing_status(&dir, "corrupted", Some(e)),
                    }
                }
            }
            Ok(meta) => {
                return missing_status(
                    &dir,
                    "corrupted",
                    Some(format!(
                        "文件大小异常：{}（期望 {}，实际 {}）",
                        item.path,
                        item.size,
                        meta.len()
                    )),
                );
            }
            Err(_) => {
                return missing_status(
                    &dir,
                    "corrupted",
                    Some(format!("缺少资源文件：{}", item.path)),
                );
            }
        }
    }

    MediaPackStatus {
        ready: true,
        state: "ready".to_string(),
        pack_version: Some(manifest.pack_version),
        schema_version: Some(manifest.schema_version),
        root_sha256: Some(manifest.root_sha256),
        cards: manifest.counts.cards,
        thumbs: manifest.counts.thumbs,
        pdfs: manifest.counts.pdfs,
        total_files: manifest.counts.total_files,
        total_bytes: manifest.total_bytes,
        install_dir: dir.to_string_lossy().into_owned(),
        platform: std::env::consts::OS.to_string(),
        error: None,
    }
}

fn commit_staging_atomic(base_dir: &Path, staging: &Path) -> Result<(), String> {
    let target = pack_root(base_dir);
    let backup = base_dir.join(BACKUP_DIR_NAME);
    if backup.exists() {
        fs::remove_dir_all(&backup)
            .map_err(|e| format!("清理旧备份目录失败: {}", e))?;
    }

    let had_previous = target.exists();
    if had_previous {
        fs::rename(&target, &backup)
            .map_err(|e| format!("备份现有资源包失败: {}", e))?;
    }

    if let Err(err) = fs::rename(staging, &target) {
        if had_previous {
            let _ = fs::rename(&backup, &target);
        }
        return Err(format!("切换到新资源包失败（已回滚保留旧资源包）: {}", err));
    }

    if had_previous {
        let _ = fs::remove_dir_all(&backup);
    }
    Ok(())
}

/// Stream-extract and SHA-256 verify a `.zip` resource pack into `base_dir/media-pack`.
/// Fails atomically without damaging any existing installed pack.
pub fn import_from_zip_reader<R, F>(
    reader: R,
    base_dir: &Path,
    mut on_progress: F,
) -> Result<MediaPackStatus, String>
where
    R: Read + Seek,
    F: FnMut(ImportProgress),
{
    fs::create_dir_all(base_dir).map_err(|e| format!("创建应用数据目录失败: {}", e))?;

    on_progress(ImportProgress {
        stage: "validating".to_string(),
        current: 0,
        total: 0,
        bytes_done: 0,
        bytes_total: 0,
        message: "正在校验资源包清单…".to_string(),
    });

    let mut archive = ZipArchive::new(reader)
        .map_err(|e| format!("无法打开 ZIP 资源包（请确认选择的是未损坏的 .zip 文件）: {}", e))?;

    let manifest: MediaPackManifest = {
        let m_entry = archive
            .by_name("manifest.json")
            .map_err(|_| "该压缩包缺少 manifest.json，不是有效的《万境奇旅》资源包".to_string())?;
        if m_entry.size() > MAX_MANIFEST_BYTES {
            return Err("manifest.json 体积异常过大".to_string());
        }
        let mut limited = m_entry.take(MAX_MANIFEST_BYTES + 1);
        let mut raw = String::new();
        limited
            .read_to_string(&mut raw)
            .map_err(|e| format!("读取 manifest.json 失败: {}", e))?;
        serde_json::from_str(&raw).map_err(|e| format!("解析 manifest.json 失败: {}", e))?
    };

    validate_manifest(&manifest)?;

    let staging = base_dir.join(STAGING_DIR_NAME);
    if staging.exists() {
        let _ = fs::remove_dir_all(&staging);
    }
    fs::create_dir_all(&staging).map_err(|e| format!("创建临时解压目录失败: {}", e))?;

    let result = (|| -> Result<(), String> {
        let total = manifest.files.len();
        let bytes_total = manifest.total_bytes;
        let mut bytes_done = 0u64;
        let mut buf = vec![0u8; COPY_BUF_SIZE];

        for (idx, item) in manifest.files.iter().enumerate() {
            let mut zf = archive
                .by_name(&item.path)
                .map_err(|_| format!("资源包缺少文件：{}", item.path))?;
            let dest = staging.join(&item.path);
            let written = stream_copy_and_hash(&mut zf, &dest, item.size, &item.sha256, &mut buf)
                .map_err(|e| format!("{}：{}", item.path, e))?;
            bytes_done += written;

            let done_count = idx + 1;
            if done_count == 1 || done_count == total || done_count % 40 == 0 {
                on_progress(ImportProgress {
                    stage: "extracting".to_string(),
                    current: done_count,
                    total,
                    bytes_done,
                    bytes_total,
                    message: format!("正在解压并校验 ({}/{})", done_count, total),
                });
            }
        }

        let manifest_json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| format!("序列化 manifest.json 失败: {}", e))?;
        fs::write(staging.join("manifest.json"), manifest_json)
            .map_err(|e| format!("写入 manifest.json 失败: {}", e))?;

        on_progress(ImportProgress {
            stage: "committing".to_string(),
            current: total,
            total,
            bytes_done,
            bytes_total,
            message: "正在原子生效并清理临时文件…".to_string(),
        });

        commit_staging_atomic(base_dir, &staging)?;
        Ok(())
    })();

    if let Err(err) = result {
        let _ = fs::remove_dir_all(&staging);
        return Err(err);
    }

    let status = inspect_installed_pack(base_dir, false);
    if !status.ready {
        return Err(status.error.unwrap_or_else(|| "资源包落盘后校验失败".to_string()));
    }

    on_progress(ImportProgress {
        stage: "done".to_string(),
        current: status.total_files,
        total: status.total_files,
        bytes_done: status.total_bytes,
        bytes_total: status.total_bytes,
        message: "离线资源包已就绪".to_string(),
    });

    Ok(status)
}

/// Stream-copy and SHA-256 verify an already-extracted media pack directory (containing `manifest.json`).
pub fn import_from_directory<F>(
    src_dir: &Path,
    base_dir: &Path,
    mut on_progress: F,
) -> Result<MediaPackStatus, String>
where
    F: FnMut(ImportProgress),
{
    if !src_dir.is_dir() {
        return Err("所选路径不是有效目录".to_string());
    }
    let manifest_path = src_dir.join("manifest.json");
    if !manifest_path.is_file() {
        return Err("所选目录缺少 manifest.json，请选择包含 manifest.json 的资源包目录".to_string());
    }

    on_progress(ImportProgress {
        stage: "validating".to_string(),
        current: 0,
        total: 0,
        bytes_done: 0,
        bytes_total: 0,
        message: "正在校验目录清单…".to_string(),
    });

    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("读取 manifest.json 失败: {}", e))?;
    let manifest: MediaPackManifest =
        serde_json::from_str(&raw).map_err(|e| format!("解析 manifest.json 失败: {}", e))?;
    validate_manifest(&manifest)?;

    fs::create_dir_all(base_dir).map_err(|e| format!("创建应用数据目录失败: {}", e))?;
    let staging = base_dir.join(STAGING_DIR_NAME);
    if staging.exists() {
        let _ = fs::remove_dir_all(&staging);
    }
    fs::create_dir_all(&staging).map_err(|e| format!("创建临时目录失败: {}", e))?;

    let result = (|| -> Result<(), String> {
        let total = manifest.files.len();
        let bytes_total = manifest.total_bytes;
        let mut bytes_done = 0u64;
        let mut buf = vec![0u8; COPY_BUF_SIZE];

        for (idx, item) in manifest.files.iter().enumerate() {
            let src_file = src_dir.join(&item.path);
            let mut f = File::open(&src_file)
                .map_err(|_| format!("所选目录缺少文件：{}", item.path))?;
            let dest = staging.join(&item.path);
            let written = stream_copy_and_hash(&mut f, &dest, item.size, &item.sha256, &mut buf)
                .map_err(|e| format!("{}：{}", item.path, e))?;
            bytes_done += written;

            let done_count = idx + 1;
            if done_count == 1 || done_count == total || done_count % 40 == 0 {
                on_progress(ImportProgress {
                    stage: "extracting".to_string(),
                    current: done_count,
                    total,
                    bytes_done,
                    bytes_total,
                    message: format!("正在复制并校验 ({}/{})", done_count, total),
                });
            }
        }

        let manifest_json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| format!("序列化 manifest.json 失败: {}", e))?;
        fs::write(staging.join("manifest.json"), manifest_json)
            .map_err(|e| format!("写入 manifest.json 失败: {}", e))?;

        on_progress(ImportProgress {
            stage: "committing".to_string(),
            current: total,
            total,
            bytes_done,
            bytes_total,
            message: "正在切换至新资源包…".to_string(),
        });

        commit_staging_atomic(base_dir, &staging)?;
        Ok(())
    })();

    if let Err(err) = result {
        let _ = fs::remove_dir_all(&staging);
        return Err(err);
    }

    let status = inspect_installed_pack(base_dir, false);
    if !status.ready {
        return Err(status.error.unwrap_or_else(|| "资源包复制后校验失败".to_string()));
    }
    on_progress(ImportProgress {
        stage: "done".to_string(),
        current: status.total_files,
        total: status.total_files,
        bytes_done: status.total_bytes,
        bytes_total: status.total_bytes,
        message: "离线资源包已就绪".to_string(),
    });
    Ok(status)
}

pub fn remove_installed_pack(base_dir: &Path) -> Result<MediaPackStatus, String> {
    for name in [PACK_DIR_NAME, STAGING_DIR_NAME, BACKUP_DIR_NAME] {
        let p = base_dir.join(name);
        if p.exists() {
            fs::remove_dir_all(&p).map_err(|e| format!("清理 {} 失败: {}", name, e))?;
        }
    }
    let tmp_zip = base_dir.join(TEMP_ZIP_NAME);
    if tmp_zip.exists() {
        let _ = fs::remove_file(&tmp_zip);
    }
    Ok(inspect_installed_pack(base_dir, false))
}

/// Resolve a safe file path inside `base_dir/media-pack`.
pub fn resolve_installed_asset_path(base_dir: &Path, raw_rel: &str) -> Result<PathBuf, String> {
    let norm = sanitize_rel_path(raw_rel, false)
        .ok_or_else(|| "非法的资源相对路径".to_string())?;
    let root = pack_root(base_dir);
    let full = root.join(&norm);
    if !full.is_file() {
        return Err(format!("资源文件不存在：{}", norm));
    }
    Ok(full)
}

/// Parse single byte-range header `bytes=start-end`, `bytes=start-`, or `bytes=-suffix`.
pub fn parse_http_byte_range(header: &str, total_len: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if total_len == 0 {
        return None;
    }
    if start_s.is_empty() {
        let suffix: u64 = end_s.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }
    let start: u64 = start_s.trim().parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.trim().is_empty() {
        (start + MAX_RANGE_CHUNK_BYTES - 1).min(total_len - 1)
    } else {
        let parsed: u64 = end_s.trim().parse().ok()?;
        if parsed < start {
            return None;
        }
        parsed.min(total_len - 1).min(start + MAX_RANGE_CHUNK_BYTES - 1)
    };
    Some((start, end))
}

/// Read an asset (full or byte-range slice) for the `vantage-pack://` URI scheme handler.
pub fn read_pack_asset_slice(
    base_dir: &Path,
    raw_uri_path: &str,
    range_header: Option<&str>,
) -> Result<AssetSliceResponse, u16> {
    let without_query = raw_uri_path
        .split('?')
        .next()
        .unwrap_or(raw_uri_path)
        .split('#')
        .next()
        .unwrap_or(raw_uri_path);
    let trimmed = without_query.strip_prefix('/').unwrap_or(without_query);
    let decoded = percent_decode_utf8(trimmed).map_err(|_| 400u16)?;
    let norm = sanitize_rel_path(&decoded, true).ok_or(403u16)?;
    let full = pack_root(base_dir).join(&norm);
    let mut file = File::open(&full).map_err(|_| 404u16)?;
    let total_size = file.metadata().map_err(|_| 500u16)?.len();
    let content_type = mime_type_for_path(&norm);

    if let Some(range) = range_header {
        let Some((start, end)) = parse_http_byte_range(range, total_size) else {
            return Err(416);
        };
        let len = (end - start + 1) as usize;
        file.seek(SeekFrom::Start(start)).map_err(|_| 500u16)?;
        let mut body = vec![0u8; len];
        file.read_exact(&mut body).map_err(|_| 500u16)?;
        return Ok(AssetSliceResponse {
            status: 206,
            content_type,
            content_range: Some(format!("bytes {}-{}/{}", start, end, total_size)),
            total_size,
            body,
        });
    }

    let mut body = Vec::with_capacity(total_size.min(4 * 1024 * 1024) as usize);
    file.read_to_end(&mut body).map_err(|_| 500u16)?;
    Ok(AssetSliceResponse {
        status: 200,
        content_type,
        content_range: None,
        total_size,
        body,
    })
}

/// Zero-dependency RFC 4648 standard Base64 encoder for IPC image fallback (`data:` URLs).
pub fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Read an installed card/thumb image as a `data:<mime>;base64,...` URL over Tauri IPC.
/// Provides a guaranteed fallback on Android WebViews where custom HTTP protocol requests
/// (`http://vantage-pack.localhost/...`) may be blocked by cleartext or OEM policies.
pub fn read_pack_image_data_url(base_dir: &Path, raw_rel: &str) -> Result<String, String> {
    let norm = sanitize_rel_path(raw_rel, false)
        .ok_or_else(|| "非法的资源相对路径".to_string())?;
    if !norm.starts_with("cards/") && !norm.starts_with("thumbs/") {
        return Err("IPC 兜底仅支持读取卡图与缩略图资源".to_string());
    }
    let full = resolve_installed_asset_path(base_dir, &norm)?;
    let meta = fs::metadata(&full).map_err(|e| format!("无法读取资源元信息: {}", e))?;
    if meta.len() > MAX_IPC_IMAGE_BYTES {
        return Err("资源图片体积超出安全上限".to_string());
    }
    let bytes = fs::read(&full).map_err(|e| format!("读取资源图片失败: {}", e))?;
    let mime = mime_type_for_path(&norm);
    Ok(format!("data:{};base64,{}", mime, encode_base64(&bytes)))
}

/// Copy a non-seekable reader (e.g. cloud SAF stream on Android) into a temp zip file
/// so `ZipArchive` can seek safely without holding the archive in memory.
pub fn spool_stream_to_temp_file<R: Read>(reader: &mut R, temp_path: &Path) -> io::Result<File> {
    if let Some(parent) = temp_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut out = File::create(temp_path)?;
    let mut buf = vec![0u8; COPY_BUF_SIZE];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])?;
    }
    out.flush()?;
    drop(out);
    File::open(temp_path)
}
