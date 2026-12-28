/**
 * Lightweight platform adapter: auto-detects Tauri v2 vs Web browser.
 * Unifies asset URLs, JSON save export/import, and PDF opening.
 */

export function isTauri() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export function assetUrl(relPath) {
  if (!relPath) return '';
  const clean = String(relPath).replace(/^\/+/, '');
  if (clean.startsWith('tts_pack/')) {
    return isTauri() ? `./${clean}` : `/${clean}`;
  }
  return isTauri() ? `./tts_pack/${clean}` : `/tts_pack/${clean}`;
}

export function dataUrl(relPath = 'data/app-data.json') {
  const clean = String(relPath).replace(/^\/+/, '');
  return isTauri() ? `./${clean}` : `/${clean}`;
}

export async function exportJsonFile(jsonText, defaultFilename = 'wanjing-backup.json') {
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

export function openPdfDocument(pdfRelPath, page = 1) {
  const url = `${assetUrl(pdfRelPath)}#page=${page || 1}`;
  window.open(url, '_blank', 'noopener');
}
