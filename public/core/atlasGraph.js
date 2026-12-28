/**
 * Fog-of-War Topological Map & Cross-Session Global Atlas Engine (v2).
 *
 * Fixes in v2:
 * - Zero-collision multi-component layout: each connected component is laid out in local coords first,
 *   then translated by `prevMaxX - curMinX + 3` so westward branches NEVER collide with earlier components!
 * - Spoiler-safe region display: only shows region letter if revealed via Look book or global revealedRegions.
 * - Smart Shortest Path: excludes one-time `story_jump` edges by default (`includeJumps = false`),
 *   tags edges with `isOneWay` & `isVariableCost` so directionally-challenged players see exact warnings!
 */

import { formatLocNumber, DIR_TO_SHORT } from './dataStore.js';

function parseEdgeCost(rawCost) {
  if (rawCost === null || rawCost === undefined) {
    return { cost: null, isVariableCost: true };
  }
  const s = String(rawCost).trim().toUpperCase();
  if (!s || s === 'X') {
    return { cost: null, isVariableCost: true };
  }
  const num = Number(s);
  if (!Number.isFinite(num)) {
    return { cost: null, isVariableCost: true };
  }
  return { cost: num, isVariableCost: false };
}

const DIR_VECTORS = {
  north: [0, -1],
  east: [1, 0],
  south: [0, 1],
  west: [-1, 0],
  N: [0, -1],
  E: [1, 0],
  S: [0, 1],
  W: [-1, 0],
  NE: [1, -1],
  NW: [-1, -1],
  SE: [1, 1],
  SW: [-1, 1],
};

