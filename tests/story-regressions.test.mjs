import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseChoiceBlock, tokenizeHeading, tokenizeStoryText } from '../src/core/storyFormat.js';
import { DataStore } from '../src/core/dataStore.js';
import { DisclosureController } from '../src/core/disclosure.js';

test('choice lists accept alternative introductions, markers and nested punctuation', () => {
  for (const label of ['选择一项', '你可以选择', '从中选择一项', '选择以下一项']) {
    for (const bullet of ['·', '•', '●', '▪', '◆', '○']) {
      const block = parseChoiceBlock(label + '：' + bullet + '甲（示例：一）：A ' + bullet + '乙:B');
      assert.deepEqual(
        block.choices.map((c) => c.outcome),
        ['A', 'B'],
      );
    }
  }
  assert.equal(parseChoiceBlock('选择一项：甲：A；乙：B').choices.length, 2);
  assert.equal(parseChoiceBlock('选择一项：①甲→A②乙→B').choices.length, 2);
  const sealed = parseChoiceBlock('选择一项●A▪B');
  assert.equal(sealed.choices[0].outcome, 'A');
  assert.ok(!sealed.choices[0].prompt.includes('A'));
  assert.equal(parseChoiceBlock('选择一项：甲'), null);
});

test('loss propagates only within a coordinated phrase, including coins', () => {
  for (const connector of ['和', '、', '与', '及', '或', '，以及', '，', '并且']) {
    for (const verb of ['失去', '支付', '减少']) {
      const points = tokenizeStoryText(
        verb + '1强化' + connector + '2点时间和$3。1查看，获得1个随机技能',
      ).filter((t) => t.type === 'point');
      assert.deepEqual(
        points.map((t) => t.isLoss),
        [true, true, true, false, false],
      );
      assert.equal(points[2].resource, 'coin');
      assert.equal(points[2].amount, '3');
      assert.equal(points[4].skill, 'any');
    }
  }
  assert.deepEqual(
    tokenizeHeading('移动和帮助').map((t) => t.skill),
    ['move', undefined, 'help'],
  );
});

test('previews keep printed titles intact while sealing costed result prose until dice roll', () => {
  const heading = '查看：' + '普通标题'.repeat(10);
  const entry = { uid: 'fixture', entry: 100, heading, book: 'look', text: '正文示例', cost: 1 };
  const reader = new DisclosureController({ getEntry: () => entry });
  const costed = reader.open({ eventUid: entry.uid });
  assert.equal(costed.stage, 'L2_COST');
  assert.equal(costed.selectedMeta.heading, heading);
  assert.equal(costed.revealedEntry, null);
  assert.equal(reader.revealResult().revealedEntry.text, entry.text);

  // Single no-cost secret entry opens directly with its real heading
  const secret = { uid: 'sec-fixture', entry: 200, heading: '标题示例', book: 'secrets', text: '秘密正文', cost: null };
  const secretReader = new DisclosureController({ getEntry: () => secret });
  const direct = secretReader.open({ eventUid: secret.uid });
  assert.equal(direct.stage, 'L3_RESULT');
  assert.equal(direct.selectedMeta.heading, '标题示例');
  assert.equal(direct.revealedEntry.text, '秘密正文');
});

