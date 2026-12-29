import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseChoiceBlock, tokenizeHeading, tokenizeStoryText } from '../src/core/storyFormat.js';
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

test('previews retain ordinary long titles while sealing results and secret titles', () => {
  const heading = '查看：' + '普通标题'.repeat(10);
  const entry = { uid: 'fixture', heading, book: 'look', text: '正文示例', cost: 1 };
  const reader = new DisclosureController({ getEntry: () => entry });
  assert.equal(reader.open({ eventUid: entry.uid }).selectedMeta.heading, heading);
  entry.heading = '。' + entry.text.repeat(12);
  assert.ok(!reader.open({ eventUid: entry.uid }).selectedMeta.heading.includes(entry.text));
  entry.book = 'secrets';
  entry.heading = '标题示例';
  const branch = reader.open({ eventUid: entry.uid });
  const cost = reader.selectBranch(entry.uid);
  for (const state of [branch, cost]) {
    assert.ok(!JSON.stringify(state).includes(entry.heading));
    assert.ok(!JSON.stringify(state).includes(entry.text));
  }
  assert.equal(reader.revealResult().revealedEntry.text, entry.text);
});

test('corpus retains point, coin and choice coverage without logging story content', () => {
  const data = JSON.parse(readFileSync(new URL('../public/data/app-data.json', import.meta.url)));
  const texts = Object.values(data.books).flatMap((b) => Object.values(b.entries).map((e) => e.text));
  const bare =
    /(?:获得|失去|恢复|减少|支付)\s*(?:\d+|X)\s*个?(?:任意技能|随机技能|移动|查看|接触|交流|帮助|协助|获取|压制|强化|时间|士气|生命)/g;
  for (const [pattern, minimum] of [
    [bare, 14],
    [/\$\d+/g, 616],
  ]) {
    const rows = texts.filter((text) => text.match(pattern));
    assert.ok(rows.length >= minimum);
    assert.ok(
      rows.every((text) => {
        const points = tokenizeStoryText(text).filter((t) => t.type === 'point');
        return text.match(pattern).every((m) => points.some((t) => t.text.includes(m)));
      }),
    );
  }
  const candidates = texts.filter((text) => /选择一项\s*[：:]/.test(text));
  assert.equal(candidates.length, 530);
  assert.equal(candidates.filter((text) => parseChoiceBlock(text)).length, 520);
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

test('ranges inherit loss only for matching units and spaced verbs set their own sign', () => {
  const points = tokenizeStoryText(
    '支付$1到$2，获 得1强化。支 付1查看，否则失 去1生命。支付2强化到1生命。',
  ).filter((t) => t.type === 'point');
  assert.deepEqual(
    points.map((t) => t.isLoss),
    [true, true, false, true, true, true, false],
  );
  assert.equal(points[4].verb, '失去');
  assert.equal(points[4].text, '失 去1生命');
  assert.equal(
    tokenizeStoryText('9999查看').some((t) => t.type === 'point'),
    false,
  );
  assert.equal(tokenizeStoryText('失去1生命，获得示例和1时间').at(-1).isLoss, false);
});

test('only the exact public action can replace a contaminated title', () => {
  const entry = {
    uid: 'fixture',
    book: 'look',
    heading: '。' + '正文示例'.repeat(12),
    text: '正文示例',
    cost: 1,
  };
  const stories = [
    { event_uid: 'other', book: 'look', action: '其他' },
    { event_uid: 'fixture', book: 'look', action_uid: 'scene-action:fixture', action: '内部' },
    { event_uid: 'fixture', book: 'look', action: '公开动作' },
  ];
  const reader = new DisclosureController({ getCard: () => ({ stories }), getEntry: () => entry });
  const state = reader.open({ eventUid: entry.uid });
  assert.equal(state.candidates[0].heading, '公开动作');
  assert.equal(state.selectedMeta.heading, '公开动作');
  stories.pop();
  const hidden = reader.open({ eventUid: entry.uid });
  assert.ok(!/其他|内部|正文示例/.test(hidden.selectedMeta.heading));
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
      assert.equal(entry.page, rows[uid].page);
      assert.equal(entry.page_source, rows[uid].page_source);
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
