<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { explored, wrap } from '@/core/atlasGraph.js';
import { markerBadgeText } from '@/core/quickMarkers.js';
import { drawStampVector } from '@/core/locationStamps.js';

const props = defineProps({
  onPickNode: { type: Function, default: null },
  hideControls: { type: Boolean, default: false },
  hideBrowsePill: { type: Boolean, default: false },
  onOpenOnboarding: { type: Function, default: null },
});

const store = useGameStore();

const wrapEl = ref(null);
const terrainCanvas = ref(null);
const chartCanvas = ref(null);

const zoom = ref(1);
let camX = 0;
let camY = 0;
let width = 0;
let height = 0;
let animId = 0;
let rafHandle = null;
let hits = [];
let idsMap = new Map();
let drawEdges = [];
let groups = [];
let baseCanvas = null;
let baseTheme = null;
const tiles = new Map();

const tau = 2 * Math.PI;
const sin = Math.sin;
const cos = Math.cos;
const rnd = (n) => {
  const t = sin(n * 778.217) * 75931;
  return t - Math.floor(t);
};

const PALETTES = {
  warm: ['#559fb1', '#80a469', '#44a08b', '#cf8461', '#b99269', '#798fa5'],
  dark: ['#38BDF8', '#34D399', '#50c7eb', '#FB923C', '#C084FC', '#80b0ff'],
  light: ['#0284c7', '#16a34a', '#0d9488', '#ea580c', '#9333ea', '#2563eb'],
};

function unit() {
  return zoom.value * 96;
}

function circle(c, x, y, r, fill, stroke, lw = 1) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
  }
}

function drawLabel(c, text, x, y, size, color, weight = 600) {
  c.font = `${weight} ${size}px system-ui, 'PingFang SC', sans-serif`;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y);
}

function makeContourTile(seed, color, theme) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 520;
  const c = tile.getContext('2d');
  const dark = theme === 'dark';
  const warm = theme === 'warm';
  c.translate(260, 260);
  c.scale(1.4, 1.4);

  function ring(radius, rough = 0, phase = 0) {
    c.beginPath();
    for (let i = 0; i <= 240; i++) {
      const a = (i * tau) / 240;
      const b = a + seed;
      const r =
        radius *
        (1 +
          0.105 * sin(3 * b + radius * 0.012) +
          0.085 * cos(4 * a - seed) +
          0.05 * sin(7 * b) +
          rough * (0.38 * sin(23 * b + phase) + rnd(i + phase) - 0.5));
      c.lineTo(r * cos(a), r * sin(a));
    }
    c.closePath();
  }

  c.fillStyle = color;
  c.strokeStyle = color;
  c.rotate(seed * 0.73);
  for (let i = 0; i < 14; i++) {
    ring(90 + rnd(i + seed) * 42, 0.14, i * 11);
    c.globalAlpha = warm ? 0.014 : dark ? 0.006 : 0.009;
    c.fill();
  }
  for (let i = 0; i < 5; i++) {
    ring(108 - i * 15);
    c.globalAlpha = (warm ? 0.42 : dark ? 0.34 : 0.55) - i * 0.03;
    c.lineWidth = dark ? 0.9 : 0.75;
    c.stroke();
  }
  return tile;
}

function drawGrid(c, w, h, theme) {
  const dark = theme === 'dark';
  const warm = theme === 'warm';
  c.clearRect(0, 0, w, h);
  c.save();
  c.translate(w / 2, h / 2);
  const r = Math.hypot(w, h) / 2;
  const step = Math.min(w, h) * 0.11;
  c.strokeStyle = dark ? 'rgba(56,189,248,.13)' : warm ? 'rgba(140,123,98,.2)' : 'rgba(148,163,184,.2)';
  c.lineWidth = 0.9;
  c.beginPath();
  for (let d = step; d < r; d += step) {
    c.moveTo(d, 0);
    c.arc(0, 0, d, 0, tau);
  }
  for (let i = 0; i < 72; i++) {
    c.rotate(tau / 72);
    if (i % 3 === 0) {
      c.moveTo(0, 0);
      c.lineTo(r, 0);
    }
  }
  c.stroke();
  c.restore();
}

