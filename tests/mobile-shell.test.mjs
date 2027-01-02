import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { useGameStore, THEME_COLORS } from '../src/stores/game.js';
import { useMediaPackStore } from '../src/stores/mediaPack.js';
import { MemoryStorage } from '../src/core/sessionStore.js';
import {
  resolveMobileLayout,
  isReusableBlankSession,
  createMobileShellController,
} from '../src/composables/useMobileShell.js';

const raw = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));

class MapStorage extends MemoryStorage {
  removeItem(key) {
    this._map.delete(key);
  }
}

async function setup(t) {
  let themeColorContent = '#F3EDDE';
  const themeMeta = {
    getAttribute: (name) => (name === 'content' ? themeColorContent : null),
    setAttribute: (name, val) => {
      if (name === 'content') themeColorContent = val;
    },
  };
  const mocks = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MapStorage(),
    document: {
      documentElement: { dataset: {} },
      querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? themeMeta : null),
    },
    window: { confirm: () => true, open: () => null },
    fetch: async () => ({ ok: true, json: async () => raw }),
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]));
  }
  setActivePinia(createPinia());
  const game = useGameStore();
  const mediaPack = useMediaPackStore();
  await game.init();
  assert.ok(game.ready);
  return {
    game,
    mediaPack,
    getThemeColor: () => themeColorContent,
  };
}

test('resolveMobileLayout respects URL overrides, Android runtime, and <=768px media query', () => {
  assert.equal(resolveMobileLayout({ search: '', isAndroid: false, matchesMedia: false }), false);
  assert.equal(resolveMobileLayout({ search: '', isAndroid: true, matchesMedia: false }), true);
  assert.equal(resolveMobileLayout({ search: '', isAndroid: false, matchesMedia: true }), true);
  assert.equal(resolveMobileLayout({ search: '?layout=mobile', isAndroid: false, matchesMedia: false }), true);
  assert.equal(resolveMobileLayout({ search: '?layout=desktop', isAndroid: true, matchesMedia: true }), false);
});

test('setTheme updates data-theme and syncs meta[name="theme-color"] for warm/light/dark', async (t) => {
  const { game, getThemeColor } = await setup(t);
  assert.equal(getThemeColor(), THEME_COLORS.warm);

  game.setTheme('light');
  assert.equal(document.documentElement.dataset.theme, 'light');
  assert.equal(getThemeColor(), '#f8fbff');

  game.setTheme('dark');
  assert.equal(document.documentElement.dataset.theme, 'dark');
  assert.equal(getThemeColor(), '#111b33');

  game.setTheme('warm');
  assert.equal(document.documentElement.dataset.theme, 'warm');
  assert.equal(getThemeColor(), '#f3edde');
});

