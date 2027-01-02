<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { ENDING_TYPES, DIFFICULTY_PRESETS } from '@/core/sessionStore.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { formatBytes } from '@/core/mediaAssets.js';
import MobileIcon from './MobileIcon.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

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
  mobile.newSessionModalOpen.value = false;
  newTitle.value = '';
  mobile.openOnboarding({ startStep: 1, returnTo: 'home' });
}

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

function lookupCardInBook(cardId) {
  store.manualLookup('card', cardId, true);
  mobile.switchPlayTab('book');
}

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
  { key: 'time', label: '时间 (T)', icon: 'clock', cls: 'tm-time' },
  { key: 'morale', label: '士气 (M)', icon: 'sparkle', cls: 'tm-morale' },
  { key: 'health', label: '生命 (H)', icon: 'heart', cls: 'tm-health' },
];
</script>

<template>
  <div v-if="session && player" class="mobile-session-tab">
    <!-- Borderless Top Safe-Area Header -->
    <header class="sess-topbar">
      <strong class="sess-title">对局与设置</strong>
      <button
        type="button"
        class="primary new-sess-btn"
        data-testid="mobile-new-session-btn"
        @click="mobile.newSessionModalOpen.value = true"
      >
        <MobileIcon name="plus" :size="14" />
        <span>新建对局</span>
      </button>
    </header>

    <div class="sess-scroll">
      <!-- Session Switcher & Timer -->
      <section class="m-card">
        <div class="m-row">
          <select
            class="touch-select"
            :value="session.id"
            @change="store.switchSession($event.target.value)"
          >
            <option v-for="s in store.sessions" :key="s.id" :value="s.id">
              {{ s.ending ? '【已归档】' : '' }}{{ s.name }}
            </option>
          </select>
        </div>

        <div class="clock-row">
          <strong class="clock">{{ elapsedText }}</strong>
          <button v-if="!session.ending" type="button" class="touch-pill" @click="store.toggleTimer()">
            <MobileIcon :name="session.timerRunning ? 'pause' : 'play'" :size="13" />
            <span>{{ session.timerRunning ? '暂停计时' : '继续计时' }}</span>
          </button>
          <span v-else class="archived-pill">已归档</span>
        </div>

        <div class="m-row">
          <select
            v-if="session.players.length > 1"
            class="touch-select"
            style="flex: 0.8"
            :value="player.id"
            @change="store.switchPlayer($event.target.value)"
          >
            <option v-for="p in session.players" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <select
            class="touch-select"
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

      <!-- Trackers (T / M / H >= 44px touch targets) -->
      <section class="m-card">
        <h4>状态指示物</h4>
        <div class="tracker-list">
          <div v-for="t in TRACKER_META" :key="t.key" class="tracker-row">
            <span class="tracker-label" :class="t.cls">
              <MobileIcon :name="t.icon" :size="15" />
              <span>{{ t.label }}</span>
            </span>
            <div class="stepper">
              <button
                type="button"
                class="step-btn"
                :aria-label="`减少${t.label}`"
                :data-testid="`mobile-tracker-${t.key}-dec`"
                @click="store.updateTracker(t.key, -1)"
              >
                <MobileIcon name="minus" :size="16" />
              </button>
              <strong class="step-val" :data-testid="`mobile-tracker-${t.key}-val`">
                {{ player.trackers[t.key] }}
              </strong>
              <button
                type="button"
                class="step-btn"
                :aria-label="`增加${t.label}`"
                :data-testid="`mobile-tracker-${t.key}-inc`"
                @click="store.updateTracker(t.key, 1)"
              >
                <MobileIcon name="plus" :size="16" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Mission & Destiny -->
      <section class="m-card">
        <h4>使命与命运（点击直查）</h4>
        <div v-if="session.missionId" class="chip-row">
          <button
            type="button"
            class="goal-chip"
            @click="lookupCardInBook(session.missionId)"
          >
            <MobileIcon name="star" :size="14" />
            <span>使命 {{ session.missionId }}</span>
          </button>
          <button type="button" class="ghost tiny-clear" @click="store.setMission('')">清除</button>
        </div>
        <form class="m-row" @submit.prevent="saveMission">
          <input
            v-model="missionInput"
            class="touch-input"
            :placeholder="session.missionId ? '替换使命卡号…' : '输入使命卡号（如 1590）'"
            inputmode="numeric"
            maxlength="4"
          />
          <button type="submit" class="touch-btn">{{ session.missionId ? '替换' : '设定' }}</button>
        </form>

        <div v-if="session.destinyIds?.length" class="chip-row" style="margin-top: 6px">
          <span v-for="did in session.destinyIds" :key="did" class="destiny-pill">
            <button type="button" class="link-btn" @click="lookupCardInBook(did)">
              <MobileIcon name="sparkle" :size="13" />
              <span>命运 {{ did }}</span>
            </button>
            <button type="button" class="x-btn" aria-label="移除命运" @click="store.removeDestiny(did)">
              <MobileIcon name="close" :size="13" />
            </button>
          </span>
        </div>
        <form class="m-row" style="margin-top: 4px" @submit.prevent="addDestinyCard">
          <input
            v-model="destinyInput"
            class="touch-input"
            placeholder="添加命运卡号…"
            inputmode="numeric"
            maxlength="4"
          />
          <button type="submit" class="touch-btn">
            <MobileIcon name="plus" :size="14" />
            <span>命运</span>
          </button>
        </form>
      </section>

      <!-- Theme Switcher Card (Warm / Light / Dark) -->
      <section class="m-card">
        <div class="card-head-row">
          <h4 style="margin: 0">三主题外观</h4>
          <span v-if="mediaPack.canManage" class="pack-badge" :class="{ ok: mediaPack.available }">
            {{
              mediaPack.isChecking
                ? '检测中'
                : mediaPack.available
                  ? '资源包已就绪'
                  : '轻量模式'
            }}
          </span>
        </div>
        <div class="theme-seg-3" role="group" aria-label="选择主题">
          <button
            type="button"
            :class="{ on: store.theme === 'warm' }"
            data-testid="mobile-theme-warm"
            @click="store.setTheme('warm')"
          >
            暖色
          </button>
          <button
            type="button"
            :class="{ on: store.theme === 'light' }"
            data-testid="mobile-theme-light"
            @click="store.setTheme('light')"
          >
            亮色
          </button>
          <button
            type="button"
            :class="{ on: store.theme === 'dark' }"
            data-testid="mobile-theme-dark"
            @click="store.setTheme('dark')"
          >
            暗夜
          </button>
        </div>
      </section>

      <!-- Owned Cards & Boosts -->
      <section class="m-card">
        <h4>持有卡牌与强化</h4>
        <form class="m-row" @submit.prevent="submitAddCard">
          <select v-model="cardZone" class="touch-select" style="flex: 0.7">
            <option v-for="z in ZONES" :key="z.id" :value="z.id">{{ z.label }}</option>
          </select>
          <input
            v-model="cardIdInput"
            class="touch-input"
            placeholder="卡号"
            inputmode="numeric"
            maxlength="4"
            required
          />
          <button type="submit" class="touch-btn">加入</button>
        </form>

        <div class="owned-list">
          <template v-for="z in ZONES" :key="z.id">
            <div v-for="cid in player.cards[z.id] || []" :key="z.id + ':' + cid" class="owned-row">
              <button type="button" class="link-btn" @click="lookupCardInBook(cid)">
                {{ z.label }} · <strong>#{{ formatLocNumber(cid) }}</strong>
              </button>
              <div class="stepper">
                <button type="button" class="step-btn sm" @click="store.updateBoost(cid, -1)">
                  <MobileIcon name="minus" :size="14" />
                </button>
                <strong class="step-val">{{ player.cardBoosts[cid] || 0 }}</strong>
                <button type="button" class="step-btn sm" @click="store.updateBoost(cid, 1)">
                  <MobileIcon name="plus" :size="14" />
                </button>
                <button type="button" class="ghost danger tiny-del" @click="store.removeCard(z.id, cid)">删</button>
              </div>
            </div>
          </template>
        </div>
      </section>

      <!-- Offline Media Pack Card -->
      <section v-if="mediaPack.canManage" class="m-card">
        <div class="card-head-row">
          <h4 style="margin: 0">离线资源包（卡图 / PDF）</h4>
          <span class="pack-badge" :class="{ ok: mediaPack.available }">
            {{
              mediaPack.status.ready
                ? `v${mediaPack.status.packVersion || '1'}`
                : mediaPack.status.bundledAvailable
                  ? '已内置'
                  : '未导入'
            }}
          </span>
        </div>
        <p class="muted-note">
          <template v-if="mediaPack.status.ready">
            已加载 {{ mediaPack.status.cards }} 张卡图、{{ mediaPack.status.pdfs }} 本 PDF（{{ formatBytes(mediaPack.status.totalBytes) }}）。
          </template>
          <template v-else>
            导入一次离线资源包即可查看全部高清地点卡与原书 PDF。
          </template>
        </p>
        <button
          type="button"
          class="touch-btn full"
          :class="{ primary: !mediaPack.available }"
          @click="mediaPack.openModal()"
        >
          {{ mediaPack.status.ready ? '管理 / 校验离线资源包' : '导入离线资源包 (.zip)' }}
        </button>
      </section>

      <!-- End Journey & Archive -->
      <section class="m-card">
        <h4>结束本局并归档</h4>
        <div v-if="session.ending" class="archived-box">
          <div class="card-head-row">
            <strong>{{ endingLabel }}</strong>
            <span v-if="session.ending.endingCode" class="code-tag">结局 {{ session.ending.endingCode }}</span>
          </div>
          <p v-if="session.ending.summary" class="summary-text">{{ session.ending.summary }}</p>
          <small class="muted-note">归档于 {{ new Date(session.ending.finishedAt).toLocaleString() }}</small>
        </div>
        <form v-else class="ending-form" @submit.prevent="submitFinishSession">
          <select v-model="endingType" class="touch-select">
            <option v-for="t in ENDING_TYPES" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
          <input v-model="endingCode" class="touch-input" placeholder="结局编号 / 使命或命运号（选填）" />
          <textarea v-model="endingSummary" class="touch-area" rows="2" placeholder="本局复盘备注或未解线索…" />
          <button type="submit" class="primary touch-btn full">结束本局并归档</button>
        </form>
      </section>

      <!-- Backup & Opening Reference -->
      <div class="m-row">
        <button type="button" class="touch-btn" style="flex: 1" @click="store.exportBackup()">导出 JSON 存档</button>
        <button type="button" class="touch-btn" style="flex: 1" @click="store.importBackup()">导入 JSON 存档</button>
      </div>

      <button
        v-if="store.currentLocId != null || session.ending"
        type="button"
        class="ghost touch-btn full"
        @click="mobile.openOnboarding({ startStep: 1, returnTo: 'play' })"
      >
        回看开局参考（只读）
      </button>
    </div>

    <!-- New Session Modal -->
    <div
      v-if="mobile.newSessionModalOpen.value"
      class="modal-backdrop"
      @click.self="mobile.newSessionModalOpen.value = false"
    >
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="新建对局">
        <div class="card-head-row" style="margin-bottom: 10px">
          <strong style="font-size: 16px; color: var(--ink)">新建对局</strong>
          <button type="button" class="ghost close-x" @click="mobile.newSessionModalOpen.value = false">
            <MobileIcon name="close" :size="16" />
          </button>
        </div>
        <form class="ending-form" @submit.prevent="submitNewSession">
          <input v-model="newTitle" class="touch-input" placeholder="对局名称（留空自动命名）" />
          <div class="m-row">
            <select
              class="touch-select"
              :value="newPlayerCount"
              @change="syncNewPlayers($event.target.value)"
            >
              <option v-for="n in 6" :key="n" :value="n">{{ n === 1 ? 'Solo（1 人）' : `${n} 人合作` }}</option>
            </select>
            <select v-model="newDifficulty" class="touch-select">
              <option v-for="d in DIFFICULTY_PRESETS" :key="d.id" :value="d.value">{{ d.label }}</option>
            </select>
          </div>
          <div v-for="(pl, idx) in newPlayers" :key="idx" class="m-row">
            <input v-model="pl.name" class="touch-input" :placeholder="`玩家 ${idx + 1}`" />
            <select v-model="pl.characterId" class="touch-select">
              <option value="">暂不选角色</option>
              <option v-for="ch in store.characters" :key="ch.id" :value="ch.id">
                {{ ch.number }} · {{ ch.name }}
              </option>
            </select>
          </div>
          <button type="submit" class="primary touch-btn full">
            <span>创建并进入开局指引</span>
            <MobileIcon name="arrow-right" :size="15" />
          </button>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mobile-session-tab {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  overflow: hidden;
}

