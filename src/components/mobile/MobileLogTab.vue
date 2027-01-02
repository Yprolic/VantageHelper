<script setup>
import { ref, computed } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { BOOK_LABELS, formatLocNumber } from '@/core/dataStore.js';
import MobileIcon from './MobileIcon.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const memoInput = ref('');
const filterType = ref('key');
const visibleLimit = ref(40);

const FILTERS = [
  { id: 'key', label: '精选关键' },
  { id: 'move', label: '路径' },
  { id: 'story', label: '查书' },
  { id: 'card', label: '卡牌' },
  { id: 'note', label: '手记' },
  { id: 'all', label: '全部' },
];

const filteredEvents = computed(() => {
  const timeline = store.activeSession?.timeline || [];
  const out = [];
  for (let i = timeline.length - 1; i >= 0; i--) {
    const ev = timeline[i];
    if (filterType.value === 'key') {
      if (ev.type === 'tracker' || ev.type === 'boost') continue;
    } else if (filterType.value !== 'all' && ev.type !== filterType.value) {
      continue;
    }
    out.push(ev);
  }
  return out;
});

const visibleEvents = computed(() => filteredEvents.value.slice(0, visibleLimit.value));
const hasMore = computed(() => filteredEvents.value.length > visibleLimit.value);

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function describeEvent(ev) {
  if (ev.type === 'move') {
    if (ev.reason === 'opening_landing') return `开局着陆 · 地点 #${formatLocNumber(ev.toLocId)}`;
    const from = ev.fromLocId != null ? `#${formatLocNumber(ev.fromLocId)} → ` : '';
    const dir = ev.dir ? ` (${ev.dir})` : '';
    return `移动 ${from}#${formatLocNumber(ev.toLocId)}${dir}`;
  }
  if (ev.type === 'story') {
    const bLabel = BOOK_LABELS[ev.book] || ev.book || '故事书';
    const entry = store.db?.getEntry(ev.uid);
    const title = ev.heading || entry?.heading || '';
    return `${bLabel} #${formatLocNumber(ev.entry)}${title ? ' · ' + title : ''}`;
  }
  if (ev.type === 'card') {
    const op = ev.op === 'add' ? '获得' : '移除';
    const zoneMap = { grid: '网格', reserve: '储备', supply: '补给' };
    return `${op}卡牌 ${formatLocNumber(ev.cardId)}（${zoneMap[ev.zone] || ev.zone}）`;
  }
  if (ev.type === 'note') return ev.text;
  if (ev.type === 'tracker') {
    const statMap = { time: '时间', morale: '士气', health: '生命' };
    return `${statMap[ev.stat] || ev.stat} ${ev.prevVal} → ${ev.nextVal}`;
  }
  if (ev.type === 'boost') return `卡牌 ${formatLocNumber(ev.cardId)} 强化 ${ev.prevVal || 0} → ${ev.nextVal || 0}`;
  return '对局记录';
}

function locateOnAtlas(locId) {
  mobile.setPlaySubView('map');
  mobile.switchPlayTab('book');
  store.requestFly(locId, 1.15, false);
}

function rereadStory(ev) {
  store.reopenHistoryEntry(ev);
  mobile.switchPlayTab('book');
}

function submitMemo() {
  if (!memoInput.value.trim()) return;
  store.addMemo(memoInput.value.trim());
  memoInput.value = '';
}
</script>