export function buildAtlasView(dataStore, session, globalAtlas, mode = 'session') {
  const isGlobal = mode === 'global';
  const visitedSet = new Set();

  if (isGlobal) {
    for (const k of Object.keys(globalAtlas?.visitedLocations || {})) {
      visitedSet.add(Number(k));
    }
  }
  if (session) {
    for (const id of session.visitedLocations || []) {
      visitedSet.add(Number(id));
    }
  }

  const currentLocsByPlayer = new Map();
  if (session) {
    for (const p of session.players || []) {
      if (p.currentLocation !== null && p.currentLocation !== undefined) {
        const lid = Number(p.currentLocation);
        if (!currentLocsByPlayer.has(lid)) currentLocsByPlayer.set(lid, []);
        currentLocsByPlayer.get(lid).push(p.name);
        visitedSet.add(lid);
      }
    }
  }

  const nodesMap = new Map();
  const edgesMap = new Map();

  const ensureNode = (id, status) => {
    const key = String(id);
    if (nodesMap.has(key)) {
      const existing = nodesMap.get(key);
      const rank = { current: 4, visited: 3, adjacent_fog: 2, star_stub: 1 };
      if ((rank[status] || 0) > (rank[existing.status] || 0)) {
        existing.status = status;
      }
      return existing;
    }
    const gInfo = typeof id === 'number' ? globalAtlas?.visitedLocations?.[id] : null;
    const ann = typeof id === 'number' ? globalAtlas?.nodeNotes?.[String(id)] || { tags: [], note: '' } : { tags: [], note: '' };
    const usedActions = typeof id === 'number' ? session?.usedLocationActions?.[id] || [] : [];
    const playersHere = typeof id === 'number' ? currentLocsByPlayer.get(id) || [] : [];

    // Spoiler-safe region: ONLY show if revealed via Look book in session (or globalAtlas in global mode)
    const revealedRegion =
      typeof id === 'number'
        ? session?.revealedRegions?.[String(id)] ||
          (isGlobal ? globalAtlas?.revealedRegions?.[String(id)] || gInfo?.region || null : null)
        : null;

    const node = {
      id,
      key,
      number: typeof id === 'number' ? formatLocNumber(id) : String(id),
      status: playersHere.length > 0 ? 'current' : status,
      playersHere,
      region: revealedRegion,
      visitCount: gInfo?.visitCount || (visitedSet.has(id) ? 1 : 0),
      tags: ann.tags || [],
      note: ann.note || '',
      usedActionsCount: usedActions.length,
      blockedDirs: [],
      x: 0,
      y: 0,
    };
    nodesMap.set(key, node);
    return node;
  };

  const departEdgesSource = isGlobal
    ? globalAtlas?.discoveredDepartEdges || []
    : session?.discoveredDepartEdges || [];

  const discoveredDepartByFromDir = new Map();
  for (const e of departEdgesSource) {
    const shortDir = DIR_TO_SHORT[e.dir] || e.dir;
    const k = `${e.from}:${shortDir}`;
    if (!discoveredDepartByFromDir.has(k)) discoveredDepartByFromDir.set(k, []);
    discoveredDepartByFromDir.get(k).push(e);
  }

  for (const locId of visitedSet) {
    const node = ensureNode(locId, 'visited');
    const loc = dataStore.getLocation(locId);
    if (!loc || !loc.directions) continue;

    for (const d of ['north', 'east', 'south', 'west']) {
      const info = loc.directions[d];
      if (!info) continue;
      const shortDir = DIR_TO_SHORT[d];

      if (info.availability === 'direct_adjacent' && info.destination != null) {
        const destId = Number(info.destination);
        ensureNode(destId, visitedSet.has(destId) ? 'visited' : 'adjacent_fog');
        const edgeKey = `direct:${locId}:${shortDir}:${destId}`;
        edgesMap.set(edgeKey, {
          id: edgeKey,
          from: locId,
          to: destId,
          type: 'direct',
          dir: shortDir,
          cost: 1,
          isVariableCost: false,
          label: `${shortDir} (1)`,
        });
      } else if (info.availability === 'storybook') {
        const discovered = discoveredDepartByFromDir.get(`${locId}:${shortDir}`);
        if (discovered && discovered.length > 0) {
          for (const de of discovered) {
            ensureNode(Number(de.to), visitedSet.has(Number(de.to)) ? 'visited' : 'adjacent_fog');
            const edgeKey = `depart:${locId}:${shortDir}:${de.to}`;
            const { cost: parsedCost, isVariableCost: isVar } = parseEdgeCost(de.cost);
            edgesMap.set(edgeKey, {
              id: edgeKey,
              from: locId,
              to: Number(de.to),
              type: 'depart',
              dir: shortDir,
              cost: parsedCost,
              rawCost: de.cost,
              isVariableCost: isVar,
              label: `${shortDir}* (${de.cost ?? '?'})`,
            });
          }
        } else {
          const stubId = `star:${locId}:${shortDir}`;
          ensureNode(stubId, 'star_stub');
          const edgeKey = `stub:${locId}:${shortDir}`;
          edgesMap.set(edgeKey, {
            id: edgeKey,
            from: locId,
            to: stubId,
            type: 'star_stub',
            dir: shortDir,
            cost: null,
            isVariableCost: false,
            label: `${shortDir}*`,
          });
        }
      } else if (info.availability === 'blocked') {
        node.blockedDirs.push(shortDir);
      }
    }
  }

  for (const de of departEdgesSource) {
    const shortDir = DIR_TO_SHORT[de.dir] || de.dir;
    ensureNode(Number(de.from), visitedSet.has(Number(de.from)) ? 'visited' : 'adjacent_fog');
    ensureNode(Number(de.to), visitedSet.has(Number(de.to)) ? 'visited' : 'adjacent_fog');
    const edgeKey = `depart:${de.from}:${shortDir}:${de.to}`;
    if (!edgesMap.has(edgeKey)) {
      const { cost: parsedCost, isVariableCost: isVar } = parseEdgeCost(de.cost);
      edgesMap.set(edgeKey, {
        id: edgeKey,
        from: Number(de.from),
        to: Number(de.to),
        type: 'depart',
        dir: shortDir,
        cost: parsedCost,
        rawCost: de.cost,
        isVariableCost: isVar,
        label: `${shortDir}* (${de.cost ?? '?'})`,
      });
    }
  }

  const jumpEdgesSource = isGlobal
    ? globalAtlas?.storyJumpEdges || []
    : session?.storyJumpEdges || [];
  for (const je of jumpEdgesSource) {
    ensureNode(Number(je.from), visitedSet.has(Number(je.from)) ? 'visited' : 'adjacent_fog');
    ensureNode(Number(je.to), visitedSet.has(Number(je.to)) ? 'visited' : 'adjacent_fog');
    const edgeKey = `jump:${je.from}:${je.to}:${je.uid || ''}`;
    edgesMap.set(edgeKey, {
      id: edgeKey,
      from: Number(je.from),
      to: Number(je.to),
      type: 'jump',
      dir: '',
      cost: null,
      isVariableCost: true,
      label: je.label || '剧情跳转',
    });
  }

  const nodes = Array.from(nodesMap.values());
  const edges = Array.from(edgesMap.values());

  // Annotate one-way edges (when target is visited and has no known reverse edge back to `from`)
  const pairSet = new Set(edges.filter((e) => e.type !== 'star_stub').map((e) => `${e.from}->${e.to}`));
  for (const e of edges) {
    if (e.type === 'star_stub') {
      e.isOneWay = false;
    } else if (e.type === 'jump') {
      e.isOneWay = true;
    } else {
      const targetVisited = visitedSet.has(Number(e.to));
      e.isOneWay = targetVisited && !pairSet.has(`${e.to}->${e.from}`);
    }
  }

  computeCompassLayout(nodes, edges);

  const visitedCount = nodes.filter((n) => n.status === 'visited' || n.status === 'current').length;
  const fogCount = nodes.filter((n) => n.status === 'adjacent_fog').length;
  const stubCount = nodes.filter((n) => n.status === 'star_stub').length;

  return {
    mode,
    nodes,
    edges,
    stats: {
      visitedCount,
      fogCount,
      stubCount,
      edgeCount: edges.length,
    },
  };
}