// Project each node to a single canonical torus wrap nearest the camera center (zero 3x3 shadow clones at low zoom).
function projectNode(n) {
  const u = unit();
  return {
    x: width / 2 + wrap(n.px - camX, 24) * u,
    y: height / 2 + wrap(n.py - camY, 25) * u,
  };
}

function rebuildLayout() {
  const g = store.graph;
  const theme = store.theme;
  if (!g) return;
  idsMap = new Map(g.nodes.map((n) => [n.id, n]));
  drawEdges = g.edges.slice().sort((a, b) => Number(b.type === 'depart') - Number(a.type === 'depart'));

  const stacks = new Map();
  const grpMap = new Map();
  for (const n of g.nodes.filter(explored)) {
    const key = `${n.x},${n.y}`;
    if (!stacks.has(key)) stacks.set(key, []);
    stacks.get(key).push(n);
    const group = n.region || `fog${Math.floor(n.x / 4)},${Math.floor(n.y / 4)}`;
    if (!grpMap.has(group)) grpMap.set(group, []);
    grpMap.get(group).push(n);
  }

  for (const stack of stacks.values()) {
    stack.sort((a, b) => Math.abs(a.z || 0) - Math.abs(b.z || 0) || a.id - b.id);
    stack.forEach((n, i) => {
      const a = i * 2.4;
      n.px = n.x + (rnd(stack[0].id) - 0.5) * 0.28 + (i ? 0.45 * cos(a) : 0);
      n.py = n.y + (rnd(stack[0].id + 77) - 0.5) * 0.28 + (i ? 0.45 * sin(a) : 0);
      n.stack = stack;
    });
  }

  for (const n of g.nodes.filter((n) => !explored(n))) {
    const p = idsMap.get(n.origin);
    n.px = n.x + (p ? p.px - p.x : 0);
    n.py = n.y + (p ? p.py - p.y : 0);
  }

  groups = [...grpMap.values()].map((ns) => {
    const xs = ns.map((n) => n.px);
    const ys = ns.map((n) => n.py);
    const mid = (a) => (Math.min(...a) + Math.max(...a)) / 2;
    const span = (a) => Math.max(...a) - Math.min(...a);
    const seed = ns[0].region?.charCodeAt(0) || ns[0].id;
    const color = PALETTES[theme][ns[0].region ? (seed - 65) % 6 : 0];
    const key = `${theme}:${seed}`;
    if (!tiles.has(key)) tiles.set(key, makeContourTile(seed, color, theme));
    return {
      ns,
      region: ns[0].region || null,
      px: mid(xs),
      py: mid(ys),
      w: 2.5 + span(xs) * 1.15,
      h: 2.5 + span(ys) * 1.15,
      color,
      tile: tiles.get(key),
    };
  });
  scheduleDraw();
}

function scheduleDraw() {
  if (!rafHandle) {
    rafHandle = requestAnimationFrame(() => {
      rafHandle = null;
      draw();
    });
  }
}

