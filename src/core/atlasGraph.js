import { matchesCompassDirection } from './disclosure.js';
import { formatLocNumber, DIR_TO_SHORT } from './dataStore.js';
import { matchesStampQuery } from './locationStamps.js';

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
  const isBrowse = mode === 'browse';
  const isGlobal = mode === 'global' || isBrowse;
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
  if (session && !isBrowse) {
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

    const stamp =
      visitedSet.has(id) && typeof id === 'number'
        ? globalAtlas?.nodeStamps?.[String(id)] || null
        : null;

    const node = {
      id,
      key,
      number: typeof id === 'number' ? formatLocNumber(id) : String(id),
      status: playersHere.length > 0 ? 'current' : status,
      playersHere,
      region: visitedSet.has(id) ? revealedRegion : null,
      past: isBrowse ? false : !session?.visitedLocations?.includes(id),
      visitCount: visitedSet.has(id) ? (isGlobal ? gInfo?.visitCount || 1 : 1) : 0,
      tags: ann.tags || [],
      note: ann.note || '',
      stamp,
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

  // A saved discovery is evidence only for the matching printed star and revealed result.
  // Never read a hidden destination card to infer a connection.
  const discoveries = new Map();
  for (const edge of departEdgesSource) {
    const from = Number(edge.from);
    const to = Number(edge.to);
    if (!visitedSet.has(from) || !visitedSet.has(to)) continue;
    const dir = DIR_TO_SHORT[edge.dir] || edge.dir;
    const entry = dataStore.lookupBookEntries('depart', from).find((e) =>
      (!edge.uid || edge.uid === e.uid) && e.direction === dir &&
      (e.refs?.locations?.includes(to) || /返回你最初进入/.test(e.text)),
    );
    if (!entry) continue;
    if (!discoveries.has(from)) discoveries.set(from, []);
    discoveries.get(from).push({ ...edge, dir, to, uid: entry.uid });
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
        if (isBrowse && !visitedSet.has(destId)) continue;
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
        let hasDiscoveredDepart = false;
        for (const de of discoveries.get(locId) || []) {
          if (!matchesCompassDirection(de.dir, shortDir)) continue;
          hasDiscoveredDepart = true;
          const id = `depart:${locId}:${de.dir}:${de.to}`;
          edgesMap.set(id, {
            id, from: locId, to: de.to, type: 'depart', dir: de.dir, uid: de.uid,
            ...parseEdgeCost(de.cost),
            rawCost: de.cost,
            label: `${de.dir}* (${de.cost ?? '?'})`,
          });
        }
        // Only show the undiscovered * stub outside browse mode; once a departure in this direction
        // is discovered, the real depart edge replaces it.
        if (!hasDiscoveredDepart && !isBrowse) {
          const stubId = `star:${locId}:${shortDir}`;
          ensureNode(stubId, 'star_stub');
          const id = `stub:${locId}:${shortDir}`;
          edgesMap.set(id, {
            id, from: locId, to: stubId, type: 'star_stub', dir: shortDir,
            cost: null, isVariableCost: false, label: `${shortDir}*`,
          });
        }
      } else if (info.availability === 'blocked') {
        node.blockedDirs.push(shortDir);
      }
    }
  }

  const jumpEdgesSource = isGlobal ? globalAtlas?.storyJumpEdges || [] : session?.storyJumpEdges || [];
  for (const je of jumpEdgesSource) {
    const fromId = Number(je.from);
    const toId = Number(je.to);
    if (isBrowse && (!visitedSet.has(fromId) || !visitedSet.has(toId))) continue;
    ensureNode(fromId, visitedSet.has(fromId) ? 'visited' : 'adjacent_fog');
    ensureNode(toId, visitedSet.has(toId) ? 'visited' : 'adjacent_fog');
    const edgeKey = `jump:${je.from}:${je.to}:${je.uid || ''}`;
    edgesMap.set(edgeKey, {
      id: edgeKey,
      from: fromId,
      to: toId,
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
    const span = edge.type === 'star_stub' ? 0.36 : 1;
    target.x = from.x + (Number(d.includes('E')) - Number(d.includes('W'))) * span;
    target.y = from.y + (Number(d.includes('S')) - Number(d.includes('N'))) * span;
    target.origin = edge.from;
    target.dir = d;
  }

  const visitedCount = nodes.filter((n) => n.status === 'visited' || n.status === 'current').length;
  const fogCount = nodes.filter((n) => n.status === 'adjacent_fog').length;
  const stubCount = nodes.filter((n) => n.status === 'star_stub').length;

  // Old logs are immutable. Only render a step with matching forward evidence.
  const steps = new Map();
  for (const edge of edges) {
    if (edge.type !== 'direct' && edge.type !== 'depart') continue;
    const key = `${edge.from}>${edge.to}`;
    if (!steps.has(key)) steps.set(key, []);
    steps.get(key).push(edge);
  }

  const sessionTrail = [];
  if (!isBrowse && session?.timeline?.length) {
    for (const ev of session.timeline) {
      if (ev.type === 'move' && ev.fromLocId != null && ev.toLocId != null && ev.fromLocId !== ev.toLocId) {
        const fromId = Number(ev.fromLocId);
        const toId = Number(ev.toLocId);
        if (!visitedSet.has(fromId) || !visitedSet.has(toId)) continue;
        const dir = DIR_TO_SHORT[ev.dir] || ev.dir;
        const valid = steps.get(`${fromId}>${toId}`)?.some((edge) => {
          if (dir && dir !== edge.dir) return false;
          if (ev.reason === 'depart_star') return edge.type === 'depart' && (!ev.uid || edge.uid === ev.uid);
          return edge.type === 'direct' && (!ev.reason || ev.reason === 'direct_move' || ev.reason === 'manual_set');
        });
        if (!valid) continue;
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
    if (n.stamp && matchesStampQuery(n.stamp, q)) return true;
    return n.note.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q));
  });
}
