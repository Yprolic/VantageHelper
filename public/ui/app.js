import { LocationCard } from './locationCard.js';
import { Opening, openingId } from '../core/opening.js';
import { DataStore, BOOK_LABELS, DIR_LABELS, formatLocNumber as num } from '../core/dataStore.js';
import { SessionStore, ENDING_TYPES } from '../core/sessionStore.js';
import { DisclosureController } from '../core/disclosure.js';
import { buildAtlasView, explored, findShortestPath, searchNodes } from '../core/atlasGraph.js';
import { Atlas } from './atlas.js';
import { Departure } from '../core/departure.js';
import { icon, skills, verbs, rose, seal, costBar } from './art.js';
const $ = (q) => document.querySelector(q);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const btn = (action, body, cls = '', extra = '') =>
  `<button class="${cls}" data-do="${esc(action)}" ${extra}>${body}</button>`;
const field = (name, placeholder, value = '', attrs = '') =>
  `<input name="${name}" placeholder="${placeholder}" aria-label="${placeholder}" value="${esc(value)}" ${attrs}>`;
const idField = (name, placeholder) =>
  field(name, placeholder, '', 'required pattern="[0-9]{1,4}" maxlength="4" inputmode="numeric"');
const select = (name, list, value) =>
  `<select name="${name}">${list.map(([k, v]) => `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
const form = (name, html, submit) => `<form id="${name}">${html}<button class="primary">${submit}</button></form>`;
const dialog = $('dialog'),
  article = $('article'),
  popup = $('#popup'),
  results = $('#results');
function modal(html) {
  dialog.innerHTML = btn('close', '×', 'close') + html;
  dialog.showModal();
}
let timeout;
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').hidden = false;
  clearTimeout(timeout);
  timeout = setTimeout(() => ($('#toast').hidden = true), 3200);
}
const db = new DataStore(await (await fetch('/data/app-data.json')).json());
const store = new SessionStore(),
  reader = new DisclosureController(db);
if (!store.getActiveSession()) store.createSession({ players: [{ name: 'Solo' }] });
const session = () => store.getActiveSession(),
  player = () => store.getActivePlayer(),
  here = () => player().currentLocation;
let mode = 'session',
  theme = localStorage.getItem('atlas-theme') || 'warm',
  tab = 'book',
  selected,
  metric = 'steps',
  target,
  book = 'move',
  history = false,
  graph;
const opening = new Opening();
const departure = new Departure(store, db);
const atlas = new Atlas(pick, anchor);
$('#rose').innerHTML = rose();
const known = (id) => atlas.ids?.get(Number(id)) && explored(atlas.ids.get(Number(id)));
const safe = (id) =>
  known(id) ? db.getLocationSafeSummary(id, { usedActionUids: session().usedLocationActions[id] }) : null;
