/**
 * Lightweight platform adapter: auto-detects Tauri v2 vs Web browser.
 * Unifies asset URLs (including external media pack via `vantage-pack://`),
 * JSON save export/import, media pack management, and PDF opening.
 */

import {
  MEDIA_PACK_PROTOCOL,
  normalizeMediaRelPath,
  resolveMediaAssetUrl,
} from '../core/mediaAssets.js';
import {
  getWebMediaBlobUrlAsync,
  getWebMediaPackStatus,
  importWebMediaPackZipFile,
  isWebMediaPending,
  removeWebMediaPack,
  resolveWebMediaBlobUrl,
} from './webMediaPack.js';

export { isWebMediaPending, resolveWebMediaBlobUrl };

const TAURI_DATA_URL_CACHE_LIMIT = 48;
const tauriDataUrlCache = new Map();
const tauriDataUrlPending = new Map();

export function clearTauriMediaDataUrlCache() {
  tauriDataUrlCache.clear();
  tauriDataUrlPending.clear();
}

export function isTauri() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export function isAndroidRuntime() {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function isWindowsRuntime() {
  if (typeof navigator === 'undefined') return false;
  return /windows/i.test(navigator.userAgent || '');
}

export function tauriConvertFileSrc(relPath, protocol = MEDIA_PACK_PROTOCOL) {
  const fn = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__?.convertFileSrc : null;
  if (typeof fn === 'function') {
    return fn(relPath, protocol);
  }
  const encoded = encodeURIComponent(relPath);
  if (isAndroidRuntime() || isWindowsRuntime()) {
    const scheme =
      typeof window !== 'undefined' && window.location?.protocol === 'https:' ? 'https' : 'http';
    return `${scheme}://${protocol}.localhost/${encoded}`;
  }
  return `${protocol}://localhost/${encoded}`;
}

export async function readTauriMediaAssetDataUrl(relPath) {
  if (!isTauri()) return '';
  const norm = normalizeMediaRelPath(relPath);
  if (!norm || (!norm.startsWith('cards/') && !norm.startsWith('thumbs/'))) return '';
  if (tauriDataUrlCache.has(norm)) {
    const cached = tauriDataUrlCache.get(norm);
    // Refresh LRU order
    tauriDataUrlCache.delete(norm);
    tauriDataUrlCache.set(norm, cached);
    return cached;
  }
  if (tauriDataUrlPending.has(norm)) {
    return tauriDataUrlPending.get(norm);
  }
  const p = import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('read_media_pack_asset_data_url', { relPath: norm }))
    .then((dataUrlStr) => {
      if (typeof dataUrlStr === 'string' && dataUrlStr.startsWith('data:image/')) {
        if (tauriDataUrlCache.size >= TAURI_DATA_URL_CACHE_LIMIT) {
          const oldestKey = tauriDataUrlCache.keys().next().value;
          if (oldestKey !== undefined) tauriDataUrlCache.delete(oldestKey);
        }
        tauriDataUrlCache.set(norm, dataUrlStr);
        return dataUrlStr;
      }
      return '';
    })
    .catch(() => '')
    .finally(() => {
      tauriDataUrlPending.delete(norm);
    });
  tauriDataUrlPending.set(norm, p);
  return p;
}

export function assetUrl(relPath, packStatus = null) {
  if (!relPath) return '';
  if (!isTauri()) {
    const clean = String(relPath).replace(/^\/+/, '');
    if (clean.startsWith('tts_pack/')) return `./${clean}`;
    return `./tts_pack/${clean}`;
  }
  return resolveMediaAssetUrl(relPath, {
    isTauri: true,
    packStatus,
    convertFileSrc: tauriConvertFileSrc,
  });
}

export function dataUrl(relPath = 'data/app-data.json') {
  const clean = String(relPath).replace(/^\/+/, '');
  return `./${clean}`;
}

/**
 * Probe whether a locally-bundled ./tts_pack/ exists inside a full/lite Tauri build.
 * Returns false on lightweight Release builds (dist/tts_pack omitted).
 */
export async function probeBundledMediaPack() {
  if (!isTauri() || typeof fetch !== 'function') return false;
  try {
    const res = await fetch('./tts_pack/thumbs/0002.jpg', { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getMediaPackStatus() {
  if (!isTauri()) {
    return getWebMediaPackStatus();
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const status = await invoke('media_pack_status');
  let bundledAvailable = false;
  if (!status?.ready) {
    bundledAvailable = await probeBundledMediaPack();
  }
  return {
    ...status,
    bundledAvailable,
  };
}

export async function verifyInstalledMediaPack() {
  if (!isTauri()) return getMediaPackStatus();
  const { invoke } = await import('@tauri-apps/api/core');
  const status = await invoke('verify_media_pack');
  return {
    ...status,
    bundledAvailable: false,
  };
}

function pickBrowserZipFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    let settled = false;
    const finish = (file) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('focus', onFocusBack);
      resolve(file || null);
    };
    const onFocusBack = () => {
      setTimeout(() => {
        if (!settled) finish(input.files?.[0] || null);
      }, 300);
    };
    input.onchange = () => finish(input.files?.[0] || null);
    input.oncancel = () => finish(null);
    window.addEventListener('focus', onFocusBack, { once: true });
    input.click();
  });
}

export async function pickAndImportMediaPackZip(onProgress = null) {
  if (!isTauri()) {
    const file = await pickBrowserZipFile();
    if (!file) return { cancelled: true, status: null };
    const status = await importWebMediaPackZipFile(file, onProgress);
    return {
      cancelled: false,
      status,
    };
  }
  const [{ open }, { Channel, invoke }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/api/core'),
  ]);

  // On Android, omitting `filters` sets Intent.type = "*/*" so Baidu Netdisk / Downloads .zip files
  // with generic application/octet-stream MIME are always selectable in SAF pickers.
  const openOpts = isAndroidRuntime()
    ? { multiple: false }
    : {
        multiple: false,
        title: '选择《万境奇旅》离线资源包 (.zip)',
        filters: [{ name: '离线资源包 (.zip)', extensions: ['zip'] }],
      };

  const selected = await open(openOpts);
  if (!selected) return { cancelled: true, status: null };
  const source = Array.isArray(selected) ? selected[0] : selected;
  if (!source) return { cancelled: true, status: null };

  const channel = new Channel();
  if (typeof onProgress === 'function') {
    channel.onmessage = (msg) => onProgress(msg);
  }
  const status = await invoke('import_media_pack_zip', { source, onProgress: channel });
  return {
    cancelled: false,
    status: { ...status, bundledAvailable: false },
  };
}

