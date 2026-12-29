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
    [bare, 53],
    [/\$\d+/g, 613],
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
  assert.ok(texts.filter((text) => /选择一项[：:]/.test(text) && parseChoiceBlock(text)).length >= 400);
});
