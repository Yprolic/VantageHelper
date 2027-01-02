import { ref, computed, watch } from 'vue';
import { isAndroidRuntime } from '../platform/index.js';
import { matchRoll } from '../core/opening.js';

export const MOBILE_BREAKPOINT_QUERY = '(max-width: 768px)';

export function createDefaultOnboardingDraft(overrides = {}) {
  const diff = Number(overrides.difficultyValue) || 4;
  const srcPlayers =
    Array.isArray(overrides.players) && overrides.players.length > 0
      ? overrides.players
      : [{ name: 'Solo 玩家', characterId: 1435 }];
  const players = srcPlayers.map((p, idx) => ({
    name: String(p?.name || '').trim() || (srcPlayers.length === 1 ? 'Solo 玩家' : `玩家 ${idx + 1}`),
    characterId:
      p?.characterId !== undefined && p?.characterId !== ''
        ? p.characterId === null
          ? null
          : Number(p.characterId)
        : 1435 + (idx % 6),
  }));
  const pod = Number(overrides.pod);
  return {
    name: String(overrides.name || '').trim(),
    difficultyValue: diff,
    players,
    missionId: String(overrides.missionId || '').trim(),
    missionDice: [null, null],
    pod: pod >= 2 && pod <= 7 ? pod : 2,
    landingDice: [null, null],
    reuseBlankSession: Boolean(overrides.reuseBlankSession),
  };
}

/**
 * Pure helper to determine whether the Android portrait shell should be active.
 * Priority:
 * 1. Explicit URL query override: ?layout=mobile | ?layout=desktop
 * 2. Native Android runtime (WebView / Tauri Android)
 * 3. Narrow portrait / mobile viewport (<= 768px)
 */
export function resolveMobileLayout({ search = '', isAndroid = false, matchesMedia = false } = {}) {
  try {
    const params = new URLSearchParams(search || '');
    const forced = params.get('layout');
    if (forced === 'mobile') return true;
    if (forced === 'desktop') return false;
  } catch {
    // ignore malformed query string
  }
  return Boolean(isAndroid || matchesMedia);
}

/**
 * Returns true if the given session is a fresh, untouched active session ready to be reused
 * for "新的冒险" without cluttering session history with empty duplicates.
 */
export function isReusableBlankSession(session) {
  if (!session || session.status !== 'active' || session.ending) return false;
  const visitedEmpty = !session.visitedLocations || session.visitedLocations.length === 0;
  const playersUnlanded = !session.players || session.players.every((p) => p.currentLocation == null);
  const timelineEmpty = !session.timeline || session.timeline.length === 0;
  return visitedEmpty && playersUnlanded && timelineEmpty;
}

/**
 * Create a self-contained reactive mobile navigation & back-stack controller.
 * Exported as a factory so unit tests can exercise every state transition in Node.
 */
