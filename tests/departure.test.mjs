import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DataStore } from '../public/core/dataStore.js';
import { SessionStore, MemoryStorage } from '../public/core/sessionStore.js';
import { DisclosureController } from '../public/core/disclosure.js';
import { Departure } from '../public/core/departure.js';
import { CardState } from '../public/ui/locationCard.js';
import { costBar } from '../public/ui/art.js';
import { buildAtlasView, searchNodes } from '../public/core/atlasGraph.js';

const db = new DataStore(JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url))));
const source = Object.values(db.cards).find(
  (c) => c.atlas?.z === 0 && c.directions.east?.availability === 'direct_adjacent',
);
const dest = source.directions.east.destination;
function make() {
  const store = new SessionStore(new MemoryStorage());
  const s = store.createSession({ players: [{ startLocation: source.id }, { name: 'Other' }] });
  const departure = new Departure(store, db);
  const graph = () => buildAtlasView(db, s, store.state.globalAtlas);
  return { store, s, departure, graph };
}
test('every printed numeric exit previews a direct one-cost move; other exits never do', () => {
  const { store, departure } = make();
  let total = 0;
  for (const card of Object.values(db.cards).filter((c) => c.atlas)) {
    store.getActivePlayer().currentLocation = card.id;
    for (const [dir, raw] of Object.entries(card.directions)) {
      const pending = departure.preview(dir);
      if (raw.availability === 'direct_adjacent') {
        total++;
        assert.ok(pending.destination === raw.destination && pending.cost === 1 && raw.cost === 1);
      } else assert.equal(pending, null);
    }
  }
  assert.equal(total, 1533);
  assert.equal(store.getActiveSession().timeline.length, 0);
});
test('preview is read-only and reads only the current card, confirm is single-use, undo restores fog', () => {
  const { store, departure, graph, s } = make();
  const old = store.exportJson();
  const watched = new Departure(store, {
    getLocationSafeSummary(id) {
      assert.ok(id === source.id);
      return db.getLocationSafeSummary(id);
    },
  });
  const pending = watched.preview('east');
  assert.deepEqual(Object.keys(pending).sort(), [
    'cost',
    'destination',
    'direction',
    'from',
    'playerId',
    'sessionId',
  ]);
  watched.clear();
  assert.equal(watched.confirm(), null);
  assert.ok(old === store.exportJson());
  assert.equal(searchNodes(graph(), String(dest)).length, 0);
  departure.preview('east');
  const ev = departure.confirm();
  assert.equal(ev.reason, 'direct_move');
  assert.equal(ev.dir, 'E');
  assert.equal(ev.cost, 1);
  assert.equal(departure.confirm(), null);
  assert.equal(s.timeline.length, 1);
  assert.ok(store.getActivePlayer().currentLocation === dest);
  assert.equal(searchNodes(graph(), String(dest)).length, 1);
  assert.equal(s.discoveredDepartEdges.length, 0);
  store.undoEvent(ev.id);
  assert.ok(store.getActivePlayer().currentLocation === source.id);
  assert.equal(searchNodes(graph(), String(dest)).length, 0);
  assert.equal(store.state.globalAtlas.visitedLocations[dest], undefined);
});
test('undoing a revisit retains the old visit, region, timestamp and notes', () => {
  const { store, departure, s } = make();
  store.movePlayerTo(dest, { reason: 'manual_set' });
  store.revealRegion(dest, 'A');
  store.setNodeAnnotation(dest, { tags: ['return'], note: 'memo' });
  store.movePlayerTo(source.id, { reason: 'manual_set' });
  const old = JSON.stringify(store.state.globalAtlas);
  departure.preview('east');
  departure.confirm();
  store.undoEvent();
  assert.ok(old === JSON.stringify(store.state.globalAtlas));
  assert.ok(s.visitedLocations.includes(dest) && s.revealedRegions[dest] === 'A');
});
test('stale prompts cannot move a different player or a changed origin', () => {
  const { store, departure, s } = make();
  departure.preview('east');
  store.setActivePlayer(s.players[1].id);
  assert.equal(departure.confirm(), null);
  store.setActivePlayer(s.players[0].id);
  departure.preview('east');
  store.movePlayerTo(dest, { reason: 'manual_set' });
  assert.equal(departure.confirm(), null);
});
test('star exits keep the confirmation, sealed and result steps even with unavailable cost', () => {
  for (const cost of [1, 0, 'X', null]) {
    const entry = { book: 'depart', direction: 'N', entry: 9001, uid: 'demo', text: 'private', cost };
    const reader = new DisclosureController(
      new DataStore({ books: { depart: { lookup: { 9001: ['demo'] }, entries: { demo: entry } } } }),
    );
    const state = reader.open({ book: 'depart', entry: 9001, source: 'depart_star', preferredDirection: 'N' });
    assert.equal(state.stage, 'L1_BRANCH');
    assert.equal(state.revealedEntry, null);
    const sealed = reader.selectBranch('demo');
    assert.equal(sealed.stage, 'L2_COST');
    assert.equal(sealed.revealedEntry, null);
    assert.equal(reader.revealResult().revealedEntry.text, 'private');
  }
});
test('shared cost strip shows fixed counts, optional effort, free actions and unknown cost distinctly', () => {
  for (let n = 1; n <= 10; n++) {
    const html = costBar(n);
    assert.equal(html.match(/class="challenge-die"/g).length, n);
    assert.ok(html.includes('投入 ' + n + ' 颗挑战骰'));
  }
  assert.match(costBar('X'), /X · 自选骰数/);
  assert.match(costBar(0), /0 · 无需投骰/);
  assert.match(costBar(null), /费用待核对/);
  assert.match(costBar(1, 9001), /1 颗挑战骰 · 前往 9001/);
});
test('location card opens once per arrival, respects manual collapse and forgets revoked visibility', () => {
  const card = new CardState();
  const player = { id: 'P', currentLocation: 9001 };
  const visited = new Set([9001]);
  const known = (id) => visited.has(id);
  card.sync(player, known);
  assert.equal(card.mode, 'small');
  card.open(9002, known);
  assert.equal(card.mode, 'small');
  card.toggle();
  assert.equal(card.mode, 'compact');
  visited.add(9002);
  player.currentLocation = 9002;
  card.sync(player, known);
  const ev = { type: 'move', id: 'one', fromLocId: 9001, toLocId: 9002, playerId: player.id };
  card.arrive(ev, known);
  assert.equal(card.mode, 'large');
  card.close();
  card.arrive(ev, known);
  assert.equal(card.mode, 'small');
  card.toggle();
  card.sync(player, known);
  assert.equal(card.mode, 'compact');
  card.open(9001, known);
  assert.equal(card.expanded, 9001);
  visited.delete(9001);
  card.sync(player, known);
  assert.equal(card.mode, 'compact');
  card.sync({ id: 'B', currentLocation: null }, known);
  assert.equal(card.mode, 'hidden');
});

test('all printed star directions have a matching sealed departure before the result', () => {
  const reader = new DisclosureController(db);
  let count = 0;
  for (const card of Object.values(db.cards).filter((c) => c.atlas)) {
    const exits = db.getLocationSafeSummary(card.id).exits;
    for (const exit of Object.values(exits)) {
      if (exit.availability !== 'storybook') continue;
      count++;
      assert.equal(exit.destination, undefined);
      assert.equal(exit.cost, undefined);
      const args = { book: 'depart', entry: card.id, source: 'depart_star', preferredDirection: exit.short };
      const state = reader.open(args);
      assert.equal(state.stage, 'L1_BRANCH');
      assert.ok(state.candidates.length);
      for (const candidate of state.candidates) {
        reader.open(args);
        const sealed = reader.selectBranch(candidate.uid);
        assert.equal(sealed.stage, 'L2_COST');
        assert.equal(sealed.revealedEntry, null);
      }
    }
  }
  assert.equal(count, 1236);
});
