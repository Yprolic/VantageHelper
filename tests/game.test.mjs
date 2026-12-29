import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { computed } from 'vue';
import { useGameStore } from '../src/stores/game.js';
import { MemoryStorage } from '../src/core/sessionStore.js';

const raw = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
async function setup(t) {
  const opened = [];
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MapStorage(),
    document: { documentElement: { dataset: {} } },
    window: { confirm: () => true, open: (url) => opened.push(url) },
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
  return { game, opened };
}

class MapStorage extends MemoryStorage {
  removeItem(key) {
    this._map.delete(key);
  }
}

function land(game) {
  game.openOpeningGuide(2);
  game.chooseOpeningDie(0, 0);
  game.chooseOpeningDie(1, 0);
  const expected = game.openingState.result;
  game.confirmOpeningLanding();
  assert.ok(expected && game.currentLocId === expected);
}

test('opening, direct preview, arrival card, collapse and undo follow the active player', async (t) => {
  const { game } = await setup(t);
  assert.equal(game.cardMode, 'hidden');
  land(game);
  const start = game.currentLocId;
  assert.equal(game.cardMode, 'large');
  game.cardExpandedId = null;
  assert.equal(game.cardMode, 'small');
  game.cardCollapsed = true;
  assert.equal(game.cardMode, 'compact');
  const exit = Object.values(game.currentSafeLocation.exits).find(
    (e) => e.availability === 'direct_adjacent',
  );
  game.chooseExitDirection(exit.dir);
  assert.ok(game.currentLocId === start && game.departureState.pending);
  game.confirmDirectDeparture();
  assert.ok(game.currentLocId === exit.destination);
  assert.equal(game.cardMode, 'large');
  game.undoLastEvent();
  assert.ok(game.currentLocId === start && !game.isKnown(exit.destination));
  assert.equal(game.cardMode, 'small');
  game.undoLastEvent();
  assert.equal(game.cardMode, 'hidden');
});

test('memo updates a cached timeline and survives reload', async (t) => {
  const { game } = await setup(t);
  const notes = computed(() => game.activeSession.timeline.filter((e) => e.type === 'note'));
  assert.equal(notes.value.length, 0);
  game.addMemo('  ');
  game.addMemo('  测试  ');
  assert.deepEqual(
    notes.value.map((e) => e.text),
    ['测试'],
  );
  setActivePinia(createPinia());
  const next = useGameStore();
  await next.init();
  assert.equal(next.activeSession.timeline.at(-1).text, '测试');
});

test('PDF uses the confirmed asset and defaults to page one', async (t) => {
  const { game, opened } = await setup(t);
  const { code, pdf } = raw.meta.pdfs[0];
  game.openPdf(code);
  const actual = Object.values(raw.books[code].entries).find((e) => e.page_source === 'ocr_exact' && e.page > 3);
  game.openPdf(actual.book, actual.page);
  game.openPdf(code, null);
  window.confirm = () => false;
  game.openPdf(code);
  assert.deepEqual(
    opened,
    [1, actual.page, 1].map((n) => '/tts_pack/' + pdf + '#page=' + n),
  );
});

test('quick markers update the graph and can be removed', async (t) => {
  const { game } = await setup(t);
  land(game);
  const id = game.currentLocId;
  game.addQuickMarker(id, '测试');
  assert.ok(game.nodeById.get(id).tags.includes('测试'));
  game.removeQuickMarker(id, '测试');
  assert.ok(!game.nodeById.get(id).tags.includes('测试'));
});
