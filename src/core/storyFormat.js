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
const POINT_RE = /(获\s*得|失\s*去|恢\s*复|减\s*少|支\s*付|花\s*费|消\s*耗|增\s*加)?(\s*)(?:\$(\d+|X)|(?<!\d)(\d{1,2}|\d+(?=\s*点)|X)\s*(?:点|个|枚)?\s*(任意技能|随机技能|技能|生命值|移动|查看|接触|交流|帮助|协助|获取|压制|强化|时间|士气|生命|金币))/;
// Exclude pure narrative verb phrases after "继续" (e.g. 继续前行/继续前进/继续在.../不忍继续) while preserving mechanical rule prompts.
const CONTINUE_RE = /可以继续|(?<!不忍)继续(?!前行|前进|上路|旅程|旅行|游戏|在|朝着|朝另一|沿着|享用|注视|哭泣|繁茂|讲课|烹饪|谈话|着|待在|与|投入|加码|对抗|从|向[东南西北](?!、)|将网格)/;
// #7a Original-book skill-die branch groups ("移动/查看/接触", "帮助/获取") and standalone skill before "(NNN)" ("压制（054）")
const SKILL_BRANCH_RE = /(?:移动|查看|接触|交流|帮助|协助|获取|压制)(?:\s*\/\s*(?:移动|查看|接触|交流|帮助|协助|获取|压制))+|(?:移动|查看|接触|交流|帮助|协助|获取|压制)(?=\s*[（(]\d{3,4}[）)])/;
const TOKEN_RE = new RegExp(
  POINT_RE.source + '|' + SKILL_BRANCH_RE.source + '|' + /\d{3,4}\s*[-–—~～]\s*\d{3,4}|\d{3,4}/.source + '|' + CONTINUE_RE.source,
  'g',
);

function tokenizeSkillWords(segment) {
  return segment
    .split(/(移动|查看|接触|交流|帮助|协助|获取|压制)/)
    .filter(Boolean)
    .map((word) =>
      SKILL_WORD_TO_KEY[word]
        ? { type: 'skill-word', text: word, kind: 'skill', skill: SKILL_WORD_TO_KEY[word] }
        : { type: 'text', text: word },
    );
}

/**
 * #7b Tokenize action heading: highlight printed card action verb in the storybook's skill color
 * (e.g. "上浮" in blue for Move book), falling back to coloring explicit 6-skill keywords.
 */
