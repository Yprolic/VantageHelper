import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DataStore } from '../src/core/dataStore.js';
import { SessionStore, MemoryStorage, ENDING_TYPES } from '../src/core/sessionStore.js';
import { DisclosureController } from '../src/core/disclosure.js';
import { buildAtlasView } from '../src/core/atlasGraph.js';
import { tokenizeStoryText, parseChoiceBlock } from '../src/core/storyFormat.js';
import { markerBadgeText } from '../src/core/quickMarkers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appData = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/data/app-data.json'), 'utf-8'));
const db = new DataStore(appData);

test('Range references expand to separate chips', () => {
  const e231 = db.getEntry('story:look:0231:01');
  assert.ok(e231);
  for (const id of [1137, 1138, 1139]) {
    assert.ok(e231.refs.other_cards.includes(id), `expected ${id} in refs.other_cards`);
  }
  const tokens = tokenizeStoryText(e231.text, e231.refs);
  const rangeTok = tokens.find((t) => t.type === 'range');
  assert.ok(rangeTok);
  assert.deepEqual(rangeTok.ids, [1137, 1138, 1139]);
});

test('#7 secret refs and headings keep real entry numbers and titles without artificial masking', () => {
  const e231 = db.getEntry('story:look:0231:01');
  const tokens = tokenizeStoryText(e231.text, e231.refs);
  const secretTok = tokens.find((t) => t.type === 'ref' && t.refType === 'secret');
  assert.ok(secretTok);
  assert.equal(secretTok.id, 231);
  assert.ok(secretTok.label.includes('231'));
  assert.ok(!secretTok.label.includes('密封条目'));

  const dc = new DisclosureController(db);
  const st = dc.open({ book: 'secrets', entry: 231, source: 'ref_jump' });
  assert.equal(st.stage, 'L3_RESULT');
  assert.equal(st.revealedEntry.entry, 231);
  assert.ok(!st.selectedMeta.heading.includes('点击确认展开'));

  // Cross-book card actions preserve real headings instead of replacing with generic labels
  const cardSt = dc.openCardActions(1586);
  assert.equal(cardSt.stage, 'L1_BRANCH');
  assert.ok(cardSt.candidates.every((c) => !c.heading.includes('点击确认展开')));
});

test('#8 & #9 sessionTrail tracks adjacent steps, excludes manual jumps, and quick markers attach to nodes', () => {
  const ss = new SessionStore(new MemoryStorage());
  ss.createSession({ name: 'Trail Test' });
  ss.movePlayerTo(761, { reason: 'opening_landing' });
  // Long-distance manual_set jump must NOT draw a cross-map diagonal flyline
  ss.movePlayerTo(649, { reason: 'manual_set' });
  // Real adjacent direct step MUST be tracked in sessionTrail
  ss.movePlayerTo(650, { reason: 'direct_move', dir: 'N', cost: 1 });
  ss.addQuickMarker(649, '构筑物:1296');

  const g = buildAtlasView(db, ss.getActiveSession(), ss.state.globalAtlas, 'session');
  assert.equal(g.sessionTrail.length, 1);
  assert.equal(g.sessionTrail[0].from, 649);
  assert.equal(g.sessionTrail[0].to, 650);

  const n649 = g.nodes.find((n) => n.id === 649);
  assert.ok(n649.tags.includes('构筑物:1296'));
  assert.ok(markerBadgeText(n649.tags, n649.note).includes('🏛'));
});

test('#10 OCR typos cleaned and L2_COST exposes action heading before reveal', () => {
  const e1291 = db.getEntry('story:help:1291:01');
  assert.ok(e1291.text.includes('1点强化'));
  assert.ok(!e1291.text.includes('1点化'));
  assert.ok(e1291.text.includes('庇护所'));

  const e470Help = db.getEntry('story:help:0470:recovered:0125');
  assert.ok(e470Help.text.includes('啃食一部分'));
  assert.ok(/安全饮用（获得1点生命值）/.test(e470Help.text));

  const e470Dep = db.getEntry('story:depart:0470:02');
  assert.equal(e470Dep.heading, '沿着河岸向西步行');

  const dc = new DisclosureController(db);
  const st = dc.open({ book: 'help', entry: 1291, source: 'free_lookup' });
  assert.equal(st.stage, 'L2_COST');
  assert.equal(st.revealedEntry, null);
  assert.equal(st.selectedMeta.heading, '照料温室中稀有植物的生长');
});

