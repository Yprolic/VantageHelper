import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DataStore } from '../src/core/dataStore.js';
import { SessionStore, MemoryStorage } from '../src/core/sessionStore.js';
import { DisclosureController } from '../src/core/disclosure.js';
import { buildAtlasView, searchNodes, wrap } from '../src/core/atlasGraph.js';
const raw = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
const db = new DataStore(raw),
  cards = Object.values(raw.cards),
  locations = cards.filter((c) => c.group === 'location');
const ds = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
test('surface forms an exact torus including every direct transition', () => {
  const surface = locations.filter((c) => c.atlas?.z === 0);
  assert.equal(surface.length, 600);
  assert.equal(new Set(surface.map((c) => c.atlas.x + ',' + c.atlas.y)).size, 600);
  let checked = 0;
  for (const {
    atlas: { x, y },
    directions,
    region,
  } of surface) {
    assert(x >= 0 && x < 24 && y >= 0 && y < 25);
    assert.equal(
      region,
      String.fromCharCode(65 + Math.floor(x / 6) + 4 * [6, 12, 19].filter((t) => y >= t).length),
    );
    for (const [d, { availability, destination }] of Object.entries(directions)) {
      if (availability !== 'direct_adjacent') continue;
      const t = db.getLocation(destination).atlas;
      assert.equal(t.z, 0);
      assert.equal(wrap(t.x - x, 24), ds[d][0]);
      assert.equal(wrap(t.y - y, 25), ds[d][1]);
      checked++;
    }
  }
  assert.equal(checked, 1299);
  assert.equal(wrap(24 * 17 - 1, 24), -1);
  assert.equal(wrap(-25 * 17 + 1, 25), 1);
});
test('all anchored cards have coordinates and full region coverage', () => {
  assert.equal(cards.length, 1713);
  assert.equal(locations.length, 784);
  assert.equal(
    locations.filter((c) => c.region && Number.isFinite(c.atlas.x) && Number.isFinite(c.atlas.y)).length,
    778,
  );
  const upper = locations.filter(
    (c) => c.atlas?.z === 2 && Object.values(c.directions).every((d) => d.availability === 'direct_adjacent'),
  );
  assert.equal(upper.length, 16);
  for (const c of upper) {
    const index = c.region.charCodeAt(0) - 65;
    for (const [d, { destination }] of Object.entries(c.directions)) {
      const [dx, dy] = ds[d];
      assert.equal(
        db.getLocation(destination).region.charCodeAt(0) - 65,
        ((index + dx + 4) % 4) + 4 * ((Math.floor(index / 4) + dy + 4) % 4),
      );
    }
  }
});
test('postprocessing preserves UID count, splits OCR costs, restores references and supplies PDF pages', () => {
  assert.equal(db._entryIndex.size, 7166);
  const entries = Object.values(raw.books.depart.entries);
  assert.equal(entries.filter((e) => e.mergedNumber).length, 27);
  assert.ok(entries.every((e) => e.page));
  assert.ok(entries.filter((e) => e.refs.locations.length).length >= 1245);
  for (const e of entries) {
    if (e.mergedNumber) assert.equal(e.entry * 10 + e.cost, e.mergedNumber);
    assert(e.refs.locations.every((id) => db.getLocation(id) && e.text.includes(id)));
    assert(e.entry < 1000);
  }
  const missing = cards.flatMap((c) => c.stories.filter((a) => a.fallbackPage));
  assert.equal(missing.length, 7);
  for (const m of missing)
    assert(!db.getEntry(m.event_uid) && m.fallbackPage <= db.getPdfs().find((p) => p.code === m.book).pages);
});
test('only explored nodes and explicitly revealed regions enter the search index', () => {
  const ss = new SessionStore(new MemoryStorage());
  const card = locations.find(
    (c) =>
      c.atlas?.z === 0 &&
      Object.values(c.directions).some((d) => d.destination) &&
      Object.values(c.directions).some((d) => d.availability === 'storybook'),
  );
  const other = Object.values(card.directions).find((d) => d.destination).destination;
  const view = (mode = 'session') => buildAtlasView(db, ss.getActiveSession(), ss.state.globalAtlas, mode);
  ss.createSession();
  ss.movePlayerTo(other);
  ss.revealRegion(other, 'Q');
  ss.setNodeAnnotation(other, { tags: ['masked'], note: 'private' });
  ss.createSession();
  ss.movePlayerTo(card.id);
  const g = view();
  for (const q of [String(other), 'masked', 'private', '有便签', card.region])
    assert.equal(searchNodes(g, q).length, 0);
  assert(!JSON.stringify(g).includes('private'));
  assert.equal(searchNodes(view('global'), '#masked').length, 1);
  for (const q of ['迷雾边界', '未探 *', String(card.id).padStart(4, '0')])
    assert.deepEqual(
      searchNodes(g, q).map((n) => n.id),
      [card.id],
    );
  ss.recordStoryReveal({ locId: card.id, book: 'look', region: card.region });
  assert.equal(searchNodes(view(), card.region).length, 1);
  ss.undoEvent();
  assert.equal(searchNodes(view(), card.region).length, 0);
  ss.undoEvent();
  assert.equal(view().nodes.length, 0);
});
test('single star direction needs explicit confirmation and rejects unrelated UIDs', () => {
  const reader = new DisclosureController(db);
  const e = Object.values(raw.books.depart.entries).find(
    (e) => e.direction === 'N' && e.cost && raw.books.depart.lookup[e.entry]?.length === 1,
  );
  reader.open({ book: 'depart', entry: e.entry, preferredDirection: 'N', source: 'depart_star' });
  assert.equal(reader.state.stage, 'L1_BRANCH');
  reader.selectBranch(db._entryIndex.keys().next().value);
  assert.equal(reader.state.stage, 'L1_BRANCH');
  reader.selectBranch(e.uid);
  assert.equal(reader.state.stage, 'L2_COST');
  assert.equal(reader.state.revealedEntry, null);
  reader.cancelOrUndo();
  assert.equal(reader.state.stage, 'IDLE');
});
test('undo keeps knowledge independently acquired in another session', () => {
  const ss = new SessionStore(new MemoryStorage());
  const make = () => {
    const s = ss.createSession({ players: [{ startLocation: 9001 }] });
    ss.movePlayerTo(9002, { reason: 'depart_star', dir: 'E', cost: 2 });
    ss.recordStoryReveal({ book: 'look', locId: 9002, region: 'A' });
    return s;
  };
  const first = make();
  const second = make();
  ss.setActiveSession(first.id);
  ss.undoEvent();
  ss.undoEvent();
  assert.equal(ss.state.globalAtlas.revealedRegions[9002], 'A');
  assert.equal(ss.state.globalAtlas.discoveredDepartEdges.length, 1);
  ss.setActiveSession(second.id);
  ss.undoEvent();
  ss.undoEvent();
  assert.equal(ss.state.globalAtlas.revealedRegions[9002], undefined);
  assert.equal(ss.state.globalAtlas.discoveredDepartEdges.length, 0);
});
test('boost changes participate in timeline undo', () => {
  const ss = new SessionStore(new MemoryStorage());
  ss.createSession();
  ss.addCardToZone('grid', 9001);
  ss.updateCardBoost(9001, 1);
  ss.undoEvent();
  assert.deepEqual(ss.getActivePlayer().cards.grid, [9001]);
  assert.deepEqual(ss.getActivePlayer().cardBoosts, {});
});
