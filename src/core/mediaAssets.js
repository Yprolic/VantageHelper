/**
 * Pure, DOM-free media asset manifest specification, integrity helpers,
 * and unified Web / Tauri asset URL resolution.
 *
 * Pack layout (both inside vantage-assets-v*.zip and extracted media-pack/):
 *   - manifest.json
 *   - cards/*.jpg
 *   - thumbs/*.jpg
 *   - assets/*.pdf
 */

export const MEDIA_PACK_SCHEMA_VERSION = 1;
export const MEDIA_PACK_ID = 'vantage-media-pack';
export const ACCEPTED_MEDIA_PACK_IDS = new Set([MEDIA_PACK_ID, 'wanjing-media-pack']);
export const MEDIA_PACK_PROTOCOL = 'vantage-pack';

export const ALLOWED_PACK_PREFIXES = ['cards/', 'thumbs/', 'assets/'];

/**
 * Normalize a relative media asset path into canonical pack-relative form
 * (e.g. '/tts_pack/cards/0008.jpg' -> 'cards/0008.jpg').
 * Returns null if the path is empty, invalid, or attempts path traversal.
 */
export function normalizeMediaRelPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  let s = rawPath.trim().replace(/\\/g, '/');
  if (!s || s.includes('\0')) return null;
  while (s.startsWith('./')) s = s.slice(2);
  while (s.startsWith('/')) s = s.slice(1);
  if (s.startsWith('tts_pack/')) s = s.slice('tts_pack/'.length);
  const parts = s.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  const normalized = parts.join('/');
  if (!ALLOWED_PACK_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return null;
  }
  return normalized;
}

/**
 * Build the canonical deterministic text representation of manifest file entries
 * used to compute `rootSha256`.
 * Both Node packager (`scripts/pack-assets.mjs`) and Rust verifier (`media_pack.rs`)
 * compute SHA-256 over this exact UTF-8 string.
 */
export function buildManifestRootDigestInput(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sorted.map((f) => `${f.path}:${f.size}:${String(f.sha256).toLowerCase()}\n`).join('');
}

/**
 * Validate a parsed media pack manifest object.
 * Returns `{ valid: boolean, errors: string[], summary?: object }`.
 */
export function validateMediaManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { valid: false, errors: ['manifest must be a JSON object'] };
  }
  if (manifest.schemaVersion !== MEDIA_PACK_SCHEMA_VERSION) {
    errors.push(`unsupported schemaVersion: ${manifest.schemaVersion}`);
  }
  if (!ACCEPTED_MEDIA_PACK_IDS.has(manifest.packId)) {
    errors.push(`unexpected packId: ${manifest.packId}`);
  }
  if (!manifest.packVersion || typeof manifest.packVersion !== 'string') {
    errors.push('missing packVersion');
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    errors.push('manifest files list is empty');
  }
  if (typeof manifest.rootSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(manifest.rootSha256)) {
    errors.push('invalid rootSha256');
  }

  let cards = 0;
  let thumbs = 0;
  let pdfs = 0;
  let totalBytes = 0;
  const seen = new Set();

  if (Array.isArray(manifest.files)) {
    for (const item of manifest.files) {
      if (!item || typeof item !== 'object') {
        errors.push('invalid file entry');
        continue;
      }
      const norm = normalizeMediaRelPath(item.path);
      if (!norm || norm !== item.path) {
        errors.push(`disallowed file path: ${item.path}`);
        continue;
      }
      if (seen.has(norm)) {
        errors.push(`duplicate file path: ${norm}`);
        continue;
      }
      seen.add(norm);
      if (!Number.isInteger(item.size) || item.size < 0) {
        errors.push(`invalid size for ${norm}`);
        continue;
      }
      if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256)) {
        errors.push(`invalid sha256 for ${norm}`);
        continue;
      }
      totalBytes += item.size;
      if (norm.startsWith('cards/')) cards++;
      else if (norm.startsWith('thumbs/')) thumbs++;
      else if (norm.startsWith('assets/') && norm.toLowerCase().endsWith('.pdf')) pdfs++;
    }
  }

  if (manifest.counts && typeof manifest.counts === 'object') {
    if (manifest.counts.totalFiles !== seen.size) {
      errors.push(`counts.totalFiles mismatch (${manifest.counts.totalFiles} != ${seen.size})`);
    }
    if (manifest.counts.cards !== cards) {
      errors.push(`counts.cards mismatch (${manifest.counts.cards} != ${cards})`);
    }
    if (manifest.counts.thumbs !== thumbs) {
      errors.push(`counts.thumbs mismatch (${manifest.counts.thumbs} != ${thumbs})`);
    }
    if (manifest.counts.pdfs !== pdfs) {
      errors.push(`counts.pdfs mismatch (${manifest.counts.pdfs} != ${pdfs})`);
    }
  } else {
    errors.push('missing counts summary');
  }

  if (manifest.totalBytes !== totalBytes) {
    errors.push(`totalBytes mismatch (${manifest.totalBytes} != ${totalBytes})`);
  }

  return {
    valid: errors.length === 0,
    errors,
    summary: {
      packVersion: manifest.packVersion || '',
      cards,
      thumbs,
      pdfs,
      totalFiles: seen.size,
      totalBytes,
    },
  };
}