export function tokenizeHeading(text, { book = null, printedVerb = '' } = {}) {
  if (!text) return [];
  const bookSkill = book && SKILL_META[book] ? book : null;
  if (bookSkill && printedVerb) {
    const stems = String(printedVerb)
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    let matchIdx = -1;
    let matchStem = '';
    for (const stem of stems) {
      if (text.startsWith(stem)) {
        matchIdx = 0;
        matchStem = stem;
        break;
      }
    }
    if (matchIdx === -1) {
      for (const stem of stems) {
        const idx = text.indexOf(stem);
        if (idx >= 0) {
          matchIdx = idx;
          matchStem = stem;
          break;
        }
      }
    }
    if (matchIdx >= 0 && matchStem) {
      const out = [];
      if (matchIdx > 0) out.push(...tokenizeSkillWords(text.slice(0, matchIdx)));
      out.push({ type: 'skill-word', text: matchStem, kind: 'skill', skill: bookSkill });
      if (matchIdx + matchStem.length < text.length) {
        out.push(...tokenizeSkillWords(text.slice(matchIdx + matchStem.length)));
      }
      return out;
    }
  }
  return tokenizeSkillWords(text);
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

    // 3.5 #7a Skill-die branch groups ("移动/查看/接触") or standalone skill before "(NNN)"
    if (
      /^(?:移动|查看|接触|交流|帮助|协助|获取|压制)(?:\s*\/\s*(?:移动|查看|接触|交流|帮助|协助|获取|压制))*$/.test(part)
    ) {
      for (const seg of part.split(/(\s*\/\s*)/)) {
        if (!seg) continue;
        if (SKILL_WORD_TO_KEY[seg]) {
          tokens.push({ type: 'skill-word', text: seg, kind: 'skill', skill: SKILL_WORD_TO_KEY[seg] });
        } else {
          tokens.push({ type: 'text', text: seg });
        }
      }
      continue;
    }

    // 4. Semantic point badge: prefix verb stays plain text, badge wraps ONLY amount + skill/resource (#5, #13)
    const ptMatch = part.match(POINT_RE);
    if (ptMatch) {
      const [, rawVerb = '', verbSpace = '', coin, amount = coin, target = '金币'] = ptMatch;
      const verb = rawVerb.replace(/\s/g, '');
      const prefixLen = rawVerb.length + verbSpace.length;
      const coreText = part.slice(prefixLen);
      const cls = classifyPointToken(target);
      const bridge = tokens.at(-1);
      const prior = tokens.at(-2);
      const join = bridge?.type === 'text' ? bridge.text.trim() : '';
      const parallel = /^(?:[、，,]?\s*(?:和|与|及|以及|并|并且|或|或者)|、|，|,)$/.test(join);
      const range = /^(?:到|至|[-–—~～])$/.test(join) && prior?.target === target;
      // Only bare, coordinated amounts inherit. Explicit gains start a new phrase.
      const isLoss = verb ? /失去|减少|支付|花费|消耗/.test(verb)
        : Boolean(prior?.isLoss && (parallel || range));
      if (prefixLen > 0) {
        tokens.push({ type: 'text', text: part.slice(0, prefixLen) });
      }
      tokens.push({
        type: 'point',
        text: coreText,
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

// Keep delimiters inside conditions and prices out of the option grammar.
function outsideParens(text, delimiters) {
  const indexes = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if ('（('.includes(text[i])) depth++;
    else if ('）)'.includes(text[i])) depth = Math.max(0, depth - 1);
    else if (!depth && delimiters.includes(text[i])) indexes.push(i);
  }
  return indexes;
}

function splitPrompt(raw, index) {
  const at = outsideParens(raw, '：:→—')[0];
  if (at > 0) {
    const outcome = raw.slice(at + 1).replace(/^—+/, '').trim();
    if (outcome) return { prompt: raw.slice(0, at).trim(), outcome };
  }
  return { prompt: '选项 ' + (index + 1), outcome: raw };
}

// Some lists have no labels, just parallel effects. The next sentence applies
// to every option. Do not bind it to the last item or preview an effect as a title.
function parseOffers(text) {
  const stop = outsideParens(text, '。')[0] ?? text.length;
  const line = text.slice(0, stop);
  if (/[·•●▪]/.test(line) || (line.match(/[（(]/g)?.length || 0) !== (line.match(/[）)]/g)?.length || 0)) return null;
  const cuts = outsideParens(line, '；;：:');
  if (!cuts.length) return null;
  const offers = [...cuts, line.length].map((end, i) =>
    line.slice(i ? cuts[i - 1] + 1 : 0, end).trim());
  if (offers.some(item => !item)) return null;
  // Accept a colon in place of a list separator only with corroborating
  // parallel quantities. Ordinary prompt:outcome lists are handled separately.
  if (cuts.some(i => '：:'.includes(line[i]))) {
    if (offers.length !== 3 || !/\d/.test(offers[0]) || !/\d/.test(offers[2]) ||
        !/获得\s*\d/.test(line) || !/强\s*化/.test(offers[2])) return null;
  }
  return {
    choices: offers.map((offer, i) => ({
      prompt: '选项 ' + (i + 1),
      outcome: offer + (i === offers.length - 1 && stop < text.length ? '。' : ''),
    })),
    outro: text.slice(stop + 1).trim(),
  };
}

// A missing bullet is recoverable when a complete new prompt and its
// result follow a sentence boundary or a stand-alone separator.
function parseRunOnList(text) {
  const body = text.replace(/^[·•●▪◆○◦◉：:]\s*/, '');
  // Search an equal-length mask so punctuation inside a parenthesis cannot
  // be mistaken for the next prompt. Slice the original, unchanged wording.
  const mask = body.replace(/[（(][^（）()]*[）)]/g, group => '_'.repeat(group.length));
  const marked = [...mask.matchAll(/\s+[：:，,]\s*(?=[^。；;：:]{2,40}[：:])/g)];
  const cuts = marked.length ? marked : [...mask.matchAll(/(?<=。)\s*(?=[^。；;：:]{2,40}[：:])/g)];
  const items = [...cuts.map(c => c.index), body.length].map((end, i) => {
    const prev = cuts[i - 1];
    return body.slice(prev ? prev.index + prev[0].length : 0, end).trim();
  });
  if (items.length < 2) return null;
  const choices = items.map(splitPrompt);
  if (choices.some((item, i) => item.outcome.length < 2 || item.outcome === items[i] ||
      /[。；;]/.test(item.prompt.replace(/[（(][^（）()]*[）)]/g, '')))) return null;
  return { choices };
}

export function parseChoiceBlock(text) {
  if (!text) return null;
  const primaryRe = /(?:从中选择|选择以下|选择其中|选择一项|你可以选择|请选择)(?:以下|其中)?(?:的一项|一项|一个|一种|之一)?\s*(?:[：:]|(?=[·•●▪◆○◦①]))/;
  // Bullet-anchored fallback for conditional choice intros (e.g. "选择一项或获得1点强化：\n• ...", "选择你的回应：\n• ...")
  // without folding non-choice reference tables or plain lists.
  const bulletIntroRe = /(?:从中|可以|请|然后|并)?选择(?:[，,]?\s*项|一项[^。；\n：:]{0,36}|[^。；\n：:]{1,36}?)\s*[：:]\s*(?=[·•●▪◆○◦◉])/;
  const marker = text.match(primaryRe) || text.match(bulletIntroRe);
  if (!marker) return null;
  const intro = text.slice(0, marker.index).trim();
  let after = text.slice(marker.index + marker[0].length).trim();
  // Unwrap parenthesized choice blocks such as "…（选择一项：甲；乙）。"
  if (/[（(]$/.test(intro) && /[）)][。.]?$/.test(after)) {
    const openCount = (after.match(/[（(]/g) || []).length;
    const closeCount = (after.match(/[）)]/g) || []).length;
    if (closeCount === openCount + 1) {
      after = after.replace(/[）)]([。.]?)$/, '$1');
    }
  }
  const bullet = /[·•●▪◆○◦◉]|[①-⑨]|(?:^|[\s；;])(?:[1-9][、.]|[（(][1-9][）)])/g;
  const pieces = after.split(bullet).map(s => s.trim()).filter(Boolean);
  let block;
  if (pieces.length >= 2) {
    block = { choices: pieces.map(splitPrompt) };
  } else {
    const cuts = outsideParens(after, '；;\n');
    const rows = [...cuts, after.length].map((end, i) =>
      after.slice(i ? cuts[i - 1] + 1 : 0, end).trim()).filter(Boolean);
    if (rows.length >= 2 && rows.every(row => outsideParens(row, '：:→—').length)) {
      const choices = rows.map(splitPrompt);
      block = choices.some(item => item.prompt.includes('。'))
        ? parseRunOnList(after)
        : { choices };
    } else if (marker[0].includes('一项')) {
      block = parseOffers(after) || parseRunOnList(after);
    }
  }
  return block ? { intro, instruction: marker[0].trim(), ...block } : null;
}
