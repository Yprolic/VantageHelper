import test from 'node:test';
import assert from 'node:assert/strict';
import { DataStore } from '../src/core/dataStore.js';
import { Departure } from '../src/core/departure.js';
import { SessionStore, MemoryStorage } from '../src/core/sessionStore.js';
import { buildAtlasView, searchNodes } from '../src/core/atlasGraph.js';
import { DisclosureController } from '../src/core/disclosure.js';

function fixture() {
  const edge = (destination) => ({ availability: 'direct_adjacent', destination, cost: 1 });
  const star = { availability: 'storybook' };
  const card = (id, x, directions = {}) => ({ id, group: 'location', atlas: { x, y: 2, z: 0 }, directions });
  const db = new DataStore({
    cards: {
      8100: card(8100, 0, { east: edge(8101), north: star, south: star, west: edge(8102) }),
      8101: card(8101, 1),
      8102: card(8102, 23, { north: star, south: edge(8101), west: edge(8103) }),
      8103: card(8103, 22),
    },
    books: {
      depart: {
        lookup: { 8100: ['N', 'S'] },
        entries: Object.fromEntries(
          ['N', 'S'].map((d, i) => [
            d,
            { uid: d, direction: d, book: 'depart', entry: 8100, cost: i + 1, text: 'sealed-' + d },
          ]),
        ),
      },
    },
  });
  const store = new SessionStore(new MemoryStorage());
  const s = store.createSession({ players: [{ startLocation: 8102 }] });
  store.movePlayerTo(8100, { reason: 'manual_set' });
  const graph = buildAtlasView(db, s, store.state.globalAtlas);
  const find = (id) => graph.nodes.find((n) => n.id === id);
  return { store, db, graph, find, departure: new Departure(store, db) };
}

test('canvas direct frontier uses the active printed edge even with a second origin', () => {
  const { store, graph, find, departure } = fixture();
  const fog = find(8101);
  assert.equal(fog.origin, 8100);
  assert.equal(fog.dir, 'E');
  const before = store.exportJson();
  const direction = departure.directionFor({ ...fog, origin: 8102, dir: 'S' });
  assert.equal(direction, 'east');
  assert.equal(departure.preview(direction).destination, 8101);
  assert.equal(searchNodes(graph, '8101').length, 0);
  assert.equal(store.exportJson(), before);
  const ev = departure.confirm();
  assert.equal(ev.cost, 1);
  assert.equal(ev.toLocId, 8101);
  assert.equal(departure.confirm(), null);
  store.undoEvent(ev.id);
  assert.deepEqual(store.getActiveSession().visitedLocations, [8102, 8100]);
});

test('two nearby stars open independent sealed entries; a foreign or mismatched star cannot open either', () => {
  const { store, db, find, departure } = fixture();
  const reader = new DisclosureController(db);
  for (const dir of ['N', 'S']) {
    const stub = find('star:8100:' + dir);
    const direction = departure.directionFor(stub);
    const exit = db.getLocationSafeSummary(8100).exits[direction];
    const state = reader.open({
      book: 'depart',
      entry: 8100,
      preferredDirection: exit.short,
      source: 'depart_star',
    });
    assert.equal(state.stage, 'L1_BRANCH');
    assert.deepEqual(
      state.candidates.map((c) => c.direction),
      [dir],
    );
    const sealed = reader.selectBranch(state.candidates[0].uid);
    assert.equal(sealed.stage, 'L2_COST');
    assert.equal(sealed.revealedEntry, null);
    assert.equal(reader.revealResult().revealedEntry.text, 'sealed-' + dir);
    reader.cancelOrUndo();
  }
  assert.equal(departure.directionFor(find('star:8102:N')), null);
  assert.equal(departure.directionFor({ ...find('star:8100:N'), dir: 'S' }), null);
  assert.equal(store.getActiveSession().timeline.length, 1);
});

test('remote frontier and the current node cannot move; visited direct exits can preview', () => {
  const { store, graph, find, departure } = fixture();
  const before = store.exportJson();
  assert.equal(departure.directionFor(find(8103)), null);
  assert.equal(departure.directionFor(find(8102)), 'west');
  assert.equal(departure.directionFor(find(8100)), null);
  assert.equal(departure.confirm(), null);
  assert.equal(searchNodes(graph, '8103').length, 0);
  assert.equal(store.exportJson(), before);
});

test('an incoming one-way edge never becomes a return exit or a reverse trail', () => {
  const { db, store, departure } = fixture();
  store.movePlayerTo(8101, { reason: 'direct_move', dir: 'E' });
  let graph = buildAtlasView(db, store.getActiveSession(), store.state.globalAtlas);
  assert.equal(departure.directionFor(graph.nodes.find((n) => n.id === 8100)), null);
  store.movePlayerTo(8100, { reason: 'manual_set' });
  graph = buildAtlasView(db, store.getActiveSession(), store.state.globalAtlas);
  assert.deepEqual(graph.sessionTrail.map((e) => [e.from, e.to]), [[8100, 8101]]);
});
