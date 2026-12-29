/**
 * 3-Stage Progressive Disclosure & Spoiler-Safety State Machine (v2).
 *
 * Fixes in v2:
 * - Secrets book ALWAYS masks `heading` at L1/L2 (prevents leaking puzzle answers/rewards).
 * - Multi-book card actions (`openCardActions`) list ALL books for a card at L1 without leaking cost/text.
 * - Depart (*) queries NEVER lock to a single eventUid — they filter all depart entries by exact
 *   compass direction token matching (including related diagonals per Vantage rulebook, without
 *   false `endsWith` matches like `'N/NW'` matching `'W'`).
 * - Caches query params for `backToL1()` so returning from L2 preserves filters & warnings.
 */

import { BOOK_LABELS, DIR_LABELS } from './dataStore.js';

export function formatCostHint(cost) {
  if (cost === null || cost === undefined || cost === '') return '无检定费用';
  const s = String(cost).trim().toUpperCase();
  if (s === 'X') return '自选投入 1–6 颗挑战骰（结果随投入变化）';
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n === 0) return '费用 0（无需掷挑战骰）';
    return `费用 ${n}（掷 ${n} 颗挑战骰，可用对应技能标记每枚减 1 费）`;
  }
  return `费用 ${s}`;
}

const RELATED_DIRS = {
  N: new Set(['N', 'NE', 'NW']),
  S: new Set(['S', 'SE', 'SW']),
  E: new Set(['E', 'NE', 'SE']),
  W: new Set(['W', 'NW', 'SW']),
};

export function matchesCompassDirection(entryDir, targetDir) {
  if (!entryDir || !targetDir) return false;
  const target = String(targetDir).trim().toUpperCase();
  const tokens = String(entryDir)
    .toUpperCase()
    .split(/[/,、\s]+/)
    .filter(Boolean);
  const allowed = RELATED_DIRS[target] || new Set([target]);
  // If entry is a composite like "N/NW", only match if EVERY token is compatible OR exact token matches target
  if (tokens.includes(target)) return true;
  if (tokens.length === 1 && allowed.has(tokens[0])) return true;
  return false;
}

export const EXTRA_ACTION_RE = /(?:继续|再执行一次|额外行动|再次执行)/;

export function hasExtraActionHint(entry) {
  return Boolean(entry && EXTRA_ACTION_RE.test(entry.text || ''));
}

