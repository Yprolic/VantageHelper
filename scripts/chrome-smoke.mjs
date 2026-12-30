import { parseChoiceBlock } from '../src/core/storyFormat.js';
import { MemoryStorage, SessionStore } from '../src/core/sessionStore.js';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';

// Every run gets its own loopback origin and temporary Chrome profile.
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
delete process.env.TTS_PACK_DIR;
const lite = existsSync('dist/tts_pack') && !existsSync('dist/tts_pack/cards');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let step = 'startup',
  server;
try {
  ({ server } = await import('../server.mjs'));
  if (!server.listening) await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;

  for (const theme of ['暖', '亮', '暗']) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const p = await ctx.newPage();
    p.setDefaultTimeout(9000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.name));
    p.on('dialog', (d) => d.accept());
    const loc = (s) => p.locator(s).first();
    const click = async (s) => {
      step = s;
      await loc(s).click();
    };
    const wait = async (s) => {
      step = s;
      await loc(s).waitFor();
    };
    await p.goto(url);
    await click('.seg button:text-is("' + theme + '")');
    assert.equal(
      await p.locator('html').getAttribute('data-theme'),
      { 暖: 'warm', 亮: 'light', 暗: 'dark' }[theme],
    );
    step = 'multiline choices';
    const data = await (await ctx.request.get(url + '/data/app-data.json')).json();
    const book = data.books.move;
    const sample = Object.values(book.entries).find((e) =>
      e.page_source === 'ocr_exact' && e.page > 1 && e.cost != null &&
      data.cards[e.entry]?.group !== 'location' && book.lookup[e.entry]?.length === 1 && e.text.includes('\n• ') && parseChoiceBlock(e.text),
    );
    assert.ok(sample);
    await loc('.lookup-form input').fill(String(sample.entry));
    await click('.lookup-form button[type=submit]');
    await click('.reveal-btn');
    await wait('.choice-prompt-btn');
    const choices = parseChoiceBlock(sample.text).choices;
    assert.equal(await p.locator('.choice-prompt-btn').count(), choices.length);
    const results = p.locator('.choice-outcome');
    assert.equal(await results.count(), 0);
    await click('.choice-prompt-btn');
    assert.equal(await results.count(), 1);
    await click('.choice-prompt-btn');
    assert.equal(await results.count(), 0);
    await click('.choice-header-bar button');
    assert.equal(await results.count(), choices.length);
    await click('.choice-header-bar button');
    assert.equal(await results.count(), 0);
    const opening = ctx.waitForEvent('page', { timeout: 9000 });
    await click('button:has-text("校对原书")');
    const original = await opening;
    step = 'exact PDF target';
    const asset = data.meta.pdfs.find((pdf) => pdf.code === sample.book).pdf;
    await original.waitForURL(url + '/tts_pack/' + asset + '#page=' + sample.page,
      { timeout: 9000, waitUntil: 'commit' });
    await original.close();
    await p.reload();
    await click('.blank-card button');
    await click('.side-body .primary.full-btn');
    await click('.pod-btn');
    await click('.die-block .face-btn');
    await p.locator('.die-block').nth(1).locator('.face-btn').first().click();
    await click('.landing-hit button');
    step = 'image';
    await p.waitForFunction((lite) => {
      let i = document.querySelector('.vantage-card-img');
      return i?.naturalWidth > 0 && i.src.includes(lite ? '/thumbs/' : '/cards/');
    }, lite);
    const filter = () => loc('.vantage-card-img').evaluate((i) => getComputedStyle(i).filter);
    assert.notEqual(await filter(), 'none');
    await click('.card-tools button');
    assert.equal(await filter(), 'none');
    await click('.card-tools .primary');
    const saved = () => p.evaluate(() => localStorage.getItem('vantage_helper_state_v1'));
    const beforeMove = await saved();
    assert.ok(beforeMove);
    const start = await loc('.loc-btn').textContent();
    // Check the single action and its region without revealing the result.
    step = 'single action and region';
    await click('.book-selector .selector-trigger');
    await click('.book-selector .menu-item:has-text("查看")');
    await loc('.lookup-form input').fill('148');
    await click('.lookup-form button[type=submit]');
    await wait('.l2-action-title');
    assert.equal(await p.locator('.branch-btn').count(), 0);
    assert.equal((await loc('.region-tag').textContent()).trim(), data.cards[148].region);
    assert.match((await loc('.region-tag').textContent()).trim(), /^[A-Z]$/);
    assert.equal(await p.locator('.prose-body').count(), 0);
    await click('button:has-text("误点撤销")');
    await wait('.lookup-form');

    // Task 4 (active): test Reselect, Cancel, and Confirm direct move with real clicks
    step = 'direct move reselect/cancel/confirm';
    await click('.exit-btn:not(.star):enabled');
    await wait('button:has-text("重选方向")');
    await click('button:has-text("重选方向")');
    await wait('.dir-list');
    assert.ok((await saved()) === beforeMove);
    await click('.dir-list button:enabled:has-text("前往")');
    await wait('button:has-text("取消移动")');
    await click('button:has-text("取消移动")');
    await wait('.lookup-form');
    assert.ok((await saved()) === beforeMove);
    await click('.exit-btn:not(.star):enabled');
    await click('button:has-text("确认前往")');
    await click('.card-tools .primary');
    assert.ok(start !== (await loc('.loc-btn').textContent()));

    // Task 3: clicking explored node opens LocationCardViewer directly with zero .node-popup
    await p.waitForTimeout(600);
    step = 'canvas click opens card viewer';
    await click('canvas.interactive');
    await wait('.location-card-box.mode-large');
    await p.waitForFunction(() => document.querySelector('.mode-large img')?.naturalWidth > 0);
    assert.equal(await p.locator('.node-popup').count(), 0);
    await click('.card-tools .primary');

    await click('.skill-btn:enabled');
    if (await loc('.branch-btn').count()) await click('.branch-btn');
    if (await loc('.reveal-btn').count()) await click('.reveal-btn');
    await wait('.prose-body');
    const opened = ctx.waitForEvent('page', { timeout: 9000 });
    await click('button:has-text("校对原书")');
    const pdf = await opened;
    step = 'pdf';
    await pdf.waitForURL(/\.pdf#page=\d+/i, { timeout: 9000, waitUntil: 'commit' });
    assert.equal((await ctx.request.head(pdf.url())).headers()['content-type'], 'application/pdf');
    await pdf.close();
    // Leave the revealed page via the dock, then archive with a pending move.
    await click('.exit-btn:not(.star):enabled');
    await wait('button:has-text("取消移动")');
    await click('.side-nav button:first-child');
    await loc('.log-panel input').fill('自动检查');
    await click('.log-panel button[type=submit]');
    await wait('.type-note:has-text("自动检查")');
    await click('.side-nav button:last-child');
    await loc('.ending-form textarea').fill('验证完成');
    await click('.ending-form button');
    await wait('.archived-box:has-text("验证完成")');
    const archived = await saved();
    await click('.side-nav button:nth-child(2)');
    await wait('.archived-notice');
    await click('button:has-text("四向离开")');
    await wait('.toast-banner:has-text("当前对局已归档")');
    assert.equal(await p.locator('.dir-list').count(), 0);
    assert.ok((await saved()) === archived);
    await p.reload();
    await click('.side-nav button:last-child');
    await wait('.archived-box:has-text("验证完成")');

    // Task 4 (archived): verify direct exit & departure panel are cleanly blocked with toast, never freezing
    step = 'archived direct move guard';
    await click('.side-nav button:nth-child(2)');
    await wait('.archived-notice');
    await click('.exit-btn:not(.star):enabled');
    await wait('.toast-banner:has-text("当前对局已归档")');
    assert.equal(await p.locator('button:has-text("确认前往")').count(), 0);
    await click('.skill-btn:enabled');
    if (await loc('.branch-btn').count()) await click('.branch-btn');
    if (await loc('.reveal-btn').count()) await click('.reveal-btn');
    await wait('.prose-body');
    await click('button:has-text("继续查书")');
    await wait('.archived-notice');
    assert.ok((await saved()) === archived);
    assert.equal(errors.length, 0);
    console.log(theme, 'ok');
    await ctx.close();
  }

  step = 'legacy atlas and real canvas clicks';
  const memory = new MemoryStorage();
  const fixture = new SessionStore(memory);
  fixture.createSession({ players: [{ startLocation: 711 }] });
  fixture.movePlayerTo(705, { reason: 'manual_set' });
  fixture.movePlayerTo(392, { reason: 'manual_set' });
  fixture.movePlayerTo(705, { reason: 'manual_set' });
  const name = 'vantage_helper_state_v1';
  const value = memory.getItem(name);
  const mapContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    storageState: { cookies: [], origins: [{ origin: url, localStorage: [{ name, value }] }] },
  });
  const mapPage = await mapContext.newPage();
  mapPage.setDefaultTimeout(5000);
  // Record label centres as painted, leaving the app's hit testing and pointer events intact.
  await mapPage.addInitScript(() => {
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, ...rest) {
      if (this.canvas.matches('canvas.interactive')) {
        this.canvas.centres ??= {};
        this.canvas.centres[label] = { x, y };
        if (label === '✳' && Math.abs(x - this.canvas.clientWidth / 2) < 2 && y < this.canvas.clientHeight / 2)
          this.canvas.centres.northStar = { x, y };
      }
      return paint.call(this, label, x, y, ...rest);
    };
  });
  await mapPage.goto(url);
  const chart = mapPage.locator('canvas.interactive');
  const pick = async (label) => {
    await mapPage.waitForFunction((key) => document.querySelector('canvas.interactive')?.centres?.[key], label);
    const position = await chart.evaluate((el, key) => el.centres[key], label);
    await chart.click({ position });
  };
  const unchanged = async () => assert.ok(await mapPage.evaluate((k) => localStorage.getItem(k), name) === value);
  const button = (text) => mapPage.getByRole('button', { name: text });
  await pick('392');
  await mapPage.locator('.location-card-box.mode-large').waitFor();
  assert.equal((await mapPage.locator('.mode-large .card-num').innerText()).trim(), '392');
  assert.equal(await mapPage.locator('.atlas-canvas-wrap').getAttribute('data-trail-segments'), '1');
  assert.equal(await mapPage.locator('.cost-strip').count(), 0);
  assert.equal(await button('移至此地').count(), 0);
  await mapPage.locator('.mode-large .primary').click();
  assert.equal(await mapPage.locator('.mode-large').count(), 0);
  // Sample away from the arrowhead. The old diagonal was a solid orange stroke.
  const strokes = await chart.evaluate((el) => ['392', '711'].map((key) => {
    const a = el.centres['705'], b = el.centres[key];
    const x = (a.x * 0.6 + b.x * 0.4) * el.width / el.clientWidth;
    const y = (a.y * 0.6 + b.y * 0.4) * el.height / el.clientHeight;
    const [r, g, bChannel, alpha] = el.getContext('2d').getImageData(x, y, 1, 1).data;
    return alpha > 100 && r > g && g > bChannel;
  }));
  assert.deepEqual(strokes, [false, true]);
  await unchanged();
  step = 'canvas star disclosure';
  await pick('northStar');
  await mapPage.locator('.branch-btn').first().click();
  await mapPage.locator('.sealed-stage .cost-strip').waitFor();
  assert.equal(await mapPage.locator('.prose-body').count(), 0);
  await button('误点撤销').click();
  await unchanged();
  for (const label of ['391', '711']) {
    step = 'canvas preview and cancel';
    await pick(label);
    await button('确认前往').waitFor();
    assert.equal(await mapPage.locator('.cost-strip .challenge-die').count(), 1);
    assert.ok((await mapPage.locator('.cost-strip').getAttribute('aria-label')).includes(label));
    assert.equal(await mapPage.locator('.mode-large').count(), 0);
    await button('取消移动').click();
    await unchanged();
  }
  step = 'canvas revisit and undo';
  await pick('711');
  await button('确认前往').click();
  await mapPage.locator('.mode-large .primary').click();
  assert.equal((await mapPage.locator('.loc-btn').innerText()).trim(), '711');
  await button('撤销移动').click();
  assert.equal((await mapPage.locator('.loc-btn').innerText()).trim(), '705');
  await mapContext.close();
  console.log('directed canvas travel ok');

  step = 'orange action and repeat';
  const skillContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const skillPage = await skillContext.newPage();
  skillPage.setDefaultTimeout(5000);
  await skillPage.goto(url);
  const startAt = async (id) => {
    await skillPage.locator('input[placeholder*="手动登记"]').fill(String(id));
    await skillPage.getByRole('button', { name: '登记位置' }).click();
    await skillPage.locator('.mode-large .primary').click();
  };
  await startAt(393);
  const orange = skillPage.locator('.skill-btn.sk-engage');
  const stories = () => skillPage.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key));
    return state.sessions.find((s) => s.id === state.activeSessionId).timeline.filter((e) => e.type === 'story').length;
  }, name);
  for (let i = 0; i < 2; i++) {
    assert.equal(await skillPage.locator('.skill-btn:enabled').count(), 6);
    assert.equal(await orange.evaluate((el) => getComputedStyle(el).opacity), '1');
    await orange.click();
    await skillPage.locator('.sealed-stage').waitFor();
    assert.equal(await skillPage.locator('.challenge-die').count(), 2);
    assert.equal(await skillPage.locator('.action-reminder').count(), i);
    assert.equal(await skillPage.locator('.prose-body').count(), 0);
    assert.equal(await stories(), i);
    await skillPage.locator('.reveal-btn').click();
    await skillPage.locator('.prose-body').waitFor();
    assert.equal(await stories(), i + 1);
  }
  await skillContext.close();
  step = 'manual skill lookup';
  const manual = await browser.newPage();
  manual.setDefaultTimeout(5000);
  await manual.goto(url);
  await manual.locator('input[placeholder*="手动登记"]').fill('008');
  await manual.getByRole('button', { name: '登记位置' }).click();
  await manual.locator('.mode-large .primary').click();
  await manual.locator('.skill-btn.sk-engage').click();
  await manual.locator('.selector-trigger:has-text("接触")').waitFor();
  await manual.locator('.lookup-form input').fill('393');
  await manual.locator('.lookup-form button[type=submit]').click();
  await manual.locator('.sealed-stage').waitFor();
  assert.equal(await manual.locator('.prose-body').count(), 0);
  await manual.close();
  console.log('repeat and manual skill lookup ok');

  step = 'choice disclosure';
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  page.on('dialog', (dialog) => dialog.accept());
  // Synthetic entry in a separate context. Never write the fixture to disk.
  let sample = '选择一项：●甲：获得1强化▪乙：支付$2';
  await page.route('**/data/app-data.json', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.books.move.lookup['9999'] = ['fixture'];
    json.books.move.entries.fixture = {
      uid: 'fixture',
      book: 'move',
      entry: 9999,
      heading: '查看示例',
      cost: 1,
      text: sample,
      refs: {},
    };
    await route.fulfill({ response, json });
  });
  await page.goto(url);
  await page.locator('.lookup-form input').fill('9999');
  await page.locator('.lookup-form button[type=submit]').click();
  await page.locator('.l2-action-title .pt-skill-look').waitFor();
  await page.locator('.reveal-btn').click();
  const prompt = page.locator('.choice-prompt-btn').last();
  await prompt.waitFor();
  const outcomes = page.locator('.choice-outcome');
  assert.equal(await outcomes.count(), 0);
  await prompt.click();
  await outcomes.locator('.pt-res-coin.is-loss').waitFor();
  assert.equal(await outcomes.count(), 1);
  await prompt.click();
  assert.equal(await outcomes.count(), 0);
  sample = '选择一项 ：获得1强化；支付$2；获得1查看。共同说明。';
  await page.reload();
  await page.locator('.lookup-form input').fill('9999');
  await page.locator('.lookup-form button[type=submit]').click();
  await page.locator('.reveal-btn').click();
  const common = page.getByText('共同说明。', { exact: true }).first();
  await prompt.waitFor();
  assert.equal(await common.count(), 0);
  await prompt.click();
  await common.waitFor();
  assert.equal(await prompt.getAttribute('aria-expanded'), 'true');
  await prompt.click();
  assert.equal(await common.count(), 0);
  assert.equal(await prompt.getAttribute('aria-expanded'), 'false');
  await page.locator('.choice-header-bar button').click();
  assert.equal(await outcomes.count(), 3);
  await prompt.click();
  assert.equal(await outcomes.count(), 2);
  assert.equal(await prompt.getAttribute('aria-expanded'), 'false');
  console.log('choice disclosure ok');
} catch (e) {
  console.log('failed step', step, e.name);
  process.exitCode = 1;
} finally {
  await browser.close();
  server?.close();
}
