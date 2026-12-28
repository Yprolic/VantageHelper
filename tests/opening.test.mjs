import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Opening, matchRoll, openingId } from '../public/core/opening.js';
import { DataStore } from '../public/core/dataStore.js';
import { MemoryStorage, SessionStore } from '../public/core/sessionStore.js';
import { buildAtlasView, searchNodes } from '../public/core/atlasGraph.js';

const db = new DataStore(JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url))));
const graph = (store) => buildAtlasView(db, store.getActiveSession(), store.state.globalAtlas);
function setup() {
  const storage = new MemoryStorage();
  const store = new SessionStore(storage);
  store.createSession({ players: [{ name: 'A' }, { name: 'B' }] });
  return { store, storage, opening: new Opening() };
}
test('printed and asset numbering identify the same opening step', () => {
  for (let i = 0; i <= 7; i++)
    for (let len = 1; len <= 4; len++) assert.equal(openingId(String(i).padStart(len, '0')), i);
  for (let value of [8, undefined, null, '', '0020', '00002', '0.2', '2a', -1])
    assert.equal(openingId(value), null);
});
test('all six original cards match the independent row-by-row verification in both orientations', () => {
  const ordered = [];
  for (let step = 2; step <= 7; step++) {
    const distinct = new Set();
    for (let a = 0; a < 6; a++)
      for (let b = 0; b < 6; b++) {
        const hit = matchRoll(step, a, b);
        assert.ok(db.getLocation(hit)?.atlas);
        assert.ok(hit === matchRoll(step, b, a));
        distinct.add(hit);
        ordered.push(hit);
      }
    assert.equal(distinct.size, 21);
  }
  assert.equal(ordered.length, 216);
  assert.equal(new Set(ordered).size, 126);
  assert.equal(
    createHash('sha256').update(ordered.join(',')).digest('hex'),
    '24be2430ee38af182715c95c90a2aabcd8cfa6bc3fe7c1c05ef1839fcda654b3',
  );
});
test('mission, selection and landing rolls stay isolated; only complete rolls match', () => {
  const { opening, store } = setup();
  const missions = new Set();
  for (let a = 0; a < 6; a++)
    for (let b = 0; b < 6; b++) {
      const mission = matchRoll(0, a, b);
      assert.ok(mission === matchRoll(0, b, a) && db.getCard(mission));
      missions.add(mission);
    }
  assert.equal(missions.size, 21);
  for (const value of [null, undefined, -1, 6, 1.5, '1']) assert.equal(matchRoll(2, value, 1), null);
  for (const step of [0, 1, 2, 3, 4, 5, 6, 7]) {
    opening.open(step, store);
    assert.equal(opening.result, null);
    opening.choose(1, 0);
    assert.equal(opening.result, null);
    opening.choose(0, 0);
    assert.equal(opening.result !== null, step !== 1);
    if (step < 2) assert.equal(opening.land(store, db), null);
    else {
      assert.equal(db.getLocationSafeSummary(step), null);
      const first = opening.result;
      opening.choose(1, 3);
      assert.ok(first !== opening.result);
      assert.equal(searchNodes(graph(store), String(opening.result)).length, 0);
    }
  }
  assert.equal(graph(store).nodes.length, 0);
  assert.equal(store.getActiveSession().timeline.length, 0);
});
test('one landing creates one undoable move and persists only that location', () => {
  const { store, opening, storage } = setup();
  opening.open('0002', store);
  opening.choose(0, 0);
  assert.equal(opening.land(store, db), null);
  opening.choose(1, 1);
  const hit = opening.result;
  assert.equal(opening.land(store, db).reason, 'opening_landing');
  assert.equal(opening.land(store, db), null);
  const restored = new SessionStore(storage);
  for (const state of [store, restored]) {
    const s = state.getActiveSession();
    assert.equal(s.timeline.length, 1);
    assert.ok(state.getActivePlayer().currentLocation === hit);
    assert.ok(s.visitedLocations.length === 1 && s.visitedLocations.includes(hit));
    assert.equal(state.state.globalAtlas.visitedLocations[hit].visitCount, 1);
    assert.equal(searchNodes(graph(state), String(hit)).length, 1);
    assert.deepEqual(s.revealedRegions, {});
    assert.equal(graph(state).nodes.find((n) => n.id === hit).status, 'current');
  }
  restored.undoEvent();
  assert.equal(restored.getActivePlayer().currentLocation, null);
  assert.equal(graph(restored).nodes.length, 0);
  assert.equal(Object.keys(restored.state.globalAtlas.visitedLocations).length, 0);
});
test('stale rolls never move another player, replace existing progress or change an archive', () => {
  const { store, opening } = setup();
  const roll = () => {
    opening.open(3, store);
    opening.choose(0, 2);
    opening.choose(1, 2);
  };
  roll();
  store.setActivePlayer(store.getActiveSession().players[1].id);
  assert.equal(opening.land(store, db), null);
  roll();
  assert.ok(opening.land(store, db));
  const saved = store.exportJson();
  roll();
  assert.equal(opening.land(store, db), null);
  assert.ok(store.exportJson() === saved);
  store.setActivePlayer(store.getActiveSession().players[0].id);
  roll();
  store.finishSession();
  assert.equal(opening.land(store, db), null);
});
