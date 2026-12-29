<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { ENDING_TYPES, DIFFICULTY_PRESETS } from '@/core/sessionStore.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { formatBytes } from '@/core/mediaAssets.js';

const store = useGameStore();
const mediaPack = useMediaPackStore();

const elapsedText = ref('00:00:00');
let timerHandle = null;

function updateClock() {
  const sec = Math.floor(store.sessionStore.getElapsedSec());
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  elapsedText.value = `${h}:${m}:${s}`;
}

onMounted(() => {
  updateClock();
  timerHandle = setInterval(updateClock, 1000);
});
onBeforeUnmount(() => clearInterval(timerHandle));

const session = computed(() => store.activeSession);
const player = computed(() => store.activePlayer);

// New session modal state
const showNewModal = ref(false);
const newTitle = ref('');
const newPlayerCount = ref(1);
const newDifficulty = ref(4);
const newPlayers = ref([{ name: 'Solo 玩家', characterId: 1435 }]);

function syncNewPlayers(count) {
  const n = Number(count);
  newPlayerCount.value = n;
  const list = [];
  for (let i = 0; i < n; i++) {
    list.push(
      newPlayers.value[i] || {
        name: n === 1 ? 'Solo 玩家' : `玩家 ${i + 1}`,
        characterId: 1435 + (i % 6),
      },
    );
  }
  newPlayers.value = list;
}

function submitNewSession() {
  store.createNewSession({
    name: newTitle.value.trim(),
    difficultyValue: Number(newDifficulty.value),
    players: newPlayers.value.map((p) => ({
      name: p.name.trim() || '玩家',
      characterId: p.characterId ? Number(p.characterId) : null,
    })),
  });
  showNewModal.value = false;
  newTitle.value = '';
}

// Mission & Destiny mid-game manager (#16.3, #16.4)
const missionInput = ref('');
const destinyInput = ref('');

function saveMission() {
  if (!missionInput.value.trim()) return;
  store.setMission(missionInput.value.trim());
  missionInput.value = '';
}

function addDestinyCard() {
  if (!destinyInput.value.trim()) return;
  store.addDestiny(destinyInput.value.trim());
  destinyInput.value = '';
}

// Cards & Boosts
const cardZone = ref('grid');
const cardIdInput = ref('');
const ZONES = [
  { id: 'grid', label: '网格' },
  { id: 'reserve', label: '储备' },
  { id: 'supply', label: '补给' },
];

function submitAddCard() {
  if (!cardIdInput.value.trim()) return;
  store.addCard(cardZone.value, cardIdInput.value.trim());
  cardIdInput.value = '';
}

// End journey & archive (#16.1)
const endingType = ref('mission_victory');
const endingCode = ref('');
const endingSummary = ref('');

function submitFinishSession() {
  if (!window.confirm('确认结束本局并归档结局记录？')) return;
  store.finishCurrentSession({
    endingType: endingType.value,
    endingCode: endingCode.value,
    summary: endingSummary.value,
  });
  endingCode.value = '';
  endingSummary.value = '';
}

const endingLabel = computed(() => {
  const et = session.value?.ending?.endingType;
  return ENDING_TYPES.find((t) => t.id === et)?.label || et || '';
});

const TRACKER_META = [
  { key: 'time', label: '⏱ 时间 (T)' },
  { key: 'morale', label: '✦ 士气 (M)' },
  { key: 'health', label: '♥ 生命 (H)' },
];
</script>

