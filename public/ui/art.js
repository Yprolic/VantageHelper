export const skills = ['move', 'look', 'engage', 'help', 'take', 'overpower'];
export const verbs = ['移动', '查看', '交流', '协助', '获取', '压制'];
const paths = [
  'M5 21 14 8M19 21 10 8M12 2v3M3 6l3 2M21 6l-3 2M6 2l2 3M18 2l-2 3M2 12h3M19 12h3M11 20a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  'M20 7a9 9 0 1 0 0 10M22 12H9a3 3 0 1 0 4 3',
  'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M5.5 12a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0',
  'M12 22A10 10 0 1 1 22 12a7 7 0 1 1-14 0a4 4 0 1 1 8 0a1 1 0 1 1-2 0',
  'M2 9 12 19 22 9M10 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  'M12 2v20l6-6M6 7h12M7 11h10',
];
export const icon = (i) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[i] + '"/></svg>';
export function rose() {
  let s = '<text x="0" y="-42" text-anchor="middle" stroke="none" fill="currentColor" font-size="11">N</text>';
  for (const r of [6, 25, 28, 31]) s += '<circle r="' + r + '"/>';
  for (let i = 0; i < 72; i++)
    s += '<path transform="rotate(' + i * 5 + ')" d="M0 28V' + (i % 3 ? 30 : 33) + '"/>';
  for (let i = 0; i < 8; i++)
    s +=
      '<g transform="rotate(' +
      i * 45 +
      ')"><path d="M-5 -5L0 -' +
      (i % 2 ? 25 : 39) +
      ' 5 -5Z"/><path fill="currentColor" d="M-5 -5L0 -' +
      (i % 2 ? 25 : 39) +
      'V-5Z"/></g>';
  return s;
}
export const seal = `<div class="seal"><i></i><i></i><i></i><i></i>
<div class="orbit">✧</div>
<button data-do="reveal"><svg viewBox="0 0 24 24"><path d="M12 2 22 7v10l-10 5-10-5V7ZM2 7l10 5 10-5M12 12v10M7 13v.6m9-1v.6m3 1v.6M12 7v.6"/></svg>掷骰完成 · 揭示正文</button></div>`;

const challengeDie = `<svg class="challenge-die" viewBox="0 0 32 34" aria-hidden="true">
<path d="M2 10Q2 7 6 6L20 3Q23 2 25 4L30 9V26Q30 29 27 30L11 33Q8 33 6 31L2 26Z" fill="#0b0e14"/>
<path d="M2 10 7 14V30L2 25Z" fill="#343941"/>
<path d="M3 8 21 4Q23 4 24 5L29 9 8 14Z" fill="#545a62"/>
<path d="M8 15Q8 13 11 13L27 10Q30 10 30 13V26Q30 29 27 29L12 32Q8 32 8 29Z" fill="#14181f"/>
<path d="M9 15 28 11" stroke="#8b929b" stroke-width=".9"/>
<g fill="#fff9e7"><ellipse cx="14" cy="18" rx="2.1" ry="2.3"/><ellipse cx="19" cy="21" rx="2.1" ry="2.3"/><ellipse cx="24" cy="24" rx="2.1" ry="2.3"/><ellipse cx="16" cy="8.4" rx="3" ry="1.45"/></g></svg>`;

export function costBar(value, destination = null) {
  const raw = String(value ?? '')
    .trim()
    .toUpperCase();
  const amount = /^(?:[0-9]|10)$/.test(raw) ? Number(raw) : null;
  const badge = amount ?? (raw === 'X' ? 'X' : '?');
  const direct = Number.isInteger(destination) && amount === 1;
  const prompt = direct
    ? '1 颗挑战骰 · 前往 ' + String(destination).padStart(3, '0')
    : raw === 'X'
      ? 'X · 自选骰数'
      : amount === 0
        ? '0 · 无需投骰'
        : amount === null
          ? '费用待核对'
          : '投入 ' + amount + ' 颗挑战骰';
  const hint =
    raw === 'X'
      ? '选择 1–6 颗挑战骰'
      : amount === null
        ? '请对照原书确认费用'
        : amount > 0
          ? '按技能抵扣后的剩余费用投骰'
          : '';
  return `<div class="cost-strip" role="group" aria-label="${prompt}"><div class="cost-layout">
    <strong class="gold-mark" aria-hidden="true"><b>${badge}</b></strong>
    <div class="cost-prompt"><strong>${prompt}</strong>${hint ? '<small>' + hint + '</small>' : ''}</div>
    <span class="dice-run" aria-hidden="true">${challengeDie.repeat(amount || 0)}</span>
  </div></div>`;
}
