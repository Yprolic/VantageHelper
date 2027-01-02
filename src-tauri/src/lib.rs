mod media_pack;

use media_pack::{
    import_from_directory, import_from_zip_reader, inspect_installed_pack, read_pack_asset_slice,
    read_pack_image_data_url, remove_installed_pack, resolve_installed_asset_path,
    spool_stream_to_temp_file, ImportProgress, MediaPackStatus, PdfOpenResult, TEMP_ZIP_NAME,
};
use std::fs;
use std::io::{BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::str::FromStr;
use tauri::http::{header, Response, StatusCode};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

fn app_pack_base_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|e| format!("无法获取应用持久化数据目录: {}", e))
}

#[tauri::command]
fn media_pack_status<R: Runtime>(app: AppHandle<R>) -> Result<MediaPackStatus, String> {
    let base = app_pack_base_dir(&app)?;
    Ok(inspect_installed_pack(&base, false))
}

#[tauri::command]
async fn verify_media_pack<R: Runtime>(app: AppHandle<R>) -> Result<MediaPackStatus, String> {
    let base = app_pack_base_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || inspect_installed_pack(&base, true))
        .await
        .map_err(|e| format!("资源包校验任务异常中断: {}", e))
}

#[tauri::command]
async fn import_media_pack_zip<R: Runtime>(
    app: AppHandle<R>,
    source: String,
    on_progress: Channel<ImportProgress>,
) -> Result<MediaPackStatus, String> {
    let base = app_pack_base_dir(&app)?;
    let app_clone = app.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let _ = on_progress.send(ImportProgress {
            stage: "preparing".to_string(),
            current: 0,
            total: 0,
            bytes_done: 0,
            bytes_total: 0,
            message: "正在打开所选资源包…".to_string(),
        });

        let file_path = FilePath::from_str(&source)
            .map_err(|_| "无效的文件路径或 URI".to_string())?;
        let mut opts = OpenOptions::new();
        opts.read(true);

        let mut file = app_clone
            .fs()
            .open(file_path, opts)
            .map_err(|e| format!("无法打开所选资源包文件: {}", e))?;

        // Most local files (Windows/macOS/Android Downloads SAF) are directly seekable.
        // Fall back to streaming into a temp zip only if an Android SAF provider returns a non-seekable pipe.
        let is_seekable = file.seek(SeekFrom::End(0)).is_ok() && file.seek(SeekFrom::Start(0)).is_ok();
        if is_seekable {
            let reader = BufReader::with_capacity(64 * 1024, file);
            import_from_zip_reader(reader, &base, |p| {
                let _ = on_progress.send(p);
            })
        } else {
            let _ = on_progress.send(ImportProgress {
                stage: "preparing".to_string(),
                current: 0,
                total: 0,
                bytes_done: 0,
                bytes_total: 0,
                message: "正在流式缓存远端文件内容…".to_string(),
            });
            let tmp_zip = base.join(TEMP_ZIP_NAME);
            let spooled = spool_stream_to_temp_file(&mut file, &tmp_zip)
                .map_err(|e| format!("流式缓存资源包失败: {}", e))?;
            let res = import_from_zip_reader(BufReader::with_capacity(64 * 1024, spooled), &base, |p| {
                let _ = on_progress.send(p);
            });
            let _ = fs::remove_file(&tmp_zip);
            res
        }
    })
    .await
    .map_err(|e| format!("资源包导入任务异常中断: {}", e))?
}

#[tauri::command]
async fn import_media_pack_dir<R: Runtime>(
    app: AppHandle<R>,
    source_dir: String,
    on_progress: Channel<ImportProgress>,
) -> Result<MediaPackStatus, String> {
    let base = app_pack_base_dir(&app)?;
    let src = PathBuf::from(source_dir);
    tauri::async_runtime::spawn_blocking(move || {
        import_from_directory(&src, &base, |p| {
            let _ = on_progress.send(p);
        })
    })
    .await
    .map_err(|e| format!("资源包目录导入任务异常中断: {}", e))?
}

#[tauri::command]
async fn remove_media_pack<R: Runtime>(app: AppHandle<R>) -> Result<MediaPackStatus, String> {
    let base = app_pack_base_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || remove_installed_pack(&base))
        .await
        .map_err(|e| format!("清理资源包任务异常中断: {}", e))?
}

#[tauri::command]
async fn read_media_pack_asset_data_url<R: Runtime>(
    app: AppHandle<R>,
    rel_path: String,
) -> Result<String, String> {
    let base = app_pack_base_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_pack_image_data_url(&base, &rel_path))
        .await
        .map_err(|e| format!("读取本地卡图任务异常中断: {}", e))?
}

