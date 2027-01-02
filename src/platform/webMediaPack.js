/**
 * Browser-side offline media pack store (IndexedDB) + zero-dependency streaming ZIP importer.
 *
 * Works on both HTTPS and plain HTTP LAN origins (unlike Cache Storage which requires Secure Context).
 * Supports standard ZIP32 archives produced by `scripts/pack-assets.mjs`:
 *   - `manifest.json` (DEFLATE method 8 or STORE method 0)
 *   - `cards/*.jpg`, `thumbs/*.jpg`, `assets/*.pdf` (STORE method 0, or DEFLATE method 8)
 */

import { normalizeMediaRelPath, validateMediaManifest } from '../core/mediaAssets.js';

const DB_NAME = 'vantage-media-pack-v1';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_FILES = 'files';
const MANIFEST_KEY = 'manifest';

const blobUrlCache = new Map();
const pendingLoads = new Map();
const missingBlobKeys = new Set();

function hasIndexedDb() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function guessMime(relPath) {
  const lower = String(relPath || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('当前浏览器不支持 IndexedDB 本地存储'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('打开浏览器本地资源库失败'));
  });
}

function idbGet(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error || new Error(`读取 ${storeName}/${key} 失败`));
  });
}

function idbPutBatch(db, storeName, entries) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const [key, value] of entries) {
      store.put(value, key);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(`写入 ${storeName} 失败`));
    tx.onabort = () => reject(tx.error || new Error(`写入 ${storeName} 被中止（可能是浏览器存储空间不足）`));
  });
}

function idbClearAll(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_FILES], 'readwrite');
    tx.objectStore(STORE_META).clear();
    tx.objectStore(STORE_FILES).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('清理本地资源库失败'));
  });
}