test('Misplaced entries retain their UIDs outside lookup', () => {
  assert.equal(db._entryIndex.size, 7166);
  const m1593 = db.lookupBookEntries('move', 1593);
  assert.equal(m1593.length, 1);
  assert.equal(m1593[0].uid, 'story:move:1593:01');

  const m1583 = db.lookupBookEntries('move', 1583);
  assert.equal(m1583.length, 1);
  assert.equal(m1583[0].uid, 'story:move:1583:01');
});

test('#5 & #13 semantic inline coloring distinguishes boost vs skill and handles compound clauses', () => {
  const e235 = db.getEntry('story:engage:0235:01');
  const tokens = tokenizeStoryText(e235.text, e235.refs);
  const boostTok = tokens.find((t) => t.type === 'point' && t.resource === 'boost');
  const overpowerTok = tokens.find((t) => t.type === 'point' && t.skill === 'overpower');
  assert.ok(boostTok, 'expected boost token');
  assert.equal(boostTok.kind, 'resource');
  assert.ok(overpowerTok, 'expected overpower skill token');
  assert.equal(overpowerTok.kind, 'skill');

  const contTokens = tokenizeStoryText('你可以继续执行一个行动。', {});
  assert.ok(contTokens.some((t) => t.type === 'continue' && t.text === '可以继续'));
});

test('Adjacent nodes have valid relative coordinates', () => {
  const ss = new SessionStore(new MemoryStorage());
  ss.createSession({ name: '649 Test' });
  ss.movePlayerTo(649, { reason: 'opening_landing' });
  const g = buildAtlasView(db, ss.getActiveSession(), ss.state.globalAtlas, 'session');
  const n649 = g.nodes.find((n) => n.id === 649);
  const n650 = g.nodes.find((n) => n.id === 650);
  assert.ok(n649 && n650);
  assert.equal(n650.status, 'adjacent_fog');
  assert.equal(n650.origin, 649);
  assert.equal(n650.dir, 'N');
  assert.equal(n650.x, n649.x);
  assert.equal(n650.y, n649.y - 1);
});

test('#15 parseChoiceBlock splits 选择一项 into selectable prompts and hidden outcomes', () => {
  const e650 = db.getEntry('story:help:0650:01');
  const parsed = parseChoiceBlock(e650.text);
  assert.ok(parsed);
  assert.equal(parsed.choices.length, 2);
  assert.ok(parsed.choices[0].prompt.includes('清理智慧生物外部的黄金状菌类生长物'));
  assert.ok(parsed.choices[0].outcome.includes('获得1点士气'));
  assert.ok(parsed.choices[1].prompt.includes('865'));
  assert.ok(parsed.choices[1].outcome.includes('解毒剂'));
});

test('Character names and in-session goals remain consistent', () => {
  const chars = db.getCharacters();
  const byId = new Map(chars.map((c) => [c.id, c.name]));
  assert.equal(byId.get(1435), '朱尔斯，舰长');
  assert.equal(byId.get(1436), '索伦，领航员');
  assert.equal(byId.get(1437), '埃米利安，学者');
  assert.equal(byId.get(1438), '艾拉，医务官');
  assert.equal(byId.get(1439), '爱丽儿，工程师');
  assert.equal(byId.get(1440), '蒂娜，海军陆战队员');

  assert.ok(ENDING_TYPES.every((t) => !t.label.includes('任务')));
  assert.ok(ENDING_TYPES.some((t) => t.label === '使命胜利'));

  const ss = new SessionStore(new MemoryStorage());
  ss.createSession({ name: 'Goal Test' });
  ss.setDifficulty(5);
  assert.equal(ss.getActivePlayer().trackers.time, 5);
  ss.setMission('1590');
  ss.addDestiny('1601');
  ss.addDestiny('1602');
  ss.removeDestiny('1601');
  assert.equal(ss.getActiveSession().missionId, '1590');
  assert.deepEqual(ss.getActiveSession().destinyIds, ['1602']);
});

