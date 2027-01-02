import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ref, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import {
  MEDIA_PACK_ID,
  MEDIA_PACK_PROTOCOL,
  MEDIA_PACK_SCHEMA_VERSION,
  buildManifestRootDigestInput,
  formatBytes,
  isMediaAvailable,
  normalizeMediaRelPath,
  resolveMediaAssetUrl,
  validateMediaManifest,
} from '../src/core/mediaAssets.js';
import {
  buildMediaPackManifest,
  collectPackFiles,
  createMediaPackZip,
  verifyMediaPackZip,
} from '../scripts/pack-assets.mjs';
import { useGameStore } from '../src/stores/game.js';
import { useMediaPackStore } from '../src/stores/mediaPack.js';
import { useCardImage } from '../src/composables/useCardImage.js';
import { assetUrl, clearTauriMediaDataUrlCache, tauriConvertFileSrc } from '../src/platform/index.js';
import { MemoryStorage } from '../src/core/sessionStore.js';

const rawAppData = JSON.parse(fs.readFileSync(new URL('../public/data/app-data.json', import.meta.url), 'utf8'));

test('normalizeMediaRelPath cleans valid pack paths and rejects traversal or disallowed dirs', () => {
  assert.equal(normalizeMediaRelPath('cards/0008.jpg'), 'cards/0008.jpg');
  assert.equal(normalizeMediaRelPath('/tts_pack/thumbs/0008.jpg'), 'thumbs/0008.jpg');
  assert.equal(normalizeMediaRelPath('./tts_pack/assets/book.pdf'), 'assets/book.pdf');
  assert.equal(normalizeMediaRelPath('assets\\book.pdf'), 'assets/book.pdf');

  assert.equal(normalizeMediaRelPath(''), null);
  assert.equal(normalizeMediaRelPath('../etc/passwd'), null);
  assert.equal(normalizeMediaRelPath('cards/../secrets.txt'), null);
  assert.equal(normalizeMediaRelPath('cards/0008.jpg\0.png'), null);
  assert.equal(normalizeMediaRelPath('meta/stories.json'), null);
  assert.equal(normalizeMediaRelPath('manifest.json'), null);
});

test('resolveMediaAssetUrl & isMediaAvailable handle Web, Tauri external pack, Tauri bundled, and lightweight missing states', () => {
  // Web mode resolves to subpath-safe ./tts_pack/... (works on both root / and /VantageHelper/)
  assert.equal(
    resolveMediaAssetUrl('cards/0008.jpg', { isTauri: false }),
    './tts_pack/cards/0008.jpg',
  );
  assert.equal(isMediaAvailable({ isTauri: false }), true);

  // Tauri lightweight mode (no external pack, no bundled fallback) -> empty URL for graceful fallback UI
  assert.equal(
    resolveMediaAssetUrl('cards/0008.jpg', {
      isTauri: true,
      packStatus: { ready: false, bundledAvailable: false },
    }),
    '',
  );
  assert.equal(
    isMediaAvailable({ isTauri: true, packStatus: { ready: false, bundledAvailable: false } }),
    false,
  );

  // Tauri external pack ready -> custom protocol via platform convertFileSrc
  const fakeConvert = (rel, proto) => `http://${proto}.localhost/${encodeURIComponent(rel)}`;
  assert.equal(
    resolveMediaAssetUrl('/tts_pack/cards/0008.jpg', {
      isTauri: true,
      packStatus: { ready: true, bundledAvailable: false },
      convertFileSrc: fakeConvert,
    }),
    `http://${MEDIA_PACK_PROTOCOL}.localhost/cards%2F0008.jpg`,
  );
  assert.equal(
    isMediaAvailable({ isTauri: true, packStatus: { ready: true, bundledAvailable: false } }),
    true,
  );

  // Tauri local offline full/lite bundle fallback
  assert.equal(
    resolveMediaAssetUrl('thumbs/0008.jpg', {
      isTauri: true,
      packStatus: { ready: false, bundledAvailable: true },
    }),
    './tts_pack/thumbs/0008.jpg',
  );

  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(416 * 1024 * 1024), '416.0 MB');
});

