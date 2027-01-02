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

test('PDF opens directly with exact page without confirmation dialog', async (t) => {
  const { game, opened } = await setup(t);
  let confirmCalls = 0;
  window.confirm = () => {
    confirmCalls++;
    return false;
  };
  const { code, pdf } = raw.meta.pdfs[0];
  game.openPdf(code);
  const actual = Object.values(raw.books[code].entries).find((e) => e.page_source === 'ocr_exact' && e.page > 3);
  game.openPdf(actual.book, actual.page);
  game.openPdf(code, null);
  assert.equal(confirmCalls, 0);
  assert.deepEqual(
    opened,
    [1, actual.page, 1].map((n) => './tts_pack/' + pdf + '#page=' + n),
  );
});

test('manualLookup opens freely without confirms and never leaks unvisited locations onto map', async (t) => {
  const { game } = await setup(t);
  let confirmCalls = 0;
  window.confirm = () => {
    confirmCalls++;
    return false;
  };
  land(game);
  const start = game.currentLocId;
  // Manual lookup of an unvisited location works without blocking or marking it visited on map
  const unvisited = start === 13 ? 27 : 13;
  assert.equal(game.isKnown(unvisited), false);
  game.manualLookup('move', unvisited);
  assert.equal(confirmCalls, 0);
  assert.equal(game.isKnown(unvisited), false);
  // Single no-cost secret entry (231) proceeds directly to L3 without confirm
  game.manualLookup('secrets', 231);
  assert.equal(confirmCalls, 0);
  assert.equal(game.readerState.stage, 'L3_RESULT');
  assert.equal(game.readerState.revealedEntry.entry, 231);
});