test('legacy diagonal moves do not create roads or orange trails in either atlas', () => {
  const ss = new SessionStore(new MemoryStorage());
  const session = ss.createSession({ players: [{ startLocation: 705 }] });
  const exit = db.getLocation(705).directions.north;
  const to = db.getEntry(exit.event_uid).refs.locations[0];
  ss.movePlayerTo(to, { reason: 'depart_star', dir: 'N', uid: exit.event_uid });
  ss.movePlayerTo(392, { reason: 'direct_move', dir: 'W' });
  ss.movePlayerTo(705, { reason: 'manual_set' });
  ss.movePlayerTo(392, { reason: 'direct_move' });
  ss.movePlayerTo(705, { reason: 'depart_star', dir: 'W' });
  const original = ss.exportJson();
  for (const mode of ['session', 'global']) {
    const g = buildAtlasView(db, session, ss.state.globalAtlas, mode);
    assert.deepEqual(g.sessionTrail.map((e) => [e.from, e.to]), [[705, to], [to, 392]]);
    assert.ok(!g.edges.some((e) => (e.from === 705 && e.to === 392) || (e.from === 392 && e.to === 705)));
    assert.ok(g.edges.some((e) => e.type === 'depart' && e.from === 705 && e.to === to));
    assert.ok(!g.nodes.some((n) => n.id === 'star:705:N'));
    assert.ok(ss.exportJson() === original);
  }
});

test('discovered star depart hides its star_stub on one-way and two-way moves and restores on undo', () => {
  const ss = new SessionStore(new MemoryStorage());
  const session = ss.createSession({ players: [{ startLocation: 626 }] });
  let g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.ok(g.nodes.some((n) => n.id === 'star:626:S'));

  const southUid = db.lookupBookEntries('depart', 626).find((e) => e.direction === 'S')?.uid;
  const ev1 = ss.movePlayerTo(621, { reason: 'depart_star', dir: 'S', uid: southUid });
  g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.ok(!g.nodes.some((n) => n.id === 'star:626:S'), 'discovered 626 S* stub should be hidden');
  assert.ok(g.edges.some((e) => e.type === 'depart' && e.from === 626 && e.to === 621));
  assert.ok(g.nodes.some((n) => n.id === 'star:621:N'), 'undiscovered 621 N* stub should remain visible');

  const northUid = db.lookupBookEntries('depart', 621).find((e) => e.direction === 'N')?.uid;
  const ev2 = ss.movePlayerTo(626, { reason: 'depart_star', dir: 'N', uid: northUid });
  g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.ok(!g.nodes.some((n) => n.id === 'star:626:S'));
  assert.ok(!g.nodes.some((n) => n.id === 'star:621:N'), 'discovered 621 N* stub should also be hidden');

  ss.undoEvent(ev2.id);
  g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.ok(g.nodes.some((n) => n.id === 'star:621:N'), 'undoing 621 N* restores star:621:N');

  ss.undoEvent(ev1.id);
  g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.ok(g.nodes.some((n) => n.id === 'star:626:S'), 'undoing 626 S* restores star:626:S');
});

test('manual region recording persists to session and globalAtlas and can be cleared', () => {
  const ss = new SessionStore(new MemoryStorage());
  const session = ss.createSession({ players: [{ startLocation: 621 }] });
  let g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.equal(g.nodes.find((n) => n.id === 621).region, null);

  ss.revealRegion(621, 'M');
  g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.equal(g.nodes.find((n) => n.id === 621).region, 'M');
  const gg = buildAtlasView(db, session, ss.state.globalAtlas, 'global');
  assert.equal(gg.nodes.find((n) => n.id === 621).region, 'M');

  ss.clearRegion(621);
  g = buildAtlasView(db, session, ss.state.globalAtlas, 'session');
  assert.equal(g.nodes.find((n) => n.id === 621).region, null);
});