<template>
  <div v-if="session && player" class="session-panel">
    <div class="row" style="justify-content: space-between; margin-bottom: 10px">
      <h3 class="panel-title" style="margin: 0">对局管理</h3>
      <button type="button" class="primary mini" @click="showNewModal = true">＋ 新建对局</button>
    </div>

    <!-- Session selector & timer -->
    <section class="card-box">
      <div class="row" style="margin-bottom: 8px">
        <select
          style="flex: 1"
          :value="session.id"
          @change="store.switchSession($event.target.value)"
        >
          <option v-for="s in store.sessions" :key="s.id" :value="s.id">
            {{ s.ending ? '【已归档】' : '' }}{{ s.name }}
          </option>
        </select>
        <strong class="clock">{{ elapsedText }}</strong>
        <button v-if="!session.ending" type="button" class="mini" @click="store.toggleTimer()">
          {{ session.timerRunning ? '暂停' : '继续' }}
        </button>
      </div>

      <!-- Player & Character (1435-1440 true names #16.2) -->
      <div class="row">
        <select
          v-if="session.players.length > 1"
          style="flex: 0.8"
          :value="player.id"
          @change="store.switchPlayer($event.target.value)"
        >
          <option v-for="p in session.players" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <select
          style="flex: 1.4"
          :value="player.characterId || ''"
          @change="store.setCharacter($event.target.value)"
        >
          <option value="">未选角色</option>
          <option v-for="ch in store.characters" :key="ch.id" :value="ch.id">
            {{ ch.number }} · {{ ch.name }}
          </option>
        </select>
      </div>
    </section>

    <!-- Trackers (#4) -->
    <section class="card-box">
      <h4>状态指示物</h4>
      <div class="tracker-list">
        <div v-for="t in TRACKER_META" :key="t.key" class="tracker-row">
          <span>{{ t.label }}</span>
          <div class="stepper">
            <button type="button" class="step-btn" @click="store.updateTracker(t.key, -1)">−</button>
            <strong class="step-val">{{ player.trackers[t.key] }}</strong>
            <button type="button" class="step-btn" @click="store.updateTracker(t.key, 1)">＋</button>
          </div>
        </div>
      </div>
    </section>

    <!-- Mission & Destiny (#16.3 unified 使命, #16.4 mid-game add/replace) -->
    <section class="card-box">
      <h4>使命与命运</h4>
      <div class="goal-block">
        <div class="goal-label">当前使命卡：</div>
        <div v-if="session.missionId" class="goal-chip-row">
          <button
            type="button"
            class="goal-chip mission-chip"
            @click="store.manualLookup('card', session.missionId, true)"
          >
            ★ 使命 {{ session.missionId }}（查书）
          </button>
          <button type="button" class="ghost tiny" @click="store.setMission('')">清除</button>
        </div>
        <form class="row" style="margin-top: 6px" @submit.prevent="saveMission">
          <input
            v-model="missionInput"
            style="flex: 1"
            :placeholder="session.missionId ? '替换为新使命卡号…' : '输入使命卡号（如 1590）'"
            inputmode="numeric"
            maxlength="4"
          />
          <button type="submit">{{ session.missionId ? '替换使命' : '设定使命' }}</button>
        </form>
      </div>

      <div class="goal-block" style="margin-top: 10px">
        <div class="goal-label">命运卡（可多张）：</div>
        <div v-if="session.destinyIds?.length" class="row" style="margin-bottom: 6px">
          <span v-for="did in session.destinyIds" :key="did" class="destiny-pill">
            <button type="button" class="link-btn" @click="store.manualLookup('card', did, true)">
              ✦ 命运 {{ did }}
            </button>
            <button type="button" class="x-btn" @click="store.removeDestiny(did)">×</button>
          </span>
        </div>
        <form class="row" @submit.prevent="addDestinyCard">
          <input
            v-model="destinyInput"
            style="flex: 1"
            placeholder="添加命运卡号…"
            inputmode="numeric"
            maxlength="4"
          />
          <button type="submit">＋ 添加命运</button>
        </form>
      </div>
    </section>

    <!-- Cards & Boosts -->
    <section class="card-box">
      <h4>卡牌与强化</h4>
      <form class="row" style="margin-bottom: 8px" @submit.prevent="submitAddCard">
        <select v-model="cardZone">
          <option v-for="z in ZONES" :key="z.id" :value="z.id">{{ z.label }}</option>
        </select>
        <input v-model="cardIdInput" style="flex: 1" placeholder="卡号" inputmode="numeric" maxlength="4" required />
        <button type="submit">加入</button>
      </form>
      <div class="card-list">
        <template v-for="z in ZONES" :key="z.id">
          <div v-for="cid in player.cards[z.id] || []" :key="z.id + ':' + cid" class="owned-card-row">
            <button type="button" class="link-btn" @click="store.manualLookup('card', cid, true)">
              {{ z.label }} · <strong>{{ formatLocNumber(cid) }}</strong>
            </button>
            <div class="stepper">
              <span class="boost-tag">强化</span>
              <button type="button" class="step-btn" @click="store.updateBoost(cid, -1)">−</button>
              <strong class="step-val">{{ player.cardBoosts[cid] || 0 }}</strong>
              <button type="button" class="step-btn" @click="store.updateBoost(cid, 1)">＋</button>
              <button type="button" class="ghost tiny danger" @click="store.removeCard(z.id, cid)">删</button>
            </div>
          </div>
        </template>
      </div>
    </section>

    <!-- End Journey & Archive (#16.1) -->
    <section class="card-box">
      <h4>结束旅程与结局归档</h4>
      <div v-if="session.ending" class="archived-box">
        <div class="row" style="justify-content: space-between">
          <strong>{{ endingLabel }}</strong>
          <span v-if="session.ending.endingCode" class="code-tag">结局 {{ session.ending.endingCode }}</span>
        </div>
        <p v-if="session.ending.summary" class="summary-text">{{ session.ending.summary }}</p>
        <small class="muted-note">
          归档于 {{ new Date(session.ending.finishedAt).toLocaleString() }}
        </small>
      </div>

      <form v-else class="ending-form" @submit.prevent="submitFinishSession">
        <select v-model="endingType">
          <option v-for="t in ENDING_TYPES" :key="t.id" :value="t.id">{{ t.label }}</option>
        </select>
        <input v-model="endingCode" placeholder="结局编号 / 达成使命或命运号（选填）" />
        <textarea v-model="endingSummary" rows="2" placeholder="本局复盘备注、精彩瞬间或未解线索…" />
        <button type="submit" class="primary">结束本局并归档</button>
      </form>
    </section>

    <!-- Offline Media Pack Manager (Native Tauri / Lightweight Client) -->
    <section v-if="mediaPack.native" class="card-box media-pack-card">
      <div class="row" style="justify-content: space-between; margin-bottom: 6px">
        <h4 style="margin: 0">离线资源包（卡图 / PDF）</h4>
        <span class="pack-badge" :class="{ ok: mediaPack.available }">
          {{
            mediaPack.status.ready
              ? `已就绪 v${mediaPack.status.packVersion || '1'}`
              : mediaPack.status.bundledAvailable
                ? '已内置'
                : '未导入'
          }}
        </span>
      </div>
      <p class="muted-note" style="margin: 0 0 8px">
        <template v-if="mediaPack.status.ready">
          已加载 {{ mediaPack.status.cards }} 张卡图、{{ mediaPack.status.pdfs }} 本原书 PDF（{{ formatBytes(mediaPack.status.totalBytes) }}），升级安装包自动复用。
        </template>
        <template v-else>
          当前为轻量客户端（故事书与地图已内置）。导入一次离线资源包即可查看高清卡图与原书 PDF。
        </template>
      </p>
      <button type="button" :class="{ primary: !mediaPack.available }" style="width: 100%" @click="mediaPack.openModal()">
        {{ mediaPack.status.ready ? '管理 / 校验离线资源包' : '导入离线资源包 (.zip)' }}
      </button>
    </section>

    <!-- Backup Export / Import -->
    <div class="row">
      <button type="button" style="flex: 1" @click="store.exportBackup()">导出 JSON 存档</button>
      <button type="button" style="flex: 1" @click="store.importBackup()">导入 JSON 存档</button>
    </div>

    <div v-if="store.currentLocId != null || session.ending" class="row" style="margin-top: 8px; justify-content: flex-end">
      <button type="button" class="ghost tiny" @click="store.openOpeningGuide(0)">回看开局参考（只读）</button>
    </div>

    <!-- New Session Modal -->
    <div v-if="showNewModal" class="modal-backdrop" @click.self="showNewModal = false">
      <div class="modal-card">
        <div class="row" style="justify-content: space-between; margin-bottom: 10px">
          <h3 style="margin: 0">新建对局</h3>
          <button type="button" class="ghost tiny" @click="showNewModal = false">×</button>
        </div>
        <form class="ending-form" @submit.prevent="submitNewSession">
          <input v-model="newTitle" placeholder="对局名称（留空自动命名）" />
          <div class="row">
            <select style="flex: 1" :value="newPlayerCount" @change="syncNewPlayers($event.target.value)">
              <option v-for="n in 6" :key="n" :value="n">{{ n === 1 ? 'Solo（1 人）' : `${n} 人合作` }}</option>
            </select>
            <select v-model="newDifficulty" style="flex: 1">
              <option v-for="d in DIFFICULTY_PRESETS" :key="d.id" :value="d.value">{{ d.label }}</option>
            </select>
          </div>
          <div v-for="(pl, idx) in newPlayers" :key="idx" class="row">
            <input v-model="pl.name" style="flex: 1" :placeholder="`玩家 ${idx + 1}`" />
            <select v-model="pl.characterId" style="flex: 1.3">
              <option value="">暂不选角色</option>
              <option v-for="ch in store.characters" :key="ch.id" :value="ch.id">
                {{ ch.number }} · {{ ch.name }}
              </option>
            </select>
          </div>
          <button type="submit" class="primary">开始探索</button>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.panel-title {
  font-size: 16px;
  color: var(--ink);
}
h4 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--ink);
}
.mini {
  padding: 5px 10px;
  font-size: 12.5px;
}
.tiny {
  padding: 2px 7px;
  font-size: 12px;
}
.clock {
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  color: var(--ink);
}
.tracker-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.tracker-row,
.owned-card-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.stepper {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.step-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  font-weight: 800;
}
.step-val {
  min-width: 22px;
  text-align: center;
}
.goal-label {
  font-size: 12.5px;
  color: var(--muted);
  margin-bottom: 4px;
}
.goal-chip-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.mission-chip {
  background: var(--shade);
  border-color: var(--ink);
  color: var(--ink);
  font-weight: 700;
  font-size: 13px;
}
.destiny-pill {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--page);
  overflow: hidden;
}
.link-btn {
  border: none;
  background: transparent;
  padding: 4px 8px;
  font-size: 13px;
  box-shadow: none;
}
.x-btn {
  border: none;
  background: transparent;
  padding: 3px 8px 3px 2px;
  color: var(--muted);
  box-shadow: none;
}
.card-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.boost-tag {
  font-size: 11.5px;
  color: var(--muted);
}
.ending-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.archived-box {
  padding: 10px;
  border-radius: 10px;
  background: var(--shade);
  border: 1px solid var(--border);
}
.code-tag {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
}
.summary-text {
  margin: 6px 0;
  font-size: 13.5px;
}
.muted-note {
  font-size: 12px;
  color: var(--muted);
}
.pack-badge {
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
  color: var(--muted);
}
.pack-badge.ok {
  color: #15803d;
  border-color: rgba(22, 163, 74, 0.4);
  background: rgba(22, 163, 74, 0.12);
}
:root[data-theme='dark'] .pack-badge.ok {
  color: #4ade80;
}
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.55);
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.modal-card {
  width: min(440px, 100%);
  max-height: 85dvh;
  overflow-y: auto;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
}
</style>