test('mobile shell navigation state machine: home -> onboarding -> play -> browse-map & layered back', async (t) => {
  const { game, mediaPack } = await setup(t);
  const historyStack = [{ vantageMobile: true, vantageDepth: 0 }];
  const listeners = new Map();
  const mockHistory = {
    get state() {
      return historyStack[historyStack.length - 1];
    },
    replaceState(st) {
      historyStack[historyStack.length - 1] = st;
    },
    pushState(st) {
      historyStack.push(st);
    },
  };
  const mockWindow = {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
  };

  const mobile = createMobileShellController(game, mediaPack, {
    getSearch: () => '?layout=mobile',
    getAndroid: () => false,
    matchMedia: () => ({ matches: true }),
    history: mockHistory,
    window: mockWindow,
  });
  mobile.mount();
  t.after(() => mobile.unmount());

  assert.equal(mobile.isMobile.value, true);
  assert.equal(mobile.mobileView.value, 'home');

  // Fresh default session is blank & reusable -> startNewAdventure keeps everything purely in-memory draft
  assert.equal(isReusableBlankSession(game.activeSession), true);
  const firstSessionId = game.activeSession.id;
  const blankSnapshotBefore = localStorage.getItem('vantage_helper_state_v1');

  mobile.startNewAdventure();
  assert.equal(mobile.mobileView.value, 'onboarding');
  assert.equal(mobile.onboardingStep.value, 1);
  assert.equal(mobile.onboardingMode.value, 'draft');
  assert.ok(mobile.onboardingDraft.value);
  assert.equal(game.sessions.length, 1);
  assert.equal(game.activeSession.id, firstSessionId);

  // Step 1 -> 2 -> 3 (mission) -> 4 (escape pod landing): ZERO writes to sessionStore/localStorage before confirm!
  mobile.setDraftCharacter(1437);
  mobile.setOnboardingStep(2);
  mobile.setDraftDifficulty(5);
  mobile.setOnboardingStep(3);
  mobile.chooseDraftMissionDie(0, 0);
  mobile.chooseDraftMissionDie(1, 1);
  mobile.applyDraftMission('1583');
  assert.equal(localStorage.getItem('vantage_helper_state_v1'), blankSnapshotBefore);
  assert.equal(game.activeSession.difficultyValue, 4);
  assert.equal(game.activeSession.missionId, '');

  // Confirm landing on step 4/4 -> atomically commits draft into first session & persists
  mobile.setOnboardingStep(4);
  mobile.selectOnboardingPod(2);
  mobile.chooseDraftLandingDie(0, 0);
  mobile.chooseDraftLandingDie(1, 1);
  const ev1 = mobile.commitOnboardingDraft();
  assert.ok(ev1 && ev1.toLocId >= 8);
  const landedId = ev1.toLocId;

  assert.equal(mobile.mobileView.value, 'play');
  assert.equal(mobile.onboardingDraft.value, null);
  assert.equal(game.activeTab, 'book');
  assert.equal(game.sessions.length, 1);
  assert.equal(game.activeSession.id, firstSessionId);
  assert.equal(game.currentLocId, landedId);
  assert.equal(game.activePlayer.characterId, 1437);
  assert.equal(game.activeSession.difficultyValue, 5);
  assert.equal(game.activePlayer.trackers.time, 5);
  assert.equal(game.activeSession.missionId, '1583');

  // Now active session has landed -> entering "新的冒险", editing draft, and backing out MUST leave
  // sessions count, active session, and localStorage 100% unchanged!
  mobile.goHome();
  assert.equal(mobile.mobileView.value, 'home');
  assert.equal(isReusableBlankSession(game.activeSession), false);
  const savedBeforeDraft = localStorage.getItem('vantage_helper_state_v1');

  mobile.startNewAdventure();
  assert.equal(mobile.mobileView.value, 'onboarding');
  assert.equal(game.sessions.length, 1);
  assert.equal(game.activeSession.id, firstSessionId);
  mobile.setDraftCharacter(1440);
  mobile.setDraftDifficulty(6);
  mobile.setDraftParty({ name: '草稿对局', players: [{ name: '测试A', characterId: 1440 }, { name: '测试B', characterId: 1436 }] });
  mobile.chooseDraftMissionDie(0, 2);
  mobile.chooseDraftMissionDie(1, 3);
  mobile.applyDraftMission('1585');
  mobile.selectOnboardingPod(4);
  mobile.chooseDraftLandingDie(0, 1);
  mobile.chooseDraftLandingDie(1, 2);

  // Mid-flow exit via hardware back -> draft discarded, zero mutations!
  assert.equal(mobile.handleBack(), true);
  assert.equal(mobile.mobileView.value, 'home');
  assert.equal(mobile.onboardingDraft.value, null);
  assert.equal(game.sessions.length, 1);
  assert.equal(game.activeSession.id, firstSessionId);
  assert.equal(localStorage.getItem('vantage_helper_state_v1'), savedBeforeDraft);

  // Now complete a second adventure all the way to landing -> adds 1 complete session & persists
  mobile.startNewAdventure({ name: '二周目冒险' });
  mobile.setDraftCharacter(1438);
  mobile.setDraftDifficulty(3);
  mobile.applyDraftMission('1590');
  mobile.selectOnboardingPod(3);
  mobile.chooseDraftLandingDie(0, 0);
  mobile.chooseDraftLandingDie(1, 2);
  const ev2 = mobile.commitOnboardingDraft();
  assert.ok(ev2 && ev2.toLocId >= 8);
  assert.equal(game.sessions.length, 2);
  assert.notEqual(game.activeSession.id, firstSessionId);
  assert.equal(game.activeSession.name, '二周目冒险');
  assert.equal(game.activeSession.difficultyValue, 3);
  assert.equal(game.activePlayer.trackers.health, 3);
  assert.equal(game.activePlayer.characterId, 1438);
  assert.equal(game.activeSession.missionId, '1590');
  assert.notEqual(localStorage.getItem('vantage_helper_state_v1'), savedBeforeDraft);

  // Switch back to first session and verify layered handleBack() priority
  game.switchSession(firstSessionId);
  mobile.enterPlay({ tab: 'book', subView: 'card' });

  // Also verify "新建对局" from Session tab (forceNew + returnTo:'play') & readonly reference leave localStorage untouched on cancel
  const savedBeforePlayNew = localStorage.getItem('vantage_helper_state_v1');
  mobile.startNewAdventure({
    name: '未落地对局',
    difficultyValue: 6,
    players: [{ name: 'P1', characterId: 1439 }],
    returnTo: 'play',
    forceNew: true,
  });
  assert.equal(mobile.mobileView.value, 'onboarding');
  assert.equal(game.sessions.length, 2);
  assert.equal(mobile.handleBack(), true);
  assert.equal(mobile.mobileView.value, 'play');
  assert.equal(mobile.onboardingDraft.value, null);
  assert.equal(game.sessions.length, 2);
  assert.equal(game.activeSession.id, firstSessionId);
  assert.equal(localStorage.getItem('vantage_helper_state_v1'), savedBeforePlayNew);

  mobile.openOnboarding({ startStep: 1, returnTo: 'play', readonly: true });
  assert.equal(mobile.onboardingMode.value, 'readonly');
  assert.equal(mobile.onboardingDraft.value, null);
  assert.equal(mobile.handleBack(), true);
  assert.equal(mobile.mobileView.value, 'play');
  assert.equal(localStorage.getItem('vantage_helper_state_v1'), savedBeforePlayNew);

  // Layer stack: Play -> Log tab -> Lookup sheet -> MediaPack modal -> Fullscreen Card
  mobile.switchPlayTab('log');
  assert.equal(game.activeTab, 'log');
  mobile.switchPlayTab('book');
  game.manualLookup('look', '148');
  assert.equal(game.readerState.stage, 'L2_COST');
  mobile.openLookupSheet();
  mediaPack.openModal();
  game.cardExpandedId = landedId;

  // Back 1: closes fullscreen card
  assert.equal(mobile.handleBack(), true);
  assert.equal(game.cardExpandedId, null);
  assert.equal(mediaPack.modalOpen, true);

  // Back 2: closes MediaPackModal
  assert.equal(mobile.handleBack(), true);
  assert.equal(mediaPack.modalOpen, false);
  assert.equal(mobile.lookupSheetOpen.value, true);

  // Back 3: closes Lookup BottomSheet
  assert.equal(mobile.handleBack(), true);
  assert.equal(mobile.lookupSheetOpen.value, false);
  assert.equal(mobile.isReaderActive.value, true);

  // Back 4: exits L2 reader back to location card
  assert.equal(mobile.handleBack(), true);
  assert.equal(game.readerState.stage, 'IDLE');
  assert.equal(mobile.mobileView.value, 'play');

  // Switch to Session tab, then Back 5 -> back to Book tab
  mobile.switchPlayTab('session');
  assert.equal(mobile.handleBack(), true);
  assert.equal(game.activeTab, 'book');

  // Back 6: leaves Play back to Home
  assert.equal(mobile.handleBack(), true);
  assert.equal(mobile.mobileView.value, 'home');

  // Back 7 at Home root returns false
  assert.equal(mobile.handleBack(), false);

  // Browse Map & BottomSheet + Back unwind
  mobile.openBrowseMap();
  assert.equal(mobile.mobileView.value, 'browse-map');
  assert.equal(game.mode, 'browse');
  mobile.openBrowseSheet(landedId);
  assert.equal(mobile.browseSheetLocId.value, landedId);
  game.inspectLocationCard(landedId);
  assert.equal(game.cardExpandedId, landedId);

  assert.equal(mobile.handleBack(), true); // closes fullscreen card
  assert.equal(game.cardExpandedId, null);
  assert.equal(mobile.browseSheetLocId.value, landedId);
  assert.equal(mobile.handleBack(), true); // closes browse sheet
  assert.equal(mobile.browseSheetLocId.value, null);
  assert.equal(mobile.handleBack(), true); // returns to home and exits browse mode
  assert.equal(mobile.mobileView.value, 'home');
  assert.equal(game.mode, 'session');
});

