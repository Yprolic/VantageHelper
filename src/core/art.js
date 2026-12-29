export const skills = ['move', 'look', 'engage', 'help', 'take', 'overpower'];
export const verbs = ['移动', '查看', '接触', '帮助', '获取', '压制'];

export const SKILL_PATHS = [
  'M5 21 14 8M19 21 10 8M12 2v3M3 6l3 2M21 6l-3 2M6 2l2 3M18 2l-2 3M2 12h3M19 12h3M11 20a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  'M20 7a9 9 0 1 0 0 10M22 12H9a3 3 0 1 0 4 3',
  'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M5.5 12a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0',
  'M12 22A10 10 0 1 1 22 12a7 7 0 1 1-14 0a4 4 0 1 1 8 0a1 1 0 1 1-2 0',
  'M2 9 12 19 22 9M10 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  'M12 2v20l6-6M6 7h12M7 11h10',
];

export function costSummary(value, destination = null) {
  const raw = String(value ?? '').trim().toUpperCase();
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
  return { raw, amount, badge, direct, prompt, hint };
}