test('pack-assets builds deterministic manifest, packs valid ZIP, ignores non-PDF assets, and detects tampering', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vantage-pack-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const srcDir = path.join(tmpDir, 'tts_pack');
  fs.mkdirSync(path.join(srcDir, 'cards'), { recursive: true });
  fs.mkdirSync(path.join(srcDir, 'thumbs'), { recursive: true });
  fs.mkdirSync(path.join(srcDir, 'assets'), { recursive: true });

  fs.writeFileSync(path.join(srcDir, 'cards', '0008.jpg'), Buffer.from('FAKE_JPEG_CARD_0008'));
  fs.writeFileSync(path.join(srcDir, 'thumbs', '0008.jpg'), Buffer.from('FAKE_THUMB_0008'));
  fs.writeFileSync(path.join(srcDir, 'assets', 'book_move__TEST.pdf'), Buffer.from('%PDF-1.4\nFAKE_PDF\n'));
  // Unused non-PDF raw sprite image in assets/ must be excluded from resource pack
  fs.writeFileSync(path.join(srcDir, 'assets', 'unused_sprite_sheet.png'), Buffer.from('UNUSED_SPRITE'));

  const files = collectPackFiles(srcDir);
  assert.deepEqual(
    files.map((f) => f.rel),
    ['assets/book_move__TEST.pdf', 'cards/0008.jpg', 'thumbs/0008.jpg'],
  );

  const { manifest } = await buildMediaPackManifest(files, { packVersion: '1' });
  assert.equal(manifest.schemaVersion, MEDIA_PACK_SCHEMA_VERSION);
  assert.equal(manifest.packId, MEDIA_PACK_ID);
  assert.deepEqual(manifest.counts, { cards: 1, thumbs: 1, pdfs: 1, totalFiles: 3 });
  assert.equal(validateMediaManifest(manifest).valid, true);

  // Verify rootSha256 matches canonical digest input
  const recomputedRoot = crypto
    .createHash('sha256')
    .update(buildManifestRootDigestInput(manifest.files), 'utf8')
    .digest('hex');
  assert.equal(manifest.rootSha256, recomputedRoot);

  // Create ZIP and verify full integrity
  const outZip = path.join(tmpDir, 'out', 'vantage-assets-v1.zip');
  const packed = await createMediaPackZip({
    srcDir,
    outZipPath: outZip,
    packVersion: '1',
    writeCompanionFiles: true,
  });
  assert.ok(fs.existsSync(packed.zipPath));
  assert.ok(fs.existsSync(packed.manifestPath));
  assert.ok(fs.existsSync(packed.sha256Path));

  const verified = await verifyMediaPackZip(outZip);
  assert.equal(verified.ok, true);
  assert.equal(verified.counts.totalFiles, 3);
  assert.equal(verified.rootSha256, manifest.rootSha256);

  // Tamper one byte inside card payload in ZIP -> verifier must reject with CRC/SHA mismatch
  const tamperedZip = path.join(tmpDir, 'out', 'tampered.zip');
  const rawBuf = Buffer.from(fs.readFileSync(outZip));
  const idx = rawBuf.indexOf(Buffer.from('FAKE_JPEG_CARD_0008'));
  assert.ok(idx > 0);
  rawBuf[idx] = rawBuf[idx] ^ 0xff;
  fs.writeFileSync(tamperedZip, rawBuf);
  await assert.rejects(() => verifyMediaPackZip(tamperedZip), /CRC-32|SHA-256/);

  // Tamper manifest counts -> validator must reject
  const badManifest = { ...manifest, counts: { ...manifest.counts, cards: 99 } };
  assert.equal(validateMediaManifest(badManifest).valid, false);

  // Legacy packId ('wanjing-media-pack') remains backwards-compatible for already-distributed packs
  const legacyManifest = { ...manifest, packId: 'wanjing-media-pack' };
  assert.equal(validateMediaManifest(legacyManifest).valid, true);
});