function draw() {
  const g = store.graph;
  if (!g || !width || !height || !chartCanvas.value || !terrainCanvas.value) return;
  const c = chartCanvas.value.getContext('2d');
  const bg = terrainCanvas.value.getContext('2d');
  const z = zoom.value;
  const u = unit();
  const theme = store.theme;
  const dark = theme === 'dark';
  const lowZoom = z < 0.58;
  const near = z > 0.95;

  const ink = dark ? '#93C5FD' : theme === 'warm' ? '#134E4A' : '#1e3a5f';
  const paper = dark ? '#172842' : '#fffaf0';
  const visitedFill = dark ? '#163a47' : theme === 'warm' ? '#d9efe7' : '#dbeafe';
  const visitedStroke = dark ? '#2dd4bf' : theme === 'warm' ? '#0f766e' : '#2563eb';
  const fogFill = dark ? '#1e293b' : '#f1f5f9';
  const fogText = dark ? '#94a3b8' : '#64748b';
  const gold = dark ? '#fbbf24' : '#ea580c';
  const trailColor = dark ? '#f59e0b' : '#d97706';
  const blue = dark ? '#38bdf8' : '#2563eb';
  const currentId = store.isBrowseMode ? null : store.currentLocId;
  let renderedStamps = 0;

  hits = [];

  if (!baseCanvas || theme !== baseTheme || baseCanvas.width !== bg.canvas.width || baseCanvas.height !== bg.canvas.height) {
    baseCanvas = document.createElement('canvas');
    baseTheme = theme;
    baseCanvas.width = bg.canvas.width;
    baseCanvas.height = bg.canvas.height;
    const layer = baseCanvas.getContext('2d');
    layer.setTransform(bg.getTransform());
    drawGrid(layer, width, height, theme);
  }
  bg.clearRect(0, 0, width, height);
  bg.drawImage(baseCanvas, 0, 0, width, height);
  c.clearRect(0, 0, width, height);

  // Terrain watercolor washes (single canonical world projection)
  for (const grp of groups) {
    const { x, y } = projectNode(grp);
    const pad = Math.max(grp.w, grp.h) * u * 0.5;
    if (x + pad < 0 || x - pad > width || y + pad < 0 || y - pad > height) continue;
    bg.drawImage(grp.tile, x - (grp.w * u) / 2, y - (grp.h * u) / 2, grp.w * u, grp.h * u);
    // Zoom-out perception: translucent region letter watermark centered on explored region cluster
    if (grp.region && z < 0.92) {
      const alpha = Math.min(0.34, Math.max(0.1, (0.95 - z) * 0.55));
      const fontSize = Math.round(Math.max(28, Math.min(72, Math.max(grp.w, grp.h) * u * 0.28)));
      bg.save();
      bg.globalAlpha = alpha;
      bg.font = `900 ${fontSize}px system-ui, "PingFang SC", sans-serif`;
      bg.fillStyle = grp.color;
      bg.textAlign = 'center';
      bg.textBaseline = 'middle';
      bg.fillText(grp.region, x, y);
      bg.restore();
    }
  }

  const occupied = [];
  function reserve(x, y, rw, rh = 13) {
    if (occupied.some((b) => Math.abs(b.x - x) < rw + b.w && Math.abs(b.y - y) < rh + b.h)) return false;
    occupied.push({ x, y, w: rw, h: rh });
    return true;
  }

  const pillRadius = (text) => Math.max(19, text.length * 6 + 7);
  function drawPill(text, x, y, color, fill = paper, stroke = null, dashed = false, force = false) {
    const r = pillRadius(text);
    if (!force && !reserve(x, y, r + 2, 13)) return false;
    if (force) occupied.push({ x, y, w: r + 2, h: 13 });
    c.save();
    c.beginPath();
    c.roundRect(x - r, y - 12, 2 * r, 24, 12);
    c.shadowBlur = dashed ? 0 : 6;
    c.shadowColor = 'rgba(15,23,42,0.18)';
    c.shadowOffsetY = 2;
    c.fillStyle = fill;
    c.fill();
    c.shadowBlur = c.shadowOffsetY = 0;
    c.strokeStyle = stroke || (dashed ? fogText : visitedStroke);
    c.lineWidth = dashed ? 1.1 : 1.5;
    if (dashed) c.setLineDash([4, 3]);
    c.stroke();
    drawLabel(c, text, x, y, 12.5, color, 700);
    c.restore();
    return true;
  }

  // Helper to draw a single canonical torus-aware edge segment (breaks cleanly at torus seam without cross-screen flylines)
  const drawEdgeSegment = (a, b, styleFn) => {
    if (!a || !b) return;
    const pa = projectNode(a);
    const pb = projectNode(b);
    const dx = wrap(b.px - a.px, 24) * u;
    const dy = wrap(b.py - a.py, 25) * u;
    const segVisible = (x1, y1, x2, y2) =>
      !(Math.max(x1, x2) < -40 || Math.min(x1, x2) > width + 40 || Math.max(y1, y2) < -40 || Math.min(y1, y2) > height + 40);
    if (Math.hypot(pb.x - (pa.x + dx), pb.y - (pa.y + dy)) < 1) {
      if (segVisible(pa.x, pa.y, pb.x, pb.y)) styleFn(pa.x, pa.y, pb.x, pb.y, dx, dy);
    } else {
      const x1b = pa.x + dx * 0.45;
      const y1b = pa.y + dy * 0.45;
      if (segVisible(pa.x, pa.y, x1b, y1b)) styleFn(pa.x, pa.y, x1b, y1b, dx * 0.45, dy * 0.45);
      const x2a = pb.x - dx * 0.45;
      const y2a = pb.y - dy * 0.45;
      if (segVisible(x2a, y2a, pb.x, pb.y)) styleFn(x2a, y2a, pb.x, pb.y, dx * 0.45, dy * 0.45);
    }
  };

  // Detect cardinal directions where an explored edge (direct/depart) already arrives at a node,
  // so an undiscovered opposing star_stub (e.g. 621 N* while 626->621 is already drawn) nudges aside
  // and never covers the orange trail arrow.
  const OPPOSITE_DIR = { N: 'S', S: 'N', E: 'W', W: 'E' };
  const occupiedAxisDirs = new Set();
  for (const e of drawEdges) {
    if (e.type !== 'direct' && e.type !== 'depart') continue;
    const opp = OPPOSITE_DIR[e.dir];
    if (opp) occupiedAxisDirs.add(`${e.to}:${opp}`);
  }
  const starStubAdjust = (stubNode) => {
    let dx = 0;
    let dy = 0;
    if (stubNode.origin === currentId) {
      const signY = stubNode.dir === 'N' ? -1 : stubNode.dir === 'S' ? 1 : 0;
      const signX = stubNode.dir === 'E' ? 1 : stubNode.dir === 'W' ? -1 : 0;
      const minClear = 36;
      if (signY) dy += signY * Math.max(0, minClear - 0.36 * u);
      if (signX) dx += signX * Math.max(0, minClear - 0.36 * u);
    }
    if (occupiedAxisDirs.has(`${stubNode.origin}:${stubNode.dir}`)) {
      if (stubNode.dir === 'N' || stubNode.dir === 'S') dx += 20;
      else if (stubNode.dir === 'E' || stubNode.dir === 'W') dy += 20;
    }
    return { dx, dy };
  };

  // 1. Base graph edges
  const seenUndirected = new Set();
  for (const e of drawEdges) {
    if (lowZoom && e.type === 'star_stub') continue;
    const a = idsMap.get(e.from);
    const b = idsMap.get(e.to);
    if (!a || !b) continue;
    const pairKey = [e.from, e.to].sort().join(':');
    if (e.type === 'direct' && seenUndirected.has(pairKey)) continue;
    if (e.type === 'direct') seenUndirected.add(pairKey);

    const adj = e.type === 'star_stub' ? starStubAdjust(b) : null;
    drawEdgeSegment(a, b, (x1, y1, x2, y2) => {
      c.save();
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2 + (adj ? adj.dx : 0), y2 + (adj ? adj.dy : 0));
      if (e.type === 'star_stub') {
        c.strokeStyle = dark ? 'rgba(251,191,36,0.5)' : 'rgba(217,119,6,0.45)';
        c.lineWidth = 1.4;
        c.setLineDash([4, 4]);
      } else if (e.type === 'depart') {
        c.strokeStyle = gold;
        c.lineWidth = 2;
        c.setLineDash([6, 4]);
      } else if (e.type === 'jump') {
        c.strokeStyle = '#a855f7';
        c.lineWidth = 1.6;
        c.setLineDash([3, 5]);
      } else {
        c.strokeStyle = dark ? 'rgba(148,163,184,0.42)' : 'rgba(100,116,139,0.38)';
        c.lineWidth = 1.6;
      }
      c.stroke();
      c.restore();
    });
  }

  // 2. #8 Current-session travel path highlight (glowing trail with directional chevrons)
  const trail = g.sessionTrail || [];
  if (trail.length > 0) {
    for (let i = 0; i < trail.length; i++) {
      const seg = trail[i];
      const a = idsMap.get(seg.from);
      const b = idsMap.get(seg.to);
      if (!a || !b) continue;
      const alpha = 0.45 + 0.55 * ((i + 1) / trail.length);
      drawEdgeSegment(a, b, (x1, y1, x2, y2, dx, dy) => {
        c.save();
        c.beginPath();
        c.moveTo(x1, y1);
        c.lineTo(x2, y2);
        c.strokeStyle = trailColor;
        c.globalAlpha = alpha;
        c.lineWidth = lowZoom ? 3 : 4.2;
        c.lineCap = 'round';
        c.shadowColor = trailColor;
        c.shadowBlur = lowZoom ? 4 : 8;
        c.stroke();
        // Midpoint directional arrow (when segment is long enough)
        if (Math.hypot(dx, dy) >= 24) {
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const angle = Math.atan2(dy, dx);
          c.shadowBlur = 0;
          c.translate(mx, my);
          c.rotate(angle);
          c.fillStyle = '#fff';
          c.beginPath();
          c.moveTo(5, 0);
          c.lineTo(-4, -4);
          c.lineTo(-4, 4);
          c.closePath();
          c.fill();
        }
        c.restore();
      });
    }
  }

  // 3. Planned route highlight
  const planned = store.routeResult?.path || [];
  for (const e of planned) {
    const a = idsMap.get(e.from);
    const b = idsMap.get(e.to);
    drawEdgeSegment(a, b, (x1, y1, x2, y2) => {
      c.save();
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.strokeStyle = blue;
      c.lineWidth = 4;
      c.setLineDash([8, 5]);
      c.stroke();
      c.restore();
    });
  }

  // 4. Nodes (single canonical draw per node; low-zoom LOD hides unvisited fog/star pills cleanly)
  const directAdjacentOfCurrent = new Set(
    g.edges
      .filter((e) => e.from === currentId && (e.type === 'direct' || e.type === 'star_stub'))
      .map((e) => e.to),
  );

  const orderedNodes = g.nodes.slice().sort((a, b) => {
    const rank = (n) => {
      if (n.id === currentId) return 0;
      if (directAdjacentOfCurrent.has(n.id)) return 1;
      if (explored(n)) return 2;
      return 3;
    };
    return rank(a) - rank(b);
  });

  const renderedIds = [];
  let renderedFogOrStars = 0;

  for (const n of orderedNodes) {
    const isHere = n.id === currentId;
    const isDirectNeighbor = directAdjacentOfCurrent.has(n.id);
    const isSelected = n.id === store.selectedNodeId;
    const { x, y } = projectNode(n);
    if (x < -48 || x > width + 48 || y < -48 || y > height + 48) continue;
    const addHit = (rw = 24, rh = 16, hy = y) => hits.push({ n, x, y: hy, w: rw, h: rh });

    if (!explored(n)) {
      // #4b Low-zoom LOD: hide unvisited fog pills & * stubs so they never pile onto the current pin
      if (lowZoom) continue;
      if (n.status === 'star_stub') {
        const adj = starStubAdjust(n);
        const sx = x + adj.dx;
        const sy = y + adj.dy;
        if (!isDirectNeighbor && !reserve(sx, sy, 12, 12)) continue;
        circle(c, sx, sy, 13, paper, gold, 1.5);
        drawLabel(c, '✳', sx, sy + 1, 15, gold, 700);
        hits.push({ n, x: sx, y: sy, w: 16, h: 16 });
        renderedIds.push(n.id);
        renderedFogOrStars++;
      } else {
        // adjacent_fog (#14: force=true at normal zoom when directly adjacent to current location!)
        const drawn = drawPill(n.number, x, y, fogText, fogFill, fogText, true, isDirectNeighbor);
        if (drawn) {
          addHit(pillRadius(n.number) + 3, 15);
          renderedIds.push(n.id);
          renderedFogOrStars++;
        }
      }
      continue;
    }

    // Explored node
    c.save();
    if (isHere) {
      const r = lowZoom ? 14 : 20;
      reserve(x, y, lowZoom ? 18 : 28, lowZoom ? 14 : 18);
      c.shadowBlur = lowZoom ? 10 : 16;
      c.shadowColor = blue;
      circle(c, x, y, r, blue, '#ffffff', lowZoom ? 2 : 2.6);
      c.shadowBlur = 0;
      drawLabel(c, n.number, x, y, lowZoom ? 10.5 : 12.5, '#ffffff', 800);
      circle(c, x, y, r + (lowZoom ? 4 : 5), null, blue, 1.4);
      addHit(r + 6, r + 6);
      renderedIds.push(n.id);
    } else {
      if (n.past) c.globalAlpha = 0.45;
      // #8 Distinct, cohesive color fill for visited nodes vs fog nodes
      const fill = isSelected ? blue : visitedFill;
      const textColor = isSelected ? '#ffffff' : ink;
      const stroke = isSelected ? '#ffffff' : visitedStroke;
      const showPill = !lowZoom && (near || isSelected || n.note || n.tags?.length || n.playersHere?.length || true);
      if (
        (isSelected || showPill) &&
        drawPill(n.number, x, y, textColor, fill, stroke, false, isSelected || (!lowZoom && isDirectNeighbor))
      ) {
        addHit(pillRadius(n.number) + 2, 15);
      } else {
        circle(c, x, y, isSelected ? 7.5 : 5.5, visitedFill, visitedStroke, 1.8);
        addHit(12, 12);
      }
      renderedIds.push(n.id);
    }

    // High-zoom perception: crisp region letter badge on top-right of explored nodes
    if (n.region && !lowZoom) {
      const regColor = PALETTES[theme][(n.region.charCodeAt(0) - 65) % 6];
      const rx = isHere ? x + 17 : x + pillRadius(n.number) - 2;
      const ry = isHere ? y - 16 : y - 11;
      c.save();
      circle(c, rx, ry, 8.5, regColor, dark ? '#0f172a' : '#ffffff', 1.4);
      drawLabel(c, n.region, rx, ry + 0.5, 9.5, '#ffffff', 800);
      c.restore();
    }

    // Zelda-inspired pure-vector geometric stamp medallion on top-left of explored nodes
    if (n.stamp && (!lowZoom || store.isBrowseMode)) {
      const stampR = lowZoom ? 6.5 : 8.5;
      const sx = isHere ? x - 17 : lowZoom ? x - 10 : x - pillRadius(n.number) + 2;
      const sy = isHere ? y - 16 : lowZoom ? y - 8 : y - 11;
      drawStampVector(c, n.stamp, sx, sy, stampR, theme);
      renderedStamps++;
    }

    // #9 Quick marker badge above node
    const badge = markerBadgeText(n.tags, n.note);
    if (badge && !lowZoom) {
      const by = isHere ? y - 34 : y - 24;
      c.save();
      c.font = '700 11px system-ui, "PingFang SC", sans-serif';
      const tw = Math.min(96, c.measureText(badge).width + 12);
      c.fillStyle = dark ? '#1e293b' : '#fffbeb';
      c.strokeStyle = dark ? '#fbbf24' : '#d97706';
      c.lineWidth = 1.1;
      c.beginPath();
      c.roundRect(x - tw / 2, by - 9, tw, 18, 9);
      c.fill();
      c.stroke();
      drawLabel(c, badge, x, by, 10.5, dark ? '#fde68a' : '#92400e', 700);
      c.restore();
    }

    c.restore();
  }

  // Expose lightweight render metrics for automated layout verification
  if (wrapEl.value) {
    wrapEl.value.dataset.zoom = String(Math.round(z * 100));
    wrapEl.value.dataset.renderedCount = String(renderedIds.length);
    wrapEl.value.dataset.uniqueCount = String(new Set(renderedIds).size);
    wrapEl.value.dataset.fogOrStars = String(renderedFogOrStars);
    wrapEl.value.dataset.trailSegments = String(trail.length);
    wrapEl.value.dataset.stampCount = String(renderedStamps);
    wrapEl.value.dataset.mode = store.mode;
  }
}

