/**
 * Pure headless story text formatter, semantic highlighter, range-card parser,
 * and interactive "选择一项" splitter.
 *
 * Addresses ISSUES.md #5, #6, #7, #13, #15.
 */
import { openingId } from './opening.js';

export const SKILL_META = {
  move: { key: 'move', index: 0, label: '移动', bookLabel: '移动故事书', color: '#2563eb', soft: 'rgba(37,99,235,0.14)' },
  look: { key: 'look', index: 1, label: '查看', bookLabel: '查看故事书', color: '#9333ea', soft: 'rgba(147,51,234,0.14)' },
  engage: { key: 'engage', index: 2, label: '接触', bookLabel: '接触故事书', color: '#ea580c', soft: 'rgba(234,88,12,0.14)' },
  help: { key: 'help', index: 3, label: '帮助', bookLabel: '帮助故事书', color: '#16a34a', soft: 'rgba(22,163,74,0.14)' },
  take: { key: 'take', index: 4, label: '获取', bookLabel: '获取故事书', color: '#ca8a04', soft: 'rgba(202,138,4,0.16)' },
  overpower: { key: 'overpower', index: 5, label: '压制', bookLabel: '压制故事书', color: '#dc2626', soft: 'rgba(220,38,38,0.14)' },
};

export const BOOK_META = {
  ...SKILL_META,
  depart: { key: 'depart', label: '离开', bookLabel: '离开故事书', color: '#0d9488', soft: 'rgba(13,148,136,0.14)' },
  secrets: { key: 'secrets', label: '秘密', bookLabel: '秘密之书', color: '#64748b', soft: 'rgba(100,116,139,0.16)' },
  card: { key: 'card', label: '跨书', bookLabel: '跨书查卡', color: '#7c3aed', soft: 'rgba(124,58,237,0.14)' },
};

const SKILL_WORD_TO_KEY = {
  移动: 'move',
  查看: 'look',
  接触: 'engage',
  交流: 'engage',
  帮助: 'help',
  协助: 'help',
  获取: 'take',
  压制: 'overpower',
};

const RESOURCE_WORD_TO_KIND = {
  金币: 'coin',
  强化: 'boost',
  时间: 'time',
  士气: 'morale',
  生命: 'health',
  生命值: 'health',
};

/**
 * Classify a single resource/skill token such as "1点强化", "1点压制", "2点生命值", "1点任意技能".
 */
export function classifyPointToken(word) {
  if (SKILL_WORD_TO_KEY[word]) {
    return { kind: 'skill', skill: SKILL_WORD_TO_KEY[word] };
  }
  if (RESOURCE_WORD_TO_KIND[word]) {
    return { kind: 'resource', resource: RESOURCE_WORD_TO_KIND[word] };
  }
  if (word.includes('任意技能') || word.includes('技能')) {
    return { kind: 'skill', skill: 'any' };
  }
  return { kind: 'other', resource: null };
}

/**
 * Tokenize a story prose string into structured inline tokens for safe Vue rendering.
 * Supports:
 * - Range card refs: `1137-1139` -> `{ type: 'range', text: '1137-1139', ids: [1137, 1138, 1139] }` (#6)
 * - Single card/location/secret/story refs -> `{ type: 'ref', refType, id, label, book }` (#7: keeps real secret numbers!)
 * - Compound point phrases: `获得1点强化和1点压制` -> splits into styled badges with accurate semantics (#13)
 * - `继续` / `可以继续` -> `{ type: 'continue', text }` (#5)
 * - Standalone skill/resource mentions like `1点压制`, `2点强化`, `失去1点生命值` (#5, #13)
 */
const POINT_RE = /(获得|失去|恢复|减少|支付|花费|消耗|增加)?\s*(?:\$(\d+|X)|(\d+|X)\s*(?:点|个|枚)?\s*(任意技能|随机技能|技能|生命值|移动|查看|接触|交流|帮助|协助|获取|压制|强化|时间|士气|生命|金币))/;
const TOKEN_RE = new RegExp(
  POINT_RE.source + '|' + /\d{3,4}\s*[-–—~～]\s*\d{3,4}|\d{3,4}|可以继续|继续/.source,
  'g',
);

export function tokenizeHeading(text) {
  return text.split(/(移动|查看|接触|交流|帮助|协助|获取|压制)/).filter(Boolean).map((word) =>
    SKILL_WORD_TO_KEY[word]
      ? { type: 'point', text: word, kind: 'skill', skill: SKILL_WORD_TO_KEY[word] }
      : { type: 'text', text: word },
  );
}

