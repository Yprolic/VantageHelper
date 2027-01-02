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

try {
  ({ server } = await import('../server.mjs'));
  if (!server.listening) await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;

  // =========================================================================
  // RUN 1: 390x844 Full Flow (Warm -> Dark) + 4 Real Device Screenshots
  // =========================================================================
  step = '390x844 setup';
  const seedMem = new MemoryStorage();
  const seedStore = new SessionStore(seedMem);
  seedStore.createSession({ name: '过往探险', players: [{ name: 'Solo 玩家', characterId: 1435, startLocation: 392 }] });
  seedStore.movePlayerTo(705, { reason: 'direct_move', dir: 'E' });
  seedStore.finishSession({ endingType: 'mission_victory', summary: '归档示例' });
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
  await assertImagesLoaded(page, '.mobile-home img', 'home icons');
  await assertNoHorizontalOverflow(page, '390 home initial');

  // Verify meta theme-color warm
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#f3edde');

  // 1) Browse Map + Search + BottomSheet + Fullscreen Card + Hardware Back
  step = '390 browse-map';
  await page.locator('[data-testid="mobile-home-browse-map"]').click();
  await page.locator('[data-mobile-view="browse-map"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 browse-map');
  await page.locator('[data-testid="browse-search-input"]').fill('392');
  await page.locator('.search-item').first().click();
  await page.locator('[data-testid="browse-node-sheet"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 browse-sheet');
  await page.locator('.sheet-stamps .stamp-btn').first().click();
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

  // 2) New Adventure -> 4-Step Single-Handed Onboarding -> Dual-Dice Landing
  step = '390 onboarding 4-step';
  await page.locator('[data-testid="mobile-home-new-adventure"]').click();
  await page.locator('[data-mobile-view="onboarding"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 onboarding step 1');
  await page.locator('[data-testid="ob-char-1436"]').click();
  assert.match((await page.locator('[data-testid="ob-char-code"]').textContent()).trim(), /1436/);
  await page.locator('[data-testid="ob-next-step"]').click();

  await assertNoHorizontalOverflow(page, '390 onboarding step 2');
  await page.locator('[data-testid="ob-diff-4"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();

  await assertNoHorizontalOverflow(page, '390 onboarding step 3');
  await page.locator('[data-testid="ob-mission-die-0-0"]').click();
  await page.locator('[data-testid="ob-mission-die-1-1"]').click();
  await page.locator('[data-testid="ob-apply-mission"]').click();
  await page.locator('[data-testid="ob-next-step"]').click();

  await assertNoHorizontalOverflow(page, '390 onboarding step 4');
  await page.locator('[data-testid="ob-pod-2"]').click();
  await page.locator('[data-testid="ob-land-die-0-0"]').click();
  await page.locator('[data-testid="ob-land-die-1-1"]').click();
  const landedText = (await page.locator('[data-testid="ob-landing-result"]').textContent()).trim();
  assert.match(landedText, /地点 \d{3}/);
  await page.locator('[data-testid="ob-confirm-landing"]').click();

  // 3) Play Book Tab (Refined A1 Handheld Split + Icon B Tab Bar)
  step = '390 play book warm';
  await page.locator('[data-mobile-view="play"]').waitFor();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  await assertImagesLoaded(page, '[data-testid="play-card-showcase"] img', 'play card artwork');
  await assertImagesLoaded(page, '.mobile-tab-bar img', 'bottom tab icons');
  await assertNoHorizontalOverflow(page, '390 play book');

  // Verify upper showcase occupies >= 50% of viewport height
  const upperBox = await page.locator('.upper-hero').boundingBox();
  assert.ok(upperBox && upperBox.height >= 420, `Upper hero too short: ${upperBox?.height}`);

  // Go home once to verify and capture Screenshot 1: Home with active adventure card
  step = '390 screenshot home';
  await page.locator('[data-testid="play-home-btn"]').click();
  await page.locator('[data-testid="mobile-home-continue"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 home with active session');
  if (SCREENSHOT_DIR) {
    await page.locator('.toast-banner').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'android-live-home.png') });
  }
  await page.locator('[data-testid="mobile-home-continue"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // Verify Card / Atlas toggle in top bar
  step = '390 card/map toggle';
  await page.locator('[data-testid="play-seg-map"]').click();
  await page.locator('[data-testid="play-atlas-showcase"] canvas.interactive').waitFor();
  await page.locator('[data-testid="play-atlas-mode-global"]').click();
  await page.locator('[data-testid="play-atlas-mode-session"]').click();
  await page.locator('[data-testid="play-seg-card"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // Verify D-Pad direct movement + confirmation + screenshot 2 + undo
  step = '390 dpad direct move';
  const startLoc = (await page.locator('[data-testid="play-loc-id"]').textContent()).trim();
  await page.locator('.dpad-arm:not(.star):enabled').first().click();
  await page.locator('[data-testid="mobile-departure-pending"]').waitFor();
  await assertNoHorizontalOverflow(page, '390 departure pending');
  await page.locator('[data-testid="mobile-confirm-departure"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  await assertImagesLoaded(page, '[data-testid="play-card-showcase"] img', 'moved card artwork');
  const movedLoc = (await page.locator('[data-testid="play-loc-id"]').textContent()).trim();
  assert.notEqual(movedLoc, startLoc);

  // Wait for any toast to settle before clean screenshot 2
  if (SCREENSHOT_DIR) {
    await page.locator('.toast-banner').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'android-live-play-warm.png') });
  }

  // Undo direct move
  await page.locator('[data-testid="play-undo-move"]').click();
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="play-loc-id"]')?.textContent?.trim() === expected,
    startLoc,
  );

  // 4) Lookup BottomSheet -> L2 Sealed Reader (Screenshot 3) -> Reveal L3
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
  assert.equal(await page.locator('.prose-body').count(), 0);
  if (SCREENSHOT_DIR) {
    await page.locator('.toast-banner').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'android-live-reader-l2.png') });
  }

  await page.locator('[data-testid="mobile-reveal-btn"]').click();
  await page.locator('[data-testid="mobile-reader-l3"]').waitFor();
  await page.locator('.prose-body').waitFor();
  await assertNoHorizontalOverflow(page, '390 reader L3');
  await page.locator('[data-testid="mobile-continue-reading"]').click();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // Also test 6-skill tactile pill click + hardware back from reader
  step = '390 skill pill + hardware back';
  await page.locator('[data-testid="mobile-skill-look"]').click();
  await page.locator('.reader-topbar').waitFor();
  await page.goBack();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // 5) Log Tab: write memo + reread story
  step = '390 log tab memo & reread';
  await page.locator('[data-testid="mobile-tab-log"]').click();
  await page.locator('.mobile-log-tab').waitFor();
  await assertNoHorizontalOverflow(page, '390 log tab');
  await page.locator('[data-testid="mobile-log-memo-input"]').fill('竖屏实机冒烟手记');
  await page.locator('[data-testid="mobile-log-memo-submit"]').click();
  await page.locator('.log-item.type-note:has-text("竖屏实机冒烟手记")').waitFor();
  await page.locator('[data-testid="mobile-log-reread"]').first().click();
  await page.locator('[data-testid="mobile-reader-l3"]').waitFor();
  await page.goBack();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();

  // 6) Session Tab: Dark theme + meta theme-color + T/M/H steppers + Screenshot 4 + Layered Back
  step = '390 session tab dark';
  await page.locator('[data-testid="mobile-tab-session"]').click();
  await page.locator('.mobile-session-tab').waitFor();
  await page.locator('[data-testid="mobile-theme-dark"]').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#111b33');

  const beforeTime = Number((await page.locator('[data-testid="mobile-tracker-time-val"]').textContent()).trim());
  await page.locator('[data-testid="mobile-tracker-time-inc"]').click();
  const afterTime = Number((await page.locator('[data-testid="mobile-tracker-time-val"]').textContent()).trim());
  assert.equal(afterTime, beforeTime + 1);
  await assertNoHorizontalOverflow(page, '390 session dark');

  if (SCREENSHOT_DIR) {
    await page.locator('.toast-banner').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'android-live-session-dark.png') });
  }

  // Hardware back from Session -> Book -> Home
  step = '390 layered back unwind';
  await page.goBack();
  await page.locator('[data-testid="play-card-showcase"]').waitFor();
  await page.goBack();
  await page.locator('[data-mobile-view="home"]').waitFor();

  assert.deepEqual(errors, []);
  await ctx390.close();
  console.log('mobile 390x844 (warm + dark) ok');

  // =========================================================================
  // RUN 2: 360x780 Narrow Android Viewport (Light + Dark) Zero-Overflow Check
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
    await assertNoHorizontalOverflow(p, `360 ${theme} ob1`);
    await p.locator('[data-testid="ob-next-step"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} ob2`);
    await p.locator('[data-testid="ob-next-step"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} ob3`);
    await p.locator('[data-testid="ob-next-step"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} ob4`);
    await p.locator('[data-testid="ob-land-die-0-0"]').click();
    await p.locator('[data-testid="ob-land-die-1-2"]').click();
    await p.locator('[data-testid="ob-confirm-landing"]').click();

    await p.locator('[data-testid="play-card-showcase"]').waitFor();
    await assertNoHorizontalOverflow(p, `360 ${theme} play book`);

    // Ensure D-Pad and 6-skill cluster do not overlap horizontally on 360px
    const dpadRect = await p.locator('.dpad-shell').boundingBox();
    const clusterRect = await p.locator('.action-cluster').boundingBox();
    assert.ok(dpadRect && clusterRect && dpadRect.x + dpadRect.width <= clusterRect.x + 1, 'D-Pad overlaps cluster on 360px');

    await p.locator('[data-testid="play-seg-map"]').click();
    await p.locator('[data-testid="play-atlas-showcase"]').waitFor();
    await assertNoHorizontalOverflow(p, `360 ${theme} play map`);

    await p.locator('[data-testid="mobile-tab-log"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} log`);

    await p.locator('[data-testid="mobile-tab-session"]').click();
    await assertNoHorizontalOverflow(p, `360 ${theme} session`);

    assert.deepEqual(errs, []);
    await ctx360.close();
    console.log(`mobile 360x780 (${theme}) ok`);
  }

  if (SCREENSHOT_DIR) {
    for (const f of [
      'android-live-home.png',
      'android-live-play-warm.png',
      'android-live-reader-l2.png',
      'android-live-session-dark.png',
    ]) {
      assert.ok(existsSync(path.join(SCREENSHOT_DIR, f)), `Missing screenshot ${f}`);
    }
    console.log('4 screenshots saved to', SCREENSHOT_DIR);
  }
} catch (e) {
  console.error('mobile smoke failed at step:', step, e);
  process.exitCode = 1;
} finally {
  await browser.close();
  server?.close();
}