<template>
  <div class="mobile-log-tab">
    <!-- Borderless Top Safe-Area Header -->
    <header class="log-topbar">
      <strong class="log-title">探索日志</strong>
      <button type="button" class="undo-btn" data-testid="mobile-log-undo" @click="store.undoLastEvent()">
        <MobileIcon name="undo" :size="14" />
        <span>撤销上一步</span>
      </button>
    </header>

    <!-- Upper Scrollable Timeline -->
    <section class="log-scroll">
      <div v-if="visibleEvents.length === 0" class="empty-note">当前筛选下暂无记录</div>

      <div v-else class="log-list">
        <article
          v-for="ev in visibleEvents"
          :key="ev.id"
          class="log-item"
          :class="'type-' + ev.type"
        >
          <div class="log-meta">
            <span>{{ formatTime(ev.ts) }}</span>
            <span>{{ ev.playerName }}</span>
          </div>
          <div class="log-text">{{ describeEvent(ev) }}</div>
          <div
            v-if="(ev.type === 'move' && ev.toLocId != null) || (ev.type === 'story' && ev.uid)"
            class="log-ops"
          >
            <button
              v-if="ev.type === 'move' && ev.toLocId != null"
              type="button"
              class="op-pill"
              @click="locateOnAtlas(ev.toLocId)"
            >
              <MobileIcon name="map-pin" :size="13" />
              <span>定位星图</span>
            </button>
            <button
              v-if="ev.type === 'move' && ev.toLocId != null && store.canInspectLocationCard(ev.toLocId)"
              type="button"
              class="op-pill"
              @click="store.inspectLocationCard(ev.toLocId)"
            >
              <MobileIcon name="card" :size="13" />
              <span>看牌</span>
            </button>
            <button
              v-if="ev.type === 'story' && ev.uid"
              type="button"
              class="op-pill"
              data-testid="mobile-log-reread"
              @click="rereadStory(ev)"
            >
              <MobileIcon name="book-open" :size="13" />
              <span>重读</span>
            </button>
          </div>
        </article>

        <button v-if="hasMore" type="button" class="ghost more-btn" @click="visibleLimit += 50">
          加载更多（剩余 {{ filteredEvents.length - visibleLimit }} 条）
        </button>
      </div>
    </section>

    <!-- Lower Anchored Filter Pills + Memo Composer (generous clearance above center fab) -->
    <section class="log-composer">
      <div class="filter-strip" role="tablist" aria-label="日志筛选">
        <button
          v-for="f in FILTERS"
          :key="f.id"
          type="button"
          class="fp"
          :class="{ on: filterType === f.id }"
          @click="
            filterType = f.id;
            visibleLimit = 40;
          "
        >
          {{ f.label }}
        </button>
      </div>

      <form class="memo-bar" @submit.prevent="submitMemo">
        <input
          v-model="memoInput"
          placeholder="记下线索、密码或待办…"
          data-testid="mobile-log-memo-input"
          required
        />
        <button type="submit" class="primary memo-send" data-testid="mobile-log-memo-submit">记下</button>
      </form>
    </section>
  </div>
</template>

<style scoped>
.mobile-log-tab {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  overflow: hidden;
}

.log-topbar {
  flex: 0 0 auto;
  padding: max(10px, env(safe-area-inset-top)) 14px 6px;
  background: var(--bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.log-title {
  font-size: 17px;
  font-weight: 850;
  color: var(--ink);
}

.undo-btn {
  min-height: 34px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 750;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--ink);
  box-shadow: 0 1px 4px rgba(77, 60, 40, 0.06);
}

.log-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 14px 14px;
  -webkit-overflow-scrolling: touch;
}

.empty-note {
  text-align: center;
  padding: 36px 12px;
  font-size: 13px;
  color: var(--muted);
}

.log-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.log-item {
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-left: 3.5px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.log-item.type-move { border-left-color: var(--sk-move); }
.log-item.type-story { border-left-color: var(--sk-look); }
.log-item.type-card { border-left-color: var(--sk-take); }
.log-item.type-note { border-left-color: var(--sk-help); }

.log-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--muted);
}

.log-text {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.45;
  word-break: break-word;
}

.log-ops {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.op-pill {
  min-height: 30px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--page);
  color: var(--ink);
  font-size: 11.5px;
  font-weight: 700;
  box-shadow: none;
}

.more-btn {
  width: 100%;
  min-height: 40px;
}

/* Lower Anchored Composer */
.log-composer {
  flex: 0 0 auto;
  background: var(--card);
  border-top: 1px solid rgba(144, 116, 77, 0.14);
  border-top-left-radius: 20px;
  border-top-right-radius: 20px;
  padding: 10px 14px 22px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: 0 -4px 14px rgba(77, 60, 40, 0.05);
}

.filter-strip {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 1px;
}

.filter-strip::-webkit-scrollbar {
  display: none;
}

.fp {
  flex: 0 0 auto;
  min-height: 30px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: var(--page);
  color: var(--muted);
}

.fp.on {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--page);
}

.memo-bar {
  display: flex;
  gap: 7px;
}

.memo-bar input {
  flex: 1;
  min-height: 42px;
  border-radius: 12px;
  padding: 0 12px;
  font-size: 13.5px;
  background: var(--page);
}

.memo-send {
  min-width: 68px;
  min-height: 42px;
  border-radius: 12px;
  font-weight: 800;
}
</style>