export function createMobileShellController(store, mediaPack, env = {}) {
  const getSearch = env.getSearch ?? (() => (typeof window !== 'undefined' ? window.location?.search || '' : ''));
  const getAndroid = env.getAndroid ?? (() => isAndroidRuntime());
  const getMatchMedia =
    env.matchMedia ??
    ((query) =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query) : null);
  const historyObj = env.history ?? (typeof window !== 'undefined' ? window.history : null);
  const winObj = env.window ?? (typeof window !== 'undefined' ? window : null);

  const mql = getMatchMedia(MOBILE_BREAKPOINT_QUERY);
  const isMobile = ref(
    resolveMobileLayout({
      search: getSearch(),
      isAndroid: getAndroid(),
      matchesMedia: Boolean(mql?.matches),
    }),
  );

  // Top-level mobile view: 'home' | 'onboarding' | 'browse-map' | 'play'
  const mobileView = ref('home');
  // In-play Book sub-view: 'card' | 'map'
  const playSubView = ref('card');
  const mobileFullscreenMap = ref(false);
  const lookupSheetOpen = ref(false);
  const historySheetOpen = ref(false);
  const newSessionModalOpen = ref(false);
  const browseSheetLocId = ref(null);
  const onboardingStep = ref(1);
  const onboardingPod = ref(2);
  const onboardingReturnTo = ref('home');
  // Pure in-memory onboarding draft (NEVER touches sessionStore or localStorage until landing is confirmed)
  const onboardingMode = ref('draft'); // 'draft' | 'readonly'
  const onboardingDraft = ref(null);

  const isReaderActive = computed(() => {
    if (!store) return false;
    return Boolean(
      store.departureState?.panel ||
        store.departureState?.pending ||
        (store.readerState && store.readerState.stage !== 'IDLE') ||
        store.openingState?.step !== null,
    );
  });

  const navDepth = computed(() => {
    let depth = 0;
    if (mobileView.value !== 'home') depth += 1;
    if (mobileView.value === 'play' && store?.activeTab !== 'book') depth += 1;
    if (mobileView.value === 'play' && store?.activeTab === 'book' && isReaderActive.value) depth += 1;
    if (lookupSheetOpen.value || browseSheetLocId.value != null || mobileFullscreenMap.value) depth += 1;
    if (mediaPack?.modalOpen || newSessionModalOpen.value || historySheetOpen.value) depth += 1;
    if (store?.cardExpandedId != null) depth += 1;
    return depth;
  });

  function clearTransientOverlays() {
    lookupSheetOpen.value = false;
    historySheetOpen.value = false;
    newSessionModalOpen.value = false;
    browseSheetLocId.value = null;
    mobileFullscreenMap.value = false;
    if (store) store.cardExpandedId = null;
  }

  function discardOnboardingDraft() {
    onboardingDraft.value = null;
    onboardingMode.value = 'draft';
  }

  function goHome() {
    clearTransientOverlays();
    discardOnboardingDraft();
    if (store) {
      store.resetReader();
      if (store.mode === 'browse') {
        store.setMode('session');
      }
    }
    mobileView.value = 'home';
  }

  function openOnboarding({ startStep = 1, pod = 2, returnTo = 'home', readonly = null } = {}) {
    clearTransientOverlays();
    const clampedPod = pod >= 2 && pod <= 7 ? pod : 2;
    onboardingStep.value = Math.max(1, Math.min(4, Number(startStep) || 1));
    onboardingPod.value = clampedPod;
    onboardingReturnTo.value = returnTo;
    if (store && store.mode === 'browse') store.setMode('session');

    const shouldBeReadonly =
      readonly !== null
        ? Boolean(readonly)
        : Boolean(store && (store.currentLocId != null || store.activeSession?.status !== 'active'));

    if (shouldBeReadonly) {
      onboardingMode.value = 'readonly';
      onboardingDraft.value = null;
    } else {
      onboardingMode.value = 'draft';
      if (!onboardingDraft.value) {
        onboardingDraft.value = createDefaultOnboardingDraft({
          pod: clampedPod,
          reuseBlankSession: isReusableBlankSession(store?.activeSession),
        });
      } else {
        onboardingDraft.value.pod = clampedPod;
      }
    }
    mobileView.value = 'onboarding';
  }

  function setOnboardingStep(nextStep) {
    const clamped = Math.max(1, Math.min(4, Number(nextStep) || 1));
    onboardingStep.value = clamped;
  }

  function selectOnboardingPod(podNum) {
    const clamped = Math.max(2, Math.min(7, Number(podNum) || 2));
    onboardingPod.value = clamped;
    if (onboardingDraft.value) {
      onboardingDraft.value.pod = clamped;
      onboardingDraft.value.landingDice = [null, null];
    }
  }

  /**
   * Start a new adventure purely in-memory via `onboardingDraft`.
   * Strictly NEVER calls `store.createNewSession()` or writes to `sessionStore` / `localStorage`
   * until the player confirms landing on step 4/4 (or manual location).
   */
  function startNewAdventure(overrides = {}) {
    clearTransientOverlays();
    if (store && store.mode === 'browse') store.setMode('session');
    const reuseBlankSession = !overrides.forceNew && isReusableBlankSession(store?.activeSession);
    const draft = createDefaultOnboardingDraft({
      ...overrides,
      reuseBlankSession,
    });
    onboardingDraft.value = draft;
    onboardingMode.value = 'draft';
    onboardingStep.value = 1;
    onboardingPod.value = draft.pod;
    onboardingReturnTo.value = overrides.returnTo || 'home';
    mobileView.value = 'onboarding';
  }

  function setDraftCharacter(charId) {
    if (!onboardingDraft.value || !onboardingDraft.value.players.length) return;
    onboardingDraft.value.players[0].characterId =
      charId != null && charId !== '' ? Number(charId) : null;
  }

  function setDraftDifficulty(val) {
    if (!onboardingDraft.value) return;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 1) return;
    onboardingDraft.value.difficultyValue = n;
  }

  function setDraftParty({ name = '', players = [] } = {}) {
    if (!onboardingDraft.value) return;
    onboardingDraft.value.name = String(name || '').trim();
    if (Array.isArray(players) && players.length > 0) {
      onboardingDraft.value.players = players.map((p, idx) => ({
        name: String(p?.name || '').trim() || (players.length === 1 ? 'Solo 玩家' : `玩家 ${idx + 1}`),
        characterId:
          p?.characterId != null && p.characterId !== '' ? Number(p.characterId) : null,
      }));
    }
  }

  function chooseDraftMissionDie(index, faceVal) {
    if (!onboardingDraft.value) return;
    if ((index === 0 || index === 1) && Number.isInteger(faceVal) && faceVal >= 0 && faceVal < 6) {
      const next = [...onboardingDraft.value.missionDice];
      next[index] = faceVal;
      onboardingDraft.value.missionDice = next;
    }
  }

  function applyDraftMission(missionId) {
    if (!onboardingDraft.value || !missionId) return;
    onboardingDraft.value.missionId = String(missionId).trim();
    store?.toast?.(`已登记初始使命 #${missionId}`);
  }

  function chooseDraftLandingDie(index, faceVal) {
    if (!onboardingDraft.value) return;
    if ((index === 0 || index === 1) && Number.isInteger(faceVal) && faceVal >= 0 && faceVal < 6) {
      const next = [...onboardingDraft.value.landingDice];
      next[index] = faceVal;
      onboardingDraft.value.landingDice = next;
    }
  }

  function commitOnboardingDraft(locId = null, reason = 'opening_landing') {
    if (!store || !onboardingDraft.value) return null;
    const targetId =
      locId != null
        ? Number(locId)
        : matchRoll(onboardingDraft.value.pod, ...onboardingDraft.value.landingDice);
    if (!targetId) return null;
    const ev = store.commitSessionDraft(onboardingDraft.value, targetId, reason);
    if (!ev) return null;
    discardOnboardingDraft();
    store.cardExpandedId = null;
    enterPlay({ tab: 'book', subView: 'card' });
    return ev;
  }

  function continueAdventure() {
    clearTransientOverlays();
    if (!store?.activeSession) {
      startNewAdventure();
      return;
    }
    if (store.mode === 'browse') store.setMode('session');
    if (store.currentLocId != null) {
      enterPlay({ tab: 'book', subView: 'card' });
    } else {
      startNewAdventure({ returnTo: 'home' });
    }
  }

  function openBrowseMap() {
    clearTransientOverlays();
    discardOnboardingDraft();
    if (store) {
      store.setMode('browse');
      store.selectedNodeId = null;
      store.cardExpandedId = null;
    }
    mobileView.value = 'browse-map';
  }

  function enterPlay({ tab = 'book', subView = 'card' } = {}) {
    clearTransientOverlays();
    discardOnboardingDraft();
    if (store) {
      if (store.mode === 'browse') store.setMode('session');
      if (store.openingState?.step !== null) store.resetReader();
      store.setTab(tab);
    }
    playSubView.value = subView;
    mobileView.value = 'play';
  }

  function switchPlayTab(tab) {
    lookupSheetOpen.value = false;
    mobileFullscreenMap.value = false;
    if (store) {
      store.cardExpandedId = null;
      store.setTab(tab);
    }
  }

  function setPlaySubView(subView) {
    playSubView.value = subView === 'map' ? 'map' : 'card';
    if (playSubView.value === 'map' && store?.currentLocId != null) {
      store.requestFly(store.currentLocId, 1, false);
    }
  }

  function openLookupSheet() {
    lookupSheetOpen.value = true;
  }

  function closeLookupSheet() {
    lookupSheetOpen.value = false;
  }

  function openBrowseSheet(locId) {
    if (locId == null) {
      browseSheetLocId.value = null;
      return;
    }
    browseSheetLocId.value = Number(locId);
    if (store) store.selectedNodeId = Number(locId);
  }

  function closeBrowseSheet() {
    browseSheetLocId.value = null;
    if (store) store.selectedNodeId = null;
  }

  function openHistorySheet() {
    historySheetOpen.value = true;
  }

  function closeHistorySheet() {
    historySheetOpen.value = false;
  }

  /**
   * Layered Android hardware/gesture back priority:
   * 1. Fullscreen location card modal
   * 2. Modals (MediaPackModal, NewSessionModal, HistorySheet)
   * 3. Bottom sheets & fullscreen in-play map (LookupSheet, BrowseSheet, FullscreenMap)
   * 4. Story reader / departure flow inside Play -> back to location card
   * 5. Log / Session tabs inside Play -> back to Book tab
   * 6. Play / Onboarding / BrowseMap -> back to Home
   */
  function handleBack() {
    if (store?.cardExpandedId != null) {
      store.cardExpandedId = null;
      return true;
    }
    if (mediaPack?.modalOpen) {
      mediaPack.closeModal();
      return true;
    }
    if (newSessionModalOpen.value) {
      newSessionModalOpen.value = false;
      return true;
    }
    if (historySheetOpen.value) {
      historySheetOpen.value = false;
      return true;
    }
    if (lookupSheetOpen.value) {
      lookupSheetOpen.value = false;
      return true;
    }
    if (browseSheetLocId.value != null) {
      closeBrowseSheet();
      return true;
    }
    if (mobileFullscreenMap.value) {
      mobileFullscreenMap.value = false;
      return true;
    }
    if (mobileView.value === 'play' && store?.activeTab === 'book' && isReaderActive.value) {
      store.resetReader();
      return true;
    }
    if (mobileView.value === 'play' && store?.activeTab !== 'book') {
      store.setTab('book');
      return true;
    }
    if (mobileView.value === 'onboarding' && onboardingReturnTo.value === 'play') {
      enterPlay({ tab: 'book', subView: 'card' });
      return true;
    }
    if (mobileView.value !== 'home') {
      goHome();
      return true;
    }
    return false;
  }

  // History API bridge for Android hardware/gesture back button
  let pushedDepth = 0;
  let handlingPopState = false;
  let stopWatchDepth = null;

  function onMediaChange(e) {
    isMobile.value = resolveMobileLayout({
      search: getSearch(),
      isAndroid: getAndroid(),
      matchesMedia: Boolean(e.matches),
    });
  }

  function onPopState(event) {
    if (!isMobile.value) return;
    const stateDepth = typeof event?.state?.vantageDepth === 'number' ? event.state.vantageDepth : 0;
    pushedDepth = stateDepth;
    handlingPopState = true;
    try {
      const handled = handleBack();
      if (handled && navDepth.value > 0 && pushedDepth === 0 && historyObj?.pushState) {
        historyObj.pushState({ vantageMobile: true, vantageDepth: 1 }, '');
        pushedDepth = 1;
      }
    } finally {
      handlingPopState = false;
    }
  }

  function mount() {
    if (mql?.addEventListener) mql.addEventListener('change', onMediaChange);
    else if (mql?.addListener) mql.addListener(onMediaChange);

    if (historyObj?.replaceState && isMobile.value) {
      const cur = historyObj.state && typeof historyObj.state === 'object' ? historyObj.state : {};
      historyObj.replaceState({ ...cur, vantageMobile: true, vantageDepth: 0 }, '');
      pushedDepth = 0;
    }
    if (winObj?.addEventListener) {
      winObj.addEventListener('popstate', onPopState);
    }

    stopWatchDepth = watch(navDepth, (nextDepth) => {
      if (!isMobile.value || handlingPopState || !historyObj?.pushState) return;
      if (nextDepth > pushedDepth) {
        for (let d = pushedDepth + 1; d <= nextDepth; d++) {
          historyObj.pushState({ vantageMobile: true, vantageDepth: d }, '');
        }
        pushedDepth = nextDepth;
      } else if (nextDepth === 0) {
        pushedDepth = 0;
      }
    });
  }

  function unmount() {
    if (mql?.removeEventListener) mql.removeEventListener('change', onMediaChange);
    else if (mql?.removeListener) mql.removeListener(onMediaChange);
    if (winObj?.removeEventListener) {
      winObj.removeEventListener('popstate', onPopState);
    }
    stopWatchDepth?.();
    stopWatchDepth = null;
  }

  return {
    isMobile,
    mobileView,
    playSubView,
    mobileFullscreenMap,
    lookupSheetOpen,
    historySheetOpen,
    newSessionModalOpen,
    browseSheetLocId,
    onboardingStep,
    onboardingPod,
    onboardingReturnTo,
    onboardingMode,
    onboardingDraft,
    isReaderActive,
    navDepth,
    goHome,
    openOnboarding,
    setOnboardingStep,
    selectOnboardingPod,
    startNewAdventure,
    setDraftCharacter,
    setDraftDifficulty,
    setDraftParty,
    chooseDraftMissionDie,
    applyDraftMission,
    chooseDraftLandingDie,
    discardOnboardingDraft,
    commitOnboardingDraft,
    continueAdventure,
    openBrowseMap,
    enterPlay,
    switchPlayTab,
    setPlaySubView,
    openLookupSheet,
    closeLookupSheet,
    openBrowseSheet,
    closeBrowseSheet,
    openHistorySheet,
    closeHistorySheet,
    handleBack,
    mount,
    unmount,
  };
}

let sharedController = null;

export function useMobileShell(store = null, mediaPack = null) {
  if (!sharedController && store) {
    sharedController = createMobileShellController(store, mediaPack);
  }
  return sharedController;
}

export function resetMobileShellSingleton() {
  sharedController?.unmount?.();
  sharedController = null;
}