const current = () => safe(here());
const locationCard = new LocationCard(safe);
function refresh(home = false, arrival = null) {
  document.documentElement.dataset.theme = theme;
  for (const [key, value] of Object.entries({ mode, theme, tab }))
    document
      .querySelectorAll('button[data-' + key + ']')
      .forEach((b) => b.classList.toggle('on', b.dataset[key] === value));
  graph = buildAtlasView(db, session(), store.state.globalAtlas, mode);
  $('#blank').hidden = graph.stats.visitedCount > 0;
  const layers = graph.nodes.filter((n) => explored(n) && n.z);
  $('#layers').innerHTML = layers.length ? btn('layers', '▱ ' + layers.length) : '';
  if (target && !graph.nodes.some((n) => n.id === target && explored(n))) target = null;
  route();
  atlas.update(graph, here(), theme);
  locationCard.sync(player(), arrival);
  if (home) atlas.fly(atlas.ids.get(here()) || graph.nodes.find(explored), 1, true);
  if (selected && known(selected)) showPopup();
  else pick();
  if (!results.hidden) search();
  else results.replaceChildren();
  render();
}
function route() {
  const el = $('#route');
  atlas.route = [];
  el.replaceChildren();
  el.hidden = !target || !here();
  if (el.hidden) return;
  const r = findShortestPath(graph, here(), target, metric);
  atlas.route = r.path;
  el.innerHTML =
    btn('metric', metric === 'steps' ? '最少步数' : '最低费用') +
    ' ' +
    (r.found
      ? `${r.totalSteps} 步 · ${r.hasVariableCost ? '约 ' : ''}${r.totalCost + r.path.filter((e) => e.isVariableCost).length * 4} 费${r.hasVariableCost ? '（X 按 4 估算）' : ''}${r.hasOneWay ? ' · 单向' : ''}`
      : '暂无已知路线') +
    ' ' +
    btn('unroute', '×') +
    '<details><summary>路线</summary>' +
    r.path.map((e) => btn('focus:' + e.to, esc(e.dir) + ' → ' + num(e.to))).join('') +
    '</details>';
}
function pick(n) {
  selected = null;
  popup.hidden = true;
  popup.replaceChildren();
  if (!n) return;
  if (!explored(n)) {
    const direction = departure.directionFor(n);
    if (direction) return chooseExit(direction);
    return toast(n.status === 'star_stub' ? '请先前往该出发点' : '迷雾边界 · 抵达后可查看');
  }
  selected = n.id;
  showPopup();
}
function anchor() {
  if (!selected) return;
  let pos;
  const n = atlas.ids.get(selected);
  if (n)
    atlas.copies(n, 0, (x, y) => {
      if (!pos) pos = { x, y };
    });
  popup.hidden = !pos;
  if (!pos) return;
  const { x, y } = pos,
    w = popup.offsetWidth,
    h = popup.offsetHeight;
  const left = x + w + 45 > atlas.w,
    top = Math.max(8, Math.min(atlas.h - h - 10, y - h / 2));
  popup.classList.toggle('left', left);
  popup.style.left = (left ? x - w - 31 : x + 31) + 'px';
  popup.style.top = top + 'px';
  popup.style.setProperty('--arrow', Math.min(h - 16, Math.max(16, y - top)) + 'px');
}
function showPopup() {
  const n = atlas.ids.get(selected),
    s = safe(selected);
  if (!s) return pick();
  const title = s.name?.replace(/^地点\s*0*\d+$/, '') || s.description || '已探索地点';
  popup.innerHTML =
    `<button data-do="image:${selected}" class="picture"><img src="/tts_pack/${esc(s.image)}" alt="查看完整原图"></button>
 <div class="caption"><b title="${esc(title)}">${s.shortNumber} · ${esc(title)}</b>${btn('note', '✎', 'edit', 'aria-label="便签与标签"')}</div>
 <div class="row">${btn('plan', '规划路线')}${btn('read', '查故事书')}</div>` +
    (n.stack.length > 1 ? '<div>' + n.stack.map((t) => btn('focus:' + t.id, t.number)).join('') + '</div>' : '');
  anchor();
}
function search() {
  const q = $('#search').value,
    step = openingId(q),
    ns = searchNodes(graph, q);
  results.hidden = false;
  results.innerHTML =
    '<div class="row">' +
    ['有便签', '未探 *', '迷雾边界'].map((s) => btn('filter:' + s, s)).join('') +
    '</div>' +
    (step !== null
      ? btn(
          'opening:' + step,
          num(step) + ' · ' + (step === 0 ? '万境之书' : step === 1 ? '秘密之书' : '逃生舱'),
          'result',
        )
      : ns
          .map((n) =>
            btn(
              'focus:' + n.id,
              n.number +
                (n.region ? '　大区 ' + esc(n.region) : '') +
                '　' +
                esc(n.note || n.tags.map((t) => '#' + t).join(' ')),
              'result',
            ),
          )
          .join('') || '<p>没有已探索的匹配地点</p>');
}
$('#search').onfocus = $('#search').oninput = search;
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !dialog.open) {
    e.preventDefault();
    locationCard.close();
    $('#search').focus();
    $('#search').select();
  }
  if (e.key === 'Escape' && !dialog.open) {
    locationCard.close();
    pick();
    results.hidden = true;
    $('#search').blur();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#finder')) results.hidden = true;
});
function reset() {
  departure.clear();
  opening.clear();
  reader.cancelOrUndo();
  history = false;
}
function render() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  article.innerHTML = tab === 'book' ? story() : tab === 'log' ? logView() : sessionView();
  article.scrollTop = 0;
  $('footer').innerHTML = tab === 'book' && opening.step === null ? dock() : '';
  tick();
}
const books = [...skills, 'depart', 'secrets'];
function lookup() {
  return form(
    'query',
    select('book', [...books.map((k) => [k, BOOK_LABELS[k]]), ['card', '跨书查卡']], book) + idField('id', '编号'),
    '查询',
  );
}
function podButtons() {
  return (
    '<div class="pods">' +
    skills
      .map((_, i) =>
        btn(
          'pod:' + (i + 2),
          icon(i) + '<span>' + num(i + 2) + '</span>',
          's' + i,
          `aria-label="逃生舱 ${num(i + 2)} / 0${num(i + 2)} · ${verbs[i]}" aria-pressed="${opening.step === i + 2}"`,
        ),
      )
      .join('') +
    '</div>'
  );
}
function intro() {
  return `<section><h3>开局指引</h3><div class="row">${btn('opening:0', '000 · 万境之书', 'primary')}${btn('opening:1', '001 · 秘密之书')}</div>
 <p>已有逃生舱？选择牌面编号，按桌上的两颗技能骰查找落点。002 与 0002 是同一张牌。</p>${podButtons()}${locationForm()}</section>`;
}
function chooseOpening(value) {
  reset();
  opening.open(value, store);
  tab = 'book';
  results.hidden = true;
  results.replaceChildren();
  $('#search').value = '';
  pick();
  render();
}
function dicePanel() {
  return opening.dice
    .map(
      (
        value,
        i,
      ) => `<fieldset class="die"><legend>技能骰 ${i + 1}　<b>${value === null ? '待选' : verbs[value]}</b></legend>
 <div class="faces">${verbs
   .map((name, j) =>
     btn(
       'face:' + i + ':' + j,
       icon(j) + '<span>' + name + '</span>',
       's' + j,
       `aria-label="技能骰 ${i + 1} · ${name}" aria-pressed="${value === j}"`,
     ),
   )
   .join('')}</div></fieldset>`,
    )
    .join('');
}
function openingView() {
  const { step, dice, result } = opening;
  const heading = step === 0 ? '万境之书' : step === 1 ? '秘密之书' : '逃生舱';
  const head = `<div class="head"><strong>${num(step)}</strong><b>${heading}</b>${btn('cancel', '返回查书')}</div>`;
  const repeat =
    result && dice[0] === dice[1] ? '<p class="doubles">两颗同面，可保留或重掷这对技能骰。重掷后请改选。</p>' : '';
  if (step === 0)
    return (
      head +
      `<div class="opening"><h3>准备对局</h3>
 <p>共用挑战骰池放入 8 颗骰，每人再加 2 颗。每人分配一种不同的技能，获得对应角色牌，置于网格中心并结算放置收益。按难度设置时间、士气和生命。</p>
 <h3>起始玩家选择使命</h3><p>获得 2 点随机技能，点选桌面骰面，将对应使命放入中央区。此处的骰面不带入逃生舱。</p>
 ${dicePanel()}${repeat}${result ? `<div class="hit">使命 <strong>${result}</strong></div>` : ''}
 ${btn('opening:1', '前往 001 · 秘密之书　→', 'primary next')}</div>`
    );
  if (step === 1)
    return (
      head +
      `<div class="opening"><h3>选择逃生舱</h3>
 <p>每位玩家获得 1 点不同的技能，可自选或随机分配。把对应的逃生舱牌放上牌架，按下方图标进入。</p>
 ${podButtons()}<p>各自完成后，应有 4 个技能标记，起始玩家另有 2 个。每位玩家的角色上应有 2 点强化。</p>
 ${btn('opening:0', '← 返回 000')}</div>`
    );
  return (
    head +
    `<div class="opening"><div class="sub">${btn('opening:1', '← 返回 001')}<span>参考卡 0${num(step)}</span></div>
 ${podButtons()}<h3>选择桌面骰面</h3><p>获得 2 点随机技能。两颗技能骰不分先后，点选图标即可改选。</p>
 ${dicePanel()}<div aria-live="polite">
 ${repeat}${
   result
     ? `<div class="hit">降落地点 <strong>${num(result)}</strong></div>
 ${here() != null || session().status !== 'active' ? '<p>当前玩家已登记位置或对局已归档，仅供查阅。</p>' : btn('touchdown', '一键降落　→', 'primary next')}`
     : '<p class="pending">选齐两颗骰面后显示落点</p>'
 }</div></div>`
  );
}
const locationForm = () => form('locate', idField('id', '已抵达的地点编号'), '登记位置');
function exitButtons(panel = false) {
  const loc = current();
  if (!loc) return '';
  return Object.values(loc.exits)
    .map((d) => {
      const direct = d.availability === 'direct_adjacent' && Number.isInteger(d.destination);
      const star = d.availability === 'storybook';
      const dir = DIR_LABELS[d.dir][0];
      const label = direct ? num(d.destination) : star ? '✳' : '—';
      return btn(
        'exit:' + d.dir,
        panel
          ? `<b>${dir}</b><span>${direct ? '前往 ' + label : star ? '✳ 查离开故事书' : '不通'}</span>${direct || star ? ' →' : ''}`
          : dir + ' ' + label,
        direct ? 'direct' : star ? 'star' : '',
        direct || star ? '' : 'disabled',
      );
    })
    .join('');
}
function departureView() {
  const pending = departure.pending;
  const head = `<div class="head"><strong>${num(here())}</strong><span class="skill s0">${pending ? '向' + DIR_LABELS[pending.direction][0] + '移动' : '四向离开'}</span></div>`;
  if (!pending)
    return (
      head +
      '<p>数字方向为 1 费移动。星号方向请先查阅离开故事书。</p><div class="directions">' +
      exitButtons(true) +
      '</div>' +
      btn('cancel', '返回查书')
    );
  return (
    head +
    costBar(pending.cost, pending.destination) +
    '<p>在桌面结算移动费用后，确认前往。确认时才会更新地图与日志。</p>' +
    btn('confirmDirect', '确认前往 ' + num(pending.destination) + '　→', 'primary confirm-direct') +
    '<div class="sub">' +
    btn('cancel', '取消移动') +
    btn('departAll', '重选方向') +
    '</div>'
  );
}
function recentDirect() {
  const last = session().timeline.at(-1);
  return last?.reason === 'direct_move' && last.playerId === player().id && last.toLocId === here() ? last : null;
}
function story() {
  if (departure.panel || departure.pending) return departureView();

  if (opening.step !== null) return openingView();
  const s = reader.state,
    e = s.revealedEntry,
    m = s.selectedMeta,
    i = skills.indexOf(s.book);
  const name =
    i >= 0 ? current()?.actions.find((a) => a.action_uid === s.actionUid)?.action || verbs[i] : s.bookLabel;
  if (s.stage === 'IDLE')
    return `<div class="idle"><h2>查阅故事书</h2>${lookup()}<p>选择书目后输入编号，或切换至跨书查卡。正文将在确认后揭示。</p>
 ${here() ? `<section><h3>当前位置 · ${num(here())}</h3><p>使用底部行动栏查阅牌面行动，或选择离开方向。</p>${btn('readhere', '查看地点牌')} ${btn('departAll', '四向离开')}${recentDirect() ? '<div class="sub">已记录移动' + btn('undoDirect', '↶ 撤销移动') + '</div>' : ''}</section><details><summary>开局指引</summary>${intro()}</details>` : intro()}
 <div class="row library">${btn('pdf:world:1', '万境之书 ↗')}${btn('pdf:rulebook:1', '中文规则书 ↗')}</div></div>`;
  if (s.stage === 'L1_BRANCH')
    return `<h2>确认条目</h2><p>${esc(s.ruleWarning || '请对照牌面，确认要查阅的行动。')}</p>${s.candidates.map((c, j) => btn('choose:' + j, `${esc(c.bookLabel)} · ${esc(c.directionLabel || '行动 ' + (j + 1))}<span>${c.isSecret ? '谨慎开启' : '确认'} →</span>`, 'choice')).join('')}${btn('cancel', '取消查阅')}`;
  const head = `<div class="head"><strong>${s.book === 'secrets' ? '密封条目' : num(e?.entry ?? db.getEntry(s.selectedUid)?.entry ?? s.entryNum)}</strong>${s.stage !== 'L2_COST' && m.cost != null ? `<span class="cost" title="${esc(m.costHint)}"><b>${esc(m.cost)}</b></span>` : ''}<span class="skill s${i}">${esc(name)}</span></div>`;
  if (s.stage === 'L2_COST')
    return `<div class="sealed">${head}${costBar(m.cost)}${String(m.cost) === '0' ? seal.replace('掷骰完成 · 揭示正文', '无需投骰 · 揭示正文') : m.cost == null ? seal.replace('掷骰完成 · 揭示正文', '已核对费用 · 揭示正文') : seal}<div class="sub">${btn('cancel', '↶ 误点撤销（不记入日志）')}${s.candidates.length > 1 ? btn('back', '重选') : ''}</div></div>`;
  return (
    head +
    `<div class="prose">${esc(e.heading)}<p>${inline(e)}</p></div>${choices(e)}${e.page ? btn('pdf:depart:' + e.page, '校对原书 · 第 ' + e.page + ' 页') : ''}
 <div class="sub">${history ? '历史查阅' : '已自动记录　' + btn('undo', '撤销此步')}${btn('cancel', '继续查书')}</div>`
  );
}
function inline(e) {
  return e.text
    .split(/(\d{3,4}|(?:获得|失去|恢复|减少)\d点[\u4e00-\u9fa5]{2})/g)
    .map((t) => {
      if (!/^\d+$/.test(t))
        return /^(获得|失去|恢复|减少)\d点/.test(t)
          ? '<mark class="' + (/失去|减少/.test(t) ? 'loss' : '') + '">' + esc(t) + '</mark>'
          : esc(t);
      const id = +t,
        r = e.refs;
      if (r.locations.includes(id)) return btn((openingId(id) === null ? 'land:' : 'opening:') + id, t, 'chip');
      if (r.secrets.includes(id)) return btn('ref:secrets:' + id, '密封条目', 'chip');
      const st = r.stories.find((a) => a.entry === id);
      if (st) return btn('ref:' + st.book + ':' + id, t, 'chip');
      if ([...r.gain_cards, ...r.lose_cards, ...r.other_cards].includes(id))
        return btn('ref:card:' + id, t, 'chip');
      return t;
    })
    .join('');
}
function destinations(e) {
  const ids = e.refs.locations.filter((id) => id >= 8 && db.getLocation(id));
  if (/返回你最初进入/.test(e.text)) {
    const entry = [...session().timeline]
      .reverse()
      .find(
        (a) =>
          a.playerId === player().id &&
          a.type === 'move' &&
          db.getLocation(a.toLocId)?.atlas?.z === -3 &&
          db.getLocation(a.fromLocId)?.atlas?.z !== -3,
      );
    if (entry?.fromLocId) ids.push(entry.fromLocId);
  }
  return [...new Set(ids)];
}
function choices(e) {
  return destinations(e)
    .map((id, j) =>
      btn('land:' + id, `前往地点　·　${String(j + 1).padStart(2, '0')}<span>${num(id)}</span>`, 'choice'),
    )
    .join('');
}
function dock() {
  const loc = current();
  return (
    (loc ? '<div class="exits">' + btn('readhere', num(here())) + exitButtons() + '</div>' : '') +
    '<div class="actions">' +
    skills
      .map((k, i) => {
        const a = loc?.actions.find((a) => a.book === k);
        return btn(
          'skill:' + i,
          icon(i) + '<span>' + esc(a?.action || verbs[i]) + '</span>',
          's' + i,
          loc && !a ? 'disabled' : '',
        );
      })
      .join('') +
    '</div>'
  );
}
function openEntry(args) {
  departure.clear();
  opening.clear();
  history = false;
  tab = 'book';
  const s = reader.open(args);
  if (s.error) {
    reset();
    if (args.source === 'depart_star')
      modal(
        '<h3>未匹配到方向</h3><p>请对照原书，核实当前位置的出口。</p>' + btn('pdf:depart:1', '打开离开故事书'),
      );
    else toast('暂无可查条目，请核对编号与书目');
  }
  render();
}
function printed(id, k) {
  const actions = safe(id)?.actions || [];
  const choices = actions.map((a, index) => ({ a, index })).filter(({ a }) => !k || a.book === k);
  if (!choices.length) return toast('牌面没有可查行动');
  if (choices.length === 1) return action(choices[0].a, id);
  modal(
    '<h3>选择牌面行动</h3>' +
      choices
        .map(({ a, index }) =>
          btn('printed:' + id + ':' + index, esc(a.action) + ' · ' + esc(BOOK_LABELS[a.book]), 'choice'),
        )
        .join(''),
  );
}
function action(a, id = here()) {
  if (!a) return;
  openEntry({
    book: a.book,
    entry: a.entry,
    eventUid: a.event_uid,
    actionUid: id === here() ? a.action_uid : null,
    source: 'location_action',
    contextLocId: id,
    repeatable: a.repeatable,
    alreadyUsedAction: store.hasUsedLocationActionLimit(id),
  });
}
function chooseExit(direction) {
  const exit = current()?.exits[direction];
  if (exit?.availability === 'storybook') return depart(exit.short);
  if (exit?.availability !== 'direct_adjacent') return;
  reset();
  pick();
  if (departure.preview(direction)) {
    tab = 'book';
    render();
  }
}
function depart(dir) {
  if (!dir) {
    reset();
    departure.panel = true;
    tab = 'book';
    return render();
  }
  openEntry({
    book: 'depart',
    entry: here(),
    source: 'depart_star',
    preferredDirection: dir,
    contextLocId: here(),
  });
}
function manual(k, id, confirmed = false) {
  if (openingId(id) !== null) return chooseOpening(id);
  // A number alone is never a license to inspect the hidden deck.
  const owned =
    Object.values(player().cards).flat().includes(id) ||
    [session().missionId, ...session().destinyIds].some((v) => v && +v === id);
  if (!confirmed && (!known(id) || k === 'secrets') && (!owned || k === 'secrets')) {
    if (!confirm('仅限已取得的卡牌或正文明确指示的条目。确认已获准查阅？')) return;
  }
  if (k !== 'secrets' && db.getLocation(id) && !known(id)) return toast('暂无可查条目，请核对编号与书目');
  if (k === 'card' && known(id)) return printed(id);
  if (k === 'card' || skills.includes(k)) {
    const fallback = db.getCard(id)?.stories.find((a) => a.fallbackPage && (k === 'card' || k === a.book));
    if (fallback)
      return modal(
        `<h3>原始条目缺失</h3><p>请对照纸质卡牌和原书。参考页仅供核对。</p>${btn('pdf:' + fallback.book + ':' + fallback.fallbackPage, BOOK_LABELS[fallback.book] + ' · 第 ' + fallback.fallbackPage + ' 页')}`,
      );
  }
  if (k === 'card') {
    history = false;
    tab = 'book';
    if (reader.openCardActions(id, { excludeSecrets: true }).error) {
      reset();
      toast('没有可查行动');
    }
    render();
    return;
  }
  if (k === 'depart' && id === here()) return depart();
  if (known(id) && skills.includes(k) && !confirmed) return printed(id, k);
  openEntry({ book: k, entry: id, contextLocId: known(id) ? id : null });
}
function commit() {
  const s = reader.state,
    e = s.revealedEntry;
  if (!e || s.committedEventId) return render();
  const loc = s.contextLocId;
  const ev = store.recordStoryReveal({
    book: e.book,
    entry: e.entry,
    uid: e.uid,
    cost: e.cost,
    direction: e.direction,
    locId: loc,
    actionUid: s.actionUid,
    repeatable: s.repeatable,
    region: e.book === 'look' && known(loc) && e.entry === loc ? db.getLocation(loc).region : null,
  });
  reader.markCommitted(ev.id);
  refresh();
}
function move(id, opts) {
  if (id < 8 || !db.getLocation(id)) return toast('请核对已抵达的地点编号');
  const ev = store.movePlayerTo(id, opts);
  finishMove(ev);
}
function finishMove(ev) {
  if (!ev) return;
  reset();
  selected = target = null;
  tab = 'book';
  refresh(false, ev);
  atlas.fly(atlas.ids.get(here()), 1);
}
function logView() {
  const events = [...session().timeline].reverse();
  return (
    '<h2>探索日志</h2>' +
    form('memo', field('text', '记录手记或线索', '', 'required'), '记下') +
    btn('undo', '↶ 撤销上一步') +
    (events
      .map((a, i) => {
        let text =
          {
            move: a.reason === 'opening_landing' ? '开局 · 已降落' : '抵达 ' + num(a.toLocId),
            story: '已查阅故事书',
            note: esc(a.text),
            tracker: '调整状态',
            card: '更新卡牌',
            boost: '调整强化',
          }[a.type] || '对局记录';
        return `<section><small>${new Date(a.ts).toLocaleTimeString()}　${esc(a.playerName)}</small><p>${text}</p>${a.type === 'story' ? btn('history:' + i, '重新查阅') : ''}</section>`;
      })
      .join('') || '<p>尚无记录</p>')
  );
}
function tick() {
  const el = $('#time');
  if (!el) return;
  const t = Math.floor(store.getElapsedSec());
  el.textContent = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
}
setInterval(tick, 1000);
const characters = [['', '未选角色'], ...db.getCharacters().map((c) => [c.id, c.name])];
const zones = [
  ['grid', '网格'],
  ['reserve', '储备'],
  ['supply', '补给'],
];
function sessionView() {
  const s = session(),
    p = player();
  return `<h2>对局管理</h2><div class="row">${select(
    'session',
    store.state.sessions.map((a) => [a.id, (a.ending ? '已归档 · ' : '') + a.name]),
    s.id,
  )}${btn('new', '＋ 新建')}</div>
 <section><div class="row"><b id="time"></b>${s.ending ? '已归档' : btn('timer', s.timerRunning ? '暂停' : '继续')}</div>
 <div class="row">${select(
   'player',
   s.players.map((a) => [a.id, a.name]),
   p.id,
 )}${select('character', characters, p.characterId || '')}</div>
 当前位置　${here() ? num(here()) : '待登记'}${locationForm()}</section>
 <details><summary>状态与任务</summary>
 ${Object.entries(p.trackers)
   .map(
     ([k, v], i) =>
       `<div class="row">${['T 时间', 'M 士气', 'H 生命'][i]}${btn('stat:' + k + ':-1', '−')}${v}${btn('stat:' + k + ':1', '＋')}</div>`,
   )
   .join('')}
 ${form('goals', field('mission', '任务卡号', s.missionId) + field('destiny', '命运卡号', s.destinyIds.join(' ')), '保存')}</details>
 <details><summary>卡牌与强化</summary>${form('cards', select('zone', zones) + idField('id', '卡号'), '加入')}
 ${zones.map(([z, name]) => p.cards[z].map((id) => `<div class="row">${name} · ${num(id)}${btn('boost:' + id + ':-1', '−')}${p.cardBoosts[id] || 0}${btn('boost:' + id + ':1', '＋')}${btn('remove:' + z + ':' + id, '移除')}</div>`).join('')).join('')}</details>
 <details><summary>结局与复盘</summary>${
   s.ending
     ? esc(ENDING_TYPES.find((t) => t.id === s.ending.endingType)?.label) + ' · ' + esc(s.ending.summary)
     : form(
         'finish',
         select(
           'ending',
           ENDING_TYPES.map((t) => [t.id, t.label]),
         ) + field('summary', '复盘备注'),
         '归档',
       )
 }</details>
 <div class="row">${btn('export', '导出 JSON')}${btn('import', '导入 JSON')}<input hidden type="file" accept=".json" id="file"></div>`;
}
function newGame() {
  modal(
    '<h2>新建对局</h2>' +
      form(
        'newGame',
        field('title', '对局名称') +
          select(
            'count',
            Array.from({ length: 6 }, (_, i) => [i + 1, i ? i + 1 + ' 人' : 'Solo']),
          ) +
          select(
            'difficulty',
            [3, 4, 5, 6].map((i) => [i, '初始数值 ' + i]),
            4,
          ) +
          '<div id="roster"></div>',
        '开始探索',
      ),
  );
  roster(1);
}
function roster(n) {
  $('#roster').innerHTML = Array.from(
    { length: n },
    (_, i) =>
      '<div class="row">' +
      field('player' + i, '玩家 ' + (i + 1), +n === 1 ? 'Solo' : '') +
      select('c' + i, characters) +
      '</div>',
  ).join('');
}
function switchSession() {
  results.hidden = true;
  $('#search').value = '';
  dialog.close();
  dialog.replaceChildren();
  reset();
  selected = target = null;
  mode = 'session';
  refresh(true);
}
document.onchange = async (e) => {
  const { name, value, files } = e.target;
  if (name === 'book') book = value;
  if (name === 'count') roster(+value);
  if (name === 'session') {
    store.setActiveSession(value);
    switchSession();
  }
  if (name === 'player') {
    store.setActivePlayer(value);
    switchSession();
  }
  if (name === 'character') {
    player().characterId = +value || null;
    store._save();
  }
  if (e.target.id === 'file' && files[0] && confirm('用备份替换本机对局和星图？')) {
    const prev = store.exportJson();
    try {
      store.importJson(await files[0].text());
      if (
        !session() ||
        !store.state.sessions.every(
          (s) => s.players?.length && s.timeline && s.visitedLocations.every((i) => i >= 8 && db.getLocation(i)),
        )
      )
        throw Error();
      switchSession();
    } catch {
      store.importJson(prev);
      switchSession();
      toast('备份无效，已保留原存档');
    }
  }
};
document.onsubmit = (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const id = +f.id;
  switch (e.target.getAttribute('id')) {
    case 'query':
      return manual(f.book, id);
    case 'locate':
      if (openingId(id) !== null) return chooseOpening(id);
      if (confirm('确认已实际抵达该地点并记入星图？')) move(id, { reason: 'manual_set' });
      return;
    case 'memo':
      store.addManualNote(f.text);
      break;
    case 'annotation':
      store.setNodeAnnotation(selected, { tags: f.tags.split(/[\s，,#]+/), note: f.note });
      dialog.close();
      break;
    case 'goals':
      store.updateSessionGoals({ missionId: f.mission, destinyIds: f.destiny.split(/[\s,，]+/) });
      toast('已保存');
      return;
    case 'cards':
      if (store.addCardToZone(f.zone, id).gridOverflow) toast('已超过 8 张网格卡牌');
      return renderDetails();
    case 'finish':
      store.finishSession({ endingType: f.ending, summary: f.summary });
      break;
    case 'newGame':
      store.createSession({
        name: f.title,
        difficultyValue: f.difficulty,
        players: Array.from({ length: +f.count }, (_, i) => ({ name: f['player' + i], characterId: f['c' + i] })),
      });
      dialog.close();
      tab = 'book';
      return switchSession();
  }
  refresh();
};
function renderDetails() {
  const scroll = article.scrollTop,
    opens = [...article.querySelectorAll('details')].map((el) => el.open);
  render();
  article.querySelectorAll('details').forEach((el, i) => (el.open = opens[i]));
  article.scrollTop = scroll;
}
document.onclick = (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled || (b.type === 'submit' && b.form && !b.dataset.do)) return;
  const d = b.dataset;
  if (d.mode) {
    mode = d.mode;
    selected = target = null;
    reset();
    return refresh();
  }
  if (d.theme) {
    theme = d.theme;
    localStorage.setItem('atlas-theme', theme);
    return refresh();
  }
  if (d.tab) {
    tab = d.tab;
    return render();
  }
  const [op, v, w] = d.do?.split(':') || [];
  const id = +v,
    s = reader.state;
  switch (op) {
    case 'start':
      return chooseOpening(0);
    case 'opening':
    case 'pod':
      return chooseOpening(id);
    case 'face': {
      const scroll = article.scrollTop;
      opening.choose(id, +w);
      render();
      article.scrollTop = scroll;
      article.querySelector('[data-do="face:' + id + ':' + w + '"]')?.focus({ preventScroll: true });
      if (opening.result) article.querySelector('.next')?.scrollIntoView({ block: 'nearest' });
      break;
    }
    case 'touchdown': {
      const ev = opening.land(store, db);
      if (!ev) return;
      mode = 'session';
      return finishMove(ev);
    }
    case 'home':
      pick();
      atlas.fly(atlas.ids.get(here()) || graph.nodes.find(explored), 1);
      break;
    case 'plus':
      atlas.scale(atlas.zoom * 1.3);
      break;
    case 'minus':
      atlas.scale(atlas.zoom / 1.3);
      break;
    case 'overview':
      atlas.scale(atlas.zoom < 0.45 ? 1 : 0.4);
      break;
    case 'filter':
      $('#search').value = v;
      search();
      break;
    case 'focus':
      if (known(id)) {
        dialog.close();
        results.hidden = true;
        $('#search').value = '';
        pick(atlas.ids.get(id));
        atlas.fly(atlas.ids.get(id), 1.2);
      }
      break;
    case 'layers':
      modal(
        '<h3>已探索图层</h3>' +
          graph.nodes
            .filter((n) => explored(n) && n.z)
            .map((n) => btn('focus:' + n.id, 'Z ' + n.z + ' · ' + n.number))
            .join(''),
      );
      break;
    case 'plan':
      if (!here()) return toast('请先登记当前位置');
      target = selected;
      route();
      atlas.draw();
      break;
    case 'metric':
      metric = metric === 'steps' ? 'cost' : 'steps';
      route();
      atlas.draw();
      break;
    case 'unroute':
      target = null;
      route();
      atlas.draw();
      break;
    case 'read':
      printed(selected);
      break;
    case 'printed':
      dialog.close();
      action(safe(id)?.actions[+w], id);
      break;
    case 'readhere':
      pick();
      locationCard.open(here());
      atlas.fly(atlas.ids.get(here()));
      break;
    case 'note': {
      const { tags, note } = store.getNodeAnnotation(selected);
      modal(
        '<h3>跨局便签 · ' +
          num(selected) +
          '</h3>' +
          form(
            'annotation',
            field('note', '便签', note) + field('tags', '#标签，空格分隔', tags.join(' ')),
            '保存',
          ),
      );
      break;
    }
    case 'image':
      if (known(id)) {
        pick();
        locationCard.open(id);
      }
      break;
    case 'close':
      dialog.close();
      break;
    case 'pdf':
      if (confirm('将打开原版 PDF，可能含未探索内容。确认查阅？'))
        window.open(
          '/tts_pack/' + db.getPdfs().find((p) => p.code === v).pdf + '#page=' + Number(w),
          '_blank',
          'noopener',
        );
      break;
    case 'skill':
      if (!here()) {
        book = skills[id];
        reset();
        render();
        $('#query input').focus();
        break;
      }
      printed(here(), skills[id]);
      break;
    case 'departAll':
      depart();
      break;
    case 'exit':
      return chooseExit(v);
    case 'confirmDirect': {
      const ev = departure.confirm();
      if (!ev) {
        render();
        return toast('当前位置或对局已变化，请重新选择');
      }
      return finishMove(ev);
    }
    case 'choose':
      reader.selectBranch(s.candidates[id].uid);
      commit();
      break;
    case 'reveal':
      reader.revealResult();
      commit();
      break;
    case 'back':
      reader.backToL1();
      render();
      break;
    case 'cancel':
      reset();
      render();
      break;
    case 'ref':
      manual(v, +w, true);
      break;
    case 'land': {
      const entry = s.revealedEntry;
      if (!entry || !destinations(entry).includes(id)) break;
      if (history || (s.contextLocId && s.contextLocId !== here())) return toast('请从当前地点重新查阅后前往');
      move(id, {
        reason: entry.book === 'depart' && entry.entry === here() ? 'depart_star' : 'story_jump',
        dir: entry.direction,
        cost: entry.cost,
        uid: entry.uid,
      });
      break;
    }
    case 'undoDirect':
    case 'undo': {
      const eventId = op === 'undoDirect' ? recentDirect()?.id : tab === 'book' ? s.committedEventId : null;
      if (tab === 'book' && !eventId) break;
      if (!store.undoEvent(eventId)) return toast('仅能按时间倒序撤销');
      reset();
      selected = target = null;
      refresh(true);
      break;
    }
    case 'history': {
      const ev = [...session().timeline].reverse()[id];
      if (!db.getEntry(ev.uid) || !confirm('重新打开已揭示的正文？')) break;
      reset();
      reader.open({ eventUid: ev.uid });
      reader.selectBranch(ev.uid);
      reader.revealResult();
      history = true;
      tab = 'book';
      render();
      break;
    }
    case 'new':
      newGame();
      break;
    case 'timer':
      store.toggleTimer();
      render();
      break;
    case 'stat':
      store.updateTracker(v, +w);
      renderDetails();
      break;
    case 'boost':
      store.updateCardBoost(id, +w);
      renderDetails();
      break;
    case 'remove':
      store.removeCardFromZone(v, +w);
      renderDetails();
      break;
    case 'export': {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([store.exportJson()], { type: 'application/json' }));
      link.download = 'vantage.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      break;
    }
    case 'import':
      $('#file').click();
      break;
  }
};
refresh(true);