function resize() {
  if (!wrapEl.value || !chartCanvas.value || !terrainCanvas.value) return;
  width = wrapEl.value.clientWidth;
  height = wrapEl.value.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  for (const canvas of [chartCanvas.value, terrainCanvas.value]) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  baseCanvas = null;
  draw();
}

function setScale(nextZoom, px = width / 2, py = height / 2) {
  animId++;
  const oldUnit = unit();
  zoom.value = Math.max(0.28, Math.min(2.4, nextZoom));
  const newUnit = unit();
  camX += (px - width / 2) * (1 / oldUnit - 1 / newUnit);
  camY += (py - height / 2) * (1 / oldUnit - 1 / newUnit);
  scheduleDraw();
}

function flyToNode(locId, targetZoom = zoom.value, instant = false) {
  const n = idsMap.get(Number(locId)) || store.graph.nodes.find(explored);
  if (!n || !Number.isFinite(n.px)) return;
  const id = ++animId;
  const start = performance.now();
  const sx = camX;
  const sy = camY;
  const sz = zoom.value;
  const step = (now) => {
    if (animId !== id) return;
    const k = instant ? 1 : 1 - (1 - Math.min(1, (now - start) / 280)) ** 3;
    camX = sx + wrap(n.px - sx, 24) * k;
    camY = sy + wrap(n.py - sy, 25) * k;
    zoom.value = sz + (targetZoom - sz) * k;
    draw();
    if (k < 1) requestAnimationFrame(step);
  };
  step(start);
}

