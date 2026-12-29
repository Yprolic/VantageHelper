import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { useGameStore } from '../src/stores/game.js';
import { MemoryStorage } from '../src/core/sessionStore.js';
import { LOCATION_STAMPS, getStampDef, matchesStampQuery, stampColor } from '../src/core/locationStamps.js';

const raw = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));

class MapStorage extends MemoryStorage {
  removeItem(key) {
    this._map.delete(key);
  }
}

async function setup(t) {
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MapStorage(),
    document: { documentElement: { dataset: {} } },
    window: { confirm: () => true, open: () => null },
    fetch: async () => ({ ok: true, json: async () => raw }),
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]));
  }
  setActivePinia(createPinia());
  const game = useGameStore();
  await game.init();
  assert.ok(game.ready);
  return { game, storage: mocks.localStorage };
}

test('Zelda-style vector stamps define 6 pure geometric presets, persist cross-session, toggle off, and index in search', async (t) => {
  assert.equal(LOCATION_STAMPS.length, 6);
  const ids = LOCATION_STAMPS.map((s) => s.id);
  assert.deepEqual(ids, ['triangle', 'square', 'circle', 'diamond', 'star', 'flag']);
  for (const s of LOCATION_STAMPS) {
    assert.ok(s.svgPath && s.svgPath.startsWith('M'));
    assert.ok(stampColor(s.id, 'warm') && stampColor(s.id, 'light') && stampColor(s.id, 'dark'));
    assert.equal(getStampDef(s.id).label, s.label);
  }
  assert.equal(matchesStampQuery('triangle', '三角'), true);
  assert.equal(matchesStampQuery('square', '方块'), true);
  assert.equal(matchesStampQuery('star', '星'), true);

  const { game } = await setup(t);
  game.createNewSession({ players: [{ startLocation: 392 }] });

  // Cannot stamp an unvisited location
  assert.equal(game.setLocationStamp(705, 'triangle'), null);
  assert.equal(game.getLocationStamp(705), null);

  // Stamp current visited location 392 with triangle
  assert.equal(game.setLocationStamp(392, 'triangle'), 'triangle');
  assert.equal(game.getLocationStamp(392), 'triangle');
  assert.equal(game.nodeById.get(392).stamp, 'triangle');
  assert.deepEqual(
    game.searchMap('三角').map((n) => n.id),
    [392],
  );

  // Switch to star, then toggle off by clicking star again
  assert.equal(game.setLocationStamp(392, 'star'), 'star');
  assert.equal(game.getLocationStamp(392), 'star');
  assert.deepEqual(
    game.searchMap('星').map((n) => n.id),
    [392],
  );

  // Survives reload & JSON backup round-trip and works in archived/browse modes
  const exported = game.sessionStore.exportJson();
  game.finishCurrentSession({ endingType: 'mission_victory' });
  assert.equal(game.isArchived, true);
  assert.equal(game.setLocationStamp(392, 'diamond'), 'diamond');
  assert.equal(game.getLocationStamp(392), 'diamond');

  game.setMode('browse');
  assert.equal(game.setLocationStamp(392, 'diamond'), null);
  assert.equal(game.getLocationStamp(392), null);

  // Re-import exported JSON restores star stamp
  game.sessionStore.importJson(exported);
  assert.equal(game.sessionStore.getLocationStamp(392), 'star');
});