test('archived & cross-session global card inspection permissions stay strict on mobile', async (t) => {
  const { game, mediaPack } = await setup(t);
  const mobile = createMobileShellController(game, mediaPack, {
    getSearch: () => '?layout=mobile',
    matchMedia: () => ({ matches: true }),
  });

  // Session 1 visits 392 and archives
  game.createNewSession({ name: '归档局', players: [{ startLocation: 392 }] });
  game.finishCurrentSession({ endingType: 'mission_victory' });

  // Session 2 starts at 646
  game.createNewSession({ name: '当前局', players: [{ startLocation: 646 }] });
  mobile.enterPlay({ tab: 'book', subView: 'map' });

  // Cross-session global overlay MUST forbid inspecting 392 card
  game.setMode('global');
  assert.equal(game.canInspectLocationCard(392), false);
  game.handleCanvasNodePick(game.nodeById.get(392));
  assert.equal(game.cardExpandedId, null);

  // Browse map ALLOWS inspecting 392
  mobile.openBrowseMap();
  assert.equal(game.canInspectLocationCard(392), true);
  assert.equal(game.inspectLocationCard(392), true);
  assert.equal(game.cardExpandedId, 392);
});

test('12 theme-adaptive WebP mobile icons exist, stay lightweight, tab bar has no border-top line, and mobile sources contain zero 大区 text', () => {
  const iconFiles = [
    'tab-book.webp',
    'tab-book-dark.webp',
    'tab-log.webp',
    'tab-log-dark.webp',
    'tab-session.webp',
    'tab-session-dark.webp',
    'home-adventure.webp',
    'home-adventure-dark.webp',
    'home-atlas.webp',
    'home-atlas-dark.webp',
    'home-logo.webp',
    'home-logo-dark.webp',
  ];
  for (const file of iconFiles) {
    const st = statSync(new URL(`../public/icons/mobile/${file}`, import.meta.url));
    assert.ok(st.size > 500 && st.size < 35 * 1024, `${file} size out of range: ${st.size}`);
  }

  const tabBarSrc = readFileSync(new URL('../src/components/mobile/MobileTabBar.vue', import.meta.url), 'utf8');
  assert.ok(!/border-top:\s*1px/i.test(tabBarSrc), 'MobileTabBar.vue must not render a 1px border-top divider line');
  assert.match(tabBarSrc, /tab-log-dark\.webp/);
  assert.match(tabBarSrc, /tab-book-dark\.webp/);
  assert.match(tabBarSrc, /tab-session-dark\.webp/);

  const homeSrc = readFileSync(new URL('../src/components/mobile/MobileHome.vue', import.meta.url), 'utf8');
  assert.match(homeSrc, /home-logo-dark\.webp/);
  assert.match(homeSrc, /home-atlas-dark\.webp/);

  const playBookSrc = readFileSync(new URL('../src/components/mobile/MobilePlayBook.vue', import.meta.url), 'utf8');
  assert.match(playBookSrc, /dpad-cross-svg/);
  assert.ok(!playBookSrc.includes('dpad-cross-v'), 'D-Pad must use a single seamless SVG path, not overlapping divs');
  assert.ok(!playBookSrc.includes('dpad-cross-h'), 'D-Pad must use a single seamless SVG path, not overlapping divs');

  const forbiddenSymbols = ['↶', '📖', '☀', '⤢', '⌂', '⌖', '🖼', '⏸', '▶', '⏱', '✦', '♥', '★', '△'];
  const mobileDir = new URL('../src/components/mobile/', import.meta.url);
  for (const name of readdirSync(mobileDir)) {
    if (!name.endsWith('.vue')) continue;
    const src = readFileSync(new URL(name, mobileDir), 'utf8');
    assert.ok(!src.includes('大区'), `unexpected 大区 in mobile/${name}`);
    for (const sym of forbiddenSymbols) {
      assert.ok(!src.includes(sym), `unexpected Unicode symbol/emoji "${sym}" in mobile/${name}`);
    }
  }
});