/**
 * Pure URL resolver for cards, thumbs, and PDFs across Web, Tauri-bundled, and Tauri-external pack modes.
 *
 * @param {string} relPath - e.g. 'cards/0008.jpg', 'thumbs/0008.jpg', 'assets/book_move__....pdf'
 * @param {object} env
 * @param {boolean} env.isTauri - whether running inside Tauri runtime
 * @param {object|null} env.packStatus - status from Rust `media_pack_status` ({ ready, hasBundledFallback, ... })
 * @param {function|null} env.convertFileSrc - Tauri `convertFileSrc(path, protocol)`
 * @returns {string} resolved URL or '' if unavailable (e.g. Tauri lightweight mode with no pack imported)
 */
export function resolveMediaAssetUrl(relPath, env = {}) {
  const norm = normalizeMediaRelPath(relPath);
  if (!norm) return '';

  const { isTauri = false, packStatus = null, convertFileSrc = null, resolveWebAsset = null } = env;

  if (!isTauri) {
    if (packStatus?.source === 'web-idb' && packStatus?.ready) {
      return typeof resolveWebAsset === 'function' ? resolveWebAsset(norm) || '' : '';
    }
    if (packStatus && !packStatus.ready && !packStatus.bundledAvailable) {
      return '';
    }
    return `./tts_pack/${norm}`;
  }

  // In Tauri runtime:
  // 1. Prefer verified external media pack in persistent app_local_data_dir via custom protocol.
  if (packStatus?.ready) {
    if (typeof convertFileSrc === 'function') {
      return convertFileSrc(norm, MEDIA_PACK_PROTOCOL);
    }
    return `${MEDIA_PACK_PROTOCOL}://localhost/${encodeURIComponent(norm)}`;
  }

  // 2. Fallback to bundled ./tts_pack/ only when explicitly present (full/lite local offline bundle).
  if (packStatus?.bundledAvailable) {
    return `./tts_pack/${norm}`;
  }

  // 3. Lightweight Tauri build without imported pack -> return '' so UI renders graceful import guide.
  return '';
}

/**
 * Determine whether media assets are currently available for display.
 */
export function isMediaAvailable(env = {}) {
  if (!env.isTauri) {
    if (!env.packStatus) return true;
    return Boolean(env.packStatus.ready || env.packStatus.bundledAvailable);
  }
  return Boolean(env.packStatus?.ready || env.packStatus?.bundledAvailable);
}

/**
 * Format byte count into human-readable MB/GB label.
 */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
