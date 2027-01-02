/**
 * Pure, DOM-free save backup filename formatting, v1/v2 compatibility validation,
 * and pre-import summary extraction.
 */

export function formatSaveFilename(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const hms = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `vantage-save-${ymd}-${hms}.json`;
}

/**
 * Validate and normalize a raw save JSON string (compatible with v1 and v2 formats).
 * Never mutates any live store; returns `{ valid, error?, normalizedJson?, summary? }`.
 */
export function validateAndSummarizeSaveJson(rawText, db = null) {
  if (typeof rawText !== 'string') {
    return { valid: false, error: '存档内容为空或格式不正确' };
  }
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { valid: false, error: '请先选择存档文件或粘贴 JSON 存档文本' };
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { valid: false, error: 'JSON 语法解析失败，请确认复制或选择了完整的存档文本' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: '存档根节点必须是 JSON 对象' };
  }

  if (!Array.isArray(parsed.sessions) || parsed.sessions.length === 0) {
    return { valid: false, error: '存档缺少有效的对局记录（sessions 为空）' };
  }

  const rawVersion = parsed.version == null ? 1 : Number(parsed.version);
  if (!Number.isInteger(rawVersion) || rawVersion < 1 || rawVersion > 2) {
    return { valid: false, error: `暂不支持的存档版本（v${parsed.version}），仅支持 v1 / v2 存档` };
  }

  const visitedSet = new Set();
  const rawAtlas =
    parsed.globalAtlas && typeof parsed.globalAtlas === 'object' && !Array.isArray(parsed.globalAtlas)
      ? parsed.globalAtlas
      : {};

  const normalizedSessions = [];
  let archivedCount = 0;

  for (let i = 0; i < parsed.sessions.length; i++) {
    const s = parsed.sessions[i];
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      return { valid: false, error: `第 ${i + 1} 条对局记录结构损坏` };
    }
    if (!Array.isArray(s.players) || s.players.length === 0) {
      return { valid: false, error: `对局「${s.name || i + 1}」缺少玩家数据` };
    }
    const timeline = Array.isArray(s.timeline) ? s.timeline : [];
    const visitedLocations = Array.isArray(s.visitedLocations) ? s.visitedLocations : [];

    for (const locId of visitedLocations) {
      const n = Number(locId);
      if (!Number.isInteger(n) || n < 8) {
        return { valid: false, error: `对局包含无效地点编号：${locId}` };
      }
      if (db && typeof db.getLocation === 'function' && !db.getLocation(n)) {
        return { valid: false, error: `存档包含未知地点编号 #${n}` };
      }
      visitedSet.add(n);
    }

    for (const p of s.players) {
      if (!p || typeof p !== 'object') {
        return { valid: false, error: `对局「${s.name || i + 1}」的玩家记录损坏` };
      }
      if (p.currentLocation != null) {
        const cur = Number(p.currentLocation);
        if (!Number.isInteger(cur) || cur < 8) {
          return { valid: false, error: `玩家当前位置编号无效：${p.currentLocation}` };
        }
        if (db && typeof db.getLocation === 'function' && !db.getLocation(cur)) {
          return { valid: false, error: `玩家当前位置为未知地点 #${cur}` };
        }
        visitedSet.add(cur);
      }
    }

    const isArch = Boolean(s.ending || (s.status && s.status !== 'active'));
    if (isArch) archivedCount++;

    normalizedSessions.push({
      status: 'active',
      elapsedSec: 0,
      timerRunning: false,
      timerStartedAt: null,
      missionId: '',
      destinyIds: [],
      difficultyValue: 4,
      usedLocationActions: {},
      revealedRegions: {},
      ...s,
      timeline,
      visitedLocations,
      activePlayerId: s.activePlayerId || s.players[0]?.id || null,
    });
  }

  const atlasVisited =
    rawAtlas.visitedLocations && typeof rawAtlas.visitedLocations === 'object'
      ? rawAtlas.visitedLocations
      : {};
  for (const key of Object.keys(atlasVisited)) {
    const n = Number(key);
    if (Number.isInteger(n) && n >= 8) {
      if (!db || typeof db.getLocation !== 'function' || db.getLocation(n)) {
        visitedSet.add(n);
      }
    }
  }

  const activeExists = normalizedSessions.some((s) => s.id && s.id === parsed.activeSessionId);
  const resolvedActiveId = activeExists
    ? parsed.activeSessionId
    : normalizedSessions[normalizedSessions.length - 1].id || null;
  const activeSess =
    normalizedSessions.find((s) => s.id === resolvedActiveId) || normalizedSessions[0];

  const normalizedState = {
    version: 2,
    activeSessionId: resolvedActiveId,
    sessions: normalizedSessions,
    globalAtlas: {
      visitedLocations: atlasVisited,
      revealedRegions: rawAtlas.revealedRegions || {},
      discoveredDepartEdges: Array.isArray(rawAtlas.discoveredDepartEdges)
        ? rawAtlas.discoveredDepartEdges
        : [],
      storyJumpEdges: Array.isArray(rawAtlas.storyJumpEdges) ? rawAtlas.storyJumpEdges : [],
      nodeNotes: rawAtlas.nodeNotes || {},
      nodeStamps: rawAtlas.nodeStamps || {},
    },
  };

  const stampCount = Object.keys(normalizedState.globalAtlas.nodeStamps || {}).length;

  return {
    valid: true,
    normalizedState,
    normalizedJson: JSON.stringify(normalizedState, null, 2),
    summary: {
      version: rawVersion,
      sessionCount: normalizedSessions.length,
      activeCount: normalizedSessions.length - archivedCount,
      archivedCount,
      activeSessionName: activeSess?.name || '未命名对局',
      globalVisitedCount: visitedSet.size,
      stampCount,
    },
  };
}