// Pointer pan/pinch/click handling
const pointers = new Map();
let moved = false;
let lastPinch = 0;

function pinchDist() {
  if (pointers.size !== 2) return 0;
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function onPointerDown(e) {
  chartCanvas.value?.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, e);
  moved = pointers.size > 1;
  lastPinch = pinchDist();
  animId++;
}

function onPointerMove(e) {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  const dx = e.clientX - prev.clientX;
  const dy = e.clientY - prev.clientY;
  if (!moved && Math.hypot(dx, dy) < 4) return;
  moved = true;
  pointers.set(e.pointerId, e);
  const pd = pinchDist();
  if (lastPinch && pd) {
    setScale((zoom.value * pd) / lastPinch);
    lastPinch = pd;
    return;
  }
  camX -= dx / unit();
  camY -= dy / unit();
  scheduleDraw();
}

function onPointerUp(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  lastPinch = 0;
  if (!moved) {
    const rect = chartCanvas.value.getBoundingClientRect();
    const ox = e.clientX - rect.left;
    const oy = e.clientY - rect.top;
    // Search in reverse so top-rendered nodes win
    let hit = null;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (Math.abs(h.x - ox) <= h.w && Math.abs(h.y - oy) <= h.h) {
        hit = h.n;
        break;
      }
    }
    if (props.onPickNode) {
      props.onPickNode(hit);
    } else {
      store.handleCanvasNodePick(hit);
    }
  }
}

