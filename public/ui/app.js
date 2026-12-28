/**
 * Thin wireframe UI adapter for Vantage (万境奇旅) Solo Companion App (v2).
 * Strictly decoupled from core/* logic so UI/art can be completely redesigned later.
 */
import { DataStore, BOOK_LABELS, DIR_LABELS, formatLocNumber, formatCardNumber } from '../core/dataStore.js';
import { DisclosureController, hasExtraActionHint } from '../core/disclosure.js';
import { SessionStore, ENDING_TYPES, DIFFICULTY_PRESETS } from '../core/sessionStore.js';
import { buildAtlasView, findShortestPath, searchNodes } from '../core/atlasGraph.js';

const TTS_ASSET_BASE = '/tts_pack';

function parseJumpCost(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const s = String(raw).trim();
  return /^\d+$/.test(s) ? Number(s) : s;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [h, m, r].map((v) => String(v).padStart(2, '0')).join(':');
}

class App {
  constructor() {
    this.dataStore = null;
    this.disclosure = null;
    this.sessionStore = new SessionStore();

    this.activeTab = 'play';
    this.showCurrentCardImg = false;
    this.freeBook = 'move';
    this.freeEntryInput = '';
    this.freeCardInput = '';
    this.zeroStatAlert = null; // { statLabel } when T/M/H hits 0

    // Map UI state
    this.mapMode = 'session'; // 'session' | 'global'
    this.mapSearch = '';
    this.mapSelectedNodeId = null;
    this.mapRouteTargetId = '';
    this.mapRouteMetric = 'steps';
    this.mapIncludeJumps = false;
    this.mapRouteResult = null;
    this.mapPan = { x: 0, y: 0, zoom: 1 };

    this.showFineTimeline = false;
    this._timerInterval = null;
  }

  async init() {
    const resp = await fetch('/data/app-data.json');
    if (!resp.ok) throw new Error('无法加载 /data/app-data.json');
    const raw = await resp.json();
    this.dataStore = new DataStore(raw);
    this.disclosure = new DisclosureController(this.dataStore);

    if (!this.sessionStore.getActiveSession()) {
      this.sessionStore.createSession({
        name: 'Solo 探索 #1',
        difficultyValue: 4,
        players: [{ name: 'Solo 玩家', characterId: 1435, startLocation: null }],
      });
    }

    this._bindTopbarEvents();
    this._startTimerTick();
    this.render();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  _bindTopbarEvents() {
    document.getElementById('tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      this.activeTab = btn.dataset.tab;
      this.render();
    });

    document.getElementById('btn-timer-toggle').addEventListener('click', () => {
      this.sessionStore.toggleTimer();
      this.renderTopbar();
    });

    document.getElementById('btn-undo').addEventListener('click', () => {
      const undone = this.sessionStore.undoEvent();
      if (undone) {
        if (undone.type === 'story' || undone.type === 'move') {
          this.disclosure.cancelOrUndo();
        }
        this.render();
      }
    });

    document.getElementById('btn-new-session').addEventListener('click', () => {
      this.openNewSessionModal();
    });
  }

  _startTimerTick() {
    if (this._timerInterval) clearInterval(this._timerInterval);
    this._timerInterval = setInterval(() => {
      const el = document.getElementById('timer-display');
      if (el) el.textContent = formatDuration(this.sessionStore.getElapsedSec());
    }, 1000);
  }

