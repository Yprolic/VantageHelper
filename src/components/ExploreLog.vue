<script setup>
import { ref, computed } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { BOOK_LABELS, formatLocNumber } from '@/core/dataStore.js';

const store = useGameStore();
const memoInput = ref('');
const filterType = ref('key'); // 'key' | 'all' | 'move' | 'story' | 'card' | 'note'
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
      // #17 Filter out low-value tracker/boost micro-ticks by default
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
    if (ev.reason === 'opening_landing') return `开局着陆 → 地点 ${formatLocNumber(ev.toLocId)}`;
    const from = ev.fromLocId != null ? `${formatLocNumber(ev.fromLocId)} → ` : '';
    const dir = ev.dir ? ` (${ev.dir})` : '';
    return `移动 ${from}${formatLocNumber(ev.toLocId)}${dir}`;
  }
  if (ev.type === 'story') {
    const bLabel = BOOK_LABELS[ev.book] || ev.book || '故事书';
    const entry = store.db?.getEntry(ev.uid);
    const title = ev.heading || entry?.heading || '';
    return `${bLabel} ${formatLocNumber(ev.entry)}${title ? ' · ' + title : ''}`;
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

function submitMemo() {
  if (!memoInput.value.trim()) return;
  store.addMemo(memoInput.value.trim());
  memoInput.value = '';
}
</script>

<template>
  <div class="log-panel">
    <div class="row" style="justify-content: space-between; margin-bottom: 10px">
      <h3 class="panel-title" style="margin: 0">探索日志</h3>
      <button type="button" class="ghost mini" @click="store.undoLastEvent()">↶ 撤销上一步</button>
    </div>

    <form class="row" style="margin-bottom: 10px" @submit.prevent="submitMemo">
      <input v-model="memoInput" style="flex: 1" placeholder="记下线索、密码或待办…" required />
      <button type="submit" class="primary">记下</button>
    </form>

    <div class="filter-bar">
      <button
        v-for="f in FILTERS"
        :key="f.id"
        type="button"
        class="filter-pill"
        :class="{ on: filterType === f.id }"
        @click="
          filterType = f.id;
          visibleLimit = 40;
        "
      >
        {{ f.label }}
      </button>
    </div>

    <div v-if="visibleEvents.length === 0" class="empty-note">当前筛选下暂无记录</div>

    <div v-else class="log-list">
      <div v-for="ev in visibleEvents" :key="ev.id" class="log-item" :class="'type-' + ev.type">
        <div class="log-meta">
          <span class="log-time">{{ formatTime(ev.ts) }}</span>
          <span class="log-player">{{ ev.playerName }}</span>
          <div class="log-actions">
            <button
              v-if="ev.type === 'move' && ev.toLocId != null"
              type="button"
              class="tiny-link"
              @click="store.requestFly(ev.toLocId, 1.15)"
            >
              定位
            </button>
            <button
              v-if="ev.type === 'move' && ev.toLocId != null && store.canInspectLocationCard(ev.toLocId)"
              type="button"
              class="tiny-link"
              @pointerdown.stop
              @click="store.inspectLocationCard(ev.toLocId)"
            >
              看牌
            </button>
            <button
              v-if="ev.type === 'story' && ev.uid"
              type="button"
              class="tiny-link"
              @click="store.reopenHistoryEntry(ev)"
            >
              重读
            </button>
          </div>
        </div>
        <div class="log-text">{{ describeEvent(ev) }}</div>
      </div>

      <button v-if="hasMore" type="button" class="ghost full-btn" @click="visibleLimit += 50">
        加载更多（剩余 {{ filteredEvents.length - visibleLimit }} 条）
      </button>
    </div>
  </div>
</template>

<style scoped>
.panel-title {
  font-size: 16px;
  color: var(--ink);
}
.mini {
  padding: 4px 9px;
  font-size: 12.5px;
}
.filter-bar {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.filter-pill {
  padding: 4px 9px;
  font-size: 12px;
  border-radius: 999px;
  background: var(--card);
}
.filter-pill.on {
  background: var(--ink);
  color: var(--page);
  border-color: var(--ink);
  font-weight: 700;
}
.empty-note {
  text-align: center;
  padding: 24px 8px;
  color: var(--muted);
  font-size: 13px;
}
.log-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.log-item {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--card);
  border-left: 3px solid var(--border);
}
.log-item.type-move { border-left-color: var(--sk-move); }
.log-item.type-story { border-left-color: var(--sk-look); }
.log-item.type-card { border-left-color: var(--sk-take); }
.log-item.type-note { border-left-color: var(--sk-help); }

.log-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted);
  margin-bottom: 3px;
}
.log-actions {
  margin-left: auto;
  display: flex;
  gap: 6px;
}
.tiny-link {
  padding: 1px 7px;
  font-size: 11.5px;
  border-radius: 6px;
}
.log-text {
  font-size: 13.5px;
  line-height: 1.45;
  word-break: break-word;
}
.full-btn {
  width: 100%;
  margin-top: 4px;
}
</style>