export async function pickAndImportMediaPackDir(onProgress = null) {
  if (!isTauri() || isAndroidRuntime()) {
    throw new Error('当前平台请使用 .zip 资源包导入');
  }
  const [{ open }, { Channel, invoke }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/api/core'),
  ]);
  const selected = await open({
    directory: true,
    multiple: false,
    title: '选择包含 manifest.json 的资源包目录',
  });
  if (!selected) return { cancelled: true, status: null };
  const sourceDir = Array.isArray(selected) ? selected[0] : selected;
  if (!sourceDir) return { cancelled: true, status: null };

  const channel = new Channel();
  if (typeof onProgress === 'function') {
    channel.onmessage = (msg) => onProgress(msg);
  }
  const status = await invoke('import_media_pack_dir', { sourceDir, onProgress: channel });
  return {
    cancelled: false,
    status: { ...status, bundledAvailable: false },
  };
}

export async function removeInstalledMediaPack() {
  if (!isTauri()) return removeWebMediaPack();
  const { invoke } = await import('@tauri-apps/api/core');
  const status = await invoke('remove_media_pack');
  const bundledAvailable = await probeBundledMediaPack();
  return {
    ...status,
    bundledAvailable,
  };
}

export async function exportJsonFile(jsonText, defaultFilename = 'vantage-backup.json') {
  if (isTauri()) {
    try {
      const [{ save }, { writeTextFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);
      const filePath = await save({
        defaultPath: defaultFilename,
        filters: [{ name: 'JSON 备份', extensions: ['json'] }],
      });
      if (!filePath) return { saved: false, cancelled: true };
      await writeTextFile(filePath, jsonText);
      return { saved: true, path: filePath };
    } catch (err) {
      console.warn('[platform] Tauri save fallback to browser download:', err);
    }
  }
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultFilename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true, path: defaultFilename };
}

export async function pickJsonFile() {
  if (isTauri()) {
    try {
      const [{ open }, { readTextFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);
      const selected = await open({
        multiple: false,
        filters: [{ name: 'JSON 备份', extensions: ['json'] }],
      });
      if (!selected) return null;
      const filePath = Array.isArray(selected) ? selected[0] : selected;
      return await readTextFile(filePath);
    } catch (err) {
      console.warn('[platform] Tauri open fallback to file input:', err);
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? await file.text() : null);
    };
    input.click();
  });
}

export function openPdfDocument(pdfRelPath, page = 1, { packStatus = null, openExternally = false } = {}) {
  const safePage = Number.isSafeInteger(Number(page)) && Number(page) > 0 ? Number(page) : 1;
  if (!isTauri()) {
    if (packStatus?.source === 'web-idb' && packStatus?.ready) {
      return getWebMediaBlobUrlAsync(pdfRelPath).then((blobUrl) => {
        if (!blobUrl) return { ok: false, reason: 'missing_pack' };
        const url = `${blobUrl}#page=${safePage}`;
        window.open(url, '_blank', 'noopener');
        return { ok: true, mode: 'web-idb', url };
      });
    }
    if (packStatus && !packStatus.ready && !packStatus.bundledAvailable) {
      return Promise.resolve({ ok: false, reason: 'missing_pack' });
    }
    const url = `${assetUrl(pdfRelPath)}#page=${safePage}`;
    window.open(url, '_blank', 'noopener');
    return { ok: true, mode: 'web', url };
  }

  const norm = normalizeMediaRelPath(pdfRelPath);
  if (!norm) return Promise.resolve({ ok: false, reason: 'invalid_path' });

  if (!packStatus?.ready && !packStatus?.bundledAvailable) {
    return Promise.resolve({ ok: false, reason: 'missing_pack' });
  }

  if (packStatus?.bundledAvailable && !packStatus?.ready) {
    const url = `./tts_pack/${norm}#page=${safePage}`;
    window.open(url, '_blank', 'noopener');
    return Promise.resolve({ ok: true, mode: 'bundled', url });
  }

  return import('@tauri-apps/api/core')
    .then(({ invoke }) =>
      invoke('open_media_pack_pdf', {
        relPath: norm,
        page: safePage,
        openExternally,
      }).then(async (res) => {
        if (res?.mode === 'protocol') {
          const url = `${tauriConvertFileSrc(norm, MEDIA_PACK_PROTOCOL)}#page=${safePage}`;
          const opened = window.open(url, '_blank', 'noopener');
          if (!opened) {
            return invoke('open_media_pack_pdf', {
              relPath: norm,
              page: safePage,
              openExternally: true,
            });
          }
          return { ...res, url };
        }
        return res;
      }),
    )
    .catch((err) => ({
      ok: false,
      reason: 'error',
      message: String(err?.message || err),
    }));
}