export function clearWebBlobUrlCache() {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    for (const url of blobUrlCache.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
  blobUrlCache.clear();
  pendingLoads.clear();
  missingBlobKeys.clear();
}

function buildStatusFromManifest(manifest) {
  const counts = manifest?.counts || {};
  return {
    ready: true,
    state: 'ready',
    source: 'web-idb',
    packVersion: manifest.packVersion || '1',
    schemaVersion: manifest.schemaVersion || 1,
    rootSha256: manifest.rootSha256 || null,
    cards: counts.cards || 0,
    thumbs: counts.thumbs || 0,
    pdfs: counts.pdfs || 0,
    totalFiles: counts.totalFiles || (manifest.files?.length ?? 0),
    totalBytes: manifest.totalBytes || 0,
    installDir: '浏览器本地存储 (IndexedDB)',
    platform: 'web',
    bundledAvailable: false,
    error: null,
  };
}

/**
 * Probe whether the web host serves `/tts_pack/` directly (e.g. local `node server.mjs` with `tts_pack/`).
 */
export async function probeWebServerMediaPack() {
  if (typeof fetch !== 'function') return false;
  try {
    let res = await fetch('./tts_pack/thumbs/0002.jpg', { method: 'HEAD', cache: 'no-store' });
    if (res.status === 405) {
      res = await fetch('./tts_pack/thumbs/0002.jpg', { method: 'GET', cache: 'no-store' });
    }
    if (!res.ok) return false;
    const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
    // Guard against SPA fallback returning index.html with HTTP 200
    if (ct.includes('text/html')) return false;
    return true;
  } catch {
    return false;
  }
}

export async function getWebMediaPackStatus() {
  // 1. Prefer user-imported offline pack in IndexedDB
  if (hasIndexedDb()) {
    try {
      const db = await openDb();
      const record = await idbGet(db, STORE_META, MANIFEST_KEY);
      db.close();
      if (record?.manifest && validateMediaManifest(record.manifest).valid) {
        return buildStatusFromManifest(record.manifest);
      }
    } catch {
      // Fall through to server probe
    }
  }

  // 2. Fallback to server-hosted /tts_pack/ (e.g. NAS / local server.mjs)
  const serverAvailable = await probeWebServerMediaPack();
  if (serverAvailable) {
    return {
      ready: false,
      state: 'web',
      source: 'web-server',
      packVersion: null,
      schemaVersion: null,
      rootSha256: null,
      cards: 0,
      thumbs: 0,
      pdfs: 0,
      totalFiles: 0,
      totalBytes: 0,
      installDir: '',
      platform: 'web',
      bundledAvailable: true,
      error: null,
    };
  }

  // 3. Neither imported nor hosted -> missing (triggers mandatory import gate)
  return {
    ready: false,
    state: 'missing',
    source: 'none',
    packVersion: null,
    schemaVersion: null,
    rootSha256: null,
    cards: 0,
    thumbs: 0,
    pdfs: 0,
    totalFiles: 0,
    totalBytes: 0,
    installDir: '',
    platform: 'web',
    bundledAvailable: false,
    error: null,
  };
}

/**
 * Inflate raw DEFLATE bytes using browser-native DecompressionStream.
 */
async function inflateRawBytes(uint8) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器版本过旧，不支持解压 ZIP（缺少 DecompressionStream）');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(uint8);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Parse ZIP32 Central Directory from a File/Blob without reading the whole file into RAM.
 */
export async function parseZipEntriesFromBlob(blob) {
  const fileSize = blob.size;
  if (fileSize < 22) {
    throw new Error('文件过小，不是有效的 .zip 压缩包');
  }

  const tailSize = Math.min(fileSize, 65558);
  const tailBuf = new Uint8Array(await blob.slice(fileSize - tailSize, fileSize).arrayBuffer());
  const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength);

  let eocdPos = -1;
  for (let i = tailBuf.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('无法识别 ZIP 目录结构，请确认选择的是 vantage-assets-v*.zip');
  }

  const entryCount = tailView.getUint16(eocdPos + 10, true);
  const cdSize = tailView.getUint32(eocdPos + 12, true);
  const cdOffset = tailView.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > fileSize) {
    throw new Error('ZIP 文件已截断或损坏，请重新下载后导入');
  }

  const cdBuf = new Uint8Array(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cdView = new DataView(cdBuf.buffer, cdBuf.byteOffset, cdBuf.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();

  let pos = 0;
  for (let i = 0; i < entryCount && pos + 46 <= cdBuf.length; i++) {
    if (cdView.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('ZIP 中央目录记录损坏');
    }
    const method = cdView.getUint16(pos + 10, true);
    const compSize = cdView.getUint32(pos + 20, true);
    const uncompSize = cdView.getUint32(pos + 24, true);
    const nameLen = cdView.getUint16(pos + 28, true);
    const extraLen = cdView.getUint16(pos + 30, true);
    const commentLen = cdView.getUint16(pos + 32, true);
    const localOffset = cdView.getUint32(pos + 42, true);

    const rawName = decoder.decode(cdBuf.subarray(pos + 46, pos + 46 + nameLen)).replace(/\\/g, '/');
    const cleanName = rawName.replace(/^\.?\//, '');
    entries.set(cleanName, {
      name: cleanName,
      method,
      compSize,
      uncompSize,
      localOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function readZipEntrySlice(blob, entry) {
  const hdrBuf = new Uint8Array(await blob.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
  const hdrView = new DataView(hdrBuf.buffer, hdrBuf.byteOffset, hdrBuf.byteLength);
  if (hdrView.getUint32(0, true) !== 0x04034b50) {
    throw new Error(`ZIP 条目头损坏：${entry.name}`);
  }
  const nameLen = hdrView.getUint16(26, true);
  const extraLen = hdrView.getUint16(28, true);
  const dataStart = entry.localOffset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compSize;

  if (entry.method === 0) {
    return blob.slice(dataStart, dataEnd, guessMime(entry.name));
  }
  if (entry.method === 8) {
    const raw = new Uint8Array(await blob.slice(dataStart, dataEnd).arrayBuffer());
    const inflated = await inflateRawBytes(raw);
    return new Blob([inflated], { type: guessMime(entry.name) });
  }
  throw new Error(`不支持的 ZIP 压缩方式 (${entry.method})：${entry.name}`);
}

export async function importWebMediaPackZipFile(file, onProgress = null) {
  const emit = (payload) => {
    if (typeof onProgress === 'function') onProgress(payload);
  };

  emit({
    stage: 'reading',
    current: 0,
    total: 0,
    bytesDone: 0,
    bytesTotal: file.size || 0,
    message: '正在读取离线资源包清单…',
  });

  const entries = await parseZipEntriesFromBlob(file);
  const manifestEntry = entries.get('manifest.json');
  if (!manifestEntry) {
    throw new Error('压缩包内缺少 manifest.json，请确认选择的是 vantage-assets-v*.zip');
  }

  const manifestBlob = await readZipEntrySlice(file, manifestEntry);
  let manifest;
  try {
    manifest = JSON.parse(await manifestBlob.text());
  } catch {
    throw new Error('manifest.json 解析失败，资源包可能已损坏');
  }

  const check = validateMediaManifest(manifest);
  if (!check.valid) {
    throw new Error(`资源包清单校验失败：${check.errors[0]}`);
  }

  // Verify all manifest entries exist with matching uncompressed sizes before writing
  for (const item of manifest.files) {
    const ze = entries.get(item.path);
    if (!ze) {
      throw new Error(`资源包缺少文件：${item.path}`);
    }
    if (ze.uncompSize !== item.size) {
      throw new Error(`文件大小不匹配：${item.path}`);
    }
  }

  const total = manifest.files.length;
  const bytesTotal = manifest.totalBytes || 0;
  let current = 0;
  let bytesDone = 0;

  const db = await openDb();
  try {
    emit({
      stage: 'extracting',
      current: 0,
      total,
      bytesDone: 0,
      bytesTotal,
      message: '正在清理旧缓存并写入浏览器本地存储…',
    });
    await idbClearAll(db);
    clearWebBlobUrlCache();

    const BATCH_SIZE = 40;
    let batch = [];

    for (const item of manifest.files) {
      const ze = entries.get(item.path);
      const itemBlob = await readZipEntrySlice(file, ze);
      batch.push([item.path, itemBlob]);
      current++;
      bytesDone += item.size;

      if (batch.length >= BATCH_SIZE || current === total) {
        await idbPutBatch(db, STORE_FILES, batch);
        batch = [];
        emit({
          stage: 'extracting',
          current,
          total,
          bytesDone,
          bytesTotal,
          message: `正在导入离线资源（${current} / ${total}）…`,
        });
      }
    }

    await idbPutBatch(db, STORE_META, [[MANIFEST_KEY, { manifest, importedAt: Date.now() }]]);
    emit({
      stage: 'done',
      current: total,
      total,
      bytesDone: bytesTotal,
      bytesTotal,
      message: '离线资源包导入完成',
    });
  } finally {
    db.close();
  }

  return buildStatusFromManifest(manifest);
}

/**
 * Synchronous lookup for Vue computed bindings; triggers background IndexedDB load on cache miss.
 */
export function resolveWebMediaBlobUrl(relPath, onLoaded = null) {
  const norm = normalizeMediaRelPath(relPath);
  if (!norm) return '';
  if (blobUrlCache.has(norm)) {
    return blobUrlCache.get(norm);
  }
  if (missingBlobKeys.has(norm)) {
    return '';
  }
  if (!pendingLoads.has(norm) && hasIndexedDb()) {
    const p = getWebMediaBlobUrlAsync(norm)
      .then((url) => {
        if (!url) missingBlobKeys.add(norm);
        if (typeof onLoaded === 'function') onLoaded(url || '');
        return url;
      })
      .finally(() => {
        pendingLoads.delete(norm);
      });
    pendingLoads.set(norm, p);
  }
  return '';
}

export function isWebMediaPending(relPath) {
  const norm = normalizeMediaRelPath(relPath);
  if (!norm) return false;
  return pendingLoads.has(norm);
}

export async function getWebMediaBlobUrlAsync(relPath) {
  const norm = normalizeMediaRelPath(relPath);
  if (!norm) return '';
  if (blobUrlCache.has(norm)) return blobUrlCache.get(norm);
  if (!hasIndexedDb()) return '';
  try {
    const db = await openDb();
    const blob = await idbGet(db, STORE_FILES, norm);
    db.close();
    if (!blob) return '';
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(norm, url);
    return url;
  } catch {
    return '';
  }
}

export async function removeWebMediaPack() {
  clearWebBlobUrlCache();
  if (hasIndexedDb()) {
    const db = await openDb();
    try {
      await idbClearAll(db);
    } finally {
      db.close();
    }
  }
  return getWebMediaPackStatus();
}