test('Location card inspection permission matrix: session vs global (blocks past cards) vs archived vs browse', async (t) => {
  const { game } = await setup(t);

  // Session 1 visits 392 -> 391 -> 705, then archives
  game.createNewSession({ name: '局1', players: [{ startLocation: 392 }] });
  game.sessionStore.movePlayerTo(391, { reason: 'direct_move', dir: 'S' });
  game.sessionStore.movePlayerTo(705, { reason: 'direct_move', dir: 'E' });
  game.finishCurrentSession({ endingType: 'mission_victory' });
  const s1Id = game.activeSession.id;

  // Session 2 starts fresh at 649 (never visited 392/391/705 in Session 2)
  game.createNewSession({ name: '局2', players: [{ startLocation: 649 }] });
  assert.equal(game.currentLocId, 649);
  assert.equal(game.canInspectLocationCard(649), true);
  assert.equal(game.canInspectLocationCard(392), false);

  // Switch to `global` (跨局叠加): 392/391/705 appear as `past` nodes on graph,
  // but viewing their card artwork MUST be strictly forbidden!
  game.setMode('global');
  assert.equal(game.nodeById.get(392).past, true);
  assert.equal(game.canInspectLocationCard(392), false);
  assert.equal(game.canInspectLocationCard(649), true);

  game.handleCanvasNodePick(game.nodeById.get(392));
  assert.equal(game.cardExpandedId, null);
  assert.equal(game.cardMode, 'small');
  assert.equal(game.activeCardLocation.id, 649);
  assert.match(game.toastMessage, /跨局叠加仅显示过往路径/);

  // Even direct assignment to cardExpandedId cannot leak a `past` card in `global` mode
  game.cardExpandedId = 392;
  assert.equal(game.cardMode, 'small');
  assert.equal(game.activeCardLocation.id, 649);
  game.cardExpandedId = null;

  // Switch to `browse` (浏览模式): ALL historical locations are vivid (`past === false`),
  // zero fog/star stubs, clicking ANY historical node opens its card read-only!
  game.setMode('browse');
  assert.equal(game.isBrowseMode, true);
  assert.equal(game.graph.stats.fogCount, 0);
  assert.equal(game.graph.stats.stubCount, 0);
  assert.equal(game.nodeById.get(392).past, false);
  assert.equal(game.nodeById.get(649).past, false);
  assert.equal(game.cardMode, 'hidden'); // no floating corner mini-card in browse mode

  const beforeBrowse = game.sessionStore.exportJson();
  game.handleCanvasNodePick(game.nodeById.get(392));
  assert.equal(game.cardMode, 'large');
  assert.equal(game.activeCardLocation.id, 392);
  assert.equal(game.activeCardContextLabel, '历史图鉴');
  // Session mutations are strictly blocked in browse mode
  game.openDeparturePanel();
  assert.equal(game.departureState.panel, false);
  assert.match(game.toastMessage, /浏览模式/);
  assert.equal(game.moveToLocation(650, { reason: 'manual_set' }), null);
  assert.equal(game.sessionStore.exportJson(), beforeBrowse);

  // Unstarted fresh Session 3 can also immediately enter `browse` mode to admire all history!
  game.createNewSession({ name: '未开局', players: [{ startLocation: null }] });
  assert.equal(game.currentLocId, null);
  assert.equal(game.globalVisitedCount, 4);
  game.setMode('browse');
  assert.equal(game.graph.stats.visitedCount, 4);
  game.handleCanvasNodePick(game.nodeById.get(705));
  assert.equal(game.cardMode, 'large');
  assert.equal(game.activeCardLocation.id, 705);

  // Switch back to archived Session 1:
  // - in `session` mode: clicking ANY location visited in Session 1 (392, 391, 705) opens its card cleanly!
  // - in `global` mode: clicking 649 (visited only in Session 2) is STILL strictly blocked!
  game.switchSession(s1Id);
  assert.equal(game.isArchived, true);
  assert.equal(game.mode, 'session');
  for (const id of [392, 391, 705]) {
    game.handleCanvasNodePick(game.nodeById.get(id));
    assert.equal(game.cardMode, 'large');
    assert.equal(game.activeCardLocation.id, id);
  }
  game.setMode('global');
  game.toastMessage = '';
  game.handleCanvasNodePick(game.nodeById.get(649));
  assert.equal(game.cardExpandedId, null);
  assert.equal(game.cardMode, 'small');
  assert.match(game.toastMessage, /跨局叠加仅显示过往路径/);
});

test('Manual A-P region picker UI is removed from StoryReader while keeping zero 大区 labels', () => {
  const storyReader = readFileSync(new URL('../src/components/StoryReader.vue', import.meta.url), 'utf8');
  assert.ok(!storyReader.includes('REGION_LETTERS'), 'manual A-P grid should be removed');
  assert.ok(!storyReader.includes('syncRegion'), 'manual syncRegion button should be removed');
  assert.ok(!storyReader.includes('+ 记录区域'), 'manual region trigger should be removed');
  assert.ok(storyReader.includes('StampPicker'), 'StoryReader should expose StampPicker');

  for (const rel of [
    '../src/App.vue',
    '../src/components/StoryReader.vue',
    '../src/components/AtlasCanvas.vue',
    '../src/components/LocationCardViewer.vue',
    '../src/components/StampPicker.vue',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(!src.includes('大区'), `unexpected 大区 remained in ${rel}`);
  }
});