function onWheel(e) {
  const rect = chartCanvas.value.getBoundingClientRect();
  setScale(zoom.value * Math.exp(-e.deltaY * 0.0018), e.clientX - rect.left, e.clientY - rect.top);
}

let resizeObserver = null;
onMounted(() => {
  resizeObserver = new ResizeObserver(resize);
  if (wrapEl.value) resizeObserver.observe(wrapEl.value);
  rebuildLayout();
  resize();
  if (store.isBrowseMode) {
    const target =
      (store.currentLocId != null && idsMap.has(store.currentLocId) ? store.currentLocId : null) ??
      store.graph.nodes.find(explored)?.id;
    if (target != null) flyToNode(target, 0.85, true);
  } else if (store.currentLocId != null) {
    flyToNode(store.currentLocId, 1, true);
  }
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  if (rafHandle) cancelAnimationFrame(rafHandle);
});

watch(() => [store.graph, store.theme, store.currentLocId, store.selectedNodeId, store.routeResult], rebuildLayout, {
  deep: false,
});

watch(
  () => store.flyRequest,
  (req) => {
    if (req) flyToNode(req.locId, req.zoom ?? 1, Boolean(req.instant));
  },
);

function zoomIn() {
  setScale(zoom.value * 1.25);
}

function zoomOut() {
  setScale(zoom.value / 1.25);
}

