import { explored, wrap } from '../core/atlasGraph.js';
const tau = 2 * Math.PI,
  sin = Math.sin,
  cos = Math.cos;
const rnd = (n) => {
  const t = sin(n * 778.217) * 75931;
  return t - Math.floor(t);
};
const palettes = {
  warm: ['#559fb1', '#80a469', '#44a08b', '#cf8461', '#b99269', '#798fa5'],
  dark: ['#38BDF8', '#34D399', '#50c7eb', '#FB923C', '#C084FC', '#80b0ff'],
  light: ['#0284c7', '#16a34a', '#0d9488', '#ea580c', '#9333ea', '#2563eb'],
};
function circle(c, x, y, r, fill, stroke, width = 1) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  }
}
function label(c, text, x, y, size, color, weight = 600) {
  c.font = weight + ' ' + size + 'px system-ui';
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y);
}
// One transparent tile per explored cluster. Smooth nested curves share broad
// harmonics; small high-frequency paper edges vary from wash to wash.
function contour(seed, color, theme) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 740;
  const c = tile.getContext('2d'),
    dark = theme === 'dark',
    warm = theme === 'warm';
  c.translate(370, 370);
  c.scale(2, 2);
  function ring(radius, rough = 0, phase = 0) {
    c.beginPath();
    for (let i = 0; i <= 600; i++) {
      const a = (i * tau) / 600,
        b = a + seed;
      const r =
        radius *
        (1 +
          0.108 * sin(3 * b + radius * 0.012) +
          0.09 * cos(4 * a - seed) +
          0.055 * sin(7 * b) +
          0.035 * sin(12 * a + seed + radius * 0.022) +
          0.015 * cos(19 * b) +
          rough * (0.42 * sin(27 * b + phase) + 0.23 * cos(54 * b) + rnd(i + phase) - 0.5));
      c.lineTo(r * cos(a) + 9 * sin(radius * 0.034 + seed), r * sin(a) + 7 * cos(radius * 0.04));
    }
    c.closePath();
  }
  c.fillStyle = color;
  c.strokeStyle = color;
  c.rotate(seed * 0.73);
  for (let i = 0; i < 22; i++) {
    ring(93 + rnd(i + seed) * 44, 0.145, i * 11);
    c.globalAlpha = warm ? 0.01 : dark ? 0.0036 : 0.0066;
    c.fill();
  }
  if (warm)
    for (let i = 0; i < 25; i++) {
      const x = rnd(seed + i * 3) * 175 - 88,
        y = rnd(seed + i * 7) * 175 - 88;
      const g = c.createRadialGradient(x, y, 0, x, y, 44);
      g.addColorStop(0, color);
      g.addColorStop(1, color + '00');
      c.globalAlpha = 0.055;
      circle(c, x, y, 44, g);
    }
  for (let i = 0; i < 6; i++) {
    ring(111 - i * 14);
    c.globalAlpha = (warm ? 0.49 : dark ? 0.38 : 0.71) - i * 0.022;
    c.lineWidth = dark ? 0.86 : 0.72;
    if (dark) {
      c.shadowColor = color;
      c.shadowBlur = 6;
    }
    c.stroke();
  }
  return tile;
}
function grid(c, w, h, theme) {
  const dark = theme === 'dark',
    warm = theme === 'warm';
  c.clearRect(0, 0, w, h);
  c.save();
  c.translate(w / 2, h / 2);
  const r = Math.hypot(w, h) / 2,
    step = Math.min(w, h) * 0.105;
  c.strokeStyle = dark ? 'rgba(56,189,248,.14)' : warm ? 'rgba(140,123,98,.22)' : 'rgba(148,163,184,.22)';
  c.lineWidth = 0.95;
  c.beginPath();
  for (let d = step; d < r; d += step) {
    c.moveTo(d, 0);
    c.arc(0, 0, d, 0, tau);
  }
  for (let i = 0; i < 180; i++) {
    c.rotate(tau / 180);
    if (i % 5 === 0) {
      c.moveTo(0, 0);
      c.lineTo(r, 0);
    }
    c.moveTo(step * 5.24, 0);
    c.lineTo(step * 5.24 + (i % 5 === 0 ? 11 : 5), 0);
  }
  c.stroke();
  for (let i = 0; i < 95; i++) {
    const x = (rnd(i + 5) - 0.5) * w,
      y = (rnd(i + 88) - 0.5) * h;
    const radius = 30 + rnd(i) * 120,
      g = c.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, dark ? '#060A1380' : warm ? '#fffdf889' : '#dae4f533');
    g.addColorStop(1, dark ? '#060A1300' : '#ffffff00');
    circle(c, x, y, radius, g);
  }
  c.restore();
}
export class Atlas {
  constructor(pick, anchor) {
    this.pick = pick;
    this.anchor = anchor;
    this.el = document.querySelector('#chart');
    this.ctx = this.el.getContext('2d');
    this.bg = document.querySelector('#terrain').getContext('2d');
    this.zoom = 1;
    this.x = this.y = 0;
    this.tiles = new Map();
    this.route = [];
    new ResizeObserver(() => this.resize()).observe(this.el);
    const pointers = new Map();
    let moved, last;
    const pinch = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    this.el.onpointerdown = (e) => {
      this.el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, e);
      moved = pointers.size > 1;
      last = pinchSafe();
      this.anim++;
    };
    const pinchSafe = () => (pointers.size === 2 ? pinch() : 0);
    this.el.onpointermove = (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.x - p.x,
        dy = e.y - p.y;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      pointers.set(e.pointerId, e);
      if (last && pinchSafe()) {
        this.scale((this.zoom * pinch()) / last);
        last = pinch();
        return;
      }
      this.x -= dx / this.unit;
      this.y -= dy / this.unit;
      this.schedule();
    };
    this.el.onpointerup = (e) => {
      pointers.delete(e.pointerId);
      last = 0;
      if (!moved)
        this.pick(this.hits.find((h) => Math.abs(h.x - e.offsetX) < h.w && Math.abs(h.y - e.offsetY) < h.h)?.n);
    };
    this.el.onpointercancel = (e) => {
      pointers.delete(e.pointerId);
      last = 0;
      moved = true;
    };
    this.el.onwheel = (e) => {
      e.preventDefault();
      this.scale(this.zoom * Math.exp(-e.deltaY * 0.002), e.offsetX, e.offsetY);
    };
    this.anim = 0;
  }
  get unit() {
    return this.zoom * 96;
  }
  resize() {
    this.w = this.el.clientWidth;
    this.h = this.el.clientHeight;
    const d = Math.min(devicePixelRatio, 2);
    for (const c of [this.ctx, this.bg]) {
      c.canvas.width = this.w * d;
      c.canvas.height = this.h * d;
      c.setTransform(d, 0, 0, d, 0, 0);
    }
    this.base = null;
    this.draw();
  }
  scale(z, x = this.w / 2, y = this.h / 2) {
    this.anim++;
    const old = this.unit;
    this.zoom = Math.max(0.24, Math.min(2.35, z));
    this.x += (x - this.w / 2) * (1 / old - 1 / this.unit);
    this.y += (y - this.h / 2) * (1 / old - 1 / this.unit);
    this.schedule();
  }
  schedule() {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.draw();
      });
  }
  fly(n, z = this.zoom, instant = false) {
    if (!n) return;
    const id = ++this.anim,
      t = performance.now(),
      x = this.x,
      y = this.y,
      old = this.zoom;
    const run = (now) => {
      if (this.anim !== id) return;
      const k = instant ? 1 : 1 - (1 - Math.min(1, (now - t) / 300)) ** 3;
      this.x = x + wrap(n.px - x, 24) * k;
      this.y = y + wrap(n.py - y, 25) * k;
      this.zoom = old + (z - old) * k;
      this.draw();
      if (k < 1) requestAnimationFrame(run);
    };
    run(t);
  }
  update(graph, current, theme) {
    this.graph = graph;
    if (theme !== this.theme) this.tiles.clear();
    this.theme = theme;
    this.current = current;
    this.ids = new Map(graph.nodes.map((n) => [n.id, n]));
    this.drawEdges = graph.edges.slice().sort((a, b) => Number(b.type === 'depart') - Number(a.type === 'depart'));
    const stacks = new Map(),
      groups = new Map();
    for (const n of graph.nodes.filter(explored)) {
      const key = n.x + ',' + n.y;
      if (!stacks.has(key)) stacks.set(key, []);
      stacks.get(key).push(n);
      // Only revealed labels and visited positions can affect the wash.
      const group = n.region || 'fog' + Math.floor(n.x / 4) + ',' + Math.floor(n.y / 4);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(n);
    }
    for (const stack of stacks.values()) {
      stack.sort((a, b) => Math.abs(a.z) - Math.abs(b.z) || a.id - b.id);
      stack.forEach((n, i) => {
        const a = i * 2.4;
        n.px = n.x + (rnd(stack[0].id) - 0.5) * 0.36 + (i ? 0.48 * cos(a) : 0);
        n.py = n.y + (rnd(stack[0].id + 77) - 0.5) * 0.36 + (i ? 0.48 * sin(a) : 0);
        n.stack = stack;
      });
    }
    for (const n of graph.nodes.filter((n) => !explored(n))) {
      const p = this.ids.get(n.origin);
      n.px = n.x + (p ? p.px - p.x : 0);
      n.py = n.y + (p ? p.py - p.y : 0);
    }
    this.groups = [...groups.values()].map((ns) => {
      const xs = ns.map((n) => n.px),
        ys = ns.map((n) => n.py);
      const mid = (a) => (Math.min(...a) + Math.max(...a)) / 2,
        span = (a) => Math.max(...a) - Math.min(...a);
      const seed = ns[0].region?.charCodeAt(0) || ns[0].id;
      const color = palettes[theme][ns[0].region ? (seed - 65) % 6 : 0];
      const key = theme + seed;
      if (!this.tiles.has(key)) this.tiles.set(key, contour(seed, color, theme));
      return {
        ns,
        px: mid(xs),
        py: mid(ys),
        w: 2.55 + span(xs) * 1.18,
        h: 2.55 + span(ys) * 1.18,
        color,
        tile: this.tiles.get(key),
      };
    });
    this.draw();
  }
  copies(n, pad, fn) {
    const u = this.unit,
      x = this.w / 2 + wrap(n.px - this.x, 24) * u,
      y = this.h / 2 + wrap(n.py - this.y, 25) * u;
    for (let a = x - Math.floor((x + pad) / (24 * u)) * 24 * u; a < this.w + pad; a += 24 * u)
      for (let b = y - Math.floor((y + pad) / (25 * u)) * 25 * u; b < this.h + pad; b += 25 * u) fn(a, b);
  }
  draw() {
    if (!this.graph || !this.w || !this.h) return;
    const { ctx: c, bg, w, h, zoom: z, unit: u, theme } = this;
    const dark = theme === 'dark',
      macro = z < 0.45,
      near = z > 1.05;
    const ink = dark ? '#93C5FD' : theme === 'warm' ? '#134E4A' : '#334155',
      paper = dark ? '#172842' : '#fffaf0',
      gold = dark ? '#fac95c' : '#ff701e',
      blue = dark ? '#38bdf8' : '#1e88e5';
    this.hits = [];
    bg.imageSmoothingQuality = macro ? 'high' : 'medium';
    if (!this.base || theme !== this.baseTheme) {
      this.base = document.createElement('canvas');
      this.baseTheme = theme;
      this.base.width = bg.canvas.width;
      this.base.height = bg.canvas.height;
      const layer = this.base.getContext('2d');
      layer.setTransform(bg.getTransform());
      grid(layer, w, h, theme);
    }
    bg.clearRect(0, 0, w, h);
    bg.drawImage(this.base, 0, 0, w, h);
    c.clearRect(0, 0, w, h);
    document.querySelector('#zoom').textContent = Math.round(z * 100) + '%';
    const occupied = [];
    function reserve(x, y, w, h = 14) {
      if (occupied.some((b) => Math.abs(b.x - x) < w + b.w && Math.abs(b.y - y) < h + b.h)) return false;
      occupied.push({ x, y, w, h });
      return true;
    }
    const pillRadius = (text) => Math.max(19, text.length * 6 + 7);
    function pill(text, x, y, color, fill = paper, dashed = false, force = false) {
      const r = pillRadius(text);
      if (!force && !reserve(x, y, r + 3)) return false;
      c.save();
      c.beginPath();
      c.roundRect(x - r, y - 12, 2 * r, 24, 12);
      c.shadowBlur = dashed ? 0 : 6;
      c.shadowColor = '#34250b38';
      c.shadowOffsetY = 2;
      c.fillStyle = fill;
      c.fill();
      c.shadowBlur = c.shadowOffsetY = 0;
      c.strokeStyle = dashed ? ink : dark ? '#a5d6ff70' : '#9c794a55';
      c.lineWidth = 1;
      if (dashed) c.setLineDash([3, 3]);
      c.stroke();
      label(c, text, x, y, 13, color);
      c.restore();
      return true;
    }
    const texts = [];
    for (const g of this.groups)
      this.copies(g, Math.max(g.w, g.h) * u * 0.5, (x, y) => {
        bg.drawImage(g.tile, x - (g.w * u) / 2, y - (g.h * u) / 2, g.w * u, g.h * u);
        if (g.ns[0].region || macro) texts.push({ x, y, g });
      });
    const pathIds = new Set(this.route.flatMap((e) => [e.from, e.to]));
    const keyStops = new Set([
      this.route.at(-1)?.to,
      ...this.route.filter((e) => e.type === 'depart').map((e) => e.from),
    ]);
    const seen = new Set(),
      badges = [];
    const edge = (e, active = false) => {
      const a = this.ids.get(e.from),
        b = this.ids.get(e.to);
      if (
        !a ||
        !b ||
        (!active && (e.type === 'jump' || (macro && (!a.region || !b.region || a.region === b.region))))
      )
        return;
      const fog = !explored(b);
      if (fog && !near && a.id !== this.current) return;
      if (
        !near &&
        (a.stack?.indexOf(a) > 0 || b.stack?.indexOf(b) > 0) &&
        !active &&
        a.id !== this.current &&
        b.id !== this.current
      )
        return;
      const dx = wrap(b.px - a.px, 24) * u,
        dy = wrap(b.py - a.py, 25) * u;
      if (Math.hypot(dx, dy) > u * (a.z === 2 && b.z === 2 ? 8 : 2.1)) return;
      const k = [e.from, e.to].sort().join(':');
      if (!active && seen.has(k)) return;
      seen.add(k);
      this.copies(a, Math.max(Math.abs(dx), Math.abs(dy)) + 20, (x, y) => {
        const bend = 0.26 * (rnd(a.id + b.id) > 0.5 ? 1 : -1);
        c.save();
        c.globalAlpha = active ? 1 : fog ? 0.36 : a.past || b.past ? 0.23 : dark ? 0.58 : 0.66;
        c.beginPath();
        c.moveTo(x, y);
        c.bezierCurveTo(
          x + 0.38 * dx - dy * bend,
          y + 0.38 * dy + dx * bend,
          x + 0.62 * dx + dy * bend,
          y + 0.62 * dy - dx * bend,
          x + dx,
          y + dy,
        );
        c.lineWidth = active ? 3 : 1.55;
        c.lineCap = 'round';
        if (!active && !dark) c.setLineDash([4, 4]);
        const gradient = c.createLinearGradient(x, y, x + dx, y + dy);
        gradient.addColorStop(0, '#f5b800');
        gradient.addColorStop(1, '#ff701e');
        c.strokeStyle = active ? (dark ? gradient : gold) : ink;
        if (active || dark) {
          c.shadowBlur = active ? 11 : 2;
          c.shadowColor = active ? gold : ink;
        }
        c.stroke();
        if (active) {
          circle(c, x, y, 6, paper, gold, 2);
          circle(c, x + dx, y + dy, 6, paper, gold, 2);
        }
        c.restore();
        if (!macro && (near || active) && !fog)
          badges.push({
            e,
            x: x + dx / 2,
            y: y + dy / 2,
            active,
            angle: Math.atan2(dy - 0.6 * bend * dx, dx + 0.6 * bend * dy),
          });
      });
    };
    this.drawEdges.forEach((e) => edge(e));
    this.route.forEach((e) => edge(e, true));
    const active = this.current;
    const nodes = [...this.ids.values()].sort((a, b) => priority(b) - priority(a));
    function priority(n) {
      if (!explored(n) && n.origin === active) return 2;
      return n.status === 'current' ? 6 : pathIds.has(n.id) ? 5 : n.note ? 4 : explored(n) ? 3 : 0;
    }
    let pulse = null;
    for (const n of nodes) {
      const here = n.id === this.current;
      if (macro && !here) continue;
      if (!explored(n) && !near && n.origin !== this.current) continue;
      if (!near && !here && n.stack?.indexOf(n) > 0 && !pathIds.has(n.id)) continue;
      this.copies(n, 55, (x, y) => {
        const hit = (w = 15, h = 15) => this.hits.push({ n, x, y, w, h });
        if (!explored(n)) {
          if (n.status === 'star_stub') {
            // At medium zoom the pin and number can occupy a nearby star.
            // Move only its glyph and click target out along the same bearing.
            const origin = this.ids.get(n.origin);
            if (n.origin === active && origin) {
              const sign = n.dir === 'N' ? -1 : n.dir === 'S' ? 1 : 0;
              const clearance = (dark ? sign > 0 : sign < 0) ? (dark ? 65 : 100) : 48;
              if (sign) y += sign * Math.max(0, clearance - 0.53 * u);
              else x += (n.dir === 'E' ? 1 : -1) * Math.max(0, 48 - 0.53 * u);
            }
            if (!reserve(x, y, 11)) return;
            label(c, '✳', x, y, 21, dark ? '#f5c65c' : '#cd9626');
            hit();
          } else if (pill(n.number, x, y, ink, paper, true)) hit(pillRadius(n.number) + 2);
          return;
        }
        c.save();
        if (here) {
          pulse = { x, y };
          reserve(x, macro ? y : dark ? y + 10 : y - 28, macro ? 8 : 32, macro ? 8 : dark ? 38 : 55);
          c.shadowBlur = 14;
          c.shadowColor = blue;
          circle(c, x, y, macro ? 6 : 7, paper, blue, 2);
          if (!macro) {
            if (dark) {
              circle(c, x, y, 20, '#102442', blue, 1.6);
              label(c, '✦', x, y, 30, '#71daff');
              pill(n.number, x, y + 34, '#ebf8ff', '#152844', false, true);
            } else {
              c.beginPath();
              c.arc(x, y - 30, 18, Math.PI * 0.8, Math.PI * 2.2);
              c.lineTo(x, y - 3);
              c.closePath();
              c.fillStyle = blue;
              c.fill();
              c.strokeStyle = 'white';
              c.lineWidth = 2;
              c.stroke();
              circle(c, x, y - 30, 11, 'white');
              c.save();
              c.translate(x, y - 30);
              c.rotate(-0.78);
              label(c, '➤', 0, 0, 15, blue);
              c.restore();
              pill(n.number, x, y - 62, 'white', blue, false, true);
            }
          }
          hit(23, 45);
          if (!dark && !macro) this.hits.push({ n, x, y: y - 62, w: 26, h: 13 });
        } else {
          if (n.past) c.globalAlpha = 0.35;
          const marked = near || n.note || n.tags.length || keyStops.has(n.id) || n.playersHere.length;
          if (!marked || !pill(n.number, x, y, ink)) {
            if (!pathIds.has(n.id) && !occupied.some((b) => Math.abs(b.x - x) < b.w && Math.abs(b.y - y) < b.h)) {
              if (dark) {
                c.shadowBlur = 6;
                c.shadowColor = ink;
              }
              circle(c, x, y, 4.6, dark ? '#91b5d1' : '#a0bbb2', ink, 1);
            }
          }
          hit(marked ? 22 : 13);
          if (n.note || n.tags.length) {
            if (!near || !pill((n.note || '#' + n.tags[0]).slice(0, 8), x, y - 31, ink))
              label(c, '⚑', x + 19, y - 16, 16, dark ? '#fac95c' : '#85633c');
          }
        }
        if (n.stack?.length > 1 && n.stack[0] === n && !macro)
          label(c, '▱' + (n.stack.length - 1), x + 24, y + 18, 12, ink);
        c.restore();
      });
    }
    const halo = document.querySelector('#halo');
    halo.hidden = !pulse;
    if (pulse) {
      halo.style.left = pulse.x + 'px';
      halo.style.top = pulse.y + 'px';
    }
    for (const { x, y, e, active, angle } of badges.reverse()) {
      if (near && e.isOneWay) {
        c.save();
        c.translate(x, y);
        c.rotate(angle);
        label(c, '➤', 0, 0, 12, ink);
        c.restore();
      }
      if (e.type === 'depart') {
        for (const dy of e.isOneWay && near ? [18, -18, 31] : [0, -20, 20, -36, 36]) {
          if (
            pill(
              '✳ ' + (e.isVariableCost ? 'X' : e.cost),
              x,
              y + dy,
              active ? (dark ? gold : 'white') : ink,
              active && !dark ? gold : paper,
            )
          )
            break;
        }
      }
    }
    for (const { x, y, g } of texts) {
      const reg = g.ns[0].region,
        stats = g.ns.length + ' 已探 · ' + g.ns.filter((n) => n.note || n.tags.length).length + ' 便签';
      for (const dy of [0, -30, 30, -60, 60, -90, 90]) {
        if (!reserve(x, y + dy, macro ? 51 : 34, macro ? 19 : 14)) continue;
        c.save();
        c.shadowBlur = 6;
        c.shadowColor = dark ? '#0b1220' : 'white';
        if (reg) label(c, '大区 ' + reg, x, y + dy, macro ? 14 : 18, dark ? g.color : ink, 700);
        if (macro) label(c, stats, x, y + dy + (reg ? 19 : 0), 11, ink);
        c.restore();
        break;
      }
    }
    this.anchor();
  }
}