test('VantageHelper branding, Tauri config, Cargo lib, Web manifest, and F1 icon assets are consistent', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const tauriConf = JSON.parse(fs.readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const webManifest = JSON.parse(fs.readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'));
  const cargoToml = fs.readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8');
  const mainRs = fs.readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  const workflow = fs.readFileSync(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8');

  assert.equal(pkg.name, 'vantage-helper');
  assert.equal(tauriConf.productName, 'VantageHelper');
  assert.equal(tauriConf.identifier, 'com.vantage.helper');
  assert.match(cargoToml, /name = "vantage-helper"/);
  assert.match(cargoToml, /name = "vantage_helper_lib"/);
  assert.match(mainRs, /vantage_helper_lib::run\(\)/);
  assert.match(workflow, /VantageHelper-arm64\.apk/);
  assert.match(workflow, /libvantage_helper_lib\.so/);
  assert.match(workflow, /--ks-key-alias wanjing-release/);
  assert.match(workflow, /bun run tauri icon src-tauri\/icons\/icon\.png/);

  assert.equal(webManifest.background_color, '#F3EDDE');
  assert.equal(webManifest.theme_color, '#F3EDDE');
  assert.ok(Array.isArray(webManifest.icons) && webManifest.icons.length >= 2);

  for (const rel of [
    '../src-tauri/icons/icon.png',
    '../src-tauri/icons/icon.ico',
    '../src-tauri/icons/icon.icns',
    '../src-tauri/icons/128x128.png',
    '../src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png',
    '../public/favicon.ico',
    '../public/apple-touch-icon.png',
    '../public/icons/icon-192.png',
    '../public/icons/icon-512.png',
  ]) {
    assert.ok(fs.existsSync(new URL(rel, import.meta.url)), `missing icon asset: ${rel}`);
  }
});

test('game.openPdf degrades gracefully and opens MediaPackModal when native pack is missing', async (t) => {
  const opened = [];
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    document: { documentElement: { dataset: {} } },
    window: {
      location: { search: '?mediaPack=missing' },
      confirm: () => true,
      open: (url) => opened.push(url),
    },
    fetch: async () => ({ ok: true, json: async () => rawAppData }),
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]));
  }

  setActivePinia(createPinia());
  const game = useGameStore();
  const mediaPack = useMediaPackStore();
  await game.init();

  assert.equal(mediaPack.available, false);
  assert.equal(mediaPack.requiresPack, true);
  assert.equal(mediaPack.modalVisible, true);
  assert.equal(mediaPack.resolveAsset('cards/0008.jpg'), '');
  assert.equal(mediaPack.modalOpen, false);

  // Strong gate: closeModal must not dismiss while pack is missing
  mediaPack.closeModal();
  assert.equal(mediaPack.modalVisible, true);

  game.openPdf('world', 1);
  assert.equal(opened.length, 0);
  assert.equal(mediaPack.modalOpen, true);
  assert.match(game.toastMessage, /离线资源包/);
});

test('Web mode detects missing /tts_pack/ on startup and enforces mandatory import gate', async (t) => {
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    document: { documentElement: { dataset: {} } },
    window: {
      location: { search: '' },
      confirm: () => true,
      open: () => {},
    },
    fetch: async (url) => {
      if (String(url).includes('/tts_pack/')) {
        return { ok: false, status: 404, headers: { get: () => 'text/plain' } };
      }
      return { ok: true, status: 200, json: async () => rawAppData };
    },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]));
  }

  setActivePinia(createPinia());
  const game = useGameStore();
  const mediaPack = useMediaPackStore();
  await game.init();

  assert.equal(mediaPack.status.state, 'missing');
  assert.equal(mediaPack.available, false);
  assert.equal(mediaPack.requiresPack, true);
  assert.equal(mediaPack.modalVisible, true);
  assert.equal(mediaPack.resolveAsset('cards/0008.jpg'), '');
  mediaPack.closeModal();
  assert.equal(mediaPack.modalVisible, true);
});

test('Web mode allows normal play without gate when server hosts /tts_pack/', async (t) => {
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    document: { documentElement: { dataset: {} } },
    window: {
      location: { search: '' },
      confirm: () => true,
      open: () => {},
    },
    fetch: async (url) => {
      if (String(url).includes('/tts_pack/')) {
        return { ok: true, status: 200, headers: { get: () => 'image/jpeg' } };
      }
      return { ok: true, status: 200, json: async () => rawAppData };
    },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]));
  }

  setActivePinia(createPinia());
  const game = useGameStore();
  const mediaPack = useMediaPackStore();
  await game.init();

  assert.equal(mediaPack.status.state, 'web');
  assert.equal(mediaPack.available, true);
  assert.equal(mediaPack.requiresPack, false);
  assert.equal(mediaPack.modalVisible, false);
  assert.equal(mediaPack.resolveAsset('cards/0008.jpg'), './tts_pack/cards/0008.jpg');
  assert.equal(assetUrl('cards/0008.jpg'), './tts_pack/cards/0008.jpg');
});