export function tokenizeStoryText(text, refs = {}) {
  if (!text) return [];
  const locations = new Set(refs.locations || []);
  const secrets = new Set(refs.secrets || []);
  const stories = refs.stories || [];
  const cardRefs = new Set([
    ...(refs.gain_cards || []),
    ...(refs.lose_cards || []),
    ...(refs.other_cards || []),
  ]);

  const parts = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN_RE)) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    parts.push(match[0]);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  const tokens = [];

  for (const part of parts) {
    // 1. Range of card numbers, e.g. 1137-1139 (#6)
    const rangeMatch = part.match(/^(\d{3,4})\s*[-–—~～]\s*(\d{3,4})$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a < b && b - a <= 20) {
        const ids = [];
        for (let id = a; id <= b; id++) ids.push(id);
        tokens.push({
          type: 'range',
          text: `${rangeMatch[1]}-${rangeMatch[2]}`,
          ids,
        });
        continue;
      }
    }

    // 2. Single 3-4 digit number ref (#7: never replace secret number with 密封条目!)
    if (/^\d{3,4}$/.test(part)) {
      const id = Number(part);
      if (locations.has(id)) {
        tokens.push({
          type: 'ref',
          refType: openingId(id) === null ? 'location' : 'opening',
          id,
          label: part,
        });
        continue;
      }
      if (secrets.has(id)) {
        tokens.push({
          type: 'ref',
          refType: 'secret',
          book: 'secrets',
          id,
          label: `秘密 ${part}`,
        });
        continue;
      }
      const st = stories.find((s) => s.entry === id);
      if (st) {
        tokens.push({
          type: 'ref',
          refType: 'story',
          book: st.book,
          id,
          label: part,
        });
        continue;
      }
      if (cardRefs.has(id)) {
        tokens.push({
          type: 'ref',
          refType: 'card',
          book: 'card',
          id,
          label: part,
        });
        continue;
      }
      tokens.push({ type: 'text', text: part });
      continue;
    }

    // 3. "可以继续" / "继续" highlight (#5)
    if (part === '可以继续' || part === '继续') {
      tokens.push({ type: 'continue', text: part });
      continue;
    }

    // 4. Semantic point badge: e.g. 获得1点强化 / 1点压制 / 失去1点生命值 (#5, #13)
    const ptMatch = part.match(POINT_RE);
    if (ptMatch) {
      const [, verb = '', coin, amount = coin, target = '金币'] = ptMatch;
      const cls = classifyPointToken(target);
      const bridge = tokens.at(-1);
      const prior = bridge?.type === 'text' && /^\s*(?:[、，,]?\s*(?:和|与|及|以及|并|并且|或|或者)|、|，|,)\s*$/.test(bridge.text)
        ? tokens.at(-2) : null;
      const isLoss = verb ? /失去|减少|支付|花费|消耗/.test(verb) : Boolean(prior?.isLoss);
      tokens.push({
        type: 'point',
        text: part,
        verb,
        amount,
        target,
        isLoss,
        kind: cls.kind,
        skill: cls.skill || null,
        resource: cls.resource || null,
      });
      continue;
    }

    tokens.push({ type: 'text', text: part });
  }

  return tokens;
}

/**
 * Parse "选择一项：·选项A：结果A ·选项B：结果B" into structured choice items (#15).
 * Returns null if the text does not contain a parseable multi-choice block.
 */
export function parseChoiceBlock(text) {
  if (!text) return null;
  const markerMatch = text.match(/(?:从中选择|选择以下|选择其中|选择一项|你可以选择|请选择)(?:以下|其中)?(?:的一项|一项|一个|一种|之一)?\s*(?:[：:]|(?=[·•●▪◆○◦①]))/);
  if (!markerMatch) return null;

  const idx = markerMatch.index;
  const intro = text.slice(0, idx).trim();
  const after = text.slice(idx + markerMatch[0].length).trim();

  const bullet = /[·•●▪◆○◦◉]|[①-⑨]|(?:^|[\s；;])(?:[1-9][、.]|[（(][1-9][）)])/g;
  const pieces = after.split(bullet).map((s) => s.trim()).filter(Boolean);
  const rawItems = pieces.length >= 2 ? pieces : after.split(/[；;\n]/).map((s) => s.trim()).filter(Boolean);

  if (rawItems.length < 2) return null;

  const choices = [];
  for (const raw of rawItems) {
    // Split on first Chinese or English colon (outside parentheses if possible)
    let splitIdx = -1;
    let depth = 0;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '（' || ch === '(') depth++;
      else if (ch === '）' || ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && /[：:→—]/.test(ch)) {
        splitIdx = i;
        break;
      }
    }
    if (splitIdx > 0 && splitIdx < raw.length - 1) {
      choices.push({
        prompt: raw.slice(0, splitIdx).trim(),
        outcome: raw.slice(splitIdx + 1).replace(/^—+/, '').trim(),
      });
    } else {
      choices.push({
        // Without a safe boundary the entire option stays sealed.
        prompt: '选项 ' + (choices.length + 1),
        outcome: raw,
      });
    }
  }

  if (pieces.length < 2 && !rawItems.every((item) => /[：:→—]/.test(item))) return null;

  return {
    intro,
    instruction: markerMatch[0].trim(),
    choices,
  };
}