test('corpus retains point, coin and choice coverage without logging story content', () => {
  const data = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
  const texts = Object.values(data.books).flatMap((b) => Object.values(b.entries).map((e) => e.text));
  const bare =
    /(?:获得|失去|恢复|减少|支付)\s*((?:\d+|X)\s*个?(?:任意技能|随机技能|移动|查看|接触|交流|帮助|协助|获取|压制|强化|时间|士气|生命))/g;
  for (const [pattern, minimum, groupIdx] of [
    [bare, 14, 1],
    [/(\$\d+)/g, 616, 1],
  ]) {
    const rows = texts.filter((text) => text.match(pattern));
    assert.ok(rows.length >= minimum);
    assert.ok(
      rows.every((text) => {
        const points = tokenizeStoryText(text).filter((t) => t.type === 'point');
        return [...text.matchAll(pattern)].every((m) => points.some((t) => t.text.includes(m[groupIdx])));
      }),
    );
  }
  const candidates = texts.filter((text) => /选择一项\s*[：:]/.test(text));
  assert.ok(candidates.length >= 529);
  assert.equal(candidates.filter((text) => parseChoiceBlock(text)).length, candidates.length);
  // Variant bulleted choice lists are parsed without folding non-choice reference tables
  const liveEntries = Object.values(data.books).flatMap((b) =>
    Object.values(b.lookup).flat().map((u) => b.entries[u]).filter(Boolean),
  );
  let bulletChoices = 0;
  let bulletNonChoiceFolded = 0;
  for (const e of liveEntries) {
    if (!e.text.includes('\n• ')) continue;
    const before = e.text.slice(0, e.text.indexOf('\n• '));
    const parsed = Boolean(parseChoiceBlock(e.text));
    if (before.includes('选择') && parsed) bulletChoices++;
    if (!before.includes('选择') && parsed) bulletNonChoiceFolded++;
  }
  assert.ok(bulletChoices >= 350);
  assert.equal(bulletNonChoiceFolded, 0);
  let inheritedRows = 0,
    inheritedPoints = 0,
    explicitAlternatives = 0;
  for (const text of texts) {
    const tokens = tokenizeStoryText(text);
    const inherited = tokens.filter((t) => t.type === 'point' && t.isLoss && !t.verb);
    if (inherited.length) inheritedRows++;
    inheritedPoints += inherited.length;
    if (
      tokens.some(
        (t, i) =>
          t.isLoss &&
          t.verb === '失去' &&
          /失\s+去/.test(t.text) &&
          tokens[i - 1]?.text?.endsWith('否则') &&
          tokens[i - 2]?.isLoss,
      )
    )
      explicitAlternatives++;
  }
  assert.deepEqual([inheritedRows, inheritedPoints, explicitAlternatives], [18, 20, 0]);
});

test('unlabelled offers keep common instructions separate and reject fragments', () => {
  const block = parseChoiceBlock('选择一项 ：获得1强化；甲（条件：A；B）；支付$2。共同说明。');
  assert.deepEqual(
    block.choices.map((c) => c.outcome),
    ['获得1强化', '甲（条件：A；B）', '支付$2。'],
  );
  assert.equal(block.outro, '共同说明。');
  assert.equal(parseChoiceBlock('选择一项：甲；乙（未完'), null);
  assert.equal(parseChoiceBlock('选择一项：·甲：说明：A、B'), null);
  assert.equal(parseChoiceBlock('选择一项：甲：示例。乙项：结果（甲：A；乙：B）。').choices.length, 2);
  assert.deepEqual(
    parseChoiceBlock('选择一项：·甲项：示例。 ：乙项：结果。').choices.map((c) => c.prompt),
    ['甲项', '乙项'],
  );
});

test('ranges inherit loss only for matching units and prefix verbs stay outside highlight pills', () => {
  const all = tokenizeStoryText('支付$1到$2，获 得1强化。支 付1查看，否则失 去1生命。支付2强化到1生命。');
  const points = all.filter((t) => t.type === 'point');
  assert.deepEqual(
    points.map((t) => t.isLoss),
    [true, true, false, true, true, true, false],
  );
  assert.equal(points[4].verb, '失去');
  assert.equal(points[4].text, '1生命');
  assert.ok(all.some((t) => t.type === 'text' && t.text === '失 去'));
  assert.equal(
    tokenizeStoryText('9999查看').some((t) => t.type === 'point'),
    false,
  );
  assert.equal(tokenizeStoryText('失去1生命，获得示例和1时间').at(-1).isLoss, false);
});