#[tauri::command]
fn export_save_json_to_app_dir<R: Runtime>(
    app: AppHandle<R>,
    filename: String,
    content: String,
) -> Result<String, String> {
    let base = app_pack_base_dir(&app)?;
    let backups_dir = base.join("backups");
    fs::create_dir_all(&backups_dir)
        .map_err(|e| format!("创建存档导出目录失败: {}", e))?;

    let mut clean_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    clean_name = clean_name.trim_matches('.').to_string();
    if clean_name.is_empty() {
        clean_name = "vantage-save.json".to_string();
    }
    if !clean_name.to_ascii_lowercase().ends_with(".json") {
        clean_name.push_str(".json");
    }

    let dest = backups_dir.join(&clean_name);
    fs::write(&dest, content.as_bytes())
        .map_err(|e| format!("写入本地存档文件失败: {}", e))?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_media_pack_pdf<R: Runtime>(
    app: AppHandle<R>,
    rel_path: String,
    page: Option<u32>,
    open_externally: Option<bool>,
) -> Result<PdfOpenResult, String> {
    let base = app_pack_base_dir(&app)?;
    let full = resolve_installed_asset_path(&base, &rel_path)?;
    let page_num = page.filter(|&p| p > 0).unwrap_or(1);
    let file_path_str = full.to_string_lossy().into_owned();

    #[cfg(target_os = "android")]
    {
        let _ = open_externally;
        return Ok(PdfOpenResult {
            ok: true,
            mode: "android_external_hint".to_string(),
            file_path: Some(file_path_str),
            rel_path,
            page: page_num,
            message: Some(format!(
                "Android 内置浏览器暂不支持直接预览 PDF，请使用本地 PDF 阅读器翻至第 {} 页",
                page_num
            )),
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        if open_externally.unwrap_or(false) {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                std::process::Command::new("cmd")
                    .args(["/C", "start", "", &file_path_str])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("无法调用系统 PDF 阅读器: {}", e))?;
            }
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("open")
                    .arg(&file_path_str)
                    .spawn()
                    .map_err(|e| format!("无法调用系统 PDF 阅读器: {}", e))?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                std::process::Command::new("xdg-open")
                    .arg(&file_path_str)
                    .spawn()
                    .map_err(|e| format!("无法调用系统 PDF 阅读器: {}", e))?;
            }
            return Ok(PdfOpenResult {
                ok: true,
                mode: "system".to_string(),
                file_path: Some(file_path_str),
                rel_path,
                page: page_num,
                message: None,
            });
        }

        Ok(PdfOpenResult {
            ok: true,
            mode: "protocol".to_string(),
            file_path: Some(file_path_str),
            rel_path,
            page: page_num,
            message: None,
        })
    }
}

fn build_error_response(status: u16, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR))
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("vantage-pack", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let raw_path = request.uri().path().to_string();
            let range_header = request
                .headers()
                .get(header::RANGE)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());

            std::thread::spawn(move || {
                let Ok(base) = app_pack_base_dir(&app) else {
                    responder.respond(build_error_response(500, "Failed to resolve data dir"));
                    return;
                };
                match read_pack_asset_slice(&base, &raw_path, range_header.as_deref()) {
                    Ok(slice) => {
                        let mut builder = Response::builder()
                            .status(StatusCode::from_u16(slice.status).unwrap_or(StatusCode::OK))
                            .header(header::CONTENT_TYPE, slice.content_type)
                            .header(header::CONTENT_LENGTH, slice.body.len())
                            .header(header::ACCEPT_RANGES, "bytes")
                            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                            .header("Cross-Origin-Resource-Policy", "cross-origin")
                            .header(header::CACHE_CONTROL, "public, max-age=86400");
                        if let Some(cr) = slice.content_range {
                            builder = builder.header(header::CONTENT_RANGE, cr);
                        }
                        let resp = builder
                            .body(slice.body)
                            .unwrap_or_else(|_| build_error_response(500, "Response build error"));
                        responder.respond(resp);
                    }
                    Err(400) => responder.respond(build_error_response(400, "Bad Request")),
                    Err(403) => responder.respond(build_error_response(403, "Forbidden")),
                    Err(404) => responder.respond(build_error_response(404, "Not Found")),
                    Err(416) => responder.respond(build_error_response(416, "Range Not Satisfiable")),
                    Err(_) => responder.respond(build_error_response(500, "Internal Server Error")),
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            media_pack_status,
            verify_media_pack,
            import_media_pack_zip,
            import_media_pack_dir,
            remove_media_pack,
            read_media_pack_asset_data_url,
            export_save_json_to_app_dir,
            open_media_pack_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