test('M1: only purple Look storybook reveals visited location region on map', async (t) => {
  const { game } = await setup(t);
  land(game);
  const start = game.currentLocId;
  assert.equal(game.currentSafeLocation.region, null);
  // Non-look skill book does not unlock region
  const moveEntries = game.db.lookupBookEntries('move', start);
  if (moveEntries.length) {
    game.manualLookup('move', start, true);
    if (game.readerState.stage === 'L1_BRANCH') game.selectBranch(game.readerState.candidates[0].uid);
    if (game.readerState.stage === 'L2_COST') game.revealStoryResult();
    assert.equal(game.currentSafeLocation.region, null);
  }
  // Purple Look book unlocks region and undo rolls it back
  game.manualLookup('look', start, true);
  if (game.readerState.stage === 'L1_BRANCH') game.selectBranch(game.readerState.candidates[0].uid);
  if (game.readerState.stage === 'L2_COST') game.revealStoryResult();
  assert.equal(game.currentSafeLocation.region, game.db.getLocation(start).region);
  game.undoLastEvent();
  assert.equal(game.currentSafeLocation.region, null);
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

test('clicking the current map node opens LocationCardViewer directly; direct move buttons work in active session and are guarded when archived', async (t) => {
  const { game } = await setup(t);
  land(game);
  const start = game.currentLocId;
  game.cardExpandedId = null;
  assert.equal(game.cardMode, 'small');

  // Task 3: picking the current node directly opens LocationCardViewer
  const startNode = game.nodeById.get(start);
  game.handleCanvasNodePick(startNode);
  assert.equal(game.cardExpandedId, start);
  assert.equal(game.cardMode, 'large');

  // Task 4 (active session): choose direct exit -> reselect -> cancel -> confirm all work cleanly
  const exit = Object.values(game.currentSafeLocation.exits).find((e) => e.availability === 'direct_adjacent');
  assert.ok(exit);
  game.chooseExitDirection(exit.dir);
  assert.equal(game.departureState.pending?.destination, exit.destination);

  // Reselect direction -> returns to 4-way departure panel
  game.openDeparturePanel();
  assert.equal(game.departureState.panel, true);
  assert.equal(game.departureState.pending, null);

  // Choose again then Cancel -> returns to IDLE cleanly
  game.chooseExitDirection(exit.dir);
  assert.equal(game.departureState.pending?.destination, exit.destination);
  game.resetReader();
  assert.equal(game.departureState.panel, false);
  assert.equal(game.departureState.pending, null);
  assert.equal(game.currentLocId, start);

  // Choose again then Confirm -> moves player cleanly
  game.chooseExitDirection(exit.dir);
  const ev = game.confirmDirectDeparture();
  assert.ok(ev);
  assert.equal(game.currentLocId, exit.destination);
  assert.equal(game.departureState.pending, null);

  // Task 4 (archived session): archiving clears pending moves and blocks new move/departure writes with clear toast
  const nextExit = Object.values(game.currentSafeLocation.exits).find((e) => e.availability === 'direct_adjacent');
  assert.ok(nextExit);
  game.chooseExitDirection(nextExit.dir);
  assert.ok(game.departureState.pending);
  const archivedLoc = game.currentLocId;

  game.finishCurrentSession({ endingType: 'mission_victory' });
  assert.equal(game.isArchived, true);
  assert.equal(game.departureState.pending, null);
  assert.equal(game.departureState.panel, false);

  // Attempting departure panel, exit direction, fog node click, manual move, or confirm must NOT freeze or mutate
  game.openDeparturePanel();
  assert.equal(game.departureState.panel, false);
  assert.match(game.toastMessage, /已归档/);

  game.toastMessage = '';
  game.chooseExitDirection(nextExit.dir);
  assert.equal(game.departureState.pending, null);
  assert.match(game.toastMessage, /已归档/);

  game.toastMessage = '';
  const fogNode = game.graph.nodes.find((n) => n.id === nextExit.destination && n.status === 'adjacent_fog');
  if (fogNode) {
    game.handleCanvasNodePick(fogNode);
    assert.equal(game.departureState.pending, null);
    assert.match(game.toastMessage, /已归档/);
  }

  game.toastMessage = '';
  assert.equal(game.moveToLocation(start, { reason: 'manual_set' }), null);
  assert.equal(game.currentLocId, archivedLoc);
  assert.match(game.toastMessage, /已归档/);

  game.toastMessage = '';
  assert.equal(game.confirmDirectDeparture(), null);
  assert.equal(game.currentLocId, archivedLoc);
  assert.match(game.toastMessage, /已归档/);

  // Task 2: verify zero "大区" labels remain in Vue templates
  const files = ['../src/App.vue', '../src/components/StoryReader.vue', '../src/components/AtlasCanvas.vue'];
  for (const rel of files) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(!src.includes('大区'), `unexpected 大区 remained in ${rel}`);
  }
});


test('map opens session-visited non-exits for read-only card view and revisits direct exits via sealed one-die preview', async (t) => {
  const { game } = await setup(t);
  game.createNewSession({ players: [{ startLocation: 392 }] });
  const store = game.sessionStore;
  store.movePlayerTo(391, { reason: 'direct_move', dir: 'S' });
  store.movePlayerTo(705, { reason: 'direct_move', dir: 'E' });
  const before = store.exportJson();
  const pick = (id) => game.handleCanvasNodePick(game.nodeById.get(id));
  // 392 was visited earlier in this session and is not a direct exit of 705 -> opens read-only card without moving
  pick(392);
  assert.equal(game.cardExpandedId, 392);
  assert.equal(game.cardMode, 'large');
  assert.equal(game.activeCardLocation.id, 392);
  assert.equal(game.activeCardContextLabel, '本局已访');
  assert.equal(game.departureState.pending, null);
  assert.equal(game.moveToLocation(392, { reason: 'manual_set' }), null);
  assert.equal(game.moveToLocation(392, { reason: 'direct_move' }), null);
  assert.ok(store.exportJson() === before);
  // Closing returns corner preview to current location 705
  game.cardExpandedId = null;
  assert.equal(game.cardMode, 'small');
  assert.equal(game.activeCardLocation.id, 705);
  // Direct exits (including visited 391 and unvisited 711) still preview 1-die move
  for (const id of [711, 391]) {
    pick(id);
    assert.equal(game.departureState.pending.destination, id);
    assert.equal(game.departureState.pending.cost, 1);
    assert.equal(game.cardExpandedId, null);
    game.resetReader();
    assert.ok(store.exportJson() === before);
  }
  pick(391);
  const move = game.confirmDirectDeparture();
  assert.equal(move.reason, 'direct_move');
  assert.equal(move.cost, 1);
  assert.equal(move.wasNewInSession, false);
  assert.equal(game.currentLocId, 391);
  game.undoLastEvent(move.id);
  assert.equal(game.currentLocId, 705);
  assert.ok(game.isKnown(391));
  // In an archived session, clicking any location visited in this session (391 or 705) opens its card cleanly read-only
  game.finishCurrentSession({});
  const archived = store.exportJson();
  pick(391);
  assert.equal(game.departureState.pending, null);
  assert.equal(game.cardExpandedId, 391);
  assert.equal(game.cardMode, 'large');
  assert.equal(game.activeCardLocation.id, 391);
  pick(705);
  assert.equal(game.cardMode, 'large');
  assert.equal(game.activeCardLocation.id, 705);
  assert.ok(store.exportJson() === archived);
});

test('revealed departure allows its own result, never a jump from a reopened log', async (t) => {
  const { game } = await setup(t);
  game.createNewSession({ players: [{ startLocation: 705 }] });
  game.handleCanvasNodePick(game.nodeById.get('star:705:N'));
  assert.equal(game.readerState.stage, 'L1_BRANCH');
  const uid = game.readerState.candidates[0].uid;
  game.selectBranch(uid);
  assert.equal(game.readerState.stage, 'L2_COST');
  assert.equal(game.moveToLocation(392, { uid }), null);
  game.revealStoryResult();
  const to = game.readerState.revealedEntry.refs.locations[0];
  const event = game.activeSession.timeline.at(-1);
  assert.equal(game.moveToLocation(392, { uid }), null);
  const move = game.moveToLocation(to, { uid });
  assert.equal(move.reason, 'depart_star');
  assert.equal(game.graph.sessionTrail.length, 1);
  game.undoLastEvent(move.id);
  game.reopenHistoryEntry(event);
  assert.equal(game.moveToLocation(to, { uid }), null);
  assert.equal(game.currentLocId, 705);
});

test('393 orange action stays playable and records once per deliberate reveal, including repeats', async (t) => {
  const { game } = await setup(t);
  game.createNewSession({ players: [{ startLocation: 393 }] });
  const session = game.activeSession;
  const orange = game.currentSafeLocation.actions.find((a) => a.book === 'engage');
  assert.equal(orange.action, '问候');
  const visited = [...session.visitedLocations];
  for (let i = 0; i < 2; i++) {
    game.openSkillAction(2);
    const state = game.readerState;
    assert.equal(state.stage, 'L2_COST');
    assert.equal(state.selectedUid, orange.event_uid);
    assert.equal(state.selectedMeta.cost, 2);
    assert.equal(state.revealedEntry, null);
    assert.equal(Boolean(state.ruleWarning), i > 0);
    assert.equal(session.timeline.length, i);
    game.revealStoryResult();
    game.revealStoryResult();
    assert.equal(game.readerState.stage, 'L3_RESULT');
    assert.equal(session.timeline.length, i + 1);
    assert.equal(session.timeline.at(-1).uid, orange.event_uid);
    assert.deepEqual(session.usedLocationActions[393], [orange.action_uid]);
  }
  assert.notEqual(session.timeline[0].id, session.timeline[1].id);
  assert.deepEqual(session.visitedLocations, visited);
  game.undoLastEvent();
  assert.deepEqual(session.usedLocationActions[393], [orange.action_uid]);
  game.undoLastEvent();
  assert.deepEqual(session.usedLocationActions[393], []);
  game.finishCurrentSession({});
  const before = game.sessionStore.exportJson();
  game.openSkillAction(2);
  game.revealStoryResult();
  assert.ok(game.sessionStore.exportJson() === before);
});

test('missing skill links use a matching sealed entry or return to manual lookup without writing', async (t) => {
  const { game } = await setup(t);
  game.createNewSession({ players: [{ startLocation: 392 }] });
  game.openSkillAction(2);
  assert.equal(game.readerState.stage, 'L2_COST');
  assert.equal(game.readerState.entryNum, 392);
  assert.equal(game.readerState.book, 'engage');
  assert.equal(game.readerState.revealedEntry, null);
  game.createNewSession({ players: [{ startLocation: 8 }] });
  const before = game.sessionStore.exportJson();
  game.chooseExitDirection('east');
  assert.ok(game.departureState.pending);
  game.openSkillAction(2);
  assert.equal(game.departureState.pending, null);
  assert.equal(game.readerState.stage, 'IDLE');
  assert.equal(game.selectedBook, 'engage');
  assert.equal(game.activeTab, 'book');
  game.openSkillAction(1);
  assert.equal(game.readerState.stage, 'IDLE');
  assert.equal(game.selectedBook, 'look');
  assert.ok(game.sessionStore.exportJson() === before);
  game.manualLookup('engage', 393);
  assert.equal(game.readerState.stage, 'L2_COST');
  assert.equal(game.isKnown(393), false);
});
