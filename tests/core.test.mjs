import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DataStore } from '../src/core/dataStore.js';
import { DisclosureController, matchesCompassDirection } from '../src/core/disclosure.js';
import { SessionStore, MemoryStorage } from '../src/core/sessionStore.js';
import { buildAtlasView, findShortestPath, searchNodes } from '../src/core/atlasGraph.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appData = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/data/app-data.json'), 'utf-8'));
const store = new DataStore(appData);

test('P0-1 & P0-4: ETL filters all scene-action:* and has zero ETL-broken event_uid references', () => {
  assert.equal(appData.meta.stats.etl_broken_refs, 0);
  // Location 0012 and 0041 must NOT leak scene-action entries
  for (const lid of [12, 41]) {
    const loc = store.getLocationSafeSummary(lid);
    assert.ok(loc);
    for (const a of loc.actions) {
      assert.ok(!String(a.action_uid).startsWith('scene-action:'), `scene-action leaked on loc ${lid}`);
      assert.ok(!a.action.includes('》'), `cost/region leaked in action label: ${a.action}`);
    }
  }
  // Previously broken refs must exist
  assert.ok(store.getEntry('story:move:0272:02'));
  assert.ok(store.getEntry('story:help:0031:02'));
});

test('P0-2: Secrets entries open without text masking while still sealing costed entries at L2', () => {
  const dc = new DisclosureController(store);
  // Single no-cost secret (231) goes straight to L3_RESULT
  const stFree = dc.open({ book: 'secrets', entry: 231, source: 'ref_jump' });
  assert.equal(stFree.stage, 'L3_RESULT');
  assert.ok(stFree.revealedEntry);
  assert.equal(stFree.revealedEntry.entry, 231);
  assert.ok(stFree.selectedMeta.heading && !stFree.selectedMeta.heading.includes('密封条目'));

  // Costed secret (233, cost=1) stops at L2_COST with real heading and seals prose until reveal
  const stCost = dc.open({ book: 'secrets', entry: 233, source: 'free_lookup' });
  assert.equal(stCost.stage, 'L2_COST');
  assert.equal(stCost.revealedEntry, null);
  assert.ok(stCost.selectedMeta.heading && !stCost.selectedMeta.heading.includes('点击确认展开'));
});

test('Multi-book card lookup exposes all applicable actions', () => {
  const m1586 = store.lookupCardEntries(1586);
  const books1586 = new Set(m1586.map((e) => e.book));
  assert.ok(books1586.size >= 4, `expected >=4 books for 1586, got ${[...books1586]}`);
  assert.ok(books1586.has('move'));
  assert.ok(books1586.has('take'));

  const dc = new DisclosureController(store);
  const st = dc.openCardActions(1586);
  assert.equal(st.stage, 'L1_BRANCH');
  assert.ok(st.candidates.length >= 4);
  assert.equal(st.revealedEntry, null);
});

test('P0-5: Depart (*) diagonal direction filtering & L2->L1 back navigation', () => {
  // Exact compass token matching: 'N/NW' must NOT match 'W'
  assert.equal(matchesCompassDirection('N/NW', 'W'), false);
  assert.equal(matchesCompassDirection('N/NW', 'N'), true);
  assert.equal(matchesCompassDirection('SE', 'S'), true);
  assert.equal(matchesCompassDirection('SE', 'E'), true);

  // Location 0213 has SE diagonal depart entry — clicking South (*) must include it
  const dc = new DisclosureController(store);
  const st = dc.open({ book: 'depart', entry: 213, preferredDirection: 'S', source: 'depart_star' });
  const dirs = st.candidates.map((c) => c.direction);
  assert.ok(dirs.some((d) => d.includes('SE')), `expected SE in ${dirs}`);

  // Select a branch -> L2 -> backToL1 preserves candidates & does not leak unrelated dirs
  if (st.stage === 'L1_BRANCH') {
    const st2 = dc.selectBranch(st.candidates[0].uid);
    if (st2.stage === 'L2_COST') {
      const back = dc.backToL1();
      assert.equal(back.stage, 'L1_BRANCH');
      assert.equal(back.candidates.length, st.candidates.length);
    }
  }
});

test('P0-6: Undo rolls back BOTH session & globalAtlas, trackers/cards, and switching pauses old timer', () => {
  const ss = new SessionStore(new MemoryStorage());
  const s1 = ss.createSession({ name: 'Run 1', difficultyValue: 4 });
  assert.equal(s1.timerRunning, true);

  ss.movePlayerTo(13, { reason: 'start_location' });
  ss.movePlayerTo(97, { reason: 'depart_star', dir: 'W', cost: 4, uid: 'story:depart:0013:01' });
  assert.equal(ss.getState().globalAtlas.discoveredDepartEdges.length, 1);
  assert.equal(ss.getState().globalAtlas.visitedLocations[97].visitCount, 1);

  // Undo depart move -> must ALSO remove global depart edge and global visit!
  ss.undoEvent();
  assert.equal(ss.getActivePlayer().currentLocation, 13);
  assert.equal(ss.getState().globalAtlas.discoveredDepartEdges.length, 0);
  assert.equal(ss.getState().globalAtlas.visitedLocations[97], undefined);

  // Tracker undo does NOT undo movement
  ss.updateTracker('health', -1);
  assert.equal(ss.getActivePlayer().trackers.health, 3);
  ss.undoEvent();
  assert.equal(ss.getActivePlayer().trackers.health, 4);
  assert.equal(ss.getActivePlayer().currentLocation, 13);

  // Creating Run 2 auto-pauses Run 1's timer
  ss.createSession({ name: 'Run 2' });
  assert.equal(s1.timerRunning, false);
});