test('Android Tauri convertFileSrc uses http://vantage-pack.localhost/ both with and without __TAURI_INTERNALS__.convertFileSrc', (t) => {
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (origWin) Object.defineProperty(globalThis, 'window', origWin);
    else delete globalThis.window;
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36' },
    configurable: true,
  });

  // 1. Standard Android Tauri v2 convertFileSrc bridge
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { protocol: 'http:', search: '' },
      __TAURI_INTERNALS__: {
        convertFileSrc: (rel, proto) => `http://${proto}.localhost/${encodeURIComponent(rel)}`,
      },
    },
    configurable: true,
  });
  assert.equal(
    tauriConvertFileSrc('cards/0364.jpg'),
    'http://vantage-pack.localhost/cards%2F0364.jpg',
  );

  // 2. Fallback when __TAURI_INTERNALS__.convertFileSrc is unavailable on Android
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { protocol: 'http:', search: '' },
      __TAURI_INTERNALS__: {},
    },
    configurable: true,
  });
  assert.equal(
    tauriConvertFileSrc('cards/0364.jpg'),
    'http://vantage-pack.localhost/cards%2F0364.jpg',
  );
});

test('useCardImage handles Android Tauri async readiness, protocol error IPC recovery, and card<->thumb fallback', async (t) => {
  clearTauriMediaDataUrlCache();
  let resolveStatusPromise;
  const statusPromise = new Promise((resolve) => {
    resolveStatusPromise = resolve;
  });
  const ipcCalls = [];

  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36' },
    document: { documentElement: { dataset: {} } },
    window: {
      location: { protocol: 'http:', search: '' },
      confirm: () => true,
      open: () => {},
      __TAURI_INTERNALS__: {
        convertFileSrc: (rel, proto) => `http://${proto}.localhost/${encodeURIComponent(rel)}`,
        invoke: async (cmd, args) => {
          ipcCalls.push({ cmd, args });
          if (cmd === 'media_pack_status') return statusPromise;
          if (cmd === 'read_media_pack_asset_data_url') {
            if (args?.relPath === 'cards/0364.jpg') return 'data:image/jpeg;base64,Q0FSRDM2NA==';
            if (args?.relPath === 'thumbs/0364.jpg') return 'data:image/jpeg;base64,VEhVTUIzNjQ=';
            if (args?.relPath === 'cards/0999.jpg') throw new Error('missing card');
            if (args?.relPath === 'thumbs/0999.jpg') return 'data:image/jpeg;base64,VEhVTUI5OTk=';
          }
          throw new Error(`unexpected invoke: ${cmd}`);
        },
      },
    },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      clearTauriMediaDataUrlCache();
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }

  setActivePinia(createPinia());
  const mediaPack = useMediaPackStore();
  const loc = ref({ id: 364, image: 'cards/0364.jpg', thumb: 'thumbs/0364.jpg' });

  // Mount card viewer BEFORE mediaPack.refresh() settles (checking state)
  const card = useCardImage(loc, { preferThumb: false, mediaPack });
  const drawer = useCardImage(loc, { preferThumb: true, mediaPack });

  assert.equal(mediaPack.isChecking, true);
  assert.equal(card.imgLoading.value, true);
  assert.equal(card.imgError.value, false);
  assert.equal(card.missingPack.value, false);
  assert.equal(drawer.imgLoading.value, true);
  assert.equal(drawer.imgError.value, false);

  // Even if onImgError fires during checking, it must NOT lock imgError = true
  await card.onImgError();
  assert.equal(card.imgError.value, false);
  assert.equal(card.imgLoading.value, true);

  // Now kick off refresh and resolve native pack status -> ready
  const refreshTask = mediaPack.refresh();
  resolveStatusPromise({
    ready: true,
    state: 'ready',
    packVersion: '1',
    schemaVersion: 1,
    cards: 785,
    thumbs: 785,
    pdfs: 9,
    totalFiles: 1579,
    totalBytes: 416 * 1024 * 1024,
    installDir: '/data/user/0/com.vantage.helper/files/media-pack',
    platform: 'android',
    error: null,
  });
  await refreshTask;
  await nextTick();

  assert.equal(mediaPack.available, true);
  assert.equal(card.imgLoading.value, false);
  assert.equal(card.imgError.value, false);
  assert.equal(card.imgSrc.value, 'http://vantage-pack.localhost/cards%2F0364.jpg');
  assert.equal(drawer.imgSrc.value, 'http://vantage-pack.localhost/thumbs%2F0364.jpg');

  // Simulate Android WebView failing http://vantage-pack.localhost/cards%2F0364.jpg ->
  // must recover FULL-RES card via Tauri IPC data URL without falling into "原图暂不可用"
  await card.onImgError();
  assert.equal(card.imgError.value, false);
  assert.equal(card.stage.value, 'primary-ipc');
  assert.equal(card.imgSrc.value, 'data:image/jpeg;base64,Q0FSRDM2NA==');

  // Simulate drawer thumbnail protocol failure -> recovers thumb via Tauri IPC data URL
  await drawer.onImgError();
  assert.equal(drawer.imgError.value, false);
  assert.equal(drawer.stage.value, 'primary-ipc');
  assert.equal(drawer.imgSrc.value, 'data:image/jpeg;base64,VEhVTUIzNjQ=');

  // Switch to location #999 where primary card fails in both protocol AND IPC ->
  // must gracefully fall back to secondary thumb (protocol, then IPC)
  loc.value = { id: 999, image: 'cards/0999.jpg', thumb: 'thumbs/0999.jpg' };
  await nextTick();
  assert.equal(card.imgError.value, false);
  assert.equal(card.imgSrc.value, 'http://vantage-pack.localhost/cards%2F0999.jpg');

  await card.onImgError(); // primary IPC fails -> switches to secondary thumb protocol URL
  assert.equal(card.imgError.value, false);
  assert.equal(card.stage.value, 'secondary');
  assert.equal(card.imgSrc.value, 'http://vantage-pack.localhost/thumbs%2F0999.jpg');

  await card.onImgError(); // secondary thumb protocol fails -> recovers via thumb IPC data URL
  assert.equal(card.imgError.value, false);
  assert.equal(card.stage.value, 'secondary-ipc');
  assert.equal(card.imgSrc.value, 'data:image/jpeg;base64,VEhVTUI5OTk=');

  // Verify MobilePlayBook, MobileBrowseMap, LocationCardViewer all use unified useCardImage,
  // and Rust backend exposes read_media_pack_asset_data_url + Cross-Origin-Resource-Policy
  for (const rel of [
    '../src/components/mobile/MobilePlayBook.vue',
    '../src/components/mobile/MobileBrowseMap.vue',
    '../src/components/LocationCardViewer.vue',
  ]) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(src, /useCardImage/, `${rel} must use unified useCardImage composable`);
  }
  const libRs = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(libRs, /read_media_pack_asset_data_url/);
  assert.match(libRs, /Cross-Origin-Resource-Policy/);
});