.sess-topbar {
  flex: 0 0 auto;
  padding: max(10px, env(safe-area-inset-top)) 14px 6px;
  background: var(--bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sess-title {
  font-size: 17px;
  font-weight: 850;
  color: var(--ink);
}

.new-sess-btn {
  min-height: 36px;
  padding: 5px 13px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 800;
}

.sess-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 14px 28px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  -webkit-overflow-scrolling: touch;
}

.m-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  box-shadow: 0 2px 8px rgba(77, 60, 40, 0.05);
}

.m-card h4 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 800;
  color: var(--ink);
}

.card-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.m-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.clock-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.clock {
  font-size: 18px;
  font-weight: 900;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.touch-pill {
  min-height: 38px;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  background: var(--page);
  color: var(--ink);
}

.archived-pill {
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
  font-size: 12px;
  color: var(--muted);
  font-weight: 700;
}

.touch-select,
.touch-input {
  flex: 1;
  min-height: 44px;
  border-radius: 11px;
  padding: 0 11px;
  font-size: 13.5px;
  background: var(--page);
}

.touch-area {
  width: 100%;
  border-radius: 11px;
  padding: 9px 11px;
  font-size: 13.5px;
  background: var(--page);
}

.touch-btn {
  min-height: 44px;
  padding: 0 14px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 750;
  background: var(--card);
  color: var(--ink);
}

.touch-btn.primary {
  background: var(--ink);
  color: var(--page);
}

.touch-btn.full {
  width: 100%;
}

/* Trackers */
.tracker-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.tracker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.tracker-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 800;
}

