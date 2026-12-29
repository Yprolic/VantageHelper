import { defineStore } from 'pinia';
import { ref, computed, shallowRef, reactive } from 'vue';
import { DataStore, BOOK_LABELS, formatLocNumber } from '../core/dataStore.js';
import { SessionStore } from '../core/sessionStore.js';
import { DisclosureController } from '../core/disclosure.js';
import { buildAtlasView, explored, findShortestPath, searchNodes } from '../core/atlasGraph.js';
import { Opening, openingId } from '../core/opening.js';
import { Departure } from '../core/departure.js';
import { skills } from '../core/art.js';
import { dataUrl, openPdfDocument, exportJsonFile, pickJsonFile } from '../platform/index.js';
import { useMediaPackStore } from './mediaPack.js';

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
  const mode = ref('session'); // 'session' | 'global'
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
      ready.value = true;
      bump();
      useMediaPackStore().refresh();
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

  function ensureActiveSession() {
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

  const nodeById = computed(() => new Map(graph.value.nodes.map((n) => [n.id, n])));

  function isKnown(id) {
    const n = nodeById.value.get(Number(id));
    return Boolean(n && explored(n));
  }

  function getSafeLocation(id) {
    if (!db.value || !isKnown(id)) return null;
    const s = activeSession.value;
    const regionRevealed = Boolean(
      s?.revealedRegions?.[String(id)] ||
        (mode.value === 'global' && sessionStore.state.globalAtlas.revealedRegions?.[String(id)]),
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

  const cardMode = computed(() => {
    if (currentLocId.value == null || !isKnown(currentLocId.value)) return 'hidden';
    if (cardExpandedId.value === currentLocId.value) return 'large';
    return cardCollapsed.value ? 'compact' : 'small';
  });

  const activeCardLocation = computed(() => {
    const id = currentLocId.value;
    return id != null ? getSafeLocation(id) : null;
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
  }

  function setMode(next) {
    mode.value = next;
    selectedNodeId.value = null;
    routeTargetId.value = null;
    resetReader();
    bump();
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
    if (node.id === currentLocId.value) {
      cardExpandedId.value = currentLocId.value;
      return;
    }
    if (!ensureActiveSession()) return;
    const direction = departure.value?.directionFor(node);
    if (!direction) {
      if (departure.value?.pending) resetReader();
      toast('当前位置没有通往该地点的直接出口');
      return;
    }
    cardExpandedId.value = null;
    chooseExitDirection(direction);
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
    if (!e || st.committedEventId || isArchived.value) {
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

  function setLocationRegion(locId, regionLetter) {
    if (!ensureActiveSession()) return;
    const clean = String(regionLetter || '')
      .trim()
      .toUpperCase();
    if (!/^[A-P]$/.test(clean)) return;
    sessionStore.revealRegion(locId, clean);
    bump();
    toast(`已记录地点 ${formatLocNumber(locId)} 所属区域：${clean}`);
  }

  function syncLocationRegion(locId) {
    if (!ensureActiveSession()) return null;
    const real = db.value?.getLocation(locId)?.region || null;
    if (!real) {
      toast('该地点暂无区域记录');
      return null;
    }
    sessionStore.revealRegion(locId, real);
    bump();
    toast(`已同步地点 ${formatLocNumber(locId)} 区域：${real}`);
    return real;
  }

  function clearLocationRegion(locId) {
    if (!ensureActiveSession()) return;
    sessionStore.clearRegion(locId);
    bump();
    toast(`已清除地点 ${formatLocNumber(locId)} 的区域记录`);
  }

  function finishCurrentSession(payload) {
    if (!ensureActiveSession()) return;
    sessionStore.finishSession(payload);
    resetReader();
    selectedNodeId.value = null;
    routeTargetId.value = null;
    toast('本局已归档');
  }

  async function exportBackup() {
    const res = await exportJsonFile(sessionStore.exportJson(), `wanjing-backup-${new Date().toISOString().slice(0, 10)}.json`);
    if (res?.saved) toast('存档已导出');
  }

  async function importBackup() {
    const text = await pickJsonFile();
    if (!text) return;
    if (!window.confirm('用备份替换本机对局和星图？')) return;
    const prev = sessionStore.exportJson();
    try {
      sessionStore.importJson(text);
      if (
        !sessionStore.getActiveSession() ||
        !sessionStore.state.sessions.every(
          (s) => s.players?.length && s.timeline && s.visitedLocations.every((i) => i >= 8 && db.value.getLocation(i)),
        )
      ) {
        throw new Error('invalid');
      }
      resetReader();
      bump();
      toast('存档导入成功');
    } catch {
      sessionStore.importJson(prev);
      bump();
      toast('备份无效，已保留原存档');
    }
  }

  function openPdf(bookCode, page = 1) {
    const pdf = db.value?.getPdfs().find((p) => p.code === bookCode);
    page = Number.isSafeInteger(Number(page)) && Number(page) > 0 ? Number(page) : 1;
    if (!pdf?.pdf) return toast('未找到对应的 PDF 资源');
    const mediaPack = useMediaPackStore();
    if (mediaPack.native && !mediaPack.available) {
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
    currentLocId,
    sessions,
    characters,
    graph,
    nodeById,
    currentSafeLocation,
    routeResult,
    readerState,
    openingState,
    departureState,
    cardMode,
    activeCardLocation,
    recentDirectMove,
    init,
    toast,
    requestFly,
    isKnown,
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
    setLocationRegion,
    syncLocationRegion,
    clearLocationRegion,
    finishCurrentSession,
    exportBackup,
    importBackup,
    openPdf,
    searchMap,
  };
});
