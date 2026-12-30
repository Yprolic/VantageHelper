/**
 * Pure headless Session & Global Atlas persistence store (v2).
 *
 * Fixes in v2:
 * - Full Undo consistency across BOTH session AND globalAtlas (visitCount, depart edges, jump edges,
 *   trackers, and card zone changes).
 * - Auto-pauses previous active session timer on `createSession()` and `setActiveSession()`.
 * - Tracks `revealedRegions` separately so region letters never spoil before Look book / manual note.
 * - Supports mid-game `missionId` / `destinyIds` updates, per-card Boost counters, 3x3 Grid 8-card
 *   cap awareness, and per-location extra-action exemptions.
 */

import { isValidStampId } from './locationStamps.js';

const STORAGE_KEY = 'vantage_helper_state_v1';
const LEGACY_STORAGE_KEY = 'wanjing_helper_state_v1';

export const ENDING_TYPES = [
  { id: 'mission_victory', label: '使命胜利' },
  { id: 'destiny_victory', label: '命运胜利' },
  { id: 'epic_victory', label: '史诗胜利（使命+命运）' },
  { id: 'defeat', label: '失败（时间/士气/生命归零）' },
  { id: 'custom_victory', label: '自由目标完成' },
  { id: 'abandoned', label: '中途结束' },
];

export const DIFFICULTY_PRESETS = [
  { id: 'brazen', label: '大胆 (3)', value: 3 },
  { id: 'daring', label: '勇敢 (4·推荐)', value: 4 },
  { id: 'practical', label: '谨慎 (5)', value: 5 },
  { id: 'cautious', label: '保守 (6)', value: 6 },
];

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class MemoryStorage {
  constructor() {
    this._map = new Map();
  }
  getItem(k) {
    return this._map.has(k) ? this._map.get(k) : null;
  }
  setItem(k, v) {
    this._map.set(k, String(v));
  }
}

export class SessionStore {
  constructor(storage = null) {
    this.storage =
      storage || (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : new MemoryStorage());
    this.state = this._load();
  }

  _defaultState() {
    return {
      version: 2,
      activeSessionId: null,
      sessions: [],
      globalAtlas: {
        visitedLocations: {}, // { [locId]: { visitCount, firstVisitedAt, lastVisitedAt, region } }
        revealedRegions: {}, // { [locId]: 'M' } — only populated after Look book or manual edit
        discoveredDepartEdges: [], // [{ from, dir, to, cost, uid }]
        storyJumpEdges: [], // [{ from, to, uid, label }]
        nodeNotes: {}, // { [locId]: { tags: [], note: '' } }
        nodeStamps: {}, // { [locId]: 'triangle' | 'square' | 'circle' | 'diamond' | 'star' | 'flag' }
      },
    };
  }

  _load() {
    try {
      const raw = this.storage.getItem(STORAGE_KEY) || this.storage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return this._defaultState();
      const parsed = JSON.parse(raw);
      return {
        ...this._defaultState(),
        ...parsed,
        globalAtlas: {
          ...this._defaultState().globalAtlas,
          ...(parsed.globalAtlas || {}),
        },
      };
    } catch {
      return this._defaultState();
    }
  }

  _save() {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  }

  getState() {
    return this.state;
  }

  getActiveSession() {
    if (!this.state.activeSessionId) return null;
    return this.state.sessions.find((s) => s.id === this.state.activeSessionId) || null;
  }

  getActivePlayer(session = this.getActiveSession()) {
    if (!session) return null;
    return session.players.find((p) => p.id === session.activePlayerId) || session.players[0] || null;
  }

  _pauseSessionTimer(session, now = Date.now()) {
    if (!session || !session.timerRunning) return;
    session.elapsedSec = this.getElapsedSec(session, now);
    session.timerRunning = false;
    session.timerStartedAt = null;
    session.updatedAt = now;
  }