function toggleZoomPreset() {
  setScale(zoom.value < 0.5 ? 1 : 0.42);
}

function centerActive() {
  const target = store.isBrowseMode ? store.graph.nodes.find(explored)?.id : store.currentLocId;
  flyToNode(target, store.isBrowseMode ? 0.85 : 1, false);
}

defineExpose({
  zoom,
  zoomIn,
  zoomOut,
  toggleZoomPreset,
  centerActive,
  flyToNode,
});
</script>

<template>
  <div ref="wrapEl" class="atlas-canvas-wrap">
    <canvas ref="terrainCanvas" class="atlas-layer" />
    <canvas
      ref="chartCanvas"
      class="atlas-layer interactive"
      aria-label="探索地图：拖动平移，滚轮缩放，点击节点"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="pointers.delete($event.pointerId)"
      @wheel.prevent="onWheel"
    />

    <!-- Browse Mode Status Badge -->
    <div v-if="!props.hideBrowsePill && store.isBrowseMode && store.graph.stats.visitedCount > 0" class="browse-pill" role="status">
      <strong>浏览模式</strong>
      <span>已访 {{ store.graph.stats.visitedCount }} 处地点 · 点击任意地点欣赏原图</span>
    </div>

    <!-- Empty state -->
    <div v-if="store.graph.stats.visitedCount === 0" class="blank-overlay">
      <div v-if="store.isBrowseMode" class="blank-card">
        <div class="blank-star">✧</div>
        <h2>暂无历史探索记录</h2>
        <p>在任意对局中完成首次着陆后，你踏足过的地点与路线都会收录于此，随时供全图鉴赏。</p>
        <button type="button" class="primary" @click="store.setMode('session')">返回当前对局</button>
      </div>
      <div v-else class="blank-card">
        <div class="blank-star">✧</div>
        <h2>从这里启程</h2>
        <p>打开开局指引，选择角色、难度、使命与逃生舱，登记你的第一个着陆地点。</p>
        <div class="row" style="justify-content: center">
          <button
            type="button"
            class="primary"
            @click="props.onOpenOnboarding ? props.onOpenOnboarding() : store.openOpeningGuide(0)"
          >
            打开开局指引 →
          </button>
          <button
            v-if="store.globalVisitedCount > 0"
            type="button"
            class="ghost"
            @click="store.setMode('browse')"
          >
            浏览历史星图 ({{ store.globalVisitedCount }})
          </button>
        </div>
      </div>
    </div>

    <!-- Map Controls -->
    <div v-if="!props.hideControls" class="map-controls">
      <div class="seg">
        <button type="button" aria-label="缩小" @click="setScale(zoom / 1.25)">−</button>
        <button type="button" @click="setScale(zoom < 0.5 ? 1 : 0.42)">{{ Math.round(zoom * 100) }}%</button>
        <button type="button" aria-label="放大" @click="setScale(zoom * 1.25)">＋</button>
      </div>
      <button
        type="button"
        class="home-btn"
        :aria-label="store.isBrowseMode ? '居中已访地点' : '回到当前位置'"
        @click="flyToNode(store.isBrowseMode ? store.graph.nodes.find(explored)?.id : store.currentLocId, store.isBrowseMode ? 0.85 : 1, false)"
      >
        ⌖
      </button>
    </div>

    <!-- Route Banner -->
    <div v-if="store.routeResult" class="route-banner">
      <button
        type="button"
        class="tiny-btn"
        @click="store.routeMetric = store.routeMetric === 'steps' ? 'cost' : 'steps'"
      >
        {{ store.routeMetric === 'steps' ? '最少步数' : '最低费用' }}
      </button>
      <span v-if="store.routeResult.found">
        {{ store.routeResult.totalSteps }} 步 ·
        {{ store.routeResult.hasVariableCost ? '约 ' : '' }}
        {{
          store.routeResult.totalCost +
          store.routeResult.path.filter((e) => e.isVariableCost).length * 4
        }}
        费
      </span>
      <span v-else>暂无可达路径</span>
      <button type="button" class="ghost tiny-btn" @click="store.routeTargetId = null">×</button>
    </div>
  </div>