  render() {
    this.renderTopbar();
    document.querySelectorAll('#tabs button[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === this.activeTab);
    });
    const root = document.getElementById('app-root');
    if (this.activeTab === 'play') this.renderPlayTab(root);
    else if (this.activeTab === 'cards') this.renderCardsTab(root);
    else if (this.activeTab === 'map') this.renderMapTab(root);
    else if (this.activeTab === 'sessions') this.renderSessionsTab(root);
  }

  renderTopbar() {
    const s = this.sessionStore.getActiveSession();
    const p = this.sessionStore.getActivePlayer(s);
    const badge = document.getElementById('session-badge');
    const timerEl = document.getElementById('timer-display');
    const toggleBtn = document.getElementById('btn-timer-toggle');
    const undoBtn = document.getElementById('btn-undo');
    const playerWrap = document.getElementById('player-select-wrap');
    const trackersBar = document.getElementById('trackers-bar');

    if (!s || !p) return;
    const locTxt = p.currentLocation != null ? `地点 ${formatLocNumber(p.currentLocation)}` : '未着陆';
    badge.textContent = `${s.name} · ${locTxt}${s.status === 'finished' ? '（已结束）' : ''}`;
    timerEl.textContent = formatDuration(this.sessionStore.getElapsedSec(s));
    toggleBtn.textContent = s.timerRunning ? '暂停' : '继续';
    toggleBtn.disabled = s.status !== 'active';
    undoBtn.disabled = s.timeline.length === 0;

    if (s.players.length > 1) {
      playerWrap.innerHTML = `<select id="sel-active-player">${s.players
        .map((pl) => `<option value="${esc(pl.id)}" ${pl.id === p.id ? 'selected' : ''}>${esc(pl.name)}</option>`)
        .join('')}</select>`;
      playerWrap.querySelector('#sel-active-player').onchange = (e) => {
        this.sessionStore.setActivePlayer(e.target.value);
        this.render();
      };
    } else {
      playerWrap.innerHTML = '';
    }

    const statLabels = [
      ['time', '时间'],
      ['morale', '士气'],
      ['health', '生命'],
    ];
    trackersBar.innerHTML = statLabels
      .map(
        ([k, lbl]) => `
        <span class="tag">
          ${lbl}:
          <button type="button" data-stat="${k}" data-delta="-1" style="padding:0 4px">-</button>
          <strong class="mono">${p.trackers[k]}</strong>
          <button type="button" data-stat="${k}" data-delta="1" style="padding:0 4px">+</button>
        </span>`
      )
      .join('');
    trackersBar.querySelectorAll('button[data-stat]').forEach((b) => {
      b.onclick = () => {
        const statKey = b.dataset.stat;
        const statLbl = statLabels.find((x) => x[0] === statKey)?.[1] || statKey;
        const val = this.sessionStore.updateTracker(statKey, Number(b.dataset.delta));
        if (val === 0) {
          this.zeroStatAlert = { statLabel: statLbl };
          this.render();
        } else {
          this.renderTopbar();
        }
      };
    });
  }

  // ==================== TAB 1: PLAY & PROGRESSIVE LOOKUP ====================
  renderPlayTab(root) {
    const s = this.sessionStore.getActiveSession();
    const p = this.sessionStore.getActivePlayer(s);
    const locId = p?.currentLocation;
    const usedHere = locId != null ? s.usedLocationActions[locId] || [] : [];
    const regionRevealed = locId != null ? this.sessionStore.isRegionRevealed(locId, this.mapMode, s) : false;
    const locSummary =
      locId != null
        ? this.dataStore.getLocationSafeSummary(locId, { usedActionUids: usedHere, regionRevealed })
        : null;
    const ann = locId != null ? this.sessionStore.getNodeAnnotation(locId) : { tags: [], note: '' };
    const worldPdf = this.dataStore.getPdfs().find((x) => x.code === 'world');
    const secretPdf = this.dataStore.getPdfs().find((x) => x.code === 'secrets');
    const rulePdf = this.dataStore.getPdfs().find((x) => x.code === 'rulebook');

    const zeroBanner = this.zeroStatAlert
      ? `<div class="warn row between align-center wrap gap-xs">
          <div>
            <strong>注意：你的「${esc(this.zeroStatAlert.statLabel)}」已归零！</strong>
            按规则请查阅当前任务卡在《获取故事书》中的条目。
          </div>
          <div class="row gap-xs">
            ${
              s.missionId
                ? `<button type="button" class="primary" id="btn-zero-open-mission">查阅任务 #${esc(s.missionId)}（获取故事书）</button>`
                : `<button type="button" class="primary" id="btn-zero-set-mission">先填写当前任务卡号</button>`
            }
            <button type="button" id="btn-zero-dismiss">忽略</button>
          </div>
        </div>`
      : '';

    root.innerHTML = `
      ${zeroBanner}
      <div class="box">
        <div class="row between align-center wrap gap-xs">
          <div class="row wrap gap-xs align-center">
            <strong>本局目标：</strong>
            <span class="tag">任务卡：${s.missionId ? `#${esc(s.missionId)}` : '未设置'}</span>
            ${s.missionId ? `<button type="button" id="btn-quick-mission-act">查任务卡行动</button>` : ''}
            <span class="tag">命运卡：${(s.destinyIds || []).length ? s.destinyIds.map((d) => `#${esc(d)}`).join(', ') : '未发现'}</span>
            ${(s.destinyIds || []).map((d) => `<button type="button" data-quick-card-act="${esc(d)}">查命运 #${esc(d)}</button>`).join('')}
          </div>
          <button type="button" id="btn-edit-goals">设置任务/命运卡号</button>
        </div>
      </div>

      <div class="grid-2">
        <section>
          <div class="box">
            <div class="row between align-center wrap gap-xs">
              <h2>当前地点</h2>
              <div class="row gap-xs">
                <input id="inp-manual-loc" type="number" min="8" max="1714" placeholder="输入地点号" style="width:105px" />
                <button id="btn-manual-loc" type="button">设为当前位置</button>
              </div>
            </div>
            ${
              !locSummary
                ? `
              <div class="info">
                <p style="margin:0 0 6px 0"><strong>开局引导（000 → 001 → 逃生舱查表 → 着陆 126 个真实地点之一）</strong></p>
                <div class="row wrap gap-xs" style="margin-bottom:8px">
                  ${worldPdf ? `<a href="${TTS_ASSET_BASE}/${esc(worldPdf.pdf)}#page=50" target="_blank"><button type="button">1. 万境之书 000 (p.50)</button></a>` : ''}
                  ${secretPdf ? `<a href="${TTS_ASSET_BASE}/${esc(secretPdf.pdf)}#page=16" target="_blank"><button type="button">2. 秘密之书 001 (p.16)</button></a>` : ''}
                  ${rulePdf ? `<a href="${TTS_ASSET_BASE}/${esc(rulePdf.pdf)}" target="_blank"><button type="button">中文规则书 PDF</button></a>` : ''}
                </div>
                <div class="muted" style="margin-bottom:4px">3. 查看对应逃生舱卡（0002–0007 仅作查表参考，不计入星图），掷骰确定坠落地点号：</div>
                <div class="row wrap gap-xs">
                  ${this.dataStore
                    .getStartLocations()
                    .map(
                      (sl) =>
                        `<button type="button" data-escape-pod="${sl.id}">逃生舱 ${sl.number}（${sl.skill}）</button>`
                    )
                    .join('')}
                </div>
              </div>`
                : this._renderLocationPanel(locSummary, ann)
            }
          </div>

          <div class="box">
            <h2>自由查书（防误触：切书不自动查）</h2>
            <div class="row wrap gap-xs align-center" style="margin-bottom:8px">
              <select id="sel-free-book">
                ${this.dataStore
                  .getBooksList()
                  .map(
                    (b) =>
                      `<option value="${esc(b.code)}" ${b.code === this.freeBook ? 'selected' : ''}>${esc(b.title)} (${b.count})</option>`
                  )
                  .join('')}
              </select>
              <input id="inp-free-entry" type="number" min="0" max="1714" value="${esc(this.freeEntryInput)}" placeholder="条目编号" style="width:100px" />
              <button id="btn-free-query" type="button" class="primary">主动查询</button>
            </div>
            <div class="row wrap gap-xs align-center">
              <input id="inp-free-card" type="number" min="2" max="1714" value="${esc(this.freeCardInput)}" placeholder="按卡号查全部行动" style="width:145px" />
              <button id="btn-free-card-action" type="button">查卡牌行动</button>
              <button id="btn-free-card-add" type="button">+ 加入网格</button>
              ${worldPdf ? `<a href="${TTS_ASSET_BASE}/${esc(worldPdf.pdf)}" target="_blank"><button type="button">万境之书 PDF</button></a>` : ''}
              ${rulePdf ? `<a href="${TTS_ASSET_BASE}/${esc(rulePdf.pdf)}" target="_blank"><button type="button">规则书 PDF</button></a>` : ''}
            </div>
          </div>
        </section>

        <section>
          <div class="box" id="disclosure-box">
            ${this._renderDisclosurePanel()}
          </div>
        </section>
      </div>
    `;

    this._bindPlayTabEvents(root, locSummary);
  }

  _renderLocationPanel(loc, ann) {
    const d = loc.exits;
    const renderDirBtn = (dirKey, label) => {
      const ex = d[dirKey];
      if (!ex || ex.availability === 'unknown') return `<button type="button" disabled>${label}: 未知</button>`;
      if (ex.availability === 'blocked') return `<button type="button" disabled>${label}: 不通</button>`;
      if (ex.availability === 'direct_adjacent') {
        return `<button type="button" data-move-direct="${ex.destination}" data-move-dir="${ex.short}">
          ${label} → <strong>${formatLocNumber(ex.destination)}</strong> (费1)
        </button>`;
      }
      return `<button type="button" data-depart-dir="${ex.short}">
        ${label} → <strong>*</strong> (查离开书)
      </button>`;
    };

    return `
      <div class="row between align-center wrap gap-xs" style="margin-bottom:6px">
        <div>
          <strong class="mono" style="font-size:17px">地点 ${esc(loc.shortNumber)}</strong>
          ${loc.region ? `<span class="tag">区域 ${esc(loc.region)}</span>` : '<span class="muted">（区域未知，查《查看》书后解锁）</span>'}
        </div>
        <button id="btn-toggle-loc-img" type="button">${this.showCurrentCardImg ? '隐藏地点卡图' : '显示地点卡图'}</button>
      </div>
      ${this.showCurrentCardImg ? `<img class="card-img" src="${TTS_ASSET_BASE}/${esc(loc.image)}" alt="地点 ${esc(loc.shortNumber)}" style="margin-bottom:8px" />` : ''}

      <div style="margin-bottom:10px">
        <div class="muted" style="margin-bottom:4px">四向离开（* 出口隐藏费用与去向，自动包含相关斜向分支）</div>
        <div class="compass-grid">
          <div></div>
          ${renderDirBtn('north', '北 N')}
          <div></div>
          ${renderDirBtn('west', '西 W')}
          <div class="compass-center mono">${esc(loc.shortNumber)}</div>
          ${renderDirBtn('east', '东 E')}
          <div></div>
          ${renderDirBtn('south', '南 S')}
          <div></div>
        </div>
      </div>

      <div style="margin-bottom:10px">
        <div class="muted" style="margin-bottom:4px">卡面地点行动（仅显示牌面动词与技能书，严格防剧透）</div>
        <div class="row wrap gap-xs">
          ${
            loc.actions.length === 0
              ? '<span class="muted">此地点无额外地点行动。</span>'
              : loc.actions
                  .map(
                    (a) => `<button type="button"
                      data-loc-action-uid="${esc(a.action_uid)}"
                      data-loc-event-uid="${esc(a.event_uid || '')}"
                      data-loc-book="${esc(a.book)}"
                      data-loc-entry="${esc(a.entry)}"
                      data-loc-repeat="${a.repeatable ? '1' : '0'}"
                      data-loc-used="${a.used ? '1' : '0'}">
                      [${esc(a.bookLabel.replace('故事书', ''))}] ${esc(a.action)}${a.repeatable ? ' ↻' : ''}${a.used ? ' ✓已做' : ''}
                    </button>`
                  )
                  .join('')
          }
        </div>
      </div>

      <div style="border-top:1px solid #eee; padding-top:6px">
        <div class="muted" style="margin-bottom:4px">地点便签（跨局保存在星图中）</div>
        <div class="row wrap gap-xs">
          <input id="inp-loc-tags" type="text" value="${esc((ann.tags || []).join(', '))}" placeholder="标签(逗号分隔，如: 商人,缺钥匙)" style="flex:1; min-width:140px" />
          <input id="inp-loc-note" type="text" value="${esc(ann.note || '')}" placeholder="一句话备忘" style="flex:2; min-width:160px" />
          <button id="btn-save-loc-note" type="button">保存便签</button>
        </div>
      </div>
    `;
  }

  _renderDisclosurePanel() {
    const st = this.disclosure.getState();
    if (st.error) {
      return `<h2>故事书查阅台</h2><div class="warn">${esc(st.error)}</div>`;
    }
    if (st.stage === 'IDLE') {
      return `
        <h2>故事书查阅台（三段渐进式防剧透）</h2>
        <p class="muted">点击左侧当前地点的「四向 * 离开」或「地点行动」，或在下方「自由查书」手动查询。</p>
        <ol class="muted">
          <li><strong>L1 分支确认</strong>：多方向/多选项、多书卡牌或秘密之书时，先选定分支（秘密之书隐藏标题防剧透）。</li>
          <li><strong>L2 费用检定</strong>：仅显示标题与挑战骰费用，遮罩结果正文；实体掷骰后再揭示。</li>
          <li><strong>L3 结果与联动</strong>：展开正文，区分「获得卡牌(+网格)」与「失去卡牌(-移除)」；误点可一键撤回。</li>
        </ol>
      `;
    }

    const header = `
      <div class="row between align-center wrap gap-xs" style="margin-bottom:6px">
        <h2>${esc(st.bookLabel)} · #${esc(formatLocNumber(st.entryNum))} <span class="tag">${esc(st.stage)}</span></h2>
        <button id="btn-disc-cancel" type="button">${st.committedEventId ? '误查撤回（回滚记录）' : '取消/关闭'}</button>
      </div>
      ${st.ruleWarning ? `<div class="warn">${esc(st.ruleWarning)}</div>` : ''}
    `;

    if (st.stage === 'L1_BRANCH') {
      return `
        ${header}
        <p><strong>第一步：确认要查阅的分支</strong>（已隐藏费用与结果正文，秘密之书已隐藏标题）</p>
        <div class="col gap-xs">
          ${st.candidates
            .map(
              (c) => `<button type="button" data-select-branch="${esc(c.uid)}" style="text-align:left">
                ${c.directionLabel ? `<span class="tag">${esc(c.directionLabel)}</span> ` : ''}
                ${c.isSecret ? `<span class="tag" style="border-color:#c66">高剧透</span> ` : ''}
                <strong>${esc(c.heading)}</strong>
                <span class="muted">（${c.hasCost ? '下一步看费用' : '点击确认展开'}）</span>
              </button>`
            )
            .join('')}
        </div>
      `;
    }

    if (st.stage === 'L2_COST') {
      const m = st.selectedMeta;
      return `
        ${header}
        <div class="info">
          <div>${m.directionLabel ? `<span class="tag">${esc(m.directionLabel)}</span> ` : ''}<strong>${esc(m.heading)}</strong></div>
          <div style="margin-top:6px; font-size:15px"><strong>检定费用：${esc(m.costHint)}</strong></div>
          <div class="muted" style="margin-top:4px">结果正文已遮罩。请先在桌面完成技能减费与挑战骰结算，再点击下方揭示结果。</div>
        </div>
        <div class="row gap-sm">
          <button id="btn-disc-reveal" type="button" class="primary">已完成掷骰 → 揭示结果</button>
          ${st.candidates.length > 1 || st.book === 'card_multi' ? `<button id="btn-disc-back-l1" type="button">返回选其他分支</button>` : ''}
        </div>
      `;
    }

    // L3_RESULT
    const e = st.revealedEntry;
    const refs = e.refs || { locations: [], gain_cards: [], lose_cards: [], other_cards: [], secrets: [], stories: [] };
    const isDepart = st.book === 'depart';
    const hasExtraActionHintFlag = st.contextLocId != null && hasExtraActionHint(e);

    const hasAnyRef =
      refs.locations.length > 0 ||
      refs.gain_cards.length > 0 ||
      refs.lose_cards.length > 0 ||
      refs.other_cards.length > 0 ||
      refs.secrets.length > 0 ||
      refs.stories.length > 0;

    return `
      ${header}
      <div>
        ${e.direction ? `<span class="tag">${esc(DIR_LABELS[e.direction] || e.direction)}</span> ` : ''}
        <strong>${esc(e.heading || `条目 ${e.entry}`)}</strong>
        ${e.cost != null ? `<span class="tag">费用 ${esc(e.cost)}</span>` : ''}
      </div>
      <div class="story-text">${esc(e.text)}</div>

      ${
        hasExtraActionHintFlag
          ? `<div class="row gap-xs align-center" style="margin:6px 0">
              <button type="button" id="btn-grant-extra-action" data-exempt-loc="${st.contextLocId}">本条允许额外行动（豁免本点 1 次限制）</button>
            </div>`
          : ''
      }

      ${
        hasAnyRef
          ? `<div style="margin-top:8px">
              <div class="muted" style="margin-bottom:4px">正文联动（自动提取，点击执行）：</div>
              <div class="row wrap gap-xs">
                ${refs.locations
                  .map(
                    (lid) => `<button type="button" class="primary"
                      data-jump-loc="${lid}"
                      data-jump-reason="${isDepart ? 'depart_star' : 'story_jump'}"
                      data-jump-dir="${esc(e.direction || '')}"
                      data-jump-cost="${esc(e.cost ?? '')}"
                      data-jump-uid="${esc(e.uid)}"
                      data-jump-label="${esc(e.heading || '')}">
                      前往地点 ${formatLocNumber(lid)}
                    </button>`
                  )
                  .join('')}
                ${refs.gain_cards
                  .map(
                    (cid) => `<button type="button" data-gain-card="${cid}">+ 获得卡牌 ${formatCardNumber(cid)}（加网格）</button>`
                  )
                  .join('')}
                ${refs.lose_cards
                  .map(
                    (cid) => `<button type="button" data-lose-card="${cid}">- 失去卡牌 ${formatCardNumber(cid)}（移出）</button>`
                  )
                  .join('')}
                ${refs.other_cards
                  .map(
                    (cid) => `<button type="button" data-open-card-act="${cid}">查卡牌 ${formatCardNumber(cid)} 行动</button>`
                  )
                  .join('')}
                ${refs.secrets
                  .map((sid) => `<button type="button" data-open-ref-book="secrets" data-open-ref-entry="${sid}">查秘密之书 #${sid}</button>`)
                  .join('')}
                ${refs.stories
                  .map(
                    (sr) =>
                      `<button type="button" data-open-ref-book="${esc(sr.book)}" data-open-ref-entry="${sr.entry}">查${esc(BOOK_LABELS[sr.book])} #${sr.entry}</button>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
      ${
        isDepart && refs.locations.length === 0
          ? `<div class="row wrap gap-xs align-center" style="margin-top:8px">
              <span class="muted">此离开条目为动态返回（无固定编号），手动填写抵达地点以记录 * 边：</span>
              <input id="inp-depart-manual-dest" type="number" min="8" max="1714" placeholder="目标地点号" style="width:105px" />
              <button id="btn-depart-manual-go" type="button" class="primary"
                data-jump-dir="${esc(e.direction || '')}"
                data-jump-cost="${esc(e.cost ?? '')}"
                data-jump-uid="${esc(e.uid)}">确认抵达并连线</button>
            </div>`
          : ''
      }
    `;
  }

  _bindPlayTabEvents(root, locSummary) {
    const s = this.sessionStore.getActiveSession();

    // Zero-stat banner buttons
    const zeroOpen = root.querySelector('#btn-zero-open-mission');
    if (zeroOpen) {
      zeroOpen.onclick = () => {
        this.zeroStatAlert = null;
        this.disclosure.open({
          book: 'take',
          entry: Number(s.missionId),
          source: 'card_action',
          contextLocId: locSummary?.id ?? null,
        });
        this.render();
      };
    }
    const zeroSet = root.querySelector('#btn-zero-set-mission');
    if (zeroSet) zeroSet.onclick = () => this.openEditGoalsModal();
    const zeroDismiss = root.querySelector('#btn-zero-dismiss');
    if (zeroDismiss) {
      zeroDismiss.onclick = () => {
        this.zeroStatAlert = null;
        this.render();
      };
    }

    // Goals bar
    const editGoalsBtn = root.querySelector('#btn-edit-goals');
    if (editGoalsBtn) editGoalsBtn.onclick = () => this.openEditGoalsModal();
    const quickMissionBtn = root.querySelector('#btn-quick-mission-act');
    if (quickMissionBtn && s.missionId) {
      quickMissionBtn.onclick = () => {
        this.disclosure.openCardActions(Number(s.missionId), { contextLocId: locSummary?.id ?? null });
        this.render();
      };
    }
    root.querySelectorAll('button[data-quick-card-act]').forEach((b) => {
      b.onclick = () => {
        this.disclosure.openCardActions(Number(b.dataset.quickCardAct), { contextLocId: locSummary?.id ?? null });
        this.render();
      };
    });

    // Manual location set
    const manualInput = root.querySelector('#inp-manual-loc');
    const manualBtn = root.querySelector('#btn-manual-loc');
    const doManualLoc = () => {
      const val = Number(manualInput.value);
      if (val >= 2 && val <= 7) {
        return this.openEscapePodModal(val);
      }
      const loc = this.dataStore.getLocation(val);
      if (!loc) return alert(`编号 ${manualInput.value} 不是有效地点牌。`);
      this.sessionStore.movePlayerTo(val, { reason: 'manual_set' });
      this.disclosure.cancelOrUndo();
      this.showCurrentCardImg = false;
      this.render();
    };
    manualBtn.onclick = doManualLoc;
    manualInput.onkeydown = (e) => {
      if (e.key === 'Enter') doManualLoc();
    };

    // Escape pod reference modal (0002-0007 never pollute visitedLocations!)
    root.querySelectorAll('button[data-escape-pod]').forEach((b) => {
      b.onclick = () => this.openEscapePodModal(Number(b.dataset.escapePod));
    });

    // Toggle card image
    const toggleImgBtn = root.querySelector('#btn-toggle-loc-img');
    if (toggleImgBtn) {
      toggleImgBtn.onclick = () => {
        this.showCurrentCardImg = !this.showCurrentCardImg;
        this.render();
      };
    }

    // Direct adjacent movement
    root.querySelectorAll('button[data-move-direct]').forEach((b) => {
      b.onclick = () => {
        const dest = Number(b.dataset.moveDirect);
        this.sessionStore.movePlayerTo(dest, {
          reason: 'direct_move',
          dir: b.dataset.moveDir,
          cost: 1,
        });
        this.disclosure.cancelOrUndo();
        this.showCurrentCardImg = false;
        this.render();
      };
    });

    // Depart * lookup (passes preferredDirection without locking to a single eventUid so diagonals work!)
    root.querySelectorAll('button[data-depart-dir]').forEach((b) => {
      b.onclick = () => {
        if (!locSummary) return;
        this.disclosure.open({
          book: 'depart',
          entry: locSummary.id,
          preferredDirection: b.dataset.departDir,
          source: 'depart_star',
          contextLocId: locSummary.id,
        });
        this.render();
      };
    });

    // Location printed action lookup
    root.querySelectorAll('button[data-loc-action-uid]').forEach((b) => {
      b.onclick = () => {
        if (!locSummary) return;
        const limitReached = this.sessionStore.hasUsedLocationActionLimit(locSummary.id, s);
        const repeatable = b.dataset.locRepeat === '1';
        this.disclosure.open({
          book: b.dataset.locBook,
          entry: Number(b.dataset.locEntry),
          eventUid: b.dataset.locEventUid || null,
          source: 'location_action',
          contextLocId: locSummary.id,
          actionUid: b.dataset.locActionUid,
          repeatable,
          alreadyUsedAction: limitReached && !repeatable,
        });
        this.render();
      };
    });

    // Save location note
    const saveNoteBtn = root.querySelector('#btn-save-loc-note');
    if (saveNoteBtn && locSummary) {
      saveNoteBtn.onclick = () => {
        const tags = root.querySelector('#inp-loc-tags').value.split(/[,，]/);
        const note = root.querySelector('#inp-loc-note').value;
        this.sessionStore.setNodeAnnotation(locSummary.id, { tags, note });
        this.render();
      };
    }

    // Free lookup (switching book NEVER auto-queries!)
    const selBook = root.querySelector('#sel-free-book');
    const inpEntry = root.querySelector('#inp-free-entry');
    selBook.onchange = () => {
      this.freeBook = selBook.value;
    };
    inpEntry.oninput = () => {
      this.freeEntryInput = inpEntry.value;
    };
    const doFreeQuery = () => {
      if (!inpEntry.value.trim()) return;
      this.freeEntryInput = inpEntry.value.trim();
      this.disclosure.open({
        book: this.freeBook,
        entry: Number(this.freeEntryInput),
        source: 'free_lookup',
        contextLocId: locSummary?.id ?? null,
      });
      this.render();
    };
    root.querySelector('#btn-free-query').onclick = doFreeQuery;
    inpEntry.onkeydown = (e) => {
      if (e.key === 'Enter') doFreeQuery();
    };

    // Free card lookup -> uses multi-book openCardActions!
    const inpCard = root.querySelector('#inp-free-card');
    inpCard.oninput = () => {
      this.freeCardInput = inpCard.value;
    };
    root.querySelector('#btn-free-card-action').onclick = () => {
      const cid = Number(inpCard.value);
      if (!Number.isFinite(cid)) return;
      this.disclosure.openCardActions(cid, { contextLocId: locSummary?.id ?? null });
      this.render();
    };
    root.querySelector('#btn-free-card-add').onclick = () => {
      const cid = Number(inpCard.value);
      this._handleAddCardToGrid(cid);
    };

    // Disclosure panel actions
    const cancelBtn = root.querySelector('#btn-disc-cancel');
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        const info = this.disclosure.cancelOrUndo();
        if (info.wasCommitted) {
          const undone = this.sessionStore.undoEvent(info.committedEventId);
          if (!undone) {
            alert('该条查阅之后已有新的记录（如属性/卡牌变动），请使用顶栏「撤销上一步」按序回退。');
          }
        }
        this.render();
      };
    }

    root.querySelectorAll('button[data-select-branch]').forEach((b) => {
      b.onclick = () => {
        const next = this.disclosure.selectBranch(b.dataset.selectBranch);
        if (next.stage === 'L3_RESULT') {
          this._commitDisclosure(next);
        }
        this.render();
      };
    });

    const revealBtn = root.querySelector('#btn-disc-reveal');
    if (revealBtn) {
      revealBtn.onclick = () => {
        const next = this.disclosure.revealResult();
        if (next.stage === 'L3_RESULT') {
          this._commitDisclosure(next);
        }
        this.render();
      };
    }

    const backL1Btn = root.querySelector('#btn-disc-back-l1');
    if (backL1Btn) {
      backL1Btn.onclick = () => {
        this.disclosure.backToL1();
        this.render();
      };
    }

    const extraActBtn = root.querySelector('#btn-grant-extra-action');
    if (extraActBtn) {
      extraActBtn.onclick = () => {
        this.sessionStore.grantLocationActionExemption(Number(extraActBtn.dataset.exemptLoc));
        alert('已为当前地点增加 1 次额外地点行动额度。');
        this.render();
      };
    }

    // L3 clickable refs
    root.querySelectorAll('button[data-jump-loc]').forEach((b) => {
      b.onclick = () => {
        const dest = Number(b.dataset.jumpLoc);
        this.sessionStore.movePlayerTo(dest, {
          reason: b.dataset.jumpReason,
          dir: b.dataset.jumpDir || null,
          cost: parseJumpCost(b.dataset.jumpCost),
          uid: b.dataset.jumpUid || null,
          label: b.dataset.jumpLabel || '',
        });
        this.disclosure.cancelOrUndo();
        this.showCurrentCardImg = false;
        this.render();
      };
    });

    const manualDepartGo = root.querySelector('#btn-depart-manual-go');
    if (manualDepartGo) {
      manualDepartGo.onclick = () => {
        const dest = Number(root.querySelector('#inp-depart-manual-dest').value);
        const loc = this.dataStore.getLocation(dest);
        if (!loc) return alert('请输入有效的目标地点号');
        this.sessionStore.movePlayerTo(dest, {
          reason: 'depart_star',
          dir: manualDepartGo.dataset.jumpDir || null,
          cost: parseJumpCost(manualDepartGo.dataset.jumpCost),
          uid: manualDepartGo.dataset.jumpUid || null,
        });
        this.disclosure.cancelOrUndo();
        this.showCurrentCardImg = false;
        this.render();
      };
    }

    root.querySelectorAll('button[data-gain-card]').forEach((b) => {
      b.onclick = () => this._handleAddCardToGrid(Number(b.dataset.gainCard));
    });

    root.querySelectorAll('button[data-lose-card]').forEach((b) => {
      b.onclick = () => {
        const cid = Number(b.dataset.loseCard);
        const r1 = this.sessionStore.removeCardFromZone('grid', cid);
        const r2 = this.sessionStore.removeCardFromZone('reserve', cid);
        const r3 = this.sessionStore.removeCardFromZone('supply', cid);
        if (r1 || r2 || r3) {
          alert(`已将卡牌 ${formatCardNumber(cid)} 从个人区域移除。`);
          this.render();
        } else {
          alert(`个人区域中未记录卡牌 ${formatCardNumber(cid)}。`);
        }
      };
    });

    root.querySelectorAll('button[data-open-card-act]').forEach((b) => {
      b.onclick = () => {
        this.disclosure.openCardActions(Number(b.dataset.openCardAct), { contextLocId: locSummary?.id ?? null });
        this.render();
      };
    });

    root.querySelectorAll('button[data-open-ref-book]').forEach((b) => {
      b.onclick = () => {
        this.disclosure.open({
          book: b.dataset.openRefBook,
          entry: Number(b.dataset.openRefEntry),
          source: 'ref_jump',
          contextLocId: locSummary?.id ?? null,
        });
        this.render();
      };
    });
  }

  _handleAddCardToGrid(cid) {
    const card = this.dataStore.getCard(cid);
    if (!card) return alert(`未找到卡号 ${cid}`);
    const res = this.sessionStore.addCardToZone('grid', cid);
    if (res.duplicate) return alert(`卡牌 ${card.number} 已在网格中。`);
    if (res.gridFull) {
      alert(`已将 ${card.number} ${card.name} 加入网格（已满 8/8！若为首次填满 3×3 网格，按规则可留意是否触发命运 1705）。`);
    } else if (res.gridOverflow) {
      alert(`已加入 ${card.number} ${card.name}，但当前网格已超过 8 张（${res.gridCount}/8），请到「2. 网格与卡牌」将多余卡牌移至储备区或弃置。`);
    } else {
      alert(`已将 ${card.number} ${card.name} 加入网格（${res.gridCount}/8）。`);
    }
    this.renderTopbar();
  }

  _commitDisclosure(st) {
    const e = st.revealedEntry;
    if (!e) return;
    const isMatchingLocLook = e.book === 'look' && st.contextLocId != null && Number(e.entry) === Number(st.contextLocId);
    const loc = isMatchingLocLook ? this.dataStore.getLocation(st.contextLocId) : null;
    const ev = this.sessionStore.recordStoryReveal({
      locId: st.contextLocId,
      book: e.book,
      entry: e.entry,
      uid: e.uid,
      heading: e.heading,
      cost: e.cost,
      direction: e.direction,
      actionUid: st.actionUid,
      repeatable: st.repeatable,
      region: isMatchingLocLook ? loc?.region || null : null,
    });
    if (ev) this.disclosure.markCommitted(ev.id);
  }

  // ==================== TAB 2: GRID & CARDS ====================
  renderCardsTab(root) {
    const p = this.sessionStore.getActivePlayer();
    const charCard = p?.characterId ? this.dataStore.getCard(p.characterId) : null;
    const gridLen = p?.cards?.grid?.length || 0;
    const zones = [
      ['grid', `3×3 个人网格（${gridLen}/8 张 + 角色卡）`],
      ['reserve', '储备区（Reserve）'],
      ['supply', '供应区 / 任务 / 命运（横向牌）'],
    ];

    root.innerHTML = `
      <div class="box">
        <h2>添加卡牌到个人区域（支持多书行动一键查 + Boost 计数）</h2>
        <div class="row wrap gap-xs align-center">
          <input id="inp-zone-card-id" type="number" min="2" max="1714" placeholder="输入卡号(如 979)" style="width:140px" />
          <select id="sel-zone-target">
            <option value="grid">3×3 网格</option>
            <option value="reserve">储备区</option>
            <option value="supply">供应区/任务/命运</option>
          </select>
          <button id="btn-zone-add" type="button" class="primary">+ 添加卡牌</button>
          ${charCard ? `<span class="tag">当前角色：${esc(charCard.number)} ${esc(charCard.name)}</span>` : ''}
        </div>
        ${gridLen > 8 ? `<div class="warn">提示：网格当前有 ${gridLen} 张卡（上限 8 张），请将多余卡牌移至储备区或移除。</div>` : ''}
      </div>

      <div class="grid-2">
        ${zones
          .map(([zKey, zTitle]) => {
            const ids = p?.cards?.[zKey] || [];
            return `
            <div class="box">
              <h3>${esc(zTitle)}</h3>
              ${
                ids.length === 0
                  ? '<p class="muted">暂无卡牌</p>'
                  : `<ul class="plain">
                      ${ids
                        .map((cid) => {
                          const c = this.dataStore.getCard(cid);
                          const entries = this.dataStore.lookupCardEntries(cid);
                          const boosts = p?.cardBoosts?.[String(cid)] || 0;
                          return `<li class="row between align-center gap-xs wrap">
                            <div class="row align-center gap-xs">
                              ${c ? `<img class="thumb-img" src="${TTS_ASSET_BASE}/${esc(c.thumb)}" alt="${esc(c.number)}" />` : ''}
                              <div>
                                <strong class="mono">${c ? esc(c.number) : cid}</strong> ${c ? esc(c.name) : ''}
                                <div class="muted">
                                  ${c ? esc(c.group_zh) : ''}
                                  ${c?.dice_slots?.length ? ` · 骰槽:${c.dice_slots.length}` : ''}
                                  ${c?.boost_slots?.length ? ` · 强化槽:${c.boost_slots.length}` : ''}
                                </div>
                              </div>
                            </div>
                            <div class="row gap-xs align-center">
                              <span class="tag">
                                Boost:
                                <button type="button" data-boost-card="${cid}" data-boost-delta="-1" style="padding:0 4px">-</button>
                                <strong class="mono">${boosts}</strong>
                                <button type="button" data-boost-card="${cid}" data-boost-delta="1" style="padding:0 4px">+</button>
                              </span>
                              ${
                                entries.length > 0
                                  ? `<button type="button" class="primary" data-card-act="${cid}">查行动(${entries.length})</button>`
                                  : ''
                              }
                              ${c ? `<button type="button" data-card-img="${esc(c.image)}" data-card-title="${esc(c.number + ' ' + c.name)}">大图</button>` : ''}
                              <button type="button" data-card-del="${cid}" data-card-zone="${zKey}">移除</button>
                            </div>
                          </li>`;
                        })
                        .join('')}
                    </ul>`
              }
            </div>`;
          })
          .join('')}
      </div>
    `;

    root.querySelector('#btn-zone-add').onclick = () => {
      const cid = Number(root.querySelector('#inp-zone-card-id').value);
      const zone = root.querySelector('#sel-zone-target').value;
      const card = this.dataStore.getCard(cid);
      if (!card) return alert(`未找到卡号 ${cid}`);
      this.sessionStore.addCardToZone(zone, cid);
      this.render();
    };

    root.querySelectorAll('button[data-boost-card]').forEach((b) => {
      b.onclick = () => {
        this.sessionStore.updateCardBoost(Number(b.dataset.boostCard), Number(b.dataset.boostDelta));
        this.render();
      };
    });

    root.querySelectorAll('button[data-card-act]').forEach((b) => {
      b.onclick = () => {
        const cid = Number(b.dataset.cardAct);
        this.disclosure.openCardActions(cid, { contextLocId: p?.currentLocation ?? null });
        this.activeTab = 'play';
        this.render();
      };
    });

    root.querySelectorAll('button[data-card-img]').forEach((b) => {
      b.onclick = () => {
        this.openModal(`
          <h3>${esc(b.dataset.cardTitle)}</h3>
          <img class="card-img" src="${TTS_ASSET_BASE}/${esc(b.dataset.cardImg)}" />
          <div style="margin-top:8px"><button type="button" id="btn-modal-close">关闭</button></div>
        `);
      };
    });

    root.querySelectorAll('button[data-card-del]').forEach((b) => {
      b.onclick = () => {
        this.sessionStore.removeCardFromZone(b.dataset.cardZone, Number(b.dataset.cardDel));
        this.render();
      };
    });
  }

  // ==================== TAB 3: TOPOLOGICAL MAP ====================
  renderMapTab(root) {
    const s = this.sessionStore.getActiveSession();
    const p = this.sessionStore.getActivePlayer(s);
    const graph = buildAtlasView(this.dataStore, s, this.sessionStore.getState().globalAtlas, this.mapMode);
    const searchHits = this.mapSearch ? searchNodes(graph, this.mapSearch) : [];
    const hitSet = new Set(searchHits.map((n) => n.key));

    let routeEdgeIds = new Set();
    if (this.mapRouteTargetId && p?.currentLocation != null) {
      this.mapRouteResult = findShortestPath(graph, p.currentLocation, Number(this.mapRouteTargetId), this.mapRouteMetric, {
        includeJumps: this.mapIncludeJumps,
      });
      if (this.mapRouteResult.found) {
        routeEdgeIds = new Set(this.mapRouteResult.path.map((e) => e.id));
      }
    } else {
      this.mapRouteResult = null;
    }

    const selectedNode =
      this.mapSelectedNodeId != null ? graph.nodes.find((n) => String(n.id) === String(this.mapSelectedNodeId)) : null;

    root.innerHTML = `
      <div class="box">
        <div class="row between wrap gap-sm align-center">
          <div class="row wrap gap-xs align-center">
            <strong>视图模式：</strong>
            <button type="button" data-map-mode="session" class="${this.mapMode === 'session' ? 'primary' : ''}">本局迷雾</button>
            <button type="button" data-map-mode="global" class="${this.mapMode === 'global' ? 'primary' : ''}">跨局星图（永久知识库）</button>
            <span class="muted">已踏足 ${graph.stats.visitedCount} · 相邻迷雾 ${graph.stats.fogCount} · 未探*口 ${graph.stats.stubCount}</span>
          </div>
          <div class="row wrap gap-xs align-center">
            <input id="inp-map-search" type="text" value="${esc(this.mapSearch)}" placeholder="搜编号/区域/标签/便签" style="width:170px" />
            <button id="btn-map-reset-view" type="button">重置缩放</button>
          </div>
        </div>

        <div class="row wrap gap-xs align-center" style="margin-top:8px">
          <strong>路痴导航：</strong>
          <span class="muted">从当前 ${p?.currentLocation != null ? formatLocNumber(p.currentLocation) : '未着陆'} 到</span>
          <input id="inp-route-target" type="number" value="${esc(this.mapRouteTargetId)}" placeholder="目标地点号" style="width:100px" />
          <select id="sel-route-metric">
            <option value="steps" ${this.mapRouteMetric === 'steps' ? 'selected' : ''}>最少步数 (BFS)</option>
            <option value="cost" ${this.mapRouteMetric === 'cost' ? 'selected' : ''}>最低费用 (Dijkstra)</option>
          </select>
          <label class="muted"><input id="chk-include-jumps" type="checkbox" ${this.mapIncludeJumps ? 'checked' : ''} /> 含一次性剧情跳转</label>
          <button id="btn-route-go" type="button" class="primary">算路</button>
          ${this.mapRouteTargetId ? `<button id="btn-route-clear" type="button">清除路线</button>` : ''}
        </div>
        ${
          this.mapRouteResult
            ? this.mapRouteResult.found
              ? `<div class="info">
                  <strong>导航路线（${this.mapRouteResult.totalSteps} 步 / 已知总费 ${this.mapRouteResult.totalCost}${this.mapRouteResult.hasVariableCost ? '+不定费' : ''}${this.mapRouteResult.hasOneWay ? ' · 含单向边' : ''}）：</strong>
                  ${this.mapRouteResult.path
                    .map(
                      (e) =>
                        `${formatLocNumber(e.from)} —[${esc(e.label)}${e.isOneWay ? '·单向' : ''}]→ ${formatLocNumber(e.to)}`
                    )
                    .join('  ⇒  ')}
                </div>`
              : `<div class="warn">当前已探索子图中暂无可达路径到达 ${esc(this.mapRouteTargetId)}。</div>`
            : ''
        }
        ${
          this.mapSearch
            ? `<div class="muted" style="margin-top:4px">匹配节点 (${searchHits.length})：${
                searchHits.length
                  ? searchHits
                      .map((n) => `<button type="button" data-focus-node="${esc(n.id)}">${esc(n.number)}${n.note ? `(${esc(n.note.slice(0, 10))})` : ''}</button>`)
                      .join(' ')
                  : '无'
              }</div>`
            : ''
        }
      </div>

      <div class="grid-2">
        <div class="box">
          <div class="muted" style="margin-bottom:4px">拖拽平移 · 滚轮缩放 · 点击节点（实线=直连费1 · 虚线=*离开 · 点线=剧情跳转 · 虚框=迷雾未踏足）</div>
          <div class="map-viewport" id="map-viewport">
            ${this._renderMapSvg(graph, hitSet, routeEdgeIds)}
          </div>
        </div>

        <div class="box">
          <h3>节点详情</h3>
          ${this._renderSelectedNodePanel(selectedNode, p)}
        </div>
      </div>
    `;

    this._bindMapEvents(root, graph);
  }

  _renderMapSvg(graph, hitSet, routeEdgeIds) {
    if (graph.nodes.length === 0) {
      return `<p style="padding:16px" class="muted">尚未着陆任何地点。请先在「1. 地点与查书」设置起始地点。</p>`;
    }
    const SCALE = 110;
    const nodeByKey = new Map(graph.nodes.map((n) => [n.key, n]));

    const xs = graph.nodes.map((n) => n.x * SCALE);
    const ys = graph.nodes.map((n) => n.y * SCALE);
    const minX = Math.min(...xs) - 90;
    const minY = Math.min(...ys) - 90;
    const width = Math.max(400, Math.max(...xs) - minX + 90);
    const height = Math.max(360, Math.max(...ys) - minY + 90);

    const edgesSvg = graph.edges
      .map((e) => {
        const a = nodeByKey.get(String(e.from));
        const b = nodeByKey.get(String(e.to));
        if (!a || !b) return '';
        const x1 = a.x * SCALE;
        const y1 = a.y * SCALE;
        const x2 = b.x * SCALE;
        const y2 = b.y * SCALE;
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const isRoute = routeEdgeIds.has(e.id);
        const stroke = isRoute ? '#d00' : e.type === 'star_stub' ? '#aaa' : '#555';
        const dash = e.type === 'depart' ? '6,4' : e.type === 'jump' ? '2,4' : e.type === 'star_stub' ? '3,3' : '';
        return `
          <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"
            stroke="${stroke}" stroke-width="${isRoute ? 3 : 1.5}"
            ${dash ? `stroke-dasharray="${dash}"` : ''} />
          <text x="${mx}" y="${my - 4}" text-anchor="middle" font-size="10" fill="${isRoute ? '#d00' : '#666'}">${esc(e.label)}${e.isOneWay ? '→' : ''}</text>
        `;
      })
      .join('');

    const nodesSvg = graph.nodes
      .map((n) => {
        const cx = n.x * SCALE;
        const cy = n.y * SCALE;
        if (n.status === 'star_stub') {
          return `
            <g transform="translate(${cx},${cy})">
              <circle r="11" fill="#fff" stroke="#999" stroke-dasharray="2,2" />
              <text y="4" text-anchor="middle" font-size="11" fill="#777">*</text>
            </g>`;
        }
        const isSelected = String(n.id) === String(this.mapSelectedNodeId);
        const isHit = hitSet.has(n.key);
        const fill = n.status === 'current' ? '#111' : n.status === 'visited' ? '#fff' : '#f0f0f0';
        const textFill = n.status === 'current' ? '#fff' : '#111';
        const stroke = isSelected || isHit ? '#d00' : '#333';
        const dash = n.status === 'adjacent_fog' ? '4,3' : '';
        return `
          <g class="map-node" data-node-id="${esc(n.id)}" transform="translate(${cx},${cy})" style="cursor:pointer">
            <rect x="-26" y="-16" width="52" height="32" rx="4"
              fill="${fill}" stroke="${stroke}" stroke-width="${isSelected || isHit ? 2.5 : 1.2}"
              ${dash ? `stroke-dasharray="${dash}"` : ''} />
            <text y="4" text-anchor="middle" font-size="12" font-weight="600" fill="${textFill}">${esc(n.number)}</text>
            ${n.region ? `<text x="20" y="-19" font-size="10" fill="#444">${esc(n.region)}</text>` : ''}
            ${n.tags.length || n.note ? `<text y="26" text-anchor="middle" font-size="10" fill="#333">${esc((n.tags[0] || n.note).slice(0, 8))}</text>` : ''}
          </g>`;
      })
      .join('');

    const vbX = minX - this.mapPan.x;
    const vbY = minY - this.mapPan.y;
    const vbW = width / this.mapPan.zoom;
    const vbH = height / this.mapPan.zoom;

    return `
      <svg id="map-svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">
        <g>${edgesSvg}</g>
        <g>${nodesSvg}</g>
      </svg>
    `;
  }

  _renderSelectedNodePanel(node, player) {
    if (!node || node.status === 'star_stub') {
      return '<p class="muted">点击左侧地图中的任意地点节点，可查看出口、编辑跨局便签或设为导航终点。</p>';
    }
    const isVisited = node.status === 'visited' || node.status === 'current';
    const loc = this.dataStore.getLocation(node.id);
    return `
      <div class="col gap-sm">
        <div>
          <strong class="mono" style="font-size:16px">地点 ${esc(node.number)}</strong>
          <span class="tag">${node.status === 'current' ? '当前所在' : isVisited ? '已踏足' : '相邻迷雾（未踏足）'}</span>
          ${node.region ? `<span class="tag">区域 ${esc(node.region)}</span>` : ''}
          ${isVisited ? `<span class="muted">累计到访 ${node.visitCount} 次</span>` : ''}
        </div>
        ${node.blockedDirs.length ? `<div class="muted">不通方向：${node.blockedDirs.join(', ')}</div>` : ''}
        <div class="row wrap gap-xs">
          ${
            player?.currentLocation !== node.id
              ? `<button type="button" class="primary" id="btn-node-route-here">导航到这里</button>`
              : ''
          }
          <button type="button" id="btn-node-jump-here">设为当前位置</button>
          ${
            isVisited && loc
              ? `<button type="button" id="btn-node-view-img">查看卡图</button>`
              : '<span class="muted">（未踏足节点不显示卡图，防剧透）</span>'
          }
        </div>
        <div>
          <div class="muted" style="margin-bottom:4px">跨局便签与标签</div>
          <input id="inp-map-node-tags" type="text" value="${esc(node.tags.join(', '))}" placeholder="标签(逗号分隔)" style="width:100%; margin-bottom:4px" />
          <textarea id="inp-map-node-note" rows="3" style="width:100%" placeholder="记录商人/机关/任务线索...">${esc(node.note)}</textarea>
          <button id="btn-map-node-save" type="button" style="margin-top:4px">保存便签</button>
        </div>
      </div>
    `;
  }

  _bindMapEvents(root) {
    root.querySelectorAll('button[data-map-mode]').forEach((b) => {
      b.onclick = () => {
        this.mapMode = b.dataset.mapMode;
        this.render();
      };
    });

    const inpSearch = root.querySelector('#inp-map-search');
    inpSearch.oninput = () => {
      this.mapSearch = inpSearch.value;
      this.render();
    };

    root.querySelector('#btn-map-reset-view').onclick = () => {
      this.mapPan = { x: 0, y: 0, zoom: 1 };
      this.render();
    };

    const inpRoute = root.querySelector('#inp-route-target');
    const selMetric = root.querySelector('#sel-route-metric');
    const chkJumps = root.querySelector('#chk-include-jumps');
    chkJumps.onchange = () => {
      this.mapIncludeJumps = chkJumps.checked;
      if (this.mapRouteTargetId) this.render();
    };
    root.querySelector('#btn-route-go').onclick = () => {
      this.mapRouteTargetId = inpRoute.value.trim();
      this.mapRouteMetric = selMetric.value;
      this.render();
    };
    const clearBtn = root.querySelector('#btn-route-clear');
    if (clearBtn) {
      clearBtn.onclick = () => {
        this.mapRouteTargetId = '';
        this.mapRouteResult = null;
        this.render();
      };
    }

    root.querySelectorAll('button[data-focus-node]').forEach((b) => {
      b.onclick = () => {
        this.mapSelectedNodeId = Number(b.dataset.focusNode);
        this.render();
      };
    });

    root.querySelectorAll('.map-node').forEach((g) => {
      g.onclick = () => {
        this.mapSelectedNodeId = Number(g.dataset.nodeId);
        this.render();
      };
    });

    const vp = root.querySelector('#map-viewport');
    if (vp) {
      let dragging = false;
      let startX = 0;
      let startY = 0;
      vp.onpointerdown = (e) => {
        if (e.target.closest('.map-node')) return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        vp.setPointerCapture(e.pointerId);
      };
      vp.onpointermove = (e) => {
        if (!dragging) return;
        const dx = (e.clientX - startX) / this.mapPan.zoom;
        const dy = (e.clientY - startY) / this.mapPan.zoom;
        startX = e.clientX;
        startY = e.clientY;
        this.mapPan.x += dx;
        this.mapPan.y += dy;
        this.render();
      };
      vp.onpointerup = () => {
        dragging = false;
      };
      vp.onwheel = (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.15 : 0.87;
        this.mapPan.zoom = Math.max(0.35, Math.min(3, this.mapPan.zoom * factor));
        this.render();
      };
    }

    const routeHere = root.querySelector('#btn-node-route-here');
    if (routeHere) {
      routeHere.onclick = () => {
        this.mapRouteTargetId = String(this.mapSelectedNodeId);
        this.render();
      };
    }
    const jumpHere = root.querySelector('#btn-node-jump-here');
    if (jumpHere) {
      jumpHere.onclick = () => {
        this.sessionStore.movePlayerTo(this.mapSelectedNodeId, { reason: 'manual_set' });
        this.render();
      };
    }
    const viewImg = root.querySelector('#btn-node-view-img');
    if (viewImg) {
      viewImg.onclick = () => {
        const loc = this.dataStore.getLocation(this.mapSelectedNodeId);
        if (!loc) return;
        this.openModal(`
          <h3>地点 ${esc(loc.number)}</h3>
          <img class="card-img" src="${TTS_ASSET_BASE}/${esc(loc.image)}" />
          <div style="margin-top:8px"><button type="button" id="btn-modal-close">关闭</button></div>
        `);
      };
    }
    const saveMapNote = root.querySelector('#btn-map-node-save');
    if (saveMapNote) {
      saveMapNote.onclick = () => {
        const tags = root.querySelector('#inp-map-node-tags').value.split(/[,，]/);
        const note = root.querySelector('#inp-map-node-note').value;
        this.sessionStore.setNodeAnnotation(this.mapSelectedNodeId, { tags, note });
        this.render();
      };
    }
  }

  // ==================== TAB 4: SESSIONS & TIMELINE ====================
  renderSessionsTab(root) {
    const state = this.sessionStore.getState();
    const s = this.sessionStore.getActiveSession();
    const endingLabel = (id) => ENDING_TYPES.find((x) => x.id === id)?.label || id;
    const visibleEvents = (s?.timeline || []).filter(
      (ev) => this.showFineTimeline || (ev.type !== 'tracker' && ev.type !== 'card')
    );

    root.innerHTML = `
      <div class="grid-2">
        <div class="box">
          <div class="row between align-center wrap gap-xs">
            <h2>当前对局时间线 (${visibleEvents.length})</h2>
            <div class="row gap-xs align-center">
              <label class="muted"><input id="chk-fine-timeline" type="checkbox" ${this.showFineTimeline ? 'checked' : ''} /> 显示属性/卡牌微调</label>
              ${s && s.status === 'active' ? `<button id="btn-finish-session" type="button" class="primary">结束本局并记录结局</button>` : ''}
            </div>
          </div>
          ${
            s?.ending
              ? `<div class="info">
                  <strong>已归档结局：</strong>${esc(endingLabel(s.ending.endingType))}
                  ${s.ending.endingCode ? `（编号 ${esc(s.ending.endingCode)}）` : ''}
                  · 用时 ${formatDuration(s.elapsedSec)}
                  ${s.ending.summary ? `<div style="margin-top:4px">${esc(s.ending.summary)}</div>` : ''}
                </div>`
              : ''
          }
          <div class="row gap-xs" style="margin:8px 0">
            <input id="inp-manual-note" type="text" placeholder="手记一条线索或事件..." style="flex:1" />
            <button id="btn-add-manual-note" type="button">+ 记录</button>
          </div>
          <ul class="plain" style="max-height:420px; overflow:auto">
            ${
              visibleEvents.length === 0
                ? '<li class="muted">尚无记录。你的每次移动与查书都会自动记在这里。</li>'
                : [...visibleEvents]
                    .reverse()
                    .map((ev) => {
                      const t = new Date(ev.ts).toLocaleTimeString('zh-CN', { hour12: false });
                      if (ev.type === 'move') {
                        return `<li><span class="mono muted">${t}</span> [${esc(ev.playerName)}] 移动：${
                          ev.fromLocId != null ? formatLocNumber(ev.fromLocId) : '着陆'
                        } → <strong>${formatLocNumber(ev.toLocId)}</strong> ${ev.dir ? `(${esc(ev.dir)})` : ''} <span class="muted">${esc(ev.reason)}</span></li>`;
                      }
                      if (ev.type === 'story') {
                        return `<li><span class="mono muted">${t}</span> [${esc(ev.playerName)}] 查书：${esc(BOOK_LABELS[ev.book] || ev.book)} #${ev.entry} <strong>${esc(ev.heading)}</strong> ${ev.cost != null ? `(费${ev.cost})` : ''}</li>`;
                      }
                      if (ev.type === 'tracker') {
                        return `<li><span class="mono muted">${t}</span> [属性] ${esc(ev.stat)} ${ev.prevVal} → ${ev.nextVal}</li>`;
                      }
                      if (ev.type === 'card') {
                        return `<li><span class="mono muted">${t}</span> [卡牌] ${ev.op === 'add' ? '加入' : '移出'} ${esc(ev.zone)} #${formatCardNumber(ev.cardId)}</li>`;
                      }
                      return `<li><span class="mono muted">${t}</span> [笔记] ${esc(ev.text)}</li>`;
                    })
                    .join('')
            }
          </ul>
        </div>

        <div class="box">
          <h2>历史对局 & 跨设备同步（PC Web ↔ 安卓 APK）</h2>
          <div class="row wrap gap-xs" style="margin-bottom:10px">
            <button id="btn-export-json" type="button">导出全部存档 JSON</button>
            <button id="btn-import-json" type="button">导入存档 JSON</button>
            <input id="inp-import-file" type="file" accept=".json" style="display:none" />
          </div>
          <ul class="plain">
            ${state.sessions
              .map(
                (sess) => `<li class="row between align-center gap-xs">
                  <div>
                    <strong>${esc(sess.name)}</strong> ${sess.id === s?.id ? '<span class="tag">当前</span>' : ''}
                    <div class="muted">
                      ${formatDuration(this.sessionStore.getElapsedSec(sess))} · 踏足 ${sess.visitedLocations.length} 点 ·
                      ${sess.ending ? esc(endingLabel(sess.ending.endingType)) : '进行中'}
                    </div>
                  </div>
                  <div class="row gap-xs">
                    ${sess.id !== s?.id ? `<button type="button" data-switch-sess="${esc(sess.id)}">切换</button>` : ''}
                    <button type="button" data-del-sess="${esc(sess.id)}">删除</button>
                  </div>
                </li>`
              )
              .join('')}
          </ul>
        </div>
      </div>
    `;

    root.querySelector('#chk-fine-timeline').onchange = (e) => {
      this.showFineTimeline = e.target.checked;
      this.render();
    };

    root.querySelector('#btn-add-manual-note').onclick = () => {
      const inp = root.querySelector('#inp-manual-note');
      if (!inp.value.trim()) return;
      this.sessionStore.addManualNote(inp.value);
      this.render();
    };

    const finishBtn = root.querySelector('#btn-finish-session');
    if (finishBtn) finishBtn.onclick = () => this.openFinishModal();

    root.querySelector('#btn-export-json').onclick = () => {
      const blob = new Blob([this.sessionStore.exportJson()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `wanjing-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    };

    const fileInput = root.querySelector('#inp-import-file');
    root.querySelector('#btn-import-json').onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const txt = await file.text();
        this.sessionStore.importJson(txt);
        this.render();
        alert('存档导入成功！');
      } catch (err) {
        alert(`导入失败：${err.message}`);
      }
    };

    root.querySelectorAll('button[data-switch-sess]').forEach((b) => {
      b.onclick = () => {
        this.sessionStore.setActiveSession(b.dataset.switchSess);
        this.disclosure.cancelOrUndo();
        this.render();
      };
    });
    root.querySelectorAll('button[data-del-sess]').forEach((b) => {
      b.onclick = () => {
        if (!confirm('确认删除该对局记录？（跨局星图已探索数据会保留）')) return;
        this.sessionStore.deleteSession(b.dataset.delSess);
        this.render();
      };
    });
  }

  // ==================== MODALS ====================
  openModal(html) {
    const dlg = document.getElementById('modal-dialog');
    const content = document.getElementById('modal-content');
    content.innerHTML = html;
    const closeBtn = content.querySelector('#btn-modal-close');
    if (closeBtn) closeBtn.onclick = () => dlg.close();
    dlg.showModal();
  }

  openEscapePodModal(podId) {
    const pod = this.dataStore.getCard(podId);
    if (!pod) return;
    this.openModal(`
      <h3>逃生舱参考卡 ${esc(pod.number)}（不写入星图）</h3>
      <p class="muted">按卡面掷技能骰确定你的真实着陆地点编号，然后在下方输入正式着陆：</p>
      <img class="card-img" src="${TTS_ASSET_BASE}/${esc(pod.image)}" alt="逃生舱 ${esc(pod.number)}" style="margin-bottom:8px" />
      <div class="row gap-xs align-center">
        <input id="m-pod-landing" type="number" min="8" max="1714" placeholder="输入坠落地点号(如 041)" style="flex:1" />
        <button id="m-pod-go" type="button" class="primary">正式着陆</button>
        <button id="btn-modal-close" type="button">关闭</button>
      </div>
    `);
    document.getElementById('m-pod-go').onclick = () => {
      const dest = Number(document.getElementById('m-pod-landing').value);
      const loc = this.dataStore.getLocation(dest);
      if (!loc || dest <= 7) return alert('请输入有效的真实坠落地点编号（008 及以上）。');
      this.sessionStore.movePlayerTo(dest, { reason: 'start_location' });
      document.getElementById('modal-dialog').close();
      this.render();
    };
  }

  openEditGoalsModal() {
    const s = this.sessionStore.getActiveSession();
    if (!s) return;
    this.openModal(`
      <h3>设置本局任务卡 / 命运卡</h3>
      <div class="col gap-sm">
        <label>主任务卡编号（如 1586）：<input id="m-goal-mission" type="text" value="${esc(s.missionId || '')}" style="width:100%" /></label>
        <label>已发现命运卡编号（逗号分隔，如 1598, 1705）：<input id="m-goal-destinies" type="text" value="${esc((s.destinyIds || []).join(', '))}" style="width:100%" /></label>
        <div class="row gap-sm">
          <button id="m-goal-save" type="button" class="primary">保存</button>
          <button id="btn-modal-close" type="button">取消</button>
        </div>
      </div>
    `);
    document.getElementById('m-goal-save').onclick = () => {
      const missionId = document.getElementById('m-goal-mission').value.trim();
      const destinyIds = document.getElementById('m-goal-destinies').value.split(/[,，\s]+/).filter(Boolean);
      this.sessionStore.updateSessionGoals({ missionId, destinyIds });
      document.getElementById('modal-dialog').close();
      this.render();
    };
  }

  openNewSessionModal() {
    const chars = this.dataStore.getCharacters();
    this.openModal(`
      <h3>新建对局</h3>
      <div class="col gap-sm">
        <label>对局名称：<input id="m-sess-name" type="text" value="Solo 探索 #${this.sessionStore.getState().sessions.length + 1}" style="width:100%" /></label>
        <label>角色（6 选 1）：
          <select id="m-sess-char" style="width:100%">
            ${chars.map((c) => `<option value="${c.id}">${esc(c.number)} ${esc(c.name)}</option>`).join('')}
          </select>
        </label>
        <label>开局难度（时间/士气/生命初值）：
          <select id="m-sess-diff" style="width:100%">
            ${DIFFICULTY_PRESETS.map((d) => `<option value="${d.value}" ${d.value === 4 ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}
          </select>
        </label>
        <label>任务卡编号（选填）：<input id="m-sess-mission" type="text" placeholder="如 1586" style="width:100%" /></label>
        <label>玩家人数（1-6，Solo 默认 1）：<input id="m-sess-pcount" type="number" min="1" max="6" value="1" style="width:80px" /></label>
        <div class="row gap-sm" style="margin-top:6px">
          <button id="m-sess-create" type="button" class="primary">开始新局</button>
          <button id="btn-modal-close" type="button">取消</button>
        </div>
      </div>
    `);

    document.getElementById('m-sess-create').onclick = () => {
      const name = document.getElementById('m-sess-name').value.trim();
      const charId = Number(document.getElementById('m-sess-char').value);
      const diff = Number(document.getElementById('m-sess-diff').value);
      const missionId = document.getElementById('m-sess-mission').value.trim();
      const pcount = Math.max(1, Math.min(6, Number(document.getElementById('m-sess-pcount').value) || 1));
      const players = Array.from({ length: pcount }, (_, i) => ({
        name: pcount === 1 ? 'Solo 玩家' : `玩家 ${i + 1}`,
        characterId: i === 0 ? charId : null,
        startLocation: null,
      }));
      this.sessionStore.createSession({ name, missionId, difficultyValue: diff, players });
      this.disclosure.cancelOrUndo();
      this.zeroStatAlert = null;
      this.activeTab = 'play';
      document.getElementById('modal-dialog').close();
      this.render();
    };
  }

  openFinishModal() {
    this.openModal(`
      <h3>结束本局并归档结局</h3>
      <div class="col gap-sm">
        <label>结局类型：
          <select id="m-end-type" style="width:100%">
            ${ENDING_TYPES.map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}
          </select>
        </label>
        <label>关联结局/任务编号（选填）：<input id="m-end-code" type="text" placeholder="如 1586" style="width:100%" /></label>
        <label>简短复盘备注：<textarea id="m-end-summary" rows="3" style="width:100%" placeholder="本局发现的重要线索、教训..."></textarea></label>
        <div class="row gap-sm">
          <button id="m-end-save" type="button" class="primary">确认归档</button>
          <button id="btn-modal-close" type="button">取消</button>
        </div>
      </div>
    `);

    document.getElementById('m-end-save').onclick = () => {
      this.sessionStore.finishSession({
        endingType: document.getElementById('m-end-type').value,
        endingCode: document.getElementById('m-end-code').value,
        summary: document.getElementById('m-end-summary').value,
      });
      document.getElementById('modal-dialog').close();
      this.render();
    };
  }
}

const app = new App();
app.init().catch((err) => {
  document.getElementById('app-root').innerHTML = `<div class="warn">初始化失败：${esc(err.message)}</div>`;
});