test('useCardImage does not lock imgError while web-idb blob URL is loading asynchronously', async () => {
  const versionTick = ref(0);
  let loaded = false;
  const fakeMediaPack = {
    native: false,
    available: true,
    requiresPack: false,
    isChecking: false,
    status: { ready: true, state: 'ready', source: 'web-idb' },
    get versionTick() {
      return versionTick.value;
    },
    resolveAsset(rel) {
      void versionTick.value;
      if (loaded && rel === 'cards/0364.jpg') return 'blob:https://example.test/card-364';
      return '';
    },
    isAssetPending(rel) {
      void versionTick.value;
      return !loaded && rel === 'cards/0364.jpg';
    },
  };

  const loc = ref({ id: 364, image: 'cards/0364.jpg', thumb: 'thumbs/0364.jpg' });
  const card = useCardImage(loc, { preferThumb: false, mediaPack: fakeMediaPack });

  assert.equal(card.imgSrc.value, '');
  assert.equal(card.imgLoading.value, true);
  assert.equal(card.imgError.value, false);

  // IndexedDB finishes loading and bumps versionTick
  loaded = true;
  versionTick.value++;
  await nextTick();

  assert.equal(card.imgLoading.value, false);
  assert.equal(card.imgError.value, false);
  assert.equal(card.imgSrc.value, 'blob:https://example.test/card-364');
});
