import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { DataStore } from '../src/core/dataStore.js';
import { formatSaveFilename, validateAndSummarizeSaveJson } from '../src/core/saveBackup.js';
import { MemoryStorage, SessionStore } from '../src/core/sessionStore.js';
import { useGameStore } from '../src/stores/game.js';

const rawAppData = JSON.parse(fs.readFileSync(new URL('../public/data/app-data.json', import.meta.url), 'utf8'));
const db = new DataStore(rawAppData);

test('formatSaveFilename generates deterministic vantage-save-YYYYMMDD-HHMMSS.json', () => {
  const sample = new Date(2027, 0, 2, 19, 30, 5); // local 2027-01-02 19:30:05
  assert.equal(formatSaveFilename(sample), 'vantage-save-20270102-193005.json');
});

test('validateAndSummarizeSaveJson supports v1 & v2 saves and rejects corrupted payloads cleanly', () => {
  // Build a real v2 save with 2 sessions (1 archived, 1 active) and a geometric stamp
  const mem = new MemoryStorage();
  const ss = new SessionStore(mem);
  ss.createSession({ name: '归档局', players: [{ name: '玩家A', startLocation: 647 }] });
  ss.movePlayerTo(649, { reason: 'direct_move', dir: 'N' });
  ss.finishSession({ endingType: 'mission_victory', summary: '完成' });
  ss.createSession({ name: '当前局', players: [{ name: '玩家A', startLocation: 645 }] });
  ss.movePlayerTo(646, { reason: 'direct_move', dir: 'N' });
  ss.setLocationStamp(646, 'triangle');

  const v2Check = validateAndSummarizeSaveJson(ss.exportJson(), db);
  assert.equal(v2Check.valid, true);
  assert.equal(v2Check.summary.version, 2);
  assert.equal(v2Check.summary.sessionCount, 2);
  assert.equal(v2Check.summary.archivedCount, 1);
  assert.equal(v2Check.summary.activeCount, 1);
  assert.equal(v2Check.summary.globalVisitedCount, 4);
  assert.equal(v2Check.summary.stampCount, 1);

  // Legacy v1 save (no version field, UTF-8 BOM, no nodeStamps/timeline missing)
  const v1Raw =
    '\uFEFF' +
    JSON.stringify({
      activeSessionId: 'legacy_1',
      sessions: [
        {
          id: 'legacy_1',
          name: '旧版探索',
          players: [{ id: 'p1', name: 'Solo', currentLocation: 646 }],
          visitedLocations: [645, 646],
        },
      ],
      globalAtlas: {
        visitedLocations: { 645: { visitCount: 1 }, 646: { visitCount: 1 } },
      },
    });
  const v1Check = validateAndSummarizeSaveJson(v1Raw, db);
  assert.equal(v1Check.valid, true);
  assert.equal(v1Check.summary.version, 1);
  assert.equal(v1Check.summary.sessionCount, 1);
  assert.equal(v1Check.summary.globalVisitedCount, 2);

  // Reject malformed JSON, empty input, unknown locations, unsupported versions
  assert.equal(validateAndSummarizeSaveJson('', db).valid, false);
  assert.equal(validateAndSummarizeSaveJson('{bad json', db).valid, false);
  assert.equal(validateAndSummarizeSaveJson('{"sessions":[]}', db).valid, false);
  assert.equal(
    validateAndSummarizeSaveJson(
      JSON.stringify({
        version: 99,
        sessions: [{ id: 's1', players: [{ id: 'p1', currentLocation: 646 }], visitedLocations: [646] }],
      }),
      db,
    ).valid,
    false,
  );
  assert.equal(
    validateAndSummarizeSaveJson(
      JSON.stringify({
        version: 2,
        sessions: [{ id: 's1', players: [{ id: 'p1', currentLocation: 99999 }], visitedLocations: [99999] }],
      }),
      db,
    ).valid,
    false,
  );
});

test('game.applySaveImport applies pasted JSON atomically and preserves existing data on invalid input', async (t) => {
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    document: { documentElement: { dataset: {} }, querySelector: () => null },
    window: { confirm: () => true, open: () => null },
    fetch: async () => ({ ok: true, json: async () => rawAppData }),
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]));
  }

  setActivePinia(createPinia());
  const game = useGameStore();
  await game.init();

  // Record an initial location on this device
  game.createNewSession({ name: '本机原局', players: [{ startLocation: 645 }] });
  assert.equal(game.currentLocId, 645);
  const originalSessionCount = game.sessions.length;

  // Invalid pasted text must fail cleanly without touching live data
  const badRes = game.applySaveImport('{not valid');
  assert.equal(badRes.ok, false);
  assert.match(badRes.error, /JSON/);
  assert.equal(game.currentLocId, 645);
  assert.equal(game.sessions.length, originalSessionCount);

  // Valid pasted JSON from another device replaces sessions & globalAtlas immediately
  const otherMem = new MemoryStorage();
  const otherStore = new SessionStore(otherMem);
  otherStore.createSession({ name: '跨端迁移局', players: [{ startLocation: 647 }] });
  otherStore.movePlayerTo(649, { reason: 'direct_move', dir: 'N' });
  otherStore.setLocationStamp(649, 'star');

  const okRes = game.applySaveImport(otherStore.exportJson());
  assert.equal(okRes.ok, true);
  assert.equal(game.activeSession.name, '跨端迁移局');
  assert.equal(game.currentLocId, 649);
  assert.equal(game.globalVisitedCount, 2);
  assert.equal(game.getLocationStamp(649), 'star');
});

test('cross-platform save backup UI, Rust command, and README Android release docs are wired', () => {
  const libRs = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(libRs, /export_save_json_to_app_dir/);

  const mobileSession = fs.readFileSync(
    new URL('../src/components/mobile/MobileSessionTab.vue', import.meta.url),
    'utf8',
  );
  const desktopSession = fs.readFileSync(
    new URL('../src/components/SessionPanel.vue', import.meta.url),
    'utf8',
  );
  assert.match(mobileSession, /SaveBackupSection/);
  assert.match(desktopSession, /SaveBackupSection/);

  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /Android.*正式可用/);
  assert.match(readme, /VantageHelper-arm64\.apk/);
  assert.match(readme, /数据与存档管理/);
  assert.doesNotMatch(readme, /Android（安卓）客户端目前不可用/);
});
