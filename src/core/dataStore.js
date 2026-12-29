/**
 * Pure headless data access & spoiler-safe query layer (v2).
 * Zero DOM dependencies; safe for browser, Node tests, and Android WebView.
 */

export const BOOK_LABELS = {
  move: '移动故事书',
  look: '查看故事书',
  engage: '接触故事书',
  help: '帮助故事书',
  take: '获取故事书',
  overpower: '压制故事书',
  depart: '离开故事书',
  secrets: '秘密之书',
  'card-action': '卡牌行动',
};

export const DIR_LABELS = {
  north: '北 (N)',
  east: '东 (E)',
  south: '南 (S)',
  west: '西 (W)',
  N: '北 (N)',
  E: '东 (E)',
  S: '南 (S)',
  W: '西 (W)',
  NE: '东北 (NE)',
  NW: '西北 (NW)',
  SE: '东南 (SE)',
  SW: '西南 (SW)',
};

export const DIR_TO_SHORT = {
  north: 'N',
  east: 'E',
  south: 'S',
  west: 'W',
};

export function formatLocNumber(id) {
  const n = Number(id);
  if (!Number.isFinite(n)) return String(id ?? '');
  return n < 1000 ? String(n).padStart(3, '0') : String(n).padStart(4, '0');
}

export function formatCardNumber(id) {
  const n = Number(id);
  if (!Number.isFinite(n)) return String(id ?? '');
  return String(n).padStart(4, '0');
}

export class DataStore {
  constructor(raw) {
    this.meta = raw.meta || {};
    this.cards = raw.cards || {};
    this.books = raw.books || {};
    this.lookup = raw.lookup || {};
    this._entryIndex = new Map();
    for (const b of Object.values(this.books)) {
      for (const [uid, entry] of Object.entries(b.entries || {})) {
        this._entryIndex.set(uid, entry);
      }
    }
  }

  getCard(id) {
    if (id === null || id === undefined || id === '') return null;
    const key = String(Number(id));
    return this.cards[key] || null;
  }

  getLocation(id) {
    const c = this.getCard(id);
    return c && c.group === 'location' ? c : null;
  }

  getEntry(uid) {
    return this._entryIndex.get(uid) || null;
  }

  getPrintedVerb(entry) {
    if (!entry) return '';
    const card = this.getCard(entry.entry);
    if (!card?.stories?.length) return '';
    const byUid = card.stories.find(
      (st) => st.event_uid === entry.uid && !(st.action_uid || '').startsWith('scene-action:'),
    );
    if (byUid?.action) return byUid.action;
    const byBook = card.stories.filter(
      (st) => st.book === entry.book && !(st.action_uid || '').startsWith('scene-action:'),
    );
    return byBook.length === 1 ? byBook[0].action || '' : '';
  }

  lookupBookEntries(bookCode, entryNum) {
    const book = this.books[bookCode];
    if (!book) return [];
    const key = String(Number(entryNum));
    const uids = book.lookup?.[key] || [];
    return uids.map((u) => book.entries[u]).filter(Boolean);
  }

  /**
   * Returns ALL story entries across all books for a card ID (fixes multi-book cards).
   * Annotates each entry with printed card action verb (if any) and flags high-spoiler secrets.
   */
  lookupCardEntries(cardId) {
    const key = String(Number(cardId));
    const card = this.getCard(cardId);
    const uids = this.lookup[key] || [];
    const verbByUid = new Map();
    for (const st of card?.stories || []) {
      if (st.event_uid) verbByUid.set(st.event_uid, st.action || '');
    }
    return uids
      .map((u) => {
        const e = this.getEntry(u);
        if (!e) return null;
        return {
          ...e,
          printedVerb: verbByUid.get(u) || '',
          isSecret: e.book === 'secrets',
        };
      })
      .filter(Boolean);
  }

  /**
   * Spoiler-safe location summary:
   * - Direct adjacent exits expose destination # and cost 1 (printed on location card).
   * - Storybook (*) exits HIDE destination & cost until player explicitly looks up Depart book.
   * - Location actions expose ONLY printed action verb, skill book, repeatable flag — never heading/cost/text.
   * - Region letter is ONLY exposed when `regionRevealed === true` (after Look book or manual note).
   */
  getLocationSafeSummary(locId, { usedActionUids = [], regionRevealed = false } = {}) {
    const loc = this.getLocation(locId);
    // Reference cards carry the full landing table in both image and OCR.
    if (!loc || Number(locId) < 8) return null;
    const usedSet = new Set(usedActionUids);
    const exits = {};
    for (const d of ['north', 'east', 'south', 'west']) {
      const info = loc.directions?.[d];
      if (!info) {
        exits[d] = { dir: d, short: DIR_TO_SHORT[d], availability: 'unknown' };
        continue;
      }
      if (info.availability === 'direct_adjacent') {
        exits[d] = {
          dir: d,
          short: DIR_TO_SHORT[d],
          availability: 'direct_adjacent',
          destination: info.destination,
          cost: 1,
        };
      } else if (info.availability === 'storybook') {
        exits[d] = {
          dir: d,
          short: DIR_TO_SHORT[d],
          availability: 'storybook',
          book: info.book || 'depart',
          event_uid: info.event_uid || null,
        };
      } else {
        exits[d] = {
          dir: d,
          short: DIR_TO_SHORT[d],
          availability: 'blocked',
        };
      }
    }

    // Defensive filter: never leak scene-action entries even if raw data had them
    const actions = (loc.stories || [])
      .filter((st) => !(st.action_uid || '').startsWith('scene-action:'))
      .map((st) => ({
        action_uid: st.action_uid,
        action: st.action || BOOK_LABELS[st.book] || st.book,
        family: st.family || '',
        book: st.book,
        bookLabel: BOOK_LABELS[st.book] || st.book,
        entry: st.entry,
        event_uid: st.event_uid,
        repeatable: Boolean(st.repeatable),
        used: usedSet.has(st.action_uid),
      }));

    return {
      id: loc.id,
      number: loc.number,
      shortNumber: formatLocNumber(loc.id),
      name: loc.name,
      region: regionRevealed ? loc.region || null : null,
      hasRegionData: Boolean(loc.region),
      description: loc.description || '',
      image: loc.image,
      thumb: loc.thumb,
      exits,
      actions,
    };
  }

  getBooksList() {
    return Object.values(this.books).map((b) => ({
      code: b.code,
      title: b.title,
      count: Object.keys(b.entries || {}).length,
    }));
  }

  getPdfs() {
    return this.meta.pdfs || [];
  }

  getCharacters() {
    return this.meta.characters || [];
  }

  getStartLocations() {
    return this.meta.start_locations || [];
  }
}
