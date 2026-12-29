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
    const ann =
      visitedSet.has(id) && typeof id === 'number'
        ? globalAtlas?.nodeNotes?.[String(id)] || { tags: [], note: '' }
        : { tags: [], note: '' };
    const usedActions = typeof id === 'number' ? session?.usedLocationActions?.[id] || [] : [];
    const playersHere = typeof id === 'number' ? currentLocsByPlayer.get(id) || [] : [];

    // Spoiler-safe region: ONLY show if revealed via Look book in session (or globalAtlas in global mode)
    const revealedRegion =
      typeof id === 'number'
        ? session?.revealedRegions?.[String(id)] ||
          (isGlobal ? globalAtlas?.revealedRegions?.[String(id)] || null : null)
        : null;

    const node = {
      id,
      key,
      number: typeof id === 'number' ? formatLocNumber(id) : String(id),
      status: playersHere.length > 0 ? 'current' : status,
      playersHere,
      region: visitedSet.has(id) ? revealedRegion : null,
      past: !session?.visitedLocations?.includes(id),
      visitCount: visitedSet.has(id) ? (isGlobal ? gInfo?.visitCount || 1 : 1) : 0,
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

  const jumpEdgesSource = isGlobal ? globalAtlas?.storyJumpEdges || [] : session?.storyJumpEdges || [];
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

  // Project only visited cards. Frontier geometry must never depend on a hidden card.
  for (const node of nodes) {
    if (!visitedSet.has(node.id)) continue;
    const point = dataStore.getLocation(node.id)?.atlas;
    if (point) Object.assign(node, point);
  }
  // Prefer the active player's bearing when two explored cards print the same frontier.
  const active = session?.players?.find((p) => p.id === session.activePlayerId)?.currentLocation;
  for (const edge of edges) {
    const target = nodesMap.get(String(edge.to));
    if (visitedSet.has(edge.to) || (target.origin && !(edge.type === 'direct' && edge.from === active))) continue;
    const from = nodesMap.get(String(edge.from));
    const d = edge.dir;
    const span = edge.type === 'star_stub' ? 0.53 : 1;
    target.x = from.x + (Number(d.includes('E')) - Number(d.includes('W'))) * span;
    target.y = from.y + (Number(d.includes('S')) - Number(d.includes('N'))) * span;
    target.origin = edge.from;
    target.dir = d;
  }

  const visitedCount = nodes.filter((n) => n.status === 'visited' || n.status === 'current').length;
  const fogCount = nodes.filter((n) => n.status === 'adjacent_fog').length;
  const stubCount = nodes.filter((n) => n.status === 'star_stub').length;

  // Build ordered travel trail for current session (#8)
  // Exclude non-adjacent manual jumps and teleports so long-distance manual_set never draws cross-map flylines (#4c).
  const stepPairs = new Set();
  for (const e of edges) {
    if (e.type === 'direct' || e.type === 'depart') {
      stepPairs.add(`${e.from}->${e.to}`);
      stepPairs.add(`${e.to}->${e.from}`);
    }
  }
  const isAdjacentTrailStep = (fromId, toId, reason) => {
    if (reason === 'direct_move' || reason === 'depart_star') return true;
    if (reason === 'story_jump' || reason === 'opening_landing') return false;
    if (stepPairs.has(`${fromId}->${toId}`)) return true;
    const a = dataStore.getLocation(fromId)?.atlas;
    const b = dataStore.getLocation(toId)?.atlas;
    if (!a || !b || a.z !== b.z) return false;
    return Math.hypot(wrap(b.x - a.x, 24), wrap(b.y - a.y, 25)) <= 1.5;
  };

  const sessionTrail = [];
  if (session?.timeline?.length) {
    for (const ev of session.timeline) {
      if (ev.type === 'move' && ev.fromLocId != null && ev.toLocId != null && ev.fromLocId !== ev.toLocId) {
        const fromId = Number(ev.fromLocId);
        const toId = Number(ev.toLocId);
        if (!isAdjacentTrailStep(fromId, toId, ev.reason || '')) continue;
        sessionTrail.push({
          from: fromId,
          to: toId,
          dir: ev.dir || '',
          reason: ev.reason || '',
          playerId: ev.playerId || null,
        });
      }
    }
  }

  return {
    mode,
    nodes,
    edges,
    sessionTrail,
    stats: {
      visitedCount,
      fogCount,
      stubCount,
      edgeCount: edges.length,
    },
  };
}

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

export const explored = (n) => n.status === 'visited' || n.status === 'current';
export const wrap = (d, size) => ((((d + size / 2) % size) + size) % size) - size / 2;
export function searchNodes(graph, query) {
  const q = query.trim().toLowerCase();
  const hidden = new Set(graph.nodes.filter((n) => !explored(n)).map((n) => n.id));
  const frontier = new Set(
    graph.edges.filter((e) => hidden.has(e.to) && (q !== '未探 *' || e.type === 'star_stub')).map((e) => e.from),
  );
  return graph.nodes.filter((n) => {
    if (!explored(n)) return false;
    if (!q) return true;
    if (q === '有便签') return n.note || n.tags.length;
    if (q === '未探 *' || q === '迷雾边界') return frontier.has(n.id);
    if (/^\d+$/.test(q)) return +q === n.id;
    if (/^[a-p]$/.test(q)) return n.region?.toLowerCase() === q;
    if (q.startsWith('#')) return n.tags.some((t) => t.toLowerCase() === q.slice(1));
    return n.note.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q));
  });
}