  createSession({
    name = '',
    missionId = '',
    difficultyValue = 4,
    players = [{ name: 'Solo 玩家', characterId: 1435, startLocation: null }],
  } = {}) {
    const now = Date.now();
    // Auto-pause previous active session so its timer never leaks in background!
    const prev = this.getActiveSession();
    if (prev) this._pauseSessionTimer(prev, now);

    const sessionPlayers = players.map((p, idx) => ({
      id: makeId('p'),
      name: p.name || `玩家 ${idx + 1}`,
      characterId: p.characterId ? Number(p.characterId) : null,
      currentLocation: p.startLocation ? Number(p.startLocation) : null,
      trackers: {
        time: Number(difficultyValue) || 4,
        morale: Number(difficultyValue) || 4,
        health: Number(difficultyValue) || 4,
      },
      cards: {
        grid: [],
        reserve: [],
        supply: [],
      },
      cardBoosts: {}, // { [cardId]: number }
    }));

    const session = {
      id: makeId('sess'),
      name: name || `探索 #${this.state.sessions.length + 1}`,
      createdAt: now,
      updatedAt: now,
      status: 'active',
      elapsedSec: 0,
      timerRunning: true,
      timerStartedAt: now,
      missionId: missionId ? String(missionId).trim() : '',
      destinyIds: [],
      difficultyValue: Number(difficultyValue) || 4,
      players: sessionPlayers,
      activePlayerId: sessionPlayers[0].id,
      usedLocationActions: {}, // { [locId]: [actionUid, ...] }
      locationActionExemptions: {}, // { [locId]: number } extra allowed actions
      revealedRegions: {}, // { [locId]: 'A' }
      visitedLocations: [],
      discoveredDepartEdges: [],
      storyJumpEdges: [],
      timeline: [],
      ending: null,
    };

    for (const p of sessionPlayers) {
      if (p.currentLocation !== null) {
        this._markVisited(session, p.currentLocation);
      }
    }

    this.state.sessions.unshift(session);
    this.state.activeSessionId = session.id;
    this._save();
    return session;
  }

  setActiveSession(sessionId, now = Date.now()) {
    if (!this.state.sessions.some((s) => s.id === sessionId)) return;
    const prev = this.getActiveSession();
    if (prev && prev.id !== sessionId) {
      this._pauseSessionTimer(prev, now);
    }
    this.state.activeSessionId = sessionId;
    this._save();
  }

  setActivePlayer(playerId) {
    const s = this.getActiveSession();
    if (!s) return;
    if (s.players.some((p) => p.id === playerId)) {
      s.activePlayerId = playerId;
      s.updatedAt = Date.now();
      this._save();
    }
  }

  updateSessionGoals({ missionId = undefined, destinyIds = undefined } = {}) {
    const s = this.getActiveSession();
    if (!s) return;
    if (missionId !== undefined) s.missionId = String(missionId || '').trim();
    if (destinyIds !== undefined) {
      s.destinyIds = destinyIds.map((x) => String(x).trim()).filter(Boolean);
    }
    s.updatedAt = Date.now();
    this._save();
  }

  grantLocationActionExemption(locId) {
    const s = this.getActiveSession();
    if (!s || locId == null) return;
    const id = Number(locId);
    if (!s.locationActionExemptions) s.locationActionExemptions = {};
    s.locationActionExemptions[id] = (s.locationActionExemptions[id] || 0) + 1;
    s.updatedAt = Date.now();
    this._save();
  }

  hasUsedLocationActionLimit(locId, session = this.getActiveSession()) {
    if (!session || locId == null) return false;
    const id = Number(locId);
    const used = (session.usedLocationActions?.[id] || []).length;
    const allowed = 1 + (session.locationActionExemptions?.[id] || 0);
    return used >= allowed;
  }

  isRegionRevealed(locId, mode = 'session', session = this.getActiveSession()) {
    if (locId == null) return false;
    const id = String(Number(locId));
    if (session?.revealedRegions?.[id]) return true;
    if (mode === 'global' && this.state.globalAtlas.revealedRegions?.[id]) return true;
    return false;
  }