</template>

<style scoped>
.atlas-canvas-wrap {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  user-select: none;
  touch-action: none;
}

.atlas-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}

.atlas-layer.interactive {
  cursor: grab;
}

.atlas-layer.interactive:active {
  cursor: grabbing;
}

.browse-pill {
  position: absolute;
  left: 14px;
  bottom: 14px;
  z-index: 22;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(8px);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  font-size: 12.5px;
  color: var(--muted);
  pointer-events: none;
}

.browse-pill strong {
  color: var(--ink);
}

.blank-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 10;
}

.blank-card {
  pointer-events: auto;
  text-align: center;
  max-width: 320px;
  padding: 24px 22px;
  border-radius: 16px;
  border: 1px solid var(--border);
  background: var(--glass);
  backdrop-filter: blur(10px);
  box-shadow: var(--shadow);
}

.blank-star {
  font-size: 30px;
  color: var(--ink);
}

.blank-card h2 {
  margin: 4px 0 8px;
  font-size: 20px;
}

.blank-card p {
  margin: 0 0 14px;
  font-size: 13.5px;
  color: var(--muted);
}

.map-controls {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
}

.home-btn {
  width: 36px;
  height: 36px;
  padding: 0;
  font-size: 18px;
  background: var(--glass);
  backdrop-filter: blur(8px);
}

.route-banner {
  position: absolute;
  left: 14px;
  top: 64px;
  z-index: 22;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--glass);
  backdrop-filter: blur(8px);
  font-size: 13px;
  font-weight: 600;
}

.tiny-btn {
  padding: 4px 8px;
  font-size: 12px;
}
</style>