test('round-1 polish: zero OCR coin S-misreads, clean take:650, printed-book dual coloring (#5/#6/#7)', () => {
  const data = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
  const liveEntries = Object.values(data.books).flatMap((b) =>
    Object.values(b.lookup).flat().map((u) => b.entries[u]).filter(Boolean),
  );
  for (const e of liveEntries) {
    for (const s of [e.heading || '', e.text || '']) {
      assert.ok(!/(?<![A-Za-z])S(?:\d{1,3}|X)(?![A-Za-z])/.test(s), `OCR S-coin remained in ${e.uid}`);
      assert.ok(!/支付(?:\d{1,3}|X)\$/.test(s), `reversed coin remained in ${e.uid}`);
    }
  }
  // take:650 fixed title & $X coin token
  const t650 = data.books.take.entries['story:take:0650:01'];
  assert.equal(t650.heading, '假装对其进行安慰的同时，扒窃该智慧生物');
  assert.ok(t650.text.includes('$X'));
  const t650Toks = tokenizeStoryText(t650.text, t650.refs);
  assert.ok(t650Toks.some((t) => t.type === 'text' && t.text === '获得'));
  assert.ok(t650Toks.some((t) => t.type === 'point' && t.resource === 'coin' && t.text === '$X'));

  // #7a Prose skill-die branch groups & standalone skill before (NNN)
  const m649 = data.books.move.entries['story:move:0649:02'];
  const m649Toks = tokenizeStoryText(m649.text, m649.refs);
  const branchSkills = m649Toks.filter((t) => t.type === 'skill-word').map((t) => [t.text, t.skill]);
  assert.deepEqual(branchSkills, [
    ['移动', 'move'],
    ['查看', 'look'],
    ['接触', 'engage'],
    ['帮助', 'help'],
    ['获取', 'take'],
    ['压制', 'overpower'],
  ]);

  // #7b Heading printed action verb colored by storybook skill color ("上浮" -> move)
  const h649 = tokenizeHeading(m649.heading, { book: 'move', printedVerb: '上浮' });
  assert.equal(h649[0].type, 'skill-word');
  assert.equal(h649[0].text, '上浮');
  assert.equal(h649[0].skill, 'move');
});

test('variant bulleted choice intros parse cleanly while plain reference lists stay unfolded', () => {
  const variant = parseChoiceBlock('选择一项或获得1点强化：\n• 选项甲：结果一。\n• 选项乙：结果二。');
  assert.ok(variant);
  assert.deepEqual(
    variant.choices.map((c) => c.prompt),
    ['选项甲', '选项乙'],
  );
  const paren = parseChoiceBlock('事件结束（选择一项：向北前往114；向东前往433；向南前往104；向西前往108）。');
  assert.ok(paren);
  assert.equal(paren.choices.length, 4);
  // Non-choice result table must NOT be folded
  const table = parseChoiceBlock('根据最终结果中的压制数量，获得以下奖励：\n• 0：奖励甲。\n• 1：奖励乙。');
  assert.equal(table, null);
  // Narrative "继续" phrases are excluded while rule prompts stay highlighted
  const narr = tokenizeStoryText('是时候继续前行了，并继续在那里工作，不忍继续，便离开。');
  assert.equal(narr.filter((t) => t.type === 'continue').length, 0);
  const rule = tokenizeStoryText('获得1点强化并继续。或者你可以继续执行一个行动。');
  assert.equal(rule.filter((t) => t.type === 'continue').length, 2);
});