  revealRegion(locId, regionLetter) {
    const s = this.getActiveSession();
    if (!s || locId == null || !regionLetter) return;
    const id = String(Number(locId));
    if (!s.revealedRegions) s.revealedRegions = {};
    s.revealedRegions[id] = regionLetter;
    if (!this.state.globalAtlas.revealedRegions) this.state.globalAtlas.revealedRegions = {};
    this.state.globalAtlas.revealedRegions[id] = regionLetter;
    if (this.state.globalAtlas.visitedLocations[Number(locId)]) {
      this.state.globalAtlas.visitedLocations[Number(locId)].region = regionLetter;
    }
    this._save();
  }

  clearRegion(locId) {
    const s = this.getActiveSession();
    if (!s || locId == null) return;
    const id = String(Number(locId));
    if (s.revealedRegions && id in s.revealedRegions) {
      delete s.revealedRegions[id];
    }
    if (this.state.globalAtlas.revealedRegions && id in this.state.globalAtlas.revealedRegions) {
      delete this.state.globalAtlas.revealedRegions[id];
    }
    if (this.state.globalAtlas.visitedLocations[Number(locId)]) {
      this.state.globalAtlas.visitedLocations[Number(locId)].region = null;
    }
    this._save();
  }

  deleteSession(sessionId) {
    this.state.sessions = this.state.sessions.filter((s) => s.id !== sessionId);
    if (this.state.activeSessionId === sessionId) {
      this.state.activeSessionId = this.state.sessions[0]?.id || null;
    }
    this._save();
  }

  getElapsedSec(session = this.getActiveSession(), now = Date.now()) {
    if (!session) return 0;
    if (session.timerRunning && session.timerStartedAt) {
      return session.elapsedSec + Math.max(0, Math.floor((now - session.timerStartedAt) / 1000));
    }
    return session.elapsedSec;
  }

  toggleTimer(now = Date.now()) {
    const s = this.getActiveSession();
    if (!s || s.status !== 'active') return 0;
    if (s.timerRunning) {
      this._pauseSessionTimer(s, now);
    } else {
      s.timerRunning = true;
      s.timerStartedAt = now;
      s.updatedAt = now;
    }
    this._save();
    return s.elapsedSec;
  }

  _markVisited(session, locId) {
    const id = Number(locId);
    if (!Number.isFinite(id)) return false;
    const wasNewInSession = !session.visitedLocations.includes(id);
    if (wasNewInSession) {
      session.visitedLocations.push(id);
    }
    const g = this.state.globalAtlas.visitedLocations;
    const now = Date.now();
    if (!g[id]) {
      g[id] = { visitCount: 1, firstVisitedAt: now, lastVisitedAt: now, region: null };
    } else {
      g[id].visitCount += 1;
      g[id].lastVisitedAt = now;
    }
    return wasNewInSession;
  }

  _addUniqueEdge(list, edge, keyFn) {
    const k = keyFn(edge);
    if (!list.some((e) => keyFn(e) === k)) {
      list.push(edge);
      return true;
    }
    return false;
  }