function safeHeadingForStage(entry, db) {
  if (entry.book === 'secrets') {
    return `秘密之书 · 条目 ${entry.entry}（点击确认展开）`;
  }
  const h = (entry.heading || '').trim();
  if (!h) return `条目 ${entry.entry}`;
  // Length and punctuation alone do not imply a spoiler. Some source headings
  // start mid-sentence, duplicate body text or include explicit results.
  const needsReview = (h.length > 35 && /获得|前往|失去|：|。/.test(h)) ||
    /获得.+?\(\d{3,4}\)|前往地点\d{3,4}/.test(h);
  if (!needsReview) return h;
  const fragment = /^[。，、；）)]/.test(h) && /[。；].+/.test(h);
  const result = /(?:获得|失去|前往|支付)[^。；]{0,30}(?:\d{3,4}|\d+\s*点|\$\d+)/.test(h);
  const overlap = h.length >= 8 && /[。；]/.test(h) && Array.from(h).some((_, i) =>
    i >= 7 && entry.text?.includes(h.slice(i - 7, i + 1)),
  );
  const prose = /。.*(?:获得|前往|如果|选择一项)|[（(](?:失去|支付)|[（(][^()（）]*$/.test(h);
  if (fragment || result || overlap || prose) {
    // Match the exact printed action, never another branch or a body excerpt.
    const printed = db.getCard?.(entry.entry)?.stories?.find((action) =>
      action.event_uid === entry.uid && action.book === entry.book &&
      !action.action_uid?.startsWith('scene-action:'),
    );
    if (printed?.action) return printed.action;
    const action = BOOK_LABELS[entry.book]?.replace(/故事书$/, '') || '行动';
    return action + ' · 选项 ' + (entry.occurrence || 1);
  }
  return h;
}

export class DisclosureController {
  constructor(dataStore) {
    this.dataStore = dataStore;
    this.state = this._emptyState();
    this._lastOpenArgs = null;
  }

  _emptyState() {
    return {
      stage: 'IDLE',
      book: null,
      bookLabel: '',
      entryNum: null,
      cardId: null,
      source: null, // 'location_action' | 'depart_star' | 'card_action' | 'free_lookup' | 'ref_jump'
      contextLocId: null,
      actionUid: null,
      repeatable: false,
      ruleWarning: null,
      candidates: [], // L1 safe descriptors only
      selectedUid: null,
      selectedMeta: null, // L2 safe metadata (heading, direction, cost, costHint) - NO text
      revealedEntry: null, // L3 full entry (populated ONLY at L3_RESULT)
      committedEventId: null,
      error: null,
    };
  }

  getState() {
    return this.state;
  }

  /**
   * Open ALL available storybooks for a non-location card (fixes 271 multi-book cards).
   * Always stops at L1_BRANCH so player explicitly picks which book/action (or secret) to read.
   */
  openCardActions(cardId, { contextLocId = null, excludeSecrets = false } = {}) {
    const card = this.dataStore.getCard(cardId);
    const entries = this.dataStore.lookupCardEntries(cardId).filter((e) => !excludeSecrets || !e.isSecret);
    this._lastOpenArgs = { mode: 'card', cardId, contextLocId, excludeSecrets };

    if (entries.length === 0) {
      this.state = {
        ...this._emptyState(),
        cardId: Number(cardId),
        entryNum: Number(cardId),
        bookLabel: card ? `${card.number} ${card.name}` : `卡牌 #${cardId}`,
        error: `卡号 ${cardId} 未关联任何故事书行动条目。`,
      };
      return this.state;
    }

    // Sort normal skill books first, then take (mission zero-tracker), then secrets last
    const bookRank = { move: 1, look: 2, engage: 3, help: 4, overpower: 5, take: 6, 'card-action': 7, secrets: 9 };
    const sorted = [...entries].sort((a, b) => (bookRank[a.book] ?? 8) - (bookRank[b.book] ?? 8));

    const candidates = sorted.map((e) => ({
      uid: e.uid,
      book: e.book,
      bookLabel: BOOK_LABELS[e.book] || e.book,
      entry: e.entry,
      direction: e.direction || '',
      directionLabel: e.direction ? DIR_LABELS[e.direction] || e.direction : '',
      isSecret: e.book === 'secrets',
      // Spoiler-safe: for cards, show book label + printed verb (never secret answer or text!)
      heading:
        e.book === 'secrets'
          ? `秘密之书（点击确认展开）`
          : e.printedVerb
            ? `${e.printedVerb}（${BOOK_LABELS[e.book] || e.book}）`
            : `${BOOK_LABELS[e.book] || e.book} #${e.entry}`,
      hasCost: e.cost !== null && e.cost !== undefined && String(e.cost).trim() !== '',
    }));

    this.state = {
      ...this._emptyState(),
      stage: 'L1_BRANCH',
      book: 'card_multi',
      bookLabel: card ? `卡牌 ${card.number} · ${card.name}` : `卡牌 #${cardId}`,
      entryNum: Number(cardId),
      cardId: Number(cardId),
      source: 'card_action',
      contextLocId,
      candidates,
    };
    return this.state;
  }

  /**
   * Open a spoiler-safe query. Never jumps directly to L3_RESULT.
   */
  open(args) {
    let {
      book,
      entry,
      eventUid = null,
      preferredDirection = null,
      source = 'free_lookup',
      contextLocId = null,
      actionUid = null,
      repeatable = false,
      alreadyUsedAction = false,
    } = args;

    this._lastOpenArgs = { mode: 'book', args: { ...args } };

    let entries = [];
    // For depart_star, NEVER lock to a single eventUid so diagonal related directions (e.g. SE/SW) remain selectable!
    if (eventUid && source !== 'depart_star') {
      const exact = this.dataStore.getEntry(eventUid);
      if (exact) {
        entries = [exact];
        book = exact.book;
        entry = exact.entry;
      }
    }
    if (entries.length === 0 && book && entry !== null && entry !== undefined && entry !== '') {
      entries = this.dataStore.lookupBookEntries(book, entry);
    }

    if (entries.length === 0) {
      this.state = {
        ...this._emptyState(),
        book,
        bookLabel: BOOK_LABELS[book] || book || '',
        entryNum: entry,
        error: `未在「${BOOK_LABELS[book] || book}」找到编号 ${entry} 的条目。`,
      };
      return this.state;
    }

    // Filter depart entries by exact compass token + related diagonals (never `endsWith`!)
    if (preferredDirection) {
      const matched = entries.filter((e) => matchesCompassDirection(e.direction, preferredDirection));
      if (!matched.length) {
        this.state = { ...this._emptyState(), error: '未找到对应方向，请核对原书。' };
        return this.state;
      }
      entries = matched;
    }

    const ruleWarning =
      alreadyUsedAction && !repeatable
        ? '规则提醒：本局你已在此地点执行过地点行动（每地点通常仅限 1 次，除非卡牌或结果允许）。如确认合规可继续。'
        : null;

    const candidates = entries.map((e) => ({
      uid: e.uid,
      book: e.book,
      bookLabel: BOOK_LABELS[e.book] || e.book,
      entry: e.entry,
      direction: e.direction || '',
      directionLabel: e.direction ? DIR_LABELS[e.direction] || e.direction : '',
      isSecret: e.book === 'secrets',
      heading: safeHeadingForStage(e, this.dataStore),
      hasCost: e.cost !== null && e.cost !== undefined && String(e.cost).trim() !== '',
    }));

    const base = {
      ...this._emptyState(),
      book,
      bookLabel: BOOK_LABELS[book] || book,
      entryNum: Number(entry),
      source,
      contextLocId,
      actionUid,
      repeatable,
      ruleWarning,
      candidates,
    };

    if (entries.length > 1 || book === 'secrets' || source === 'depart_star' || ruleWarning) {
      this.state = {
        ...base,
        stage: 'L1_BRANCH',
      };
      return this.state;
    }

    const only = entries[0];
    const hasCost = only.cost !== null && only.cost !== undefined && String(only.cost).trim() !== '';
    if (hasCost) {
      this.state = {
        ...base,
        stage: 'L2_COST',
        selectedUid: only.uid,
        selectedMeta: {
          uid: only.uid,
          heading: safeHeadingForStage(only, this.dataStore),
          direction: only.direction || '',
          directionLabel: only.direction ? DIR_LABELS[only.direction] || only.direction : '',
          cost: only.cost,
          costHint: formatCostHint(only.cost),
        },
      };
      return this.state;
    }

    this.state = {
      ...base,
      stage: 'L1_BRANCH',
    };
    return this.state;
  }

  backToL1() {
    if (!this._lastOpenArgs) return this.state;
    if (this._lastOpenArgs.mode === 'card') {
      return this.openCardActions(this._lastOpenArgs.cardId, {
        contextLocId: this._lastOpenArgs.contextLocId,
        excludeSecrets: this._lastOpenArgs.excludeSecrets,
      });
    }
    return this.open(this._lastOpenArgs.args);
  }

  selectBranch(uid) {
    if (this.state.stage !== 'L1_BRANCH' || !this.state.candidates.some((c) => c.uid === uid)) return this.state;
    const entry = this.dataStore.getEntry(uid);
    if (!entry) return this.state;

    const hasCost = entry.cost !== null && entry.cost !== undefined && String(entry.cost).trim() !== '';
    if (hasCost || this.state.source === 'depart_star') {
      this.state = {
        ...this.state,
        book: entry.book,
        bookLabel: BOOK_LABELS[entry.book] || entry.book,
        stage: 'L2_COST',
        selectedUid: entry.uid,
        selectedMeta: {
          uid: entry.uid,
          heading: safeHeadingForStage(entry, this.dataStore),
          direction: entry.direction || '',
          directionLabel: entry.direction ? DIR_LABELS[entry.direction] || entry.direction : '',
          cost: entry.cost,
          costHint: formatCostHint(entry.cost),
        },
        revealedEntry: null,
      };
      return this.state;
    }

    this.state = {
      ...this.state,
      book: entry.book,
      bookLabel: BOOK_LABELS[entry.book] || entry.book,
      stage: 'L3_RESULT',
      selectedUid: entry.uid,
      selectedMeta: {
        uid: entry.uid,
        heading: safeHeadingForStage(entry, this.dataStore),
        direction: entry.direction || '',
        directionLabel: entry.direction ? DIR_LABELS[entry.direction] || entry.direction : '',
        cost: null,
        costHint: formatCostHint(null),
      },
      revealedEntry: entry,
    };
    return this.state;
  }

  revealResult() {
    if (this.state.stage !== 'L2_COST' || !this.state.selectedUid) return this.state;
    const entry = this.dataStore.getEntry(this.state.selectedUid);
    if (!entry) return this.state;
    this.state = {
      ...this.state,
      stage: 'L3_RESULT',
      revealedEntry: entry,
    };
    return this.state;
  }

  markCommitted(eventId) {
    this.state = { ...this.state, committedEventId: eventId };
  }

  cancelOrUndo() {
    const info = {
      wasCommitted: Boolean(this.state.committedEventId),
      committedEventId: this.state.committedEventId,
    };
    this.state = this._emptyState();
    this._lastOpenArgs = null;
    return info;
  }
}
