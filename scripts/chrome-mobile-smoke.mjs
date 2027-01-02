import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { MemoryStorage, SessionStore } from '../src/core/sessionStore.js';

process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
delete process.env.TTS_PACK_DIR;

const SCREENSHOT_DIR = process.env.MOBILE_SCREENSHOT_DIR || '';
if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
let step = 'startup';
let server;

async function assertNoHorizontalOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    scrollWidth <= innerWidth + 1,
    `Horizontal overflow at ${label}: scrollWidth=${scrollWidth} > innerWidth=${innerWidth}`,
  );
}

/**
 * Hard geometric anti-overlap assertion:
 * Every button matched by `buttonSelector` must sit cleanly above the elevated
 * center `.tab-book-fab` medallion with at least 6px vertical clearance.
 */
async function assertZeroFabOverlap(page, buttonSelector, label) {
  const result = await page.evaluate((sel) => {
    const fab = document.querySelector('.tab-book-fab');
    if (!fab) return { error: 'Missing .tab-book-fab' };
    const fabRect = fab.getBoundingClientRect();
    const buttons = [...document.querySelectorAll(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (buttons.length === 0) return { error: `No visible buttons for ${sel}` };
    const worstBottom = Math.max(...buttons.map((b) => b.getBoundingClientRect().bottom));
    return {
      fabTop: fabRect.top,
      worstBottom,
      gap: fabRect.top - worstBottom,
    };
  }, buttonSelector);
  assert.ok(!result.error, `Fab overlap check failed (${label}): ${result.error}`);
  assert.ok(
    result.worstBottom <= result.fabTop - 6,
    `Fab overlap violation at ${label}: btnBottom=${result.worstBottom.toFixed(1)} > fabTop-6=${(result.fabTop - 6).toFixed(1)} (gap=${result.gap.toFixed(1)}px)`,
  );
}

async function assertNoTabBarBorderTop(page, label) {
  const bw = await page.evaluate(() => {
    const bar = document.querySelector('.mobile-tab-bar');
    if (!bar) return null;
    return getComputedStyle(bar).borderTopWidth;
  });
  assert.equal(bw, '0px', `Expected zero border-top on .mobile-tab-bar at ${label}, got ${bw}`);
}

async function assertImagesLoaded(page, selector, label) {
  await page.waitForFunction(
    (sel) => {
      const imgs = [...document.querySelectorAll(sel)];
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    selector,
    { timeout: 8000 },
  );
  const count = await page.locator(selector).count();
  assert.ok(count > 0, `Expected loaded images for ${label}`);
}

async function snapClean(page, filename) {
  if (!SCREENSHOT_DIR) return;
  await page.locator('.toast-banner').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename) });
}