.tm-time { color: #2b63b8; }
.tm-morale { color: #9a6e1c; }
.tm-health { color: #c94a2a; }
:root[data-theme='dark'] .tm-time { color: #67e8f9; }
:root[data-theme='dark'] .tm-morale { color: #dfb753; }
:root[data-theme='dark'] .tm-health { color: #fda4af; }

.stepper {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.step-btn {
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 12px;
  background: var(--page);
  color: var(--ink);
  border-color: var(--border);
}

.step-btn.sm {
  width: 36px;
  height: 36px;
}

.step-val {
  min-width: 26px;
  text-align: center;
  font-size: 16px;
  font-weight: 900;
}

/* Goals */
.chip-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.goal-chip {
  min-height: 38px;
  padding: 5px 13px;
  border-radius: 999px;
  background: var(--page);
  border-color: rgba(197, 155, 56, 0.55);
  color: var(--ink);
  font-weight: 800;
  font-size: 13px;
}

.tiny-clear {
  min-height: 36px;
  padding: 4px 10px;
  font-size: 12px;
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
  box-shadow: none;
  min-height: 36px;
  padding: 4px 10px;
  font-size: 13px;
  font-weight: 700;
}

.x-btn {
  border: none;
  background: transparent;
  box-shadow: none;
  min-height: 36px;
  padding: 4px 10px 4px 2px;
  color: var(--muted);
}

/* Theme 3-segment switcher */
.theme-seg-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 4px;
  border-radius: 13px;
  background: var(--bg);
  border: 1px solid var(--border);
}

.theme-seg-3 button {
  min-height: 44px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 13.5px;
  font-weight: 800;
  box-shadow: none;
}

.theme-seg-3 button.on {
  background: var(--ink);
  color: var(--page);
}

.owned-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.owned-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tiny-del {
  min-height: 36px;
  padding: 4px 9px;
  font-size: 12px;
}

.ending-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archived-box {
  padding: 11px;
  border-radius: 12px;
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
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.pack-badge {
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--shade);
  color: var(--muted);
}

.pack-badge.ok {
  color: #238a57;
  background: rgba(35, 138, 87, 0.14);
}

:root[data-theme='dark'] .pack-badge.ok {
  color: #38ac72;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: flex-end;
  padding: max(16px, env(safe-area-inset-top)) 0 0;
}

.modal-card {
  width: 100%;
  max-height: 86dvh;
  overflow-y: auto;
  background: var(--card);
  border-top: 1px solid var(--border);
  border-top-left-radius: 22px;
  border-top-right-radius: 22px;
  padding: 16px 16px max(18px, env(safe-area-inset-bottom));
  box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.28);
}

.close-x {
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 999px;
}
</style>