/**
 * Zero-collision multi-component compass layout:
 * Each connected component is laid out in its own local coordinate space,
 * then shifted right by `prevGlobalMaxX - compMinX + 3`.
 */
function computeCompassLayout(nodes, edges) {
  if (nodes.length === 0) return;
  const nodeByKey = new Map(nodes.map((n) => [n.key, n]));
  const adj = new Map(nodes.map((n) => [n.key, []]));
  const OPP = { N: 'S', S: 'N', E: 'W', W: 'E', NE: 'SW', SW: 'NE', NW: 'SE', SE: 'NW' };

  for (const e of edges) {
    const fk = String(e.from);
    const tk = String(e.to);
    const vec = DIR_VECTORS[e.dir] || [1.4, 0.7];
    if (adj.has(fk)) adj.get(fk).push({ to: tk, dx: vec[0], dy: vec[1], isStub: e.type === 'star_stub' });
    const oppVec = e.dir && OPP[e.dir] ? DIR_VECTORS[OPP[e.dir]] : [-vec[0], -vec[1]];
    if (adj.has(tk)) adj.get(tk).push({ to: fk, dx: oppVec[0], dy: oppVec[1], isStub: e.type === 'star_stub' });
  }

  const placed = new Set();
  const ordered = [...nodes].sort((a, b) => {
    const rank = { current: 0, visited: 1, adjacent_fog: 2, star_stub: 3 };
    return (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
  });

  let prevGlobalMaxX = null;

  for (const seed of ordered) {
    if (placed.has(seed.key)) continue;

    // Local occupancy set for this connected component
    const localOccupied = new Set();
    const coordKey = (x, y) => `${Math.round(x * 2)},${Math.round(y * 2)}`;
    const findFreeLocal = (tx, ty) => {
      if (!localOccupied.has(coordKey(tx, ty))) return [tx, ty];
      for (let r = 1; r <= 16; r++) {
        const offsets = [
          [r * 0.5, 0],
          [-r * 0.5, 0],
          [0, r * 0.5],
          [0, -r * 0.5],
          [r * 0.5, r * 0.5],
          [-r * 0.5, -r * 0.5],
          [r * 0.5, -r * 0.5],
          [-r * 0.5, r * 0.5],
        ];
        for (const [ox, oy] of offsets) {
          const cx = tx + ox;
          const cy = ty + oy;
          if (!localOccupied.has(coordKey(cx, cy))) return [cx, cy];
        }
      }
      return [tx + 0.5, ty + 0.5];
    };

    const compNodes = [];
    const queue = [seed.key];
    seed.x = 0;
    seed.y = 0;
    placed.add(seed.key);
    localOccupied.add(coordKey(0, 0));
    compNodes.push(seed);

    while (queue.length > 0) {
      const curKey = queue.shift();
      const cur = nodeByKey.get(curKey);
      for (const edge of adj.get(curKey) || []) {
        if (placed.has(edge.to)) continue;
        const next = nodeByKey.get(edge.to);
        if (!next) continue;
        const scale = edge.isStub ? 0.65 : 1.0;
        const [fx, fy] = findFreeLocal(cur.x + edge.dx * scale, cur.y + edge.dy * scale);
        next.x = fx;
        next.y = fy;
        placed.add(edge.to);
        localOccupied.add(coordKey(fx, fy));
        compNodes.push(next);
        queue.push(edge.to);
      }
    }

    const compMinX = Math.min(...compNodes.map((n) => n.x));
    const compMaxX = Math.max(...compNodes.map((n) => n.x));
    const shiftX = prevGlobalMaxX === null ? -compMinX : prevGlobalMaxX - compMinX + 3;
    for (const n of compNodes) {
      n.x += shiftX;
    }
    prevGlobalMaxX = compMaxX + shiftX;
  }
}

/**
 * Shortest path on explored/known subgraph.
 * metric: 'steps' (BFS) | 'cost' (Dijkstra)
 * includeJumps: default false (one-time story teleports are not permanent roads!)
 */
export function findShortestPath(graph, fromId, toId, metric = 'steps', { includeJumps = false } = {}) {
  const start = String(Number(fromId));
  const goal = String(Number(toId));
  if (start === goal) {
    return { found: true, totalSteps: 0, totalCost: 0, hasVariableCost: false, hasOneWay: false, path: [] };
  }

  const adj = new Map();
  for (const e of graph.edges) {
    if (e.type === 'star_stub') continue;
    if (e.type === 'jump' && !includeJumps) continue;
    const f = String(e.from);
    if (!adj.has(f)) adj.set(f, []);
    adj.get(f).push(e);
  }

  const dist = new Map([[start, 0]]);
  const prev = new Map();
  const visited = new Set();

  while (true) {
    let bestKey = null;
    let bestDist = Infinity;
    for (const [k, d] of dist.entries()) {
      if (!visited.has(k) && d < bestDist) {
        bestDist = d;
        bestKey = k;
      }
    }
    if (bestKey === null || bestKey === goal) break;
    visited.add(bestKey);

    for (const edge of adj.get(bestKey) || []) {
      const nxt = String(edge.to);
      if (visited.has(nxt)) continue;
      const w = metric === 'cost' ? (Number.isFinite(edge.cost) ? edge.cost : 4) : 1;
      const nd = bestDist + w;
      if (nd < (dist.get(nxt) ?? Infinity)) {
        dist.set(nxt, nd);
        prev.set(nxt, { from: bestKey, edge });
      }
    }
  }

  if (!prev.has(goal)) {
    return { found: false, totalSteps: 0, totalCost: 0, hasVariableCost: false, hasOneWay: false, path: [] };
  }

  const path = [];
  let cur = goal;
  let totalCost = 0;
  let hasVariableCost = false;
  let hasOneWay = false;
  while (cur !== start) {
    const step = prev.get(cur);
    path.unshift(step.edge);
    if (step.edge.isVariableCost || !Number.isFinite(step.edge.cost)) {
      hasVariableCost = true;
    } else {
      totalCost += step.edge.cost;
    }
    if (step.edge.isOneWay) hasOneWay = true;
    cur = step.from;
  }

  return {
    found: true,
    totalSteps: path.length,
    totalCost,
    hasVariableCost,
    hasOneWay,
    path,
  };
}

export function searchNodes(graph, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  return graph.nodes.filter((n) => {
    if (n.status === 'star_stub') return false;
    if (String(n.id) === q || n.number.includes(q)) return true;
    if (n.region && n.region.toLowerCase() === q) return true;
    if ((n.note || '').toLowerCase().includes(q)) return true;
    if ((n.tags || []).some((t) => t.toLowerCase().includes(q))) return true;
    return false;
  });
}
