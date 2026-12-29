/**
 * Pure-vector cartographic geometric stamp presets (Zelda-inspired minimal map markers).
 * Zero emoji; unified geometry shared between SVG UI components and Canvas2D map rendering.
 */

export const LOCATION_STAMPS = [
  {
    id: 'triangle',
    label: '三角',
    keywords: ['三角', '三角形', 'triangle'],
    svgPath: 'M12 4.4 L19.8 18.2 L4.2 18.2 Z',
    colors: { warm: '#0f766e', light: '#0d9488', dark: '#2dd4bf' },
  },
  {
    id: 'square',
    label: '方块',
    keywords: ['方块', '方形', '正方', 'square'],
    svgPath: 'M5.6 5.6 H18.4 V18.4 H5.6 Z',
    colors: { warm: '#4338ca', light: '#4f46e5', dark: '#818cf8' },
  },
  {
    id: 'circle',
    label: '圆圈',
    keywords: ['圆', '圆圈', '圆形', 'circle'],
    svgPath: 'M12 4.8 A7.2 7.2 0 1 0 12 19.2 A7.2 7.2 0 1 0 12 4.8 Z',
    colors: { warm: '#0369a1', light: '#0284c7', dark: '#38bdf8' },
  },
  {
    id: 'diamond',
    label: '菱形',
    keywords: ['菱形', '棱形', '钻石', 'diamond'],
    svgPath: 'M12 3.8 L20.2 12 L12 20.2 L3.8 12 Z',
    colors: { warm: '#be185d', light: '#db2777', dark: '#f472b6' },
  },
  {
    id: 'star',
    label: '星标',
    keywords: ['星', '星标', '五角星', '星星', 'star'],
    svgPath: 'M12 3.6 L14.4 9.1 L20.3 9.6 L15.8 13.5 L17.1 19.3 L12 16.2 L6.9 19.3 L8.2 13.5 L3.7 9.6 L9.6 9.1 Z',
    colors: { warm: '#b45309', light: '#d97706', dark: '#fbbf24' },
  },
  {
    id: 'flag',
    label: '旗帜',
    keywords: ['旗', '旗帜', '旗标', 'flag'],
    svgPath: 'M6.8 3.8 V20.2 M6.8 4.6 L18.4 8.6 L6.8 12.6 Z',
    colors: { warm: '#9f1239', light: '#e11d48', dark: '#fb7185' },
  },
];

const STAMP_BY_ID = new Map(LOCATION_STAMPS.map((s) => [s.id, s]));

export function getStampDef(stampId) {
  if (!stampId) return null;
  return STAMP_BY_ID.get(String(stampId)) || null;
}

export function isValidStampId(stampId) {
  return STAMP_BY_ID.has(String(stampId || ''));
}

export function stampColor(stampId, theme = 'warm') {
  const def = getStampDef(stampId);
  if (!def) return '#64748b';
  return def.colors[theme] || def.colors.warm;
}

export function matchesStampQuery(stampId, query) {
  const def = getStampDef(stampId);
  if (!def) return false;
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  if (q === '有印章' || q === '印章') return true;
  return def.keywords.some((kw) => kw.includes(q) || q.includes(kw));
}

/**
 * Draw a crisp pure-vector geometric stamp medallion on a Canvas2D context.
 */
export function drawStampVector(ctx, stampId, cx, cy, radius = 9, theme = 'warm') {
  const def = getStampDef(stampId);
  if (!def) return;
  const dark = theme === 'dark';
  const color = stampColor(stampId, theme);

  ctx.save();
  // Medallion backdrop
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = dark ? '#0f172a' : '#fffdf8';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Inner geometric glyph
  const g = radius * 0.54;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.65;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();

  if (stampId === 'triangle') {
    ctx.moveTo(cx, cy - g * 1.02);
    ctx.lineTo(cx + g * 0.96, cy + g * 0.78);
    ctx.lineTo(cx - g * 0.96, cy + g * 0.78);
    ctx.closePath();
    ctx.fill();
  } else if (stampId === 'square') {
    ctx.rect(cx - g * 0.76, cy - g * 0.76, g * 1.52, g * 1.52);
    ctx.fill();
  } else if (stampId === 'circle') {
    ctx.arc(cx, cy, g * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, g * 0.28, 0, Math.PI * 2);
    ctx.fill();
  } else if (stampId === 'diamond') {
    ctx.moveTo(cx, cy - g * 1.05);
    ctx.lineTo(cx + g * 0.95, cy);
    ctx.lineTo(cx, cy + g * 1.05);
    ctx.lineTo(cx - g * 0.95, cy);
    ctx.closePath();
    ctx.fill();
  } else if (stampId === 'star') {
    const outer = g * 1.08;
    const inner = g * 0.48;
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? outer : inner;
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (stampId === 'flag') {
    const x0 = cx - g * 0.55;
    const top = cy - g * 0.95;
    const bot = cy + g * 0.98;
    ctx.moveTo(x0, top);
    ctx.lineTo(x0, bot);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.lineTo(cx + g * 0.92, top + g * 0.52);
    ctx.lineTo(x0, top + g * 1.06);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}
