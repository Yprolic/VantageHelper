import { defineStore } from 'pinia';
import { ref, computed, shallowRef, reactive } from 'vue';
import { DataStore, BOOK_LABELS, formatLocNumber } from '../core/dataStore.js';
import { SessionStore } from '../core/sessionStore.js';
import { DisclosureController } from '../core/disclosure.js';
import { buildAtlasView, explored, findShortestPath, searchNodes } from '../core/atlasGraph.js';
import { Opening, openingId } from '../core/opening.js';
import { Departure } from '../core/departure.js';
import { skills } from '../core/art.js';
import { getStampDef } from '../core/locationStamps.js';
import { formatSaveFilename, validateAndSummarizeSaveJson } from '../core/saveBackup.js';
import {
  copyTextToClipboard,
  dataUrl,
  exportJsonFile,
  openPdfDocument,
  pickJsonFile,
} from '../platform/index.js';
import { useMediaPackStore } from './mediaPack.js';

export const THEME_COLORS = {
  warm: '#f3edde',
  light: '#f8fbff',
  dark: '#111b33',
};

export function syncThemeColorMeta(themeName) {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  const color = THEME_COLORS[themeName] || THEME_COLORS.warm;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', color);
}

export const useGameStore = defineStore('game', () => {
  const ready = ref(false);
  const loadError = ref('');

  const db = shallowRef(null);
  // Track in-place edits to players and timelines even when object identity stays stable.
  const sessionStore = reactive(new SessionStore());
  const reader = shallowRef(null);
  const opening = new Opening();
  const departure = shallowRef(null);

  // Reactive revision counter to trigger computed updates after headless store mutations
  const rev = ref(0);
  const bump = () => {
    rev.value++;
  };

  // UI state
  const theme = ref(localStorage.getItem('atlas-theme') || 'warm');
  const mode = ref('session'); // 'session' | 'global' | 'browse'
  const activeTab = ref('book'); // 'book' | 'log' | 'session'
  const selectedBook = ref('move');
  const selectedNodeId = ref(null);
  const routeTargetId = ref(null);
  const routeMetric = ref('steps'); // 'steps' | 'cost'
  const isHistoryRead = ref(false);
  const cardFilterEnabled = ref(true); // #3 calibrated filter ON by default

  // Location card overlay state: 'hidden' | 'small' | 'compact' | 'large'
  const cardExpandedId = ref(null);
  const foldedPlayers = reactive(new Map());
  const cardCollapsed = computed({
    get() {
      const id = activePlayer.value?.id;
      return foldedPlayers.get(id) ?? (globalThis.sessionStorage?.getItem('vantage-card-folded:' + id) === 'yes');
    },
    set(value) {
      const id = activePlayer.value?.id;
      if (!id) return;
      foldedPlayers.set(id, value);
      const key = 'vantage-card-folded:' + id;
      if (value) globalThis.sessionStorage?.setItem(key, 'yes');
      else globalThis.sessionStorage?.removeItem(key);
    },
  });
  const lastArrivalEventId = ref(null);

  // Toast notification
  const toastMessage = ref('');
  let toastTimer = null;
  function toast(msg) {
    toastMessage.value = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMessage.value = '';
    }, 3200);
  }

  // Camera fly request signal
  const flyRequest = ref(null);
  function requestFly(locId, zoom = 1, instant = false) {
    flyRequest.value = { locId, zoom, instant, seq: Date.now() + Math.random() };
  }

  async function init() {
    try {
      const res = await fetch(dataUrl('data/app-data.json'));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      db.value = new DataStore(raw);
      reader.value = new DisclosureController(db.value);
      departure.value = new Departure(sessionStore, db.value);
      if (!sessionStore.getActiveSession()) {
        sessionStore.createSession({ name: 'Solo 探索', players: [{ name: 'Solo 玩家', characterId: 1435 }] });
      }
      document.documentElement.dataset.theme = theme.value;
      syncThemeColorMeta(theme.value);
      ready.value = true;
      bump();
      await useMediaPackStore().refresh();
    } catch (err) {
      loadError.value = String(err?.message || err);
    }
  }

  // Computed snapshots
  const activeSession = computed(() => {
    void rev.value;
    return sessionStore.getActiveSession();
  });

  const activePlayer = computed(() => {
    void rev.value;
    return sessionStore.getActivePlayer();
  });

  const isArchived = computed(() => {
    const s = activeSession.value;
    return Boolean(s && (s.status !== 'active' || s.ending));
  });

  const isBrowseMode = computed(() => mode.value === 'browse');

  function ensureActiveSession() {
    if (isBrowseMode.value) {
      toast('当前处于浏览模式（只读），请切回「仅本局」或「跨局叠加」继续探索');
      return false;
    }
    if (!isArchived.value) return true;
    toast('当前对局已归档，请切换或新建进行中对局');
    return false;
  }

  const currentLocId = computed(() => activePlayer.value?.currentLocation ?? null);

  const sessions = computed(() => {
    void rev.value;
    return sessionStore.state.sessions;
  });

  const characters = computed(() => {
    if (!db.value) return [];
    return db.value.getCharacters();
  });

  const graph = computed(() => {
    void rev.value;
    if (!db.value) return { mode: mode.value, nodes: [], edges: [], sessionTrail: [], stats: { visitedCount: 0, fogCount: 0, stubCount: 0, edgeCount: 0 } };
    return buildAtlasView(db.value, activeSession.value, sessionStore.state.globalAtlas, mode.value);
  });

  const globalVisitedCount = computed(() => {
    void rev.value;
    return Object.keys(sessionStore.state.globalAtlas.visitedLocations || {}).length;
  });

  const nodeById = computed(() => new Map(graph.value.nodes.map((n) => [n.id, n])));

  function isKnown(id) {
    const n = nodeById.value.get(Number(id));
    return Boolean(n && explored(n));
  }

  function isVisitedInActiveSession(id) {
    const numId = Number(id);
    const s = activeSession.value;
    if (!s || !Number.isFinite(numId)) return false;
    if (s.visitedLocations?.includes(numId)) return true;
    return Boolean(s.players?.some((p) => Number(p.currentLocation) === numId));
  }

  /**
   * Strict spoiler-safe & mode-aware location card inspection permission:
   * - `browse`: any historically visited location in globalAtlas (or active session).
   * - `session` & `global`: ONLY locations visited in the active session (including archived active session).
   *   In `global` mode, `past` nodes from other sessions NEVER open card artwork.
   */
  function canInspectLocationCard(id) {
    const numId = Number(id);
    if (!db.value || !Number.isInteger(numId) || numId < 8 || !db.value.getLocation(numId)) return false;
    if (mode.value === 'browse') {
      return Boolean(
        sessionStore.state.globalAtlas.visitedLocations?.[numId] || isVisitedInActiveSession(numId),
      );
    }
    return isVisitedInActiveSession(numId);
  }

  function inspectLocationCard(id) {
    const numId = Number(id);
    if (canInspectLocationCard(numId)) {
      cardExpandedId.value = numId;
      return true;
    }
    if (mode.value === 'global' && isKnown(numId)) {
      toast('跨局叠加仅显示过往路径，需本局踏足或切至「浏览」模式查看原图');
      return false;
    }
    return false;
  }

  function getSafeLocation(id) {
    if (!db.value || !isKnown(id)) return null;
    const s = activeSession.value;
    const regionRevealed = Boolean(
      s?.revealedRegions?.[String(id)] ||
        ((mode.value === 'global' || mode.value === 'browse') &&
          sessionStore.state.globalAtlas.revealedRegions?.[String(id)]),
    );
    return db.value.getLocationSafeSummary(id, {
      usedActionUids: s?.usedLocationActions?.[id] || [],
      regionRevealed,
    });
  }

  const currentSafeLocation = computed(() => {
    void rev.value;
    return currentLocId.value != null ? getSafeLocation(currentLocId.value) : null;
  });

  const routeResult = computed(() => {
    void rev.value;
    if (!routeTargetId.value || currentLocId.value == null) return null;
    if (!isKnown(routeTargetId.value)) return null;
    return findShortestPath(graph.value, currentLocId.value, routeTargetId.value, routeMetric.value);
  });

  const readerState = computed(() => {
    void rev.value;
    return reader.value ? reader.value.getState() : { stage: 'IDLE', candidates: [] };
  });

  const openingState = computed(() => {
    void rev.value;
    return {
      step: opening.step,
      dice: [...opening.dice],
      result: opening.result,
      owner: opening.owner,
    };
  });

  const departureState = computed(() => {
    void rev.value;
    return {
      panel: departure.value?.panel || false,
      pending: departure.value?.pending || null,
    };
  });

  const inspectedCardId = computed(() => {
    void rev.value;
    const expanded = cardExpandedId.value;
    if (expanded != null && canInspectLocationCard(expanded)) return Number(expanded);
    return null;
  });

  const cardMode = computed(() => {
    if (inspectedCardId.value != null) return 'large';
    if (isBrowseMode.value) return 'hidden';
    if (currentLocId.value == null || !isKnown(currentLocId.value)) return 'hidden';
    return cardCollapsed.value ? 'compact' : 'small';
  });

  const activeCardLocation = computed(() => {
    if (inspectedCardId.value != null) {
      return getSafeLocation(inspectedCardId.value);
    }
    if (isBrowseMode.value) return null;
    const id = currentLocId.value;
    return id != null ? getSafeLocation(id) : null;
  });

  const isViewingOtherCard = computed(
    () => inspectedCardId.value != null && inspectedCardId.value !== currentLocId.value,
  );

  const activeCardContextLabel = computed(() => {
    if (inspectedCardId.value == null) return '';
    if (isBrowseMode.value) {
      return inspectedCardId.value === currentLocId.value ? '当前位置' : '历史图鉴';
    }
    if (inspectedCardId.value !== currentLocId.value) return '本局已访';
    return '';
  });

  const recentDirectMove = computed(() => {
    void rev.value;
    const s = activeSession.value;
    const p = activePlayer.value;
    if (!s || !p) return null;
    const last = s.timeline.at(-1);
    return last?.reason === 'direct_move' && last.playerId === p.id && last.toLocId === p.currentLocation ? last : null;
  });

  // Actions
  function setTheme(next) {
    theme.value = next;
    localStorage.setItem('atlas-theme', next);
    document.documentElement.dataset.theme = next;
    syncThemeColorMeta(next);
  }

  function setMode(next) {
    if (!['session', 'global', 'browse'].includes(next)) return;
    mode.value = next;
    selectedNodeId.value = null;
    routeTargetId.value = null;
    cardExpandedId.value = null;
    resetReader();
    bump();
    if (next === 'browse') {
      const target =
        (currentLocId.value != null && isKnown(currentLocId.value) ? currentLocId.value : null) ??
        graph.value.nodes.find(explored)?.id ??
        null;
      if (target != null) requestFly(target, 0.85, false);
    } else if (currentLocId.value != null) {
      requestFly(currentLocId.value, 1, false);
    }
  }

  function setTab(next) {
    activeTab.value = next;
  }

  function resetReader() {
    reader.value?.cancelOrUndo();
    opening.clear();
    departure.value?.clear();
    isHistoryRead.value = false;
    bump();
  }

  function openOpeningGuide(step = 0) {
    resetReader();
    opening.open(step, sessionStore);
    activeTab.value = 'book';
    selectedNodeId.value = null;
    bump();
  }

  function chooseOpeningDie(index, faceVal) {
    opening.choose(index, faceVal);
    bump();
  }

  function applyOpeningMission(missionId) {
    if (!ensureActiveSession()) return;
    if (!missionId) return;
    sessionStore.setMission(String(missionId));
    toast(`已登记初始使命 #${missionId}`);
    bump();
  }

  function confirmOpeningLanding() {
    if (!ensureActiveSession()) return;
    const ev = opening.land(sessionStore, db.value);
    if (!ev) return;
    mode.value = 'session';
    finishMove(ev);
  }

  function finishMove(ev) {
    if (!ev) return;
    resetReader();
    selectedNodeId.value = null;
    routeTargetId.value = null;
    activeTab.value = 'book';
    if (ev.id !== lastArrivalEventId.value && ev.toLocId !== ev.fromLocId) {
      lastArrivalEventId.value = ev.id;
      cardCollapsed.value = false;
      cardExpandedId.value = ev.toLocId;
    }
    bump();
    requestFly(ev.toLocId, 1, false);
  }

  const canFollowStory = computed(() => {
    const { stage, revealedEntry: entry } = readerState.value;
    if (isArchived.value || isHistoryRead.value || stage !== 'L3_RESULT' || !entry || currentLocId.value == null)
      return false;
    // A location story belongs to its printed origin. Secrets and non-location cards have their own numbering.
    return entry.book === 'secrets' || !db.value.getLocation(entry.entry) || entry.entry === currentLocId.value;
  });

  const returnLocation = computed(() => {
    const entry = readerState.value.revealedEntry;
    if (!/返回你最初进入/.test(entry?.text || '')) return null;
    return [...(activeSession.value?.timeline || [])].reverse().find((ev) =>
      ev.playerId === activePlayer.value?.id && ev.type === 'move' &&
      db.value.getLocation(ev.toLocId)?.atlas?.z === -3 && db.value.getLocation(ev.fromLocId)?.atlas?.z !== -3
    )?.fromLocId ?? null;
  });

  function moveToLocation(id, opts = {}) {
    if (!ensureActiveSession()) return null;
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId < 8 || !db.value?.getLocation(numId)) {
      toast('请核对已抵达的地点编号');
      return null;
    }
    // Manual registration is only available before the first landing.
    let move;
    if (opts.reason === 'manual_set' && currentLocId.value == null) {
      move = { reason: 'manual_set' };
    } else {
      const entry = readerState.value.revealedEntry;
      if (!canFollowStory.value || opts.uid !== entry.uid) return null;
      if (!entry.refs?.locations?.includes(numId) && numId !== returnLocation.value) return null;
      move = {
        reason: entry.book === 'depart' ? 'depart_star' : 'story_jump',
        uid: entry.uid,
        dir: entry.direction || '',
        cost: entry.cost ?? null,
      };
    }
    const ev = sessionStore.movePlayerTo(numId, move);
    finishMove(ev);
    return ev;
  }

  function openDeparturePanel() {
    if (!ensureActiveSession()) {
      resetReader();
      return;
    }
    resetReader();
    if (departure.value) departure.value.panel = true;
    activeTab.value = 'book';
    bump();
  }

  function chooseExitDirection(direction) {
    if (!ensureActiveSession()) return;
    const exit = currentSafeLocation.value?.exits?.[direction];
    if (!exit) return;
    if (exit.availability === 'storybook') {
      openStoryEntry({
        book: 'depart',
        entry: currentLocId.value,
        source: 'depart_star',
        preferredDirection: exit.short,
        contextLocId: currentLocId.value,
      });
      return;
    }
    if (exit.availability === 'direct_adjacent') {
      resetReader();
      selectedNodeId.value = null;
      if (departure.value?.preview(direction)) {
        activeTab.value = 'book';
        bump();
      }
    }
  }

  function confirmDirectDeparture() {
    if (!ensureActiveSession()) {
      departure.value?.clear();
      bump();
      return null;
    }
    const ev = departure.value?.confirm();
    if (ev) {
      finishMove(ev);
      return ev;
    }
    bump();
    toast('当前移动预览已失效，请重新选择方向');
    return null;
  }

  function handleCanvasNodePick(node) {
    if (!node) {
      selectedNodeId.value = null;
      return;
    }

    // Browse mode: clicking any historically visited location opens its card in read-only gallery view.
    if (isBrowseMode.value) {
      if (explored(node) && canInspectLocationCard(node.id)) {
        selectedNodeId.value = node.id;
        cardExpandedId.value = node.id;
      }
      return;
    }

    // Current location always opens its card directly (active or archived).
    if (node.id === currentLocId.value) {
      cardExpandedId.value = currentLocId.value;
      return;
    }

    // Archived session: allow read-only inspection of ANY location visited in this archived session;
    // block cross-session `past` nodes and unvisited fog cleanly.
    if (isArchived.value) {
      if (isVisitedInActiveSession(node.id) && canInspectLocationCard(node.id)) {
        cardExpandedId.value = node.id;
        return;
      }
      if (mode.value === 'global' && explored(node)) {
        toast('跨局叠加仅显示过往路径，切至「浏览」模式可查看全部历史原图');
        return;
      }
      ensureActiveSession();
      return;
    }

    // Active session (`session` or `global`):
    // 1. Direct exits (including revisiting an adjacent visited card) keep sealed departure / move preview.
    const direction = departure.value?.directionFor(node);
    if (direction) {
      cardExpandedId.value = null;
      chooseExitDirection(direction);
      return;
    }

    // 2. Non-direct location visited earlier in THIS session -> open its card directly (read-only).
    if (isVisitedInActiveSession(node.id) && canInspectLocationCard(node.id)) {
      if (departure.value?.pending) resetReader();
      cardExpandedId.value = node.id;
      return;
    }

    // 3. Cross-session `past` node in `global` mode -> strictly forbid card viewing, show gentle guidance.
    if (mode.value === 'global' && explored(node)) {
      if (departure.value?.pending) resetReader();
      toast('跨局叠加仅显示过往路径，需本局踏足或切至「浏览」模式查看原图');
      return;
    }

    // 4. Remote unvisited fog / star stub -> no movement and never leak artwork.
    if (departure.value?.pending) resetReader();
    toast('当前位置没有通往该地点的直接出口');
  }

  function openStoryEntry(args) {
    departure.value?.clear();
    opening.clear();
    isHistoryRead.value = false;
    activeTab.value = 'book';
    const st = reader.value.open(args);
    if (st.error) {
      reader.value.cancelOrUndo();
      toast(st.error || '暂无可查条目，请核对编号与书目');
      bump();
      return st;
    }
    if (st.stage === 'L3_RESULT') commitRevealedStory();
    else bump();
    return st;
  }

  function openLocationAction(actionObj, locId = currentLocId.value) {
    if (!actionObj) return;
    openStoryEntry({
      book: actionObj.book,
      entry: actionObj.entry,
      eventUid: actionObj.event_uid,
      actionUid: locId === currentLocId.value ? actionObj.action_uid : null,
      source: 'location_action',
      contextLocId: locId,
      repeatable: actionObj.repeatable,
      alreadyUsedAction: sessionStore.hasUsedLocationActionLimit(locId),
    });
  }

  function openSkillAction(skillIndex) {
    const bookCode = skills[skillIndex];
    const loc = currentSafeLocation.value;
    if (!bookCode) return;
    const action = loc?.actions.find((a) => a.book === bookCode);
    if (action) return openLocationAction(action);

    // Missing card links can still have a matching book entry. Skip OCR placeholders.
    selectedBook.value = bookCode;
    const entries = loc ? db.value.lookupBookEntries(bookCode, loc.id) : [];
    if (entries.length && entries.every((e) => e.page_source === 'ocr_exact' && e.cost != null && e.heading && e.text)) {
      return openStoryEntry({
        book: bookCode,
        entry: loc.id,
        source: 'location_action',
        contextLocId: loc.id,
        actionUid: entries.length === 1 ? entries[0].uid : null,
        alreadyUsedAction: sessionStore.hasUsedLocationActionLimit(loc.id),
      });
    }
    resetReader();
    activeTab.value = 'book';
    if (loc) toast(`已打开${BOOK_LABELS[bookCode]}，请按物品或效果输入编号`);
  }

  function manualLookup(bookCode, rawId, confirmed = false) {
    const trimmed = String(rawId ?? '').trim();
    if (openingId(trimmed) !== null) {
      openOpeningGuide(openingId(trimmed));
      return;
    }
    const id = Number(trimmed);
    if (!Number.isInteger(id) || id <= 0) {
      toast('请输入有效的数字编号');
      return;
    }
    if (bookCode === 'card') {
      isHistoryRead.value = false;
      activeTab.value = 'book';
      departure.value?.clear();
      opening.clear();
      const st = reader.value.openCardActions(id, { excludeSecrets: false });
      if (st.error) {
        reader.value.cancelOrUndo();
        toast('该卡牌没有可查故事条目');
      }
      bump();
      return;
    }
    if (bookCode === 'depart' && id === currentLocId.value) {
      openDeparturePanel();
      return;
    }
    openStoryEntry({
      book: bookCode,
      entry: id,
      contextLocId: isKnown(id) ? id : null,
      source: confirmed ? 'ref_jump' : 'free_lookup',
    });
  }

  function selectBranch(uid) {
    const st = reader.value.selectBranch(uid);
    if (st.stage === 'L3_RESULT') commitRevealedStory();
    else bump();
  }

  function revealStoryResult() {
    const st = reader.value.revealResult();
    if (st.stage === 'L3_RESULT') commitRevealedStory();
    else bump();
  }

  function backToL1() {
    reader.value.backToL1();
    bump();
  }

  function commitRevealedStory() {
    const st = reader.value.getState();
    const e = st.revealedEntry;
    if (!e || st.committedEventId || isArchived.value || isBrowseMode.value) {
      bump();
      return;
    }
    // M1: Only the purple Look storybook prints region letters (A-P) on location entries.
    const regionLocId = e.book === 'look' && isKnown(e.entry) ? e.entry : null;
    const loc = st.contextLocId ?? regionLocId;
    const ev = sessionStore.recordStoryReveal({
      book: e.book,
      entry: e.entry,
      uid: e.uid,
      heading: e.heading || '',
      cost: e.cost,
      direction: e.direction,
      locId: loc,
      actionUid: st.actionUid,
      repeatable: st.repeatable,
      region: regionLocId != null ? db.value.getLocation(regionLocId)?.region || null : null,
    });
    reader.value.markCommitted(ev.id);
    bump();
  }

  function reopenHistoryEntry(ev) {
    if (!ev || ev.type !== 'story' || !ev.uid) return;
    const entry = db.value.getEntry(ev.uid);
    if (!entry) return toast('未找到该历史条目');
    resetReader();
    isHistoryRead.value = true;
    activeTab.value = 'book';
    reader.value.state = {
      ...reader.value._emptyState(),
      stage: 'L3_RESULT',
      book: entry.book,
      bookLabel: BOOK_LABELS[entry.book] || entry.book,
      entryNum: entry.entry,
      contextLocId: ev.locId ?? null,
      selectedUid: entry.uid,
      selectedMeta: {
        uid: entry.uid,
        heading: entry.heading || '',
        direction: entry.direction || '',
        directionLabel: entry.direction || '',
        cost: entry.cost,
        costHint: '',
      },
      revealedEntry: entry,
      committedEventId: ev.id,
    };
    bump();
  }

  function undoLastEvent(eventId = null) {
    if (!ensureActiveSession()) return;
    const undone = sessionStore.undoEvent(eventId);
    if (!undone) {
      toast('没有可撤销的操作');
      return;
    }
    resetReader();
    if (cardExpandedId.value !== currentLocId.value) {
      cardExpandedId.value = null;
    }
    toast('已撤销上一步');
  }

  // Session & Tracker mutations
  function createNewSession(opts) {
    sessionStore.createSession(opts);
    resetReader();
    selectedNodeId.value = null;
    routeTargetId.value = null;
    cardExpandedId.value = null;
    mode.value = 'session';
    activeTab.value = 'book';
    bump();
    toast('已创建新对局');
  }

  /**
   * Atomically commit a transient onboarding draft into sessionStore & localStorage
   * ONLY at the moment the player confirms landing (dual-dice landing or manual location).
   * Never touches sessionStore or localStorage before this call.
   */
  function commitSessionDraft(draft, landingLocId, reason = 'opening_landing') {
    const numId = Number(landingLocId);
    if (!Number.isInteger(numId) || numId < 8 || !db.value?.getLocation(numId)) {
      toast('请核对已抵达的地点编号');
      return null;
    }
    const diff = Number(draft?.difficultyValue) || 4;
    const rawPlayers =
      Array.isArray(draft?.players) && draft.players.length > 0
        ? draft.players
        : [{ name: 'Solo 玩家', characterId: 1435 }];
    const playersSpec = rawPlayers.map((p, idx) => ({
      name: String(p?.name || '').trim() || (rawPlayers.length === 1 ? 'Solo 玩家' : `玩家 ${idx + 1}`),
      characterId: p?.characterId != null && p.characterId !== '' ? Number(p.characterId) : null,
      startLocation: null,
    }));
    const draftName = String(draft?.name || '').trim();
    const draftMission = String(draft?.missionId || '').trim();

    const cur = sessionStore.getActiveSession();
    const canReuseBlank = Boolean(
      draft?.reuseBlankSession &&
        cur &&
        cur.status === 'active' &&
        !cur.ending &&
        (!cur.visitedLocations || cur.visitedLocations.length === 0) &&
        (!cur.timeline || cur.timeline.length === 0) &&
        (!cur.players || cur.players.every((p) => p.currentLocation == null)),
    );

    if (canReuseBlank) {
      if (draftName) cur.name = draftName;
      cur.difficultyValue = diff;
      cur.missionId = draftMission;
      const existingFirstId = cur.players?.[0]?.id;
      cur.players = playersSpec.map((p, idx) => ({
        id: idx === 0 && existingFirstId ? existingFirstId : `p_${Date.now().toString(36)}_${idx}`,
        name: p.name,
        characterId: p.characterId,
        currentLocation: null,
        trackers: { time: diff, morale: diff, health: diff },
        cards: { grid: [], reserve: [], supply: [] },
        cardBoosts: {},
      }));
      cur.activePlayerId = cur.players[0].id;
      cur.timerRunning = true;
      cur.timerStartedAt = Date.now();
      cur.elapsedSec = 0;
      cur.updatedAt = Date.now();
    } else {
      sessionStore.createSession({
        name: draftName,
        missionId: draftMission,
        difficultyValue: diff,
        players: playersSpec,
      });
    }

    const ev = sessionStore.movePlayerTo(numId, {
      reason: reason === 'manual_set' ? 'manual_set' : 'opening_landing',
    });
    if (!ev) return null;
    mode.value = 'session';
    finishMove(ev);
    return ev;
  }

  function switchSession(id) {
    sessionStore.setActiveSession(id);
    resetReader();
    selectedNodeId.value = null;
    routeTargetId.value = null;
    cardExpandedId.value = null;
    mode.value = 'session';
    bump();
    if (currentLocId.value != null) requestFly(currentLocId.value, 1, true);
  }

  function switchPlayer(id) {
    if (!ensureActiveSession()) return;
    sessionStore.setActivePlayer(id);
    cardExpandedId.value = null;
    resetReader();
    selectedNodeId.value = null;
    bump();
    if (currentLocId.value != null) requestFly(currentLocId.value, 1, false);
  }

  function setCharacter(charId) {
    if (!ensureActiveSession()) return;
    sessionStore.setPlayerCharacter(charId);
    bump();
  }

  function setDifficulty(val) {
    if (!ensureActiveSession()) return;
    sessionStore.setDifficulty(val);
    bump();
    toast(`已设定初始状态值：时间 / 士气 / 生命 = ${val}`);
  }

  function toggleTimer() {
    if (!ensureActiveSession()) return;
    sessionStore.toggleTimer();
    bump();
  }

  function updateTracker(stat, delta) {
    if (!ensureActiveSession()) return;
    sessionStore.updateTracker(stat, delta);
    bump();
  }

  function setMission(missionId) {
    if (!ensureActiveSession()) return;
    sessionStore.setMission(missionId);
    if (missionId) toast('已更新本局使命');
    bump();
  }

  function addDestiny(destinyId) {
    if (!ensureActiveSession()) return;
    sessionStore.addDestiny(destinyId);
    bump();
  }

  function removeDestiny(destinyId) {
    if (!ensureActiveSession()) return;
    sessionStore.removeDestiny(destinyId);
    bump();
  }

  function addCard(zone, cardId) {
    if (!ensureActiveSession()) return;
    const n = Number(cardId);
    if (!Number.isInteger(n) || n <= 0) return toast('请输入有效卡号');
    sessionStore.addCardToZone(zone, n);
    bump();
  }

  function removeCard(zone, cardId) {
    if (!ensureActiveSession()) return;
    sessionStore.removeCardFromZone(zone, Number(cardId));
    bump();
  }

  function updateBoost(cardId, delta) {
    if (!ensureActiveSession()) return;
    sessionStore.updateCardBoost(Number(cardId), delta);
    bump();
  }

  function addMemo(text) {
    if (!ensureActiveSession()) return;
    if (!String(text || '').trim()) return;
    sessionStore.addManualNote(text);
    bump();
  }

  function setNodeAnnotation(locId, payload) {
    if (!ensureActiveSession()) return;
    sessionStore.setNodeAnnotation(locId, payload);
    bump();
  }

  function addQuickMarker(locId, tag, extraNote = '') {
    if (!ensureActiveSession()) return;
    sessionStore.addQuickMarker(locId, tag, extraNote);
    bump();
    toast(`已为地点 ${formatLocNumber(locId)} 添加标记：${tag}`);
  }

  function removeQuickMarker(locId, tag) {
    if (!ensureActiveSession()) return;
    sessionStore.removeQuickMarker(locId, tag);
    bump();
  }

  function getLocationStamp(locId) {
    void rev.value;
    if (locId == null) return null;
    return sessionStore.getLocationStamp(locId);
  }

  function setLocationStamp(locId, stampId) {
    const numId = Number(locId);
    if (!Number.isInteger(numId) || numId < 8) return null;
    const exploredAnywhere =
      isKnown(numId) ||
      isVisitedInActiveSession(numId) ||
      Boolean(sessionStore.state.globalAtlas.visitedLocations?.[numId]);
    if (!exploredAnywhere) return null;

    const current = sessionStore.getLocationStamp(numId);
    const next = !stampId || current === stampId ? null : stampId;
    const saved = sessionStore.setLocationStamp(numId, next);
    bump();
    if (saved) {
      const def = getStampDef(saved);
      toast(`已为地点 ${formatLocNumber(numId)} 印上${def?.label || ''}标记`);
    } else if (current) {
      toast(`已清除地点 ${formatLocNumber(numId)} 的印章`);
    }
    return saved;
  }

  function finishCurrentSession(payload) {
    if (!ensureActiveSession()) return;
    sessionStore.finishSession(payload);
    resetReader();
    selectedNodeId.value = null;
    routeTargetId.value = null;
    toast('本局已归档');
  }

  function getSaveJson() {
    return sessionStore.exportJson();
  }

  function previewSaveImport(jsonText) {
    return validateAndSummarizeSaveJson(jsonText, db.value);
  }

  function applySaveImport(jsonText) {
    const check = validateAndSummarizeSaveJson(jsonText, db.value);
    if (!check.valid) {
      return { ok: false, error: check.error };
    }
    const prev = sessionStore.exportJson();
    try {
      sessionStore.importJson(check.normalizedJson);
      if (!sessionStore.getActiveSession()) {
        throw new Error('导入后未找到有效当前对局');
      }
      resetReader();
      selectedNodeId.value = null;
      routeTargetId.value = null;
      cardExpandedId.value = null;
      mode.value = 'session';
      bump();
      if (currentLocId.value != null) {
        requestFly(currentLocId.value, 1, true);
      }
      toast(
        `已导入 ${check.summary.sessionCount} 局存档（${check.summary.globalVisitedCount} 处历史已访地点）`,
      );
      return { ok: true, summary: check.summary };
    } catch (err) {
      sessionStore.importJson(prev);
      bump();
      return { ok: false, error: String(err?.message || '存档导入失败，已保留原存档') };
    }
  }

  async function exportBackup() {
    const filename = formatSaveFilename();
    const res = await exportJsonFile(sessionStore.exportJson(), filename);
    if (res?.cancelled) return res;
    if (res?.saved) {
      if (res.mode === 'android_app_dir' || res.mode === 'tauri_app_dir') {
        toast(`存档已保存至：${res.path}`);
      } else {
        toast(`存档已导出：${filename}`);
      }
    }
    return res;
  }

  async function copyBackupToClipboard() {
    const ok = await copyTextToClipboard(sessionStore.exportJson());
    if (ok) {
      toast('已复制存档 JSON 到剪贴板，可直接发给其他设备粘贴导入');
    } else {
      toast('复制失败，请使用「导出文件」保存备份');
    }
    return ok;
  }

  async function pickBackupFileText() {
    return pickJsonFile();
  }

  async function importBackup() {
    const text = await pickJsonFile();
    if (!text) return { ok: false, cancelled: true };
    const check = previewSaveImport(text);
    if (!check.valid) {
      toast(`存档无效：${check.error}`);
      return { ok: false, error: check.error };
    }
    const { sessionCount, globalVisitedCount } = check.summary;
    if (
      !window.confirm(
        `确认导入该存档？（共 ${sessionCount} 局记录、${globalVisitedCount} 处历史已访地点）将覆盖本机现有记录。`,
      )
    ) {
      return { ok: false, cancelled: true };
    }
    const res = applySaveImport(text);
    if (!res.ok) toast(res.error || '备份无效，已保留原存档');
    return res;
  }

  function openPdf(bookCode, page = 1) {
    const pdf = db.value?.getPdfs().find((p) => p.code === bookCode);
    page = Number.isSafeInteger(Number(page)) && Number(page) > 0 ? Number(page) : 1;
    if (!pdf?.pdf) return toast('未找到对应的 PDF 资源');
    const mediaPack = useMediaPackStore();
    if (!mediaPack.available) {
      toast('尚未导入离线资源包，请先导入以查看原书 PDF');
      mediaPack.openModal();
      return;
    }
    const res = openPdfDocument(pdf.pdf, page, { packStatus: mediaPack.status });
    if (res && typeof res.then === 'function') {
      res.then((outcome) => {
        if (!outcome) return;
        if (outcome.reason === 'missing_pack') {
          toast('尚未导入离线资源包，请先导入以查看原书 PDF');
          mediaPack.openModal();
        } else if (outcome.mode === 'android_external_hint' && outcome.message) {
          toast(outcome.message);
        } else if (outcome.ok === false && outcome.message) {
          toast(`打开 PDF 失败：${outcome.message}`);
        }
      });
    }
  }

  function searchMap(query) {
    return searchNodes(graph.value, query);
  }

  return {
    ready,
    loadError,
    db,
    sessionStore,
    theme,
    mode,
    activeTab,
    selectedBook,
    selectedNodeId,
    routeTargetId,
    routeMetric,
    isHistoryRead,
    cardFilterEnabled,
    cardExpandedId,
    cardCollapsed,
    toastMessage,
    flyRequest,
    activeSession,
    activePlayer,
    isArchived,
    isBrowseMode,
    currentLocId,
    globalVisitedCount,
    sessions,
    characters,
    graph,
    nodeById,
    currentSafeLocation,
    routeResult,
    readerState,
    openingState,
    departureState,
    inspectedCardId,
    cardMode,
    activeCardLocation,
    isViewingOtherCard,
    activeCardContextLabel,
    recentDirectMove,
    init,
    toast,
    requestFly,
    isKnown,
    isVisitedInActiveSession,
    canInspectLocationCard,
    inspectLocationCard,
    getSafeLocation,
    setTheme,
    setMode,
    setTab,
    resetReader,
    openOpeningGuide,
    chooseOpeningDie,
    applyOpeningMission,
    confirmOpeningLanding,
    canFollowStory,
    returnLocation,
    moveToLocation,
    openDeparturePanel,
    chooseExitDirection,
    confirmDirectDeparture,
    handleCanvasNodePick,
    openStoryEntry,
    openLocationAction,
    openSkillAction,
    manualLookup,
    selectBranch,
    revealStoryResult,
    backToL1,
    reopenHistoryEntry,
    undoLastEvent,
    createNewSession,
    commitSessionDraft,
    switchSession,
    switchPlayer,
    setCharacter,
    setDifficulty,
    toggleTimer,
    updateTracker,
    setMission,
    addDestiny,
    removeDestiny,
    addCard,
    removeCard,
    updateBoost,
    addMemo,
    setNodeAnnotation,
    addQuickMarker,
    removeQuickMarker,
    getLocationStamp,
    setLocationStamp,
    finishCurrentSession,
    getSaveJson,
    previewSaveImport,
    applySaveImport,
    exportBackup,
    copyBackupToClipboard,
    pickBackupFileText,
    importBackup,
    openPdf,
    searchMap,
  };
});