test('P2 curated errata eliminates misplaced multi-entry keys, duplicates and dirty prefixes on live lookup', () => {
  const data = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
  for (const [code, book] of Object.entries(data.books)) {
    if (code === 'depart' || code === 'card-action') continue;
    for (const [k, uids] of Object.entries(book.lookup)) {
      const num = Number(k);
      if (num > 801) {
        assert.equal(uids.length, 1, `unexpected multi-entry non-location key ${code}:${k}`);
      } else if (uids.length >= 2) {
        const texts = new Set(uids.map((u) => book.entries[u].text));
        assert.equal(texts.size, uids.length, `duplicate-text location key ${code}:${k}`);
      }
      for (const u of uids) {
        const e = book.entries[u];
        if (code !== 'secrets' && e.heading) {
          assert.ok(!/^[。，、；：！？)）>》·•（(《<【\[]/.test(e.heading), `dirty lead punct/bracket on ${u}`);
          assert.ok(!/^[A-Za-z]\d+/.test(e.heading), `dirty alpha-num prefix on ${u}`);
          assert.ok(!/^\d{3,4}[\u4e00-\u9fa5]/.test(e.heading), `dirty digit prefix on ${u}`);
        }
      }
    }
  }
});

test('eight books preserve OCR page provenance and clean multiline text', () => {
  const { books, meta } = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
  const snapshot = JSON.parse(readFileSync(new URL('../data/ocr-rebuilt-stories.json', import.meta.url)));
  const pages = new Map(meta.pdfs.map((p) => [p.code, p.pages]));
  const ids = new Set();
  let exact = 0, total = 0, bullets = 0;
  assert.equal(Object.keys(books).length, 9);
  for (const [code, book] of Object.entries(books)) {
    const rows = snapshot.books[code].entries;
    assert.equal(Object.keys(rows).length, Object.keys(book.entries).length);
    for (const [uid, entry] of Object.entries(book.entries)) {
      assert.ok(!ids.has(uid) && rows[uid]?.uid === uid && entry.uid === uid);
      ids.add(uid);
      assert.ok([entry.heading, entry.text].every((s) => !/自已|郑[一二三四五六\d]{0,2}颗|[一-鿿][ \t]+[一-鿿]/.test(s)));
      if (entry.text.includes('\n• ')) bullets++;
      assert.equal(typeof entry.page_source, 'string');
      if (code === 'card-action') {
        assert.equal(entry.page, null);
        continue;
      }
      total++;
      assert.ok(Number.isInteger(entry.page) && entry.page > 0 && entry.page <= pages.get(code));
      if (entry.page_source === 'ocr_exact') exact++;
    }
  }
  assert.equal(ids.size, 7166);
  assert.equal(total, 7165);
  assert.ok(exact / total >= 0.95);
  assert.ok(bullets >= 427);
  const block = parseChoiceBlock('选择一项：\n• 甲：示例一\n• 乙：示例二');
  assert.deepEqual(block.choices.map((c) => c.outcome), ['示例一', '示例二']);
});

test('full-corpus phantom sweep: look:148 single entry, parent restored, zero leading-punct fragments, 12 verified dual-branch moves', () => {
  const data = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
  const db = new DataStore(data);
  const reader = new DisclosureController(db);

  // look:148 resolves uniquely to story:look:0148:02 and enters L2_COST directly (no fake branch)
  assert.deepEqual(data.books.look.lookup['148'], ['story:look:0148:02']);
  const e148 = data.books.look.entries['story:look:0148:02'];
  assert.ok(e148.heading);
  assert.equal(e148.cost, 2);
  assert.ok(!/每个地点编号后标|有地区/.test(e148.text));
  assert.equal(data.books.look.entries['story:look:0148:01'].misplaced, true);
  const st148 = reader.open({ book: 'look', entry: 148, source: 'free_lookup' });
  assert.equal(st148.stage, 'L2_COST');
  assert.equal(st148.selectedUid, 'story:look:0148:02');

  // Parent entry of look:0148:01 (look:145) has restored ref to card 1483
  const e145 = data.books.look.entries['story:look:0145:01'];
  assert.ok(e145.refs.gain_cards.includes(1483));

  // Verified genuine dual-branch location entries stay intact at L1_BRANCH
  for (const id of [12, 51, 58, 641, 643, 644, 647, 649, 656, 660, 744, 785]) {
    assert.equal(data.books.move.lookup[String(id)].length, 2);
    const st = reader.open({ book: 'move', entry: id, source: 'free_lookup' });
    assert.equal(st.stage, 'L1_BRANCH');
    assert.equal(st.candidates.length, 2);
  }

  // Build reverse index of card.stories event_uids
  const referencedUids = new Set();
  for (const card of Object.values(data.cards)) {
    for (const s of card.stories || []) {
      if (s.event_uid) referencedUids.add(s.event_uid);
    }
  }

  // Zero leading-punctuation fragments or Look page-header leaks in any live lookup entry across all 8 books
  const multiKeys = [];
  for (const [code, book] of Object.entries(data.books)) {
    if (code === 'card-action') continue;
    for (const [k, uids] of Object.entries(book.lookup)) {
      if (code !== 'depart' && uids.length >= 2) {
        multiKeys.push(`${code}:${k}`);
        for (const u of uids) {
          assert.ok(referencedUids.has(u), `unreferenced multi-entry phantom ${u} on ${code}:${k}`);
        }
      }
      for (const u of uids) {
        assert.equal(String(book.entries[u].entry), k);
        assert.ok(data.lookup[k].includes(u));
        const text = (book.entries[u]?.text || '').trim();
        assert.ok(!/（物品$|并获得$|和任务$|和命运$/.test(text), 'truncated parent ' + u);
        assert.ok(!/^[、，。；：]/.test(text), `leading punctuation fragment remained on ${u}`);
        assert.ok(!/每个地点编号后标|有地区/.test(text), `Look running-header leak remained on ${u}`);
      }
    }
  }
  assert.equal(multiKeys.length, 12);
});