  movePlayerTo(toLocId, { reason = 'direct_move', dir = null, cost = null, uid = null, label = '' } = {}) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p) return null;

    const toId = Number(toLocId);
    if (!Number.isFinite(toId)) return null;

    const fromId = p.currentLocation;
    p.currentLocation = toId;
    const previousVisitAt = this.state.globalAtlas.visitedLocations[toId]?.lastVisitedAt;
    const wasNewInSession = this._markVisited(s, toId);

    let addedDepartEdge = null;
    let addedGlobalDepartEdge = null;
    let addedJumpEdge = null;
    let addedGlobalJumpEdge = null;

    if (fromId !== null && fromId !== toId) {
      if (reason === 'depart_star' && dir) {
        const edge = { from: fromId, dir, to: toId, cost: cost ?? null, uid: uid || null };
        const keyFn = (e) => `${e.from}:${e.dir}:${e.to}`;
        if (this._addUniqueEdge(s.discoveredDepartEdges, edge, keyFn)) {
          addedDepartEdge = edge;
        }
        if (this._addUniqueEdge(this.state.globalAtlas.discoveredDepartEdges, edge, keyFn)) {
          addedGlobalDepartEdge = edge;
        }
      } else if (reason === 'story_jump') {
        const edge = { from: fromId, to: toId, uid: uid || null, label: label || '' };
        const keyFn = (e) => `${e.from}:${e.to}:${e.uid || ''}`;
        if (this._addUniqueEdge(s.storyJumpEdges, edge, keyFn)) {
          addedJumpEdge = edge;
        }
        if (this._addUniqueEdge(this.state.globalAtlas.storyJumpEdges, edge, keyFn)) {
          addedGlobalJumpEdge = edge;
        }
      }
    }

    const ev = {
      id: makeId('ev'),
      ts: Date.now(),
      type: 'move',
      reason,
      playerId: p.id,
      playerName: p.name,
      fromLocId: fromId,
      toLocId: toId,
      dir,
      cost,
      uid,
      label,
      wasNewInSession,
      previousVisitAt,
      visitAt: this.state.globalAtlas.visitedLocations[toId].lastVisitedAt,
      addedDepartEdge,
      addedGlobalDepartEdge,
      addedJumpEdge,
      addedGlobalJumpEdge,
    };
    s.timeline.push(ev);
    s.updatedAt = ev.ts;
    this._save();
    return ev;
  }

  recordStoryReveal({
    locId = null,
    book,
    entry,
    uid,
    heading = '',
    cost = null,
    direction = '',
    actionUid = null,
    repeatable = false,
    region = null,
  }) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p) return null;

    const effectiveLoc = locId !== null ? Number(locId) : p.currentLocation;
    let addedAction = false;
    if (actionUid && effectiveLoc !== null && !repeatable) {
      if (!s.usedLocationActions[effectiveLoc]) s.usedLocationActions[effectiveLoc] = [];
      if (!s.usedLocationActions[effectiveLoc].includes(actionUid)) {
        s.usedLocationActions[effectiveLoc].push(actionUid);
        addedAction = true;
      }
    }
    // Only reveal region letter when consulting the Look book (per Vantage rulebook!)
    let revealedRegion = false;
    let addedGlobalRegion = false;
    if (book === 'look' && region && effectiveLoc !== null) {
      if (!s.revealedRegions) s.revealedRegions = {};
      if (!s.revealedRegions[String(effectiveLoc)]) {
        s.revealedRegions[String(effectiveLoc)] = region;
        revealedRegion = true;
      }
      if (!this.state.globalAtlas.revealedRegions) this.state.globalAtlas.revealedRegions = {};
      if (!this.state.globalAtlas.revealedRegions[String(effectiveLoc)]) {
        this.state.globalAtlas.revealedRegions[String(effectiveLoc)] = region;
        addedGlobalRegion = true;
      }
      if (this.state.globalAtlas.visitedLocations[effectiveLoc]) {
        this.state.globalAtlas.visitedLocations[effectiveLoc].region = region;
      }
    }

    const ev = {
      id: makeId('ev'),
      ts: Date.now(),
      type: 'story',
      playerId: p.id,
      playerName: p.name,
      locId: effectiveLoc,
      book,
      entry,
      uid,
      heading,
      cost,
      direction,
      actionUid: addedAction ? actionUid : null,
      revealedRegion: revealedRegion ? region : null,
      addedGlobalRegion,
    };
    s.timeline.push(ev);
    s.updatedAt = ev.ts;
    this._save();
    return ev;
  }

  addManualNote(text) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p || !text.trim()) return null;
    const ev = {
      id: makeId('ev'),
      ts: Date.now(),
      type: 'note',
      playerId: p.id,
      playerName: p.name,
      locId: p.currentLocation,
      text: text.trim(),
    };
    s.timeline.push(ev);
    s.updatedAt = ev.ts;
    this._save();
    return ev;
  }

  updateTracker(stat, delta) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p || !(stat in p.trackers)) return null;
    const prevVal = p.trackers[stat];
    const nextVal = Math.max(0, Math.min(12, prevVal + Number(delta)));
    if (nextVal === prevVal) return nextVal;
    p.trackers[stat] = nextVal;
    s.timeline.push({
      id: makeId('ev'),
      ts: Date.now(),
      type: 'tracker',
      playerId: p.id,
      playerName: p.name,
      stat,
      prevVal,
      nextVal,
    });
    s.updatedAt = Date.now();
    this._save();
    return nextVal;
  }

  addCardToZone(zone, cardId) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p || !p.cards[zone]) return { added: false };
    const id = Number(cardId);
    if (!Number.isFinite(id)) return { added: false };
    if (p.cards[zone].includes(id)) return { added: false, duplicate: true };
    p.cards[zone].push(id);
    s.timeline.push({
      id: makeId('ev'),
      ts: Date.now(),
      type: 'card',
      op: 'add',
      zone,
      cardId: id,
      playerId: p.id,
      playerName: p.name,
    });
    s.updatedAt = Date.now();
    this._save();
    return {
      added: true,
      gridCount: p.cards.grid.length,
      gridFull: zone === 'grid' && p.cards.grid.length === 8,
      gridOverflow: zone === 'grid' && p.cards.grid.length > 8,
    };
  }

  removeCardFromZone(zone, cardId) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p || !p.cards[zone]) return false;
    const id = Number(cardId);
    if (!p.cards[zone].includes(id)) return false;
    p.cards[zone] = p.cards[zone].filter((x) => x !== id);
    s.timeline.push({
      id: makeId('ev'),
      ts: Date.now(),
      type: 'card',
      op: 'remove',
      zone,
      cardId: id,
      playerId: p.id,
      playerName: p.name,
    });
    s.updatedAt = Date.now();
    this._save();
    return true;
  }

  updateCardBoost(cardId, delta) {
    const s = this.getActiveSession();
    const p = this.getActivePlayer(s);
    if (!s || !p) return 0;
    if (!p.cardBoosts) p.cardBoosts = {};
    const k = String(Number(cardId));
    const next = Math.max(0, Math.min(10, (p.cardBoosts[k] || 0) + Number(delta)));
    const prevVal = p.cardBoosts[k] || 0;
    if (next === prevVal) return next;
    s.timeline.push({
      type: 'boost',
      id: makeId('ev'),
      ts: Date.now(),
      playerId: p.id,
      playerName: p.name,
      cardId: k,
      prevVal,
    });
    if (next === 0) delete p.cardBoosts[k];
    else p.cardBoosts[k] = next;
    s.updatedAt = Date.now();
    this._save();
    return next;
  }

  /**
   * Undo the most recent event (or a specific eventId if it is the latest).
   * Rolls back BOTH session AND globalAtlas cleanly!
   */
  undoEvent(eventId = null) {
    const s = this.getActiveSession();
    if (!s || s.timeline.length === 0) return null;
    const last = s.timeline[s.timeline.length - 1];
    if (eventId && last.id !== eventId) return null;

    s.timeline.pop();
    const p = s.players.find((pl) => pl.id === last.playerId);

    if (last.type === 'move' && p) {
      p.currentLocation = last.fromLocId;
      if (last.wasNewInSession) {
        s.visitedLocations = s.visitedLocations.filter((id) => id !== last.toLocId);
      }
      // ALWAYS decrement global visitCount on move undo (even when not first visit in session)
      const g = this.state.globalAtlas.visitedLocations[last.toLocId];
      if (g) {
        g.visitCount = Math.max(0, g.visitCount - 1);
        if (g.visitCount === 0) delete this.state.globalAtlas.visitedLocations[last.toLocId];
        else if (last.previousVisitAt != null && g.lastVisitedAt === last.visitAt)
          g.lastVisitedAt = last.previousVisitAt;
      }
      if (last.addedDepartEdge) {
        const k = `${last.addedDepartEdge.from}:${last.addedDepartEdge.dir}:${last.addedDepartEdge.to}`;
        s.discoveredDepartEdges = s.discoveredDepartEdges.filter((e) => `${e.from}:${e.dir}:${e.to}` !== k);
      }
      if (last.addedGlobalDepartEdge) {
        const k = `${last.addedGlobalDepartEdge.from}:${last.addedGlobalDepartEdge.dir}:${last.addedGlobalDepartEdge.to}`;
        this.state.globalAtlas.discoveredDepartEdges = this.state.globalAtlas.discoveredDepartEdges.filter(
          (e) => `${e.from}:${e.dir}:${e.to}` !== k,
        );
      }
      if (last.addedJumpEdge) {
        const k = `${last.addedJumpEdge.from}:${last.addedJumpEdge.to}:${last.addedJumpEdge.uid || ''}`;
        s.storyJumpEdges = s.storyJumpEdges.filter((e) => `${e.from}:${e.to}:${e.uid || ''}` !== k);
      }
      if (last.addedGlobalJumpEdge) {
        const k = `${last.addedGlobalJumpEdge.from}:${last.addedGlobalJumpEdge.to}:${last.addedGlobalJumpEdge.uid || ''}`;
        this.state.globalAtlas.storyJumpEdges = this.state.globalAtlas.storyJumpEdges.filter(
          (e) => `${e.from}:${e.to}:${e.uid || ''}` !== k,
        );
      }
    } else if (last.type === 'story') {
      if (last.actionUid && last.locId !== null) {
        const arr = s.usedLocationActions[last.locId];
        if (arr) {
          s.usedLocationActions[last.locId] = arr.filter((u) => u !== last.actionUid);
        }
      }
      if (last.revealedRegion && last.locId !== null) {
        if (s.revealedRegions) delete s.revealedRegions[String(last.locId)];
        if (last.addedGlobalRegion && this.state.globalAtlas.revealedRegions) {
          delete this.state.globalAtlas.revealedRegions[String(last.locId)];
          if (this.state.globalAtlas.visitedLocations[last.locId]) {
            this.state.globalAtlas.visitedLocations[last.locId].region = null;
          }
        }
      }
    } else if (last.type === 'boost' && p) {
      if (last.prevVal) p.cardBoosts[last.cardId] = last.prevVal;
      else delete p.cardBoosts[last.cardId];
    } else if (last.type === 'tracker' && p) {
      p.trackers[last.stat] = last.prevVal;
    } else if (last.type === 'card' && p) {
      if (last.op === 'add') {
        p.cards[last.zone] = (p.cards[last.zone] || []).filter((x) => x !== last.cardId);
      } else if (last.op === 'remove') {
        if (!p.cards[last.zone].includes(last.cardId)) p.cards[last.zone].push(last.cardId);
      }
    }

    // Other sessions may independently have learned the same transition
    // or region, even if the event being undone was first globally.
    if (last.type === 'story' || last.addedDepartEdge || last.addedJumpEdge) {
      const atlas = this.state.globalAtlas;
      atlas.revealedRegions = {};
      atlas.discoveredDepartEdges = [];
      atlas.storyJumpEdges = [];
      for (const game of this.state.sessions) {
        Object.assign(atlas.revealedRegions, game.revealedRegions);
        for (const e of game.discoveredDepartEdges)
          this._addUniqueEdge(atlas.discoveredDepartEdges, e, (t) => [t.from, t.dir, t.to].join(':'));
        for (const e of game.storyJumpEdges)
          this._addUniqueEdge(atlas.storyJumpEdges, e, (t) => [t.from, t.to, t.uid].join(':'));
      }
      for (const [id, g] of Object.entries(atlas.visitedLocations)) g.region = atlas.revealedRegions[id] || null;
    }
    s.updatedAt = Date.now();
    this._save();
    return last;
  }

  setDifficulty(value) {
    const s = this.getActiveSession();
    const v = Number(value);
    if (!s || !Number.isFinite(v) || v < 1 || v > 10) return null;
    s.difficultyValue = v;
    for (const p of s.players || []) {
      p.trackers = { time: v, morale: v, health: v };
    }
    s.updatedAt = Date.now();
    this._save();
    return s;
  }

  setPlayerCharacter(characterId) {
    const p = this.getActivePlayer();
    if (!p) return null;
    p.characterId = characterId ? Number(characterId) : null;
    const s = this.getActiveSession();
    if (s) s.updatedAt = Date.now();
    this._save();
    return p;
  }

  setMission(missionId) {
    const s = this.getActiveSession();
    if (!s) return null;
    s.missionId = String(missionId || '').trim();
    s.updatedAt = Date.now();
    this._save();
    return s;
  }

  addDestiny(destinyId) {
    const s = this.getActiveSession();
    const clean = String(destinyId || '').trim();
    if (!s || !clean) return null;
    if (!Array.isArray(s.destinyIds)) s.destinyIds = [];
    if (!s.destinyIds.includes(clean)) {
      s.destinyIds.push(clean);
      s.updatedAt = Date.now();
      this._save();
    }
    return s;
  }

  removeDestiny(destinyId) {
    const s = this.getActiveSession();
    if (!s || !Array.isArray(s.destinyIds)) return null;
    s.destinyIds = s.destinyIds.filter((x) => String(x) !== String(destinyId));
    s.updatedAt = Date.now();
    this._save();
    return s;
  }

  addQuickMarker(locId, tag, extraNote = '') {
    const cur = this.getNodeAnnotation(locId);
    const cleanTag = String(tag || '').trim();
    const tags = [...(cur.tags || [])];
    if (cleanTag && !tags.includes(cleanTag)) tags.push(cleanTag);
    const note = extraNote ? (cur.note ? `${cur.note}；${extraNote}` : extraNote) : cur.note || '';
    this.setNodeAnnotation(locId, { tags, note });
    return this.getNodeAnnotation(locId);
  }

  removeQuickMarker(locId, tag) {
    const cur = this.getNodeAnnotation(locId);
    const tags = (cur.tags || []).filter((t) => t !== tag);
    this.setNodeAnnotation(locId, { tags, note: cur.note || '' });
    return this.getNodeAnnotation(locId);
  }

  setNodeAnnotation(locId, { tags = [], note = '' }) {
    const id = String(Number(locId));
    const cleanTags = tags.map((t) => t.trim()).filter(Boolean);
    const cleanNote = (note || '').trim();
    if (cleanTags.length === 0 && !cleanNote) {
      delete this.state.globalAtlas.nodeNotes[id];
    } else {
      this.state.globalAtlas.nodeNotes[id] = { tags: cleanTags, note: cleanNote };
    }
    this._save();
  }

  getNodeAnnotation(locId) {
    return this.state.globalAtlas.nodeNotes[String(Number(locId))] || { tags: [], note: '' };
  }

  getLocationStamp(locId) {
    if (locId == null) return null;
    return this.state.globalAtlas.nodeStamps?.[String(Number(locId))] || null;
  }

  setLocationStamp(locId, stampId) {
    const idNum = Number(locId);
    if (!Number.isFinite(idNum)) return null;
    const key = String(idNum);
    if (!this.state.globalAtlas.nodeStamps) this.state.globalAtlas.nodeStamps = {};
    if (!stampId) {
      delete this.state.globalAtlas.nodeStamps[key];
      this._save();
      return null;
    }
    const clean = String(stampId).trim();
    if (!isValidStampId(clean)) return this.state.globalAtlas.nodeStamps[key] || null;
    this.state.globalAtlas.nodeStamps[key] = clean;
    this._save();
    return clean;
  }

  finishSession({ endingType = 'mission_victory', endingCode = '', summary = '' } = {}) {
    const s = this.getActiveSession();
    if (!s) return null;
    const now = Date.now();
    s.elapsedSec = this.getElapsedSec(s, now);
    s.timerRunning = false;
    s.timerStartedAt = null;
    s.status = 'finished';
    s.ending = {
      endingType,
      endingCode: String(endingCode || '').trim(),
      summary: String(summary || '').trim(),
      finishedAt: now,
    };
    s.updatedAt = now;
    this._save();
    return s;
  }

  exportJson() {
    return JSON.stringify(this.state, null, 2);
  }

  importJson(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) {
      throw new Error('无效的备份 JSON 格式');
    }
    this.state = {
      ...this._defaultState(),
      ...parsed,
      globalAtlas: {
        ...this._defaultState().globalAtlas,
        ...(parsed.globalAtlas || {}),
      },
    };
    this._save();
    return this.state;
  }
}
