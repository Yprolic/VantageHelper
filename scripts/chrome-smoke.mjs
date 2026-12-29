import { parseChoiceBlock } from '../src/core/storyFormat.js';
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
    let start = await loc('.loc-btn').textContent();
    await click('.exit-btn:not(.star):enabled');
    await click('.reader-section .primary.full-btn');
    await click('.card-tools .primary');
    assert.ok(start !== (await loc('.loc-btn').textContent()));
    // Let the camera finish centering the new node.
    await p.waitForTimeout(600);
    await click('canvas.interactive');
    await click('.preset-btn');
    await click('.quick-marker-box button[type=submit]');
    await wait('.marker-chip');
    await click('.popup-head button');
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
    await click('.side-nav button:first-child');
    await loc('.log-panel input').fill('自动检查');
    await click('.log-panel button[type=submit]');
    await wait('.type-note:has-text("自动检查")');
    await click('.side-nav button:last-child');
    await loc('.ending-form textarea').fill('验证完成');
    await click('.ending-form button');
    await wait('.archived-box:has-text("验证完成")');
    await p.reload();
    await click('.side-nav button:last-child');
    await wait('.archived-box:has-text("验证完成")');
    assert.equal(errors.length, 0);
    console.log(theme, 'ok');
    await ctx.close();
  }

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
