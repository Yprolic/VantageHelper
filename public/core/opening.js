// Printed order on the back of 万境之书 and all six reference cards.
// Indices follow the six skill symbols in art.js. Never expose a whole row to the UI.
const pairs = [
  '00',
  '11',
  '22',
  '33',
  '44',
  '55',
  '01',
  '12',
  '23',
  '34',
  '45',
  '25',
  '03',
  '14',
  '35',
  '13',
  '04',
  '15',
  '05',
  '02',
  '24',
];
const missions = [
  1590, 1596, 1578, 1581, 1589, 1577, 1583, 1584, 1585, 1586, 1587, 1588, 1582, 1595, 1591, 1592, 1593, 1594, 1580,
  1579, 1597,
];
const landings = [
  [761, 691, 770, 683, 694, 780, 787, 387, 385, 709, 301, 676, 667, 664, 680, 705, 316, 351, 773, 668, 305],
  [126, 308, 357, 725, 374, 405, 115, 471, 140, 354, 146, 722, 112, 148, 411, 137, 359, 314, 408, 136, 106],
  [426, 476, 134, 631, 479, 734, 144, 433, 362, 456, 449, 751, 452, 364, 366, 368, 119, 428, 737, 755, 739],
  [601, 221, 346, 622, 194, 777, 228, 249, 192, 349, 400, 397, 237, 225, 180, 183, 205, 402, 177, 784, 245],
  [613, 223, 610, 501, 267, 258, 203, 417, 423, 153, 123, 212, 270, 482, 414, 629, 419, 150, 172, 496, 163],
  [298, 297, 269, 747, 759, 278, 508, 338, 469, 464, 460, 506, 437, 444, 275, 286, 336, 334, 288, 441, 447],
];
export function openingId(value) {
  const text = String(value).trim();
  return /^0{0,3}[0-7]$/.test(text) ? Number(text) : null;
}
const face = (n) => Number.isInteger(n) && n >= 0 && n < 6;
export function matchRoll(step, a, b) {
  if (!face(a) || !face(b) || !Number.isInteger(step)) return null;
  const row = step === 0 ? missions : landings[step - 2];
  return row?.[pairs.indexOf([Math.min(a, b), Math.max(a, b)].join(''))] ?? null;
}

// Transient by design. Only a confirmed landing enters the existing move/undo log.
export class Opening {
  constructor() {
    this.clear();
  }
  clear() {
    this.step = null;
    this.dice = [null, null];
    this.owner = null;
  }
  open(value, store) {
    this.clear();
    this.step = openingId(value);
    this.owner = store.getActivePlayer();
  }
  choose(index, value) {
    if ((index === 0 || index === 1) && face(value) && (this.step === 0 || this.step >= 2))
      this.dice[index] = value;
  }
  get result() {
    return matchRoll(this.step, ...this.dice);
  }
  land(store, db) {
    const player = store.getActivePlayer(),
      id = this.result;
    if (
      !player ||
      this.owner !== player ||
      player.currentLocation != null ||
      store.getActiveSession().status !== 'active' ||
      this.step < 2 ||
      !id ||
      !db.getLocation(id)?.atlas
    )
      return null;
    this.clear();
    return store.movePlayerTo(id, { reason: 'opening_landing' });
  }
}