test('P1-2 & P1-3: Card refs split gain/lose, multi-choice locations captured, region hidden until Look', () => {
  // Multi-choice location: move:0063:01 ("前往633或639")
  const e63 = store.getEntry('story:move:0063:01');
  assert.ok(e63.refs.locations.includes(633));
  assert.ok(e63.refs.locations.includes(639));

  // Lose card: secrets:0085:01 ("失去卡牌797") must be in lose_cards, NOT gain_cards!
  const e85 = store.getEntry('story:secrets:0085:01');
  assert.ok(e85.refs.lose_cards.includes(797));
  assert.ok(!e85.refs.gain_cards.includes(797));

  // Region hidden before Look book
  const loc8Hidden = store.getLocationSafeSummary(8, { regionRevealed: false });
  assert.equal(loc8Hidden.region, null);
  const loc8Shown = store.getLocationSafeSummary(8, { regionRevealed: true });
  assert.equal(loc8Shown.region, 'M');
});

test('P1-4: Multi-component layout has zero overlap & shortest path excludes one-time jumps by default', () => {
  const ss = new SessionStore(new MemoryStorage());
  ss.createSession({ name: 'Map Test' });
  // Component 1: 8 -> 9 -> 10
  ss.movePlayerTo(8, { reason: 'start_location' });
  ss.movePlayerTo(9, { reason: 'direct_move', dir: 'E', cost: 1 });
  // Component 2 (disconnected, extending west): 50 -> 49
  ss.movePlayerTo(50, { reason: 'manual_set' });
  ss.movePlayerTo(49, { reason: 'direct_move', dir: 'W', cost: 1 });
  // One-time story jump from 8 -> 50
  ss.movePlayerTo(8, { reason: 'manual_set' });
  ss.movePlayerTo(50, { reason: 'story_jump', uid: 'story:test:jump', label: '传送' });

  const g = buildAtlasView(store, ss.getActiveSession(), ss.getState().globalAtlas, 'session');
  // By default, one-time jump 8 -> 50 is excluded from shortest path
  const rNoJump = findShortestPath(g, 8, 50, 'steps', { includeJumps: false });
  assert.equal(rNoJump.found, false);
  // With includeJumps: true, it is found
  const rWithJump = findShortestPath(g, 8, 50, 'steps', { includeJumps: true });
  assert.equal(rWithJump.found, true);
  assert.equal(rWithJump.hasOneWay, true);
});

test('Round 2 polish: null/X depart cost is never 0, dirty headings cleaned, 5-choice locs captured, global region undo', () => {
  // P1-1: null and 'X' depart edges must be treated as variable cost (not 0!)
  const ss = new SessionStore(new MemoryStorage());
  ss.createSession({ name: 'Cost Test' });
  const [north, south] = ['north', 'south'].map((dir) => store.getEntry(store.getLocation(705).directions[dir].event_uid));
  ss.movePlayerTo(705, { reason: 'start_location' });
  ss.movePlayerTo(north.refs.locations[0], { reason: 'depart_star', dir: 'N', cost: null, uid: north.uid });
  ss.movePlayerTo(705, { reason: 'manual_set' });
  ss.movePlayerTo(south.refs.locations[0], { reason: 'depart_star', dir: 'S', cost: 'X', uid: south.uid });
  const g = buildAtlasView(store, ss.getActiveSession(), ss.getState().globalAtlas, 'session');
  const eNull = g.edges.find((e) => e.to === north.refs.locations[0] && e.type === 'depart');
  const eX = g.edges.find((e) => e.to === south.refs.locations[0] && e.type === 'depart');
  assert.equal(eNull.isVariableCost, true);
  assert.equal(eNull.cost, null);
  assert.equal(eX.isVariableCost, true);
  assert.equal(eX.cost, null);
  const route = findShortestPath(g, 705, north.refs.locations[0], 'cost');
  assert.equal(route.found, true);
  assert.equal(route.hasVariableCost, true);

  // P1-2: dirty headings stripped of region/cost prefixes & misplaced line-wrap split removed from lookup
  const e50 = store.getEntry('story:look:0050:01');
  assert.ok(e50 && !e50.heading.includes('(J)') && !e50.heading.includes('<4'));
  const dc = new DisclosureController(store);
  const st1339 = dc.open({ book: 'engage', entry: 1339, source: 'free_lookup' });
  assert.equal(st1339.stage, 'L2_COST');
  assert.equal(st1339.candidates.length, 1);
  assert.equal(st1339.selectedMeta.heading, '与智慧生物调情');

  // P2-2: globalAtlas.revealedRegions rolls back on story undo
  const evLook = ss.recordStoryReveal({
    locId: 8,
    book: 'look',
    entry: 8,
    uid: 'story:look:0008:01',
    heading: 'M',
    region: 'M',
  });
  assert.equal(ss.getState().globalAtlas.revealedRegions['8'], 'M');
  ss.undoEvent(evLook.id);
  assert.equal(ss.getState().globalAtlas.revealedRegions['8'], undefined);

  // P2-4: 5-choice location list on 563 captured completely
  const e563 = store.lookupBookEntries('depart', 563).find((e) => e.text.includes('706') && e.text.includes('205'));
  if (e563) {
    for (const lid of [706, 200, 393, 201, 205]) {
      assert.ok(e563.refs.locations.includes(lid), `missing ${lid} in ${e563.refs.locations}`);
    }
  }
});