try {
  ({ server } = await import('../server.mjs'));
  if (!server.listening) await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;

  // =========================================================================
  // RUN 1: 390x844 Full Flow + 6 Warm Live Screenshots (+ 1 Dark Comparison)
  // Using public non-spoiler locations: #645, #646, #647, #649, #148
  // =========================================================================
  step = '390x844 showcase setup';
  const seedMem = new MemoryStorage();
  const seedStore = new SessionStore(seedMem);
  // Session 1 (archived): explored 647 -> 649
  seedStore.createSession({ name: '过往探险', players: [{ name: 'Solo 玩家', characterId: 1435, startLocation: 647 }] });
  seedStore.movePlayerTo(649, { reason: 'direct_move', dir: 'N' });
  seedStore.finishSession({ endingType: 'mission_victory', summary: '归档示例' });
  // Session 2 (active): started at 645 -> moved north to 646, mission 1586, stamp on 646
  seedStore.createSession({ name: '当前冒险', players: [{ name: 'Solo 玩家', characterId: 1436, startLocation: 645 }] });
  seedStore.movePlayerTo(646, { reason: 'direct_move', dir: 'N' });
  seedStore.setMission('1586');
  seedStore.setLocationStamp(646, 'triangle');
  seedStore.recordStoryReveal({
    book: 'look',
    entry: 646,
    uid: 'story:look:0646:01',
    heading: '查看周围',
    cost: 1,
    locId: 646,
    region: 'P',
  });
  const storageKey = 'vantage_helper_state_v1';
  const storageVal = seedMem.getItem(storageKey);

  const ctx390 = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    storageState: {
      cookies: [],
      origins: [{ origin: baseUrl, localStorage: [{ name: storageKey, value: storageVal }] }],
    },
  });
  const page = await ctx390.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('dialog', (d) => d.accept());

  await page.goto(baseUrl);
  await page.locator('[data-mobile-view="home"]').waitFor();
  await assertImagesLoaded(page, '.mobile-home img', 'home icons warm');
  await assertNoHorizontalOverflow(page, '390 home warm');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#f3edde');

  // Switch Home to Light theme -> verify transparent icons + Screenshot 1: android-v221-home-light.png
  step = '390 screenshot home light';
  await page.locator('.theme-seg button:text-is("亮")').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await assertImagesLoaded(page, '.mobile-home img', 'home icons light');
  const lightHomeSrcs = await page.locator('.mobile-home img').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''));
  assert.ok(lightHomeSrcs.some((s) => s.includes('home-logo.webp')), `Expected home-logo.webp in light theme: ${lightHomeSrcs}`);
  assert.ok(lightHomeSrcs.some((s) => s.includes('home-atlas.webp')), `Expected home-atlas.webp in light theme: ${lightHomeSrcs}`);
  await snapClean(page, 'android-v221-home-light.png');

  // Switch Home to Dark theme -> verify dark-variant icons + Screenshot 2: android-v221-home-dark.png
  step = '390 screenshot home dark';
  await page.locator('.theme-seg button:text-is("暗")').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await assertImagesLoaded(page, '.mobile-home img', 'home icons dark');
  const darkHomeSrcs = await page.locator('.mobile-home img').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''));
  assert.ok(darkHomeSrcs.some((s) => s.includes('home-logo-dark.webp')), `Expected home-logo-dark.webp in dark theme: ${darkHomeSrcs}`);
  assert.ok(darkHomeSrcs.some((s) => s.includes('home-atlas-dark.webp')), `Expected home-atlas-dark.webp in dark theme: ${darkHomeSrcs}`);
  await snapClean(page, 'android-v221-home-dark.png');

  // Restore Warm theme for main flow
  await page.locator('.theme-seg button:text-is("暖")').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'warm');

  // 1) Browse Map + Search + BottomSheet (#646) + Fullscreen + Back
  step = '390 browse-map';
  await page.locator('[data-testid="mobile-home-browse-map"]').click();
  await page.locator('[data-mobile-view="browse-map"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 browse-map');
  await page.locator('[data-testid="browse-search-input"]').fill('646');
  await page.locator('.search-item').first().click();
  await page.locator('[data-testid="browse-node-sheet"]').waitFor();
  await assertImagesLoaded(page, '[data-testid="browse-node-sheet"] img', 'browse sheet thumb');
  await assertNoHorizontalOverflow(page, '390 browse-sheet');
  await page.waitForTimeout(300);

  await page.locator('[data-testid="browse-open-fullscreen"]').click();
  await page.locator('.location-card-box.mode-large').waitFor();
  await assertImagesLoaded(page, '.location-card-box.mode-large img', 'browse fullscreen card');

  // Layered hardware back: fullscreen card -> browse sheet -> home
  await page.goBack();
  await page.locator('.location-card-box.mode-large').waitFor({ state: 'detached' });
  await page.locator('[data-testid="browse-node-sheet"]').waitFor();
  await page.goBack();
  await page.locator('[data-testid="browse-node-sheet"]').waitFor({ state: 'detached' });
  await page.goBack();
  await page.locator('[data-mobile-view="home"]').waitFor();

  // 2) Continue Active #646 Adventure -> Play Book Tab (Warm Screenshot 3 + Borderless TabBar + Fab Clearance)
  step = '390 play book card + collision check';
  await page.locator('[data-testid="mobile-home-continue"]').click();
  await page.locator('[data-mobile-view="play"]').waitFor();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  await assertImagesLoaded(page, '[data-testid="play-card-showcase"] img', 'play card 646');
  await assertImagesLoaded(page, '.mobile-tab-bar img', 'bottom tab icons warm');
  await assertNoTabBarBorderTop(page, '390 play warm');
  await assertNoHorizontalOverflow(page, '390 play book card');
  await assertZeroFabOverlap(page, '.controller-deck .u-chip', '390 play book utility strip');

  const upperBox = await page.locator('.upper-hero').boundingBox();
  assert.ok(upperBox && upperBox.height >= 400, `Upper hero too short: ${upperBox?.height}`);

  // Screenshot 3: Warm Play Book Card View (#646, verifying zero border-top line on bottom bar)
  await snapClean(page, 'android-v221-play-warm.png');

  // Switch to In-Play Atlas View -> verify controls then return to card
  step = '390 play book atlas view';
  await page.locator('[data-testid="play-seg-map"]').click();
  await page.locator('[data-testid="play-atlas-showcase"] canvas.interactive').waitFor();
  await assertZeroFabOverlap(page, '.controller-deck .u-chip', '390 play map utility strip');
  await page.locator('[data-testid="play-atlas-mode-global"]').click();
  await page.locator('[data-testid="play-atlas-mode-session"]').click();
  await page.locator('[data-testid="play-seg-card"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // 3) D-Pad Direct Move (#646 -> adjacent) + Confirm + Undo
  step = '390 dpad direct move & undo';
  const startLoc = (await page.locator('[data-testid="play-loc-id"]').textContent()).trim();
  await page.locator('.dpad-arm:not(.star):enabled').first().click();
  await page.locator('[data-testid="mobile-departure-pending"]').waitFor();
  await assertZeroFabOverlap(page, '.reader-thumb-dock button', '390 departure pending dock');
  await page.locator('[data-testid="mobile-confirm-departure"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  const movedLoc = (await page.locator('[data-testid="play-loc-id"]').textContent()).trim();
  assert.notEqual(movedLoc, startLoc);
  await page.locator('[data-testid="play-undo-move"]').click();
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="play-loc-id"]')?.textContent?.trim() === expected,
    startLoc,
  );

  // 4) Lookup BottomSheet -> L2 Sealed Reader (#148) + Hard Fab Collision Check + Screenshot 5 -> Reveal L3
  step = '390 lookup sheet & L2 -> L3';
  await page.locator('[data-testid="play-open-lookup"]').click();
  await page.locator('[data-testid="mobile-lookup-sheet"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 lookup sheet');
  await page.locator('[data-testid="lookup-book-look"]').click();
  await page.locator('[data-testid="mobile-lookup-input"]').fill('148');
  await page.locator('[data-testid="mobile-lookup-submit"]').click();
  await page.locator('[data-testid="mobile-reader-l2"]').waitFor();
  await page.locator('[data-testid="reader-look-region"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 reader L2');
  await assertZeroFabOverlap(page, '.reader-thumb-dock button', '390 reader L2 dock');
  assert.equal(await page.locator('.prose-body').count(), 0);

  await page.locator('[data-testid="mobile-reveal-btn"]').click();
  await page.locator('[data-testid="mobile-reader-l3"]').waitFor();
  await page.locator('.prose-body').waitFor();
  await assertZeroFabOverlap(page, '.reader-thumb-dock button', '390 reader L3 dock');
  await page.locator('[data-testid="mobile-continue-reading"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // 5) Log Tab: memo + collision check + reread
  step = '390 log tab';
  await page.locator('[data-testid="mobile-tab-log"]').click();
  await page.locator('.mobile-log-tab').waitFor();
  await assertNoHorizontalOverflow(page, '390 log tab');
  await assertZeroFabOverlap(page, '.log-composer .memo-send', '390 log composer');
  await page.locator('[data-testid="mobile-log-memo-input"]').fill('竖屏实机冒烟手记');
  await page.locator('[data-testid="mobile-log-memo-submit"]').click();
  await page.locator('.log-item.type-note:has-text("竖屏实机冒烟手记")').waitFor();
  await page.locator('[data-testid="mobile-log-reread"]').first().click();
  await page.locator('[data-testid="mobile-reader-l3"]').waitFor();
  await page.goBack();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // 6) Session Tab: Deep Save Backup Section (Screenshot 5) + Dark Play Tab Icons (Screenshot 4)
  step = '390 session save section & dark play';
  await page.locator('[data-testid="mobile-tab-session"]').click();
  await page.locator('.mobile-session-tab').waitFor();
  await assertNoHorizontalOverflow(page, '390 session warm');
  await assertNoTabBarBorderTop(page, '390 session warm');

  // Scroll to deep-entry Save Backup Section and verify paste validation + preview
  const saveSection = page.locator('[data-testid="save-backup-section"]');
  await saveSection.scrollIntoViewIfNeeded();
  await saveSection.waitFor();
  await page.locator('[data-testid="save-open-paste"]').click();
  await page.locator('[data-testid="save-paste-textarea"]').fill('{bad json');
  await page.locator('[data-testid="save-paste-validate"]').click();
  await page.locator('[data-testid="save-import-error"]').waitFor();
  await page.locator('[data-testid="save-paste-textarea"]').fill(storageVal);
  await page.locator('[data-testid="save-paste-validate"]').click();
  await page.locator('[data-testid="save-import-preview"]').waitFor();

  // Screenshot 5: Session deep "数据与存档管理" with live paste preview
  await saveSection.scrollIntoViewIfNeeded();
  await snapClean(page, 'android-v221-session-save.png');

  // Close paste panel and test dark theme + tracker + Dark Play Book Screenshot 4
  await page.locator('[data-testid="save-open-paste"]').click();
  await page.locator('[data-testid="mobile-theme-dark"]').scrollIntoViewIfNeeded();
  await page.locator('[data-testid="mobile-theme-dark"]').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#111b33');
  const beforeTime = Number((await page.locator('[data-testid="mobile-tracker-time-val"]').textContent()).trim());
  await page.locator('[data-testid="mobile-tracker-time-inc"]').click();
  const afterTime = Number((await page.locator('[data-testid="mobile-tracker-time-val"]').textContent()).trim());
  assert.equal(afterTime, beforeTime + 1);

  // Switch back to Play Book tab in Dark theme -> verify *-dark.webp tab icons & zero border-top
  await page.locator('[data-testid="mobile-tab-book"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  await assertImagesLoaded(page, '.mobile-tab-bar img', 'bottom tab icons dark');
  const darkTabSrcs = await page.locator('.mobile-tab-bar img').evaluateAll((els) => els.map((e) => e.getAttribute('src') || ''));
  assert.ok(darkTabSrcs.every((s) => s.includes('-dark.webp')), `Expected all dark tab icons to use -dark.webp: ${darkTabSrcs}`);
  await assertNoTabBarBorderTop(page, '390 play dark');
  await assertZeroFabOverlap(page, '.controller-deck .u-chip', '390 play dark utility strip');

  // Screenshot 4: Dark Play Book Card View (#646, verifying seamless dark tab bar & icons)
  await snapClean(page, 'android-v221-play-dark.png');

  // Return to Home via back, restore Warm theme
  await page.goBack();
  await page.locator('[data-mobile-view="home"]').waitFor();
  await page.locator('.theme-seg button:text-is("暖")').click();

  // 7) Verify draft-only onboarding: mid-flow cancel leaves localStorage 100% untouched,
  //    then completing 4-step Onboarding -> Dual-Dice Landing creates 1 complete new session
  step = '390 draft onboarding cancel leaves storage untouched';
  const savedBeforeCancel = await page.evaluate((k) => localStorage.getItem(k), storageKey);
  await page.locator('[data-testid="mobile-home-new-adventure"]').click();
  await page.locator('[data-mobile-view="onboarding"]').waitFor();
  await page.locator('[data-testid="ob-char-1439"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();
  await page.locator('[data-testid="ob-diff-6"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();
  await page.locator('[data-testid="ob-mission-die-0-1"]').click();
  await page.locator('[data-testid="ob-mission-die-1-2"]').click();
  await page.locator('[data-testid="ob-apply-mission"]').click();
  await page.locator('[data-testid="ob-back-btn"]').click();
  await page.locator('[data-mobile-view="home"]').waitFor();
  const savedAfterCancel = await page.evaluate((k) => localStorage.getItem(k), storageKey);
  assert.equal(savedAfterCancel, savedBeforeCancel, 'Canceling onboarding draft must not write to localStorage');

  step = '390 new adventure onboarding complete landing';
  await page.locator('[data-testid="mobile-home-new-adventure"]').click();
  await page.locator('[data-mobile-view="onboarding"]').waitFor();
  await page.locator('[data-testid="ob-char-1435"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();
  await page.locator('[data-testid="ob-diff-4"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();
  await page.locator('[data-testid="ob-mission-die-0-0"]').click();
  await page.locator('[data-testid="ob-mission-die-1-1"]').click();
  await page.locator('[data-testid="ob-apply-mission"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();
  await page.locator('[data-testid="ob-pod-2"]').click();
  await page.locator('[data-testid="ob-land-die-0-0"]').click();
  await page.locator('[data-testid="ob-land-die-1-1"]').click();
  await page.locator('[data-testid="ob-confirm-landing"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  await assertZeroFabOverlap(page, '.controller-deck .u-chip', '390 post-onboarding play book');
  const savedAfterLand = await page.evaluate((k) => localStorage.getItem(k), storageKey);
  assert.notEqual(savedAfterLand, savedBeforeCancel, 'Confirming landing must persist the new session');

  assert.deepEqual(errors, []);
  await ctx390.close();
  console.log('mobile 390x844 (warm + dark + fab collision) ok');

  // =========================================================================
  // RUN 2: 360x780 Narrow Android Viewport (Light + Dark + Fab Collision)
  // =========================================================================
  for (const theme of ['light', 'dark']) {
    step = `360x780 ${theme}`;
    const ctx360 = await browser.newContext({
      viewport: { width: 360, height: 780 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const p = await ctx360.newPage();
    p.setDefaultTimeout(9000);
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (msg) => {
      if (msg.type() === 'error') errs.push(msg.text());
    });

    await p.goto(baseUrl);
    await p.locator('[data-mobile-view="home"]').waitFor();
    await p.locator(`.theme-seg button:text-is("${theme === 'light' ? '亮' : '暗'}")`).click();
    assert.equal(await p.locator('html').getAttribute('data-theme'), theme);
    assert.equal(
      await p.locator('meta[name="theme-color"]').getAttribute('content'),
      theme === 'light' ? '#f8fbff' : '#111b33',
    );
    await assertNoHorizontalOverflow(p, `360 ${theme} home`);

    await p.locator('[data-testid="mobile-home-new-adventure"]').click();
    await p.locator('[data-mobile-view="onboarding"]').waitFor();
    await p.locator('[data-testid="ob-next-step"]').click();
    await p.locator('[data-testid="ob-next-step"]').click();
    await p.locator('[data-testid="ob-next-step"]').click();
    await p.locator('[data-testid="ob-land-die-0-0"]').click();
    await p.locator('[data-testid="ob-land-die-1-2"]').click();
    await p.locator('[data-testid="ob-confirm-landing"]').click();

    await p.locator('[data-testid="play-card-showcase"]').waitFor();
    await assertNoHorizontalOverflow(p, `360 ${theme} play book`);
    await assertNoTabBarBorderTop(p, `360 ${theme} play book`);
    await assertImagesLoaded(p, '.mobile-tab-bar img', `360 ${theme} tab icons`);
    await assertZeroFabOverlap(p, '.controller-deck .u-chip', `360 ${theme} play book utility strip`);

    const dpadRect = await p.locator('.dpad-shell').boundingBox();
    const clusterRect = await p.locator('.action-cluster').boundingBox();
    assert.ok(dpadRect && clusterRect && dpadRect.x + dpadRect.width <= clusterRect.x + 1, 'D-Pad overlaps cluster on 360px');

    // Check L2 reader fab collision on 360x780 as well
    await p.locator('[data-testid="play-open-lookup"]').click();
    await p.locator('[data-testid="lookup-book-look"]').click();
    await p.locator('[data-testid="mobile-lookup-input"]').fill('148');
    await p.locator('[data-testid="mobile-lookup-submit"]').click();
    await p.locator('[data-testid="mobile-reader-l2"]').waitFor();
    await assertZeroFabOverlap(p, '.reader-thumb-dock button', `360 ${theme} reader L2 dock`);
    await p.locator('[data-testid="mobile-l2-cancel"]').click();

    await p.locator('[data-testid="play-seg-map"]').click();
    await p.locator('[data-testid="play-atlas-showcase"]').waitFor();
    await assertNoHorizontalOverflow(p, `360 ${theme} play map`);

    await p.locator('[data-testid="mobile-tab-log"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} log`);
    await assertZeroFabOverlap(p, '.log-composer .memo-send', `360 ${theme} log composer`);

    await p.locator('[data-testid="mobile-tab-session"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} session`);

    assert.deepEqual(errs, []);
    await ctx360.close();
    console.log(`mobile 360x780 (${theme} + fab collision) ok`);
  }

  if (SCREENSHOT_DIR) {
    for (const f of [
      'android-v221-play-warm.png',
      'android-v221-home-light.png',
      'android-v221-home-dark.png',
      'android-v221-play-dark.png',
      'android-v221-session-save.png',
    ]) {
      assert.ok(existsSync(path.join(SCREENSHOT_DIR, f)), `Missing screenshot ${f}`);
    }
    console.log('5 v2.2.1 390x844 live screenshots saved to', SCREENSHOT_DIR);
  }
} catch (e) {
  console.error('mobile smoke failed at step:', step, e);
  process.exitCode = 1;
} finally {
  await browser.close();
  server?.close();
}
