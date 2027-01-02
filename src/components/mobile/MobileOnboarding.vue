<script setup>
import { ref, computed } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { DIFFICULTY_PRESETS } from '@/core/sessionStore.js';
import { matchRoll } from '@/core/opening.js';
import { skills, verbs, SKILL_PATHS } from '@/core/art.js';
import MobileIcon from './MobileIcon.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const step = computed(() => mobile.onboardingStep.value);
const pod = computed(() => mobile.onboardingPod.value);
const draft = computed(() => mobile.onboardingDraft.value);
const isReadOnlyRef = computed(
  () => mobile.onboardingMode.value === 'readonly' || !draft.value,
);

// Local transient dice state used ONLY in read-only reference mode (zero store/localStorage writes)
const readonlyMissionDice = ref([null, null]);
const readonlyLandingDice = ref([null, null]);

const dice = computed(() => {
  if (isReadOnlyRef.value) {
    return step.value === 4 ? readonlyLandingDice.value : readonlyMissionDice.value;
  }
  return step.value === 4 ? draft.value.landingDice : draft.value.missionDice;
});

const result = computed(() => {
  const rollStep = step.value === 4 ? pod.value : 0;
  return matchRoll(rollStep, dice.value[0], dice.value[1]);
});

const isDoubles = computed(() => Boolean(result.value && dice.value[0] === dice.value[1]));

const activeDifficulty = computed(() =>
  isReadOnlyRef.value
    ? store.activeSession?.difficultyValue || 4
    : draft.value.difficultyValue || 4,
);
const currentCharId = computed(() =>
  isReadOnlyRef.value
    ? store.activePlayer?.characterId || null
    : draft.value.players?.[0]?.characterId ?? null,
);
const draftPlayerCount = computed(() =>
  isReadOnlyRef.value
    ? store.activeSession?.players?.length || 1
    : draft.value.players?.length || 1,
);

const CHARACTER_SKILLS = {
  1435: { color: 'var(--sk-move)' },
  1436: { color: 'var(--sk-look)' },
  1437: { color: 'var(--sk-engage)' },
  1438: { color: 'var(--sk-help)' },
  1439: { color: 'var(--sk-take)' },
  1440: { color: 'var(--sk-overpower)' },
};

const STEP_META = {
  1: { title: '1/4 选角色', refCode: '000' },
  2: { title: '2/4 选难度', refCode: '000' },
  3: { title: '3/4 初始使命', refCode: '000' },
  4: { title: '4/4 逃生舱着陆', refCode: null },
};

const selectedCharacter = computed(() =>
  store.characters.find((c) => Number(c.id) === Number(currentCharId.value)) || null,
);

const missionApplied = computed(() => {
  if (!result.value) return false;
  const activeMission = isReadOnlyRef.value
    ? store.activeSession?.missionId || ''
    : draft.value.missionId || '';
  return String(activeMission) === String(result.value);
});

const showPartyEditor = ref(false);
const partyName = ref('');
const partyCount = ref(1);
const partyPlayers = ref([{ name: 'Solo 玩家', characterId: 1435 }]);

function openPartyEditor() {
  if (isReadOnlyRef.value || !draft.value) return;
  partyName.value = draft.value.name || '';
  partyCount.value = draft.value.players?.length || 1;
  partyPlayers.value = (draft.value.players || [{ name: 'Solo 玩家', characterId: 1435 }]).map((p) => ({
    name: p.name,
    characterId: p.characterId ?? 1435,
  }));
  showPartyEditor.value = !showPartyEditor.value;
}

function updatePartyCount(next) {
  const n = Math.max(1, Math.min(6, Number(next) || 1));
  partyCount.value = n;
  const arr = [];
  for (let i = 0; i < n; i++) {
    arr.push(
      partyPlayers.value[i] || {
        name: n === 1 ? 'Solo 玩家' : `玩家 ${i + 1}`,
        characterId: 1435 + (i % 6),
      },
    );
  }
  partyPlayers.value = arr;
}

function applyPartyConfig() {
  if (isReadOnlyRef.value || !draft.value) {
    showPartyEditor.value = false;
    return;
  }
  // Purely in-memory draft update (zero sessionStore / localStorage writes until landing)
  mobile.setDraftParty({
    name: partyName.value.trim(),
    players: partyPlayers.value.map((p, idx) => ({
      name: p.name.trim() || (partyPlayers.value.length === 1 ? 'Solo 玩家' : `玩家 ${idx + 1}`),
      characterId: p.characterId ? Number(p.characterId) : null,
    })),
  });
  store.toast('已暂存对局人数与角色配置');
  showPartyEditor.value = false;
}

function pickCharacter(charId) {
  if (isReadOnlyRef.value) return;
  mobile.setDraftCharacter(charId);
}

function pickDifficulty(val) {
  if (isReadOnlyRef.value) return;
  mobile.setDraftDifficulty(val);
}

function pickMissionDie(idx, faceVal) {
  if (isReadOnlyRef.value) {
    const next = [...readonlyMissionDice.value];
    next[idx] = faceVal;
    readonlyMissionDice.value = next;
    return;
  }
  mobile.chooseDraftMissionDie(idx, faceVal);
}

function pickLandingDie(idx, faceVal) {
  if (isReadOnlyRef.value) {
    const next = [...readonlyLandingDice.value];
    next[idx] = faceVal;
    readonlyLandingDice.value = next;
    return;
  }
  mobile.chooseDraftLandingDie(idx, faceVal);
}

function selectPod(podNum) {
  mobile.selectOnboardingPod(podNum);
  if (isReadOnlyRef.value) {
    readonlyLandingDice.value = [null, null];
  }
}

function applyMissionResult() {
  if (isReadOnlyRef.value || !result.value) return;
  mobile.applyDraftMission(result.value);
}

const showManualLocate = ref(false);
const manualLocInput = ref('');

function submitManualLocate() {
  if (isReadOnlyRef.value) return;
  const num = Number(manualLocInput.value.trim());
  if (!Number.isInteger(num) || num < 8) {
    store.toast('请输入有效地点编号');
    return;
  }
  const ev = mobile.commitOnboardingDraft(num, 'manual_set');
  if (ev) {
    manualLocInput.value = '';
    showManualLocate.value = false;
  }
}

function handleConfirmLanding() {
  if (isReadOnlyRef.value) {
    mobile.enterPlay({ tab: 'book', subView: 'card' });
    return;
  }
  if (!result.value) return;
  mobile.commitOnboardingDraft(result.value, 'opening_landing');
}

function handleBackTop() {
  if (mobile.onboardingReturnTo.value === 'play') {
    mobile.enterPlay({ tab: 'book', subView: 'card' });
  } else {
    mobile.goHome();
  }
}
</script>

<template>
  <div class="mobile-onboarding">
    <!-- Borderless Safe-Area Top Nav Bar -->
    <header class="ob-topbar">
      <button type="button" class="ob-back" data-testid="ob-back-btn" @click="handleBackTop">
        <MobileIcon name="back" :size="16" />
        <span>{{ mobile.onboardingReturnTo.value === 'play' ? '返回局内' : '返回主屏' }}</span>
      </button>
      <strong class="ob-title">{{ STEP_META[step].title }}</strong>
      <span class="ob-code">{{ step === 4 ? formatLocNumber(pod) : STEP_META[step].refCode }}</span>
    </header>

    <!-- 4-Segment Progress Bar -->
    <div class="step-bars" role="tablist" aria-label="开局步骤进度">
      <button
        v-for="idx in 4"
        :key="idx"
        type="button"
        class="step-seg"
        :class="{ done: idx < step, now: idx === step }"
        :aria-label="`第 ${idx} 步`"
        @click="mobile.setOnboardingStep(idx)"
      />
    </div>

    <!-- UPPER ZONE: Results & Reference Display -->
    <section class="ob-upper">
      <div v-if="isReadOnlyRef" class="readonly-banner">
        当前对局已着陆或已归档 · 开局指引处于只读参考模式
      </div>

      <!-- STEP 1 UPPER: Selected Character Card Banner -->
      <template v-if="step === 1">
        <div class="hero-banner">
          <span class="banner-k">实体角色牌号</span>
          <strong class="banner-big" data-testid="ob-char-code">
            {{ selectedCharacter ? `#${selectedCharacter.number}` : '待选择' }}
          </strong>
          <div class="banner-sub">
            <strong>{{ selectedCharacter ? selectedCharacter.name : '请从下方选择本局角色' }}</strong>
            <span>置于 3×3 网格中心并结算放置收益</span>
          </div>
        </div>

        <div v-if="!isReadOnlyRef" class="party-toggle-wrap">
          <button type="button" class="party-pill" @click="openPartyEditor">
            <span>
              {{ draftPlayerCount > 1 ? `${draftPlayerCount} 人合作` : 'Solo 单人' }}
              · 改名 / 切换人数
            </span>
            <MobileIcon :name="showPartyEditor ? 'chevron-up' : 'chevron-down'" :size="14" />
          </button>

          <form v-if="showPartyEditor" class="party-editor" @submit.prevent="applyPartyConfig">
            <div class="party-row">
              <input v-model="partyName" placeholder="对局名称（选填）" />
              <select :value="partyCount" @change="updatePartyCount($event.target.value)">
                <option v-for="n in 6" :key="n" :value="n">{{ n === 1 ? 'Solo 1人' : `${n}人合作` }}</option>
              </select>
            </div>
            <div v-for="(pl, idx) in partyPlayers" :key="idx" class="party-row">
              <input v-model="pl.name" :placeholder="`玩家 ${idx + 1}`" />
            </div>
            <button type="submit" class="primary party-save">应用设置</button>
          </form>
        </div>
      </template>

      <!-- STEP 2 UPPER: Difficulty Initial Token Pills -->
      <template v-else-if="step === 2">
        <div class="hero-banner">
          <span class="banner-k">初始状态指示物（难度设定）</span>
          <div class="token-row">
            <span class="t-pill t-time">
              <MobileIcon name="clock" :size="14" />
              <span>时间 {{ activeDifficulty }}</span>
            </span>
            <span class="t-pill t-morale">
              <MobileIcon name="sparkle" :size="14" />
              <span>士气 {{ activeDifficulty }}</span>
            </span>
            <span class="t-pill t-health">
              <MobileIcon name="heart" :size="14" />
              <span>生命 {{ activeDifficulty }}</span>
            </span>
          </div>
          <p class="banner-note">
            在玩家面板放置 T / M / H 三枚指示物至对应初值；共用挑战骰池放入 8 颗，每位玩家另加 2 颗。
          </p>
        </div>
      </template>

      <!-- STEP 3 UPPER: Dual-Die Initial Mission Result -->
      <template v-else-if="step === 3">
        <div class="hero-banner" :class="{ hit: Boolean(result) }">
          <span class="banner-k">初始使命卡编号（双骰查询）</span>
          <strong class="banner-big" data-testid="ob-mission-result">
            {{ result ? `使命 ${result}` : '等待点选双骰' }}
          </strong>
          <p v-if="isDoubles" class="doubles-pill">两颗同面 · 可保留或重掷这对技能骰后改选</p>
          <p v-else class="banner-note">
            {{ result ? '取出对应编号使命卡置于中央区' : '在下方点选两颗技能骰掷出的图标' }}
          </p>
          <button
            v-if="result && !isReadOnlyRef"
            type="button"
            class="mission-apply-btn"
            :class="{ applied: missionApplied }"
            data-testid="ob-apply-mission"
            @click="applyMissionResult()"
          >
            {{ missionApplied ? `已设为本局使命 #${result}` : `设为本局使命 #${result}` }}
          </button>
        </div>
      </template>

      <!-- STEP 4 UPPER: Escape Pod Switcher + Landing Location -->
      <template v-else>
        <div class="pod-row" role="group" aria-label="选择逃生舱">
          <button
            v-for="(v, i) in verbs"
            :key="i"
            type="button"
            class="pod-pill"
            :class="['sk-' + skills[i], { on: pod === i + 2 }]"
            :data-testid="`ob-pod-${i + 2}`"
            @click="selectPod(i + 2)"
          >
            <strong>{{ formatLocNumber(i + 2) }}</strong>
            <span>{{ v }}</span>
          </button>
        </div>

        <div class="hero-banner landing-banner" :class="{ hit: Boolean(result) }">
          <span class="banner-k">
            逃生舱 {{ formatLocNumber(pod) }} · {{ result ? '着陆坐标已锁定' : '掷双骰确定着陆点' }}
          </span>
          <strong class="banner-big" data-testid="ob-landing-result">
            {{ result ? `地点 ${formatLocNumber(result)}` : '待选双骰' }}
          </strong>
          <p v-if="isDoubles" class="doubles-pill">两颗同面 · 可保留或重掷后改选</p>
          <p v-else class="banner-note">
            <template v-if="result">
              已选双骰：{{ verbs[dice[0]] }} + {{ verbs[dice[1]] }} · 降落后直达地点卡
            </template>
            <template v-else>点选下方两颗技能骰，计算你的首个着陆地点</template>
          </p>
        </div>

        <div v-if="!isReadOnlyRef" class="manual-wrap">
          <button type="button" class="manual-toggle" @click="showManualLocate = !showManualLocate">
            <span>已有地点号？手动登记位置</span>
            <MobileIcon :name="showManualLocate ? 'chevron-up' : 'chevron-down'" :size="14" />
          </button>
          <form v-if="showManualLocate" class="manual-form" @submit.prevent="submitManualLocate">
            <input
              v-model="manualLocInput"
              placeholder="输入 3 位地点编号…"
              inputmode="numeric"
              maxlength="4"
              required
            />
            <button type="submit" class="primary">登记</button>
          </form>
        </div>
      </template>
    </section>

    <!-- LOWER ZONE: Single-Handed Thumb Controls -->
    <section class="ob-lower">
      <!-- STEP 1 LOWER: 2x3 Characters -->
      <template v-if="step === 1">
        <div class="deck-caption">选择你的角色牌</div>
        <div class="char-grid">
          <button
            v-for="ch in store.characters"
            :key="ch.id"
            type="button"
            class="char-tile"
            :class="{ selected: Number(currentCharId) === Number(ch.id) }"
            :data-testid="`ob-char-${ch.id}`"
            :disabled="isReadOnlyRef"
            @click="pickCharacter(ch.id)"
          >
            <span class="char-dot" :style="{ background: CHARACTER_SKILLS[ch.id]?.color || 'var(--ink)' }" />
            <div class="char-info">
              <strong>{{ ch.number }}</strong>
              <span>{{ ch.name }}</span>
            </div>
          </button>
        </div>
        <button
          type="button"
          class="big-cta"
          data-testid="ob-next-step"
          @click="mobile.setOnboardingStep(2)"
        >
          <span>下一步：选难度</span>
          <MobileIcon name="arrow-right" :size="16" />
        </button>
      </template>

      <!-- STEP 2 LOWER: 4 Difficulty Buttons -->
      <template v-else-if="step === 2">
        <div class="deck-caption">选择本局难度档位</div>
        <div class="diff-grid">
          <button
            v-for="d in DIFFICULTY_PRESETS"
            :key="d.id"
            type="button"
            class="diff-tile"
            :class="{ on: activeDifficulty === d.value }"
            :data-testid="`ob-diff-${d.value}`"
            :disabled="isReadOnlyRef"
            @click="pickDifficulty(d.value)"
          >
            <strong>{{ d.value }}</strong>
            <span>{{ d.label.replace(/\s*\(\d+.*?\)/, '') }}</span>
          </button>
        </div>
        <div class="step-cta-row">
          <button type="button" class="sub-cta" @click="mobile.setOnboardingStep(1)">上一步</button>
          <button
            type="button"
            class="big-cta"
            data-testid="ob-next-step"
            @click="mobile.setOnboardingStep(3)"
          >
            <span>下一步：定使命</span>
            <MobileIcon name="arrow-right" :size="16" />
          </button>
        </div>
      </template>

      <!-- STEP 3 LOWER: Dual Skill Dice (Mission) -->
      <template v-else-if="step === 3">
        <div v-for="(val, idx) in dice" :key="'m-' + idx" class="dice-group">
          <div class="dice-head">
            <span>第{{ idx === 0 ? '一' : '二' }}颗技能骰</span>
            <strong>{{ val === null ? '待选' : verbs[val] }}</strong>
          </div>
          <div class="dice-grid">
            <button
              v-for="(v, j) in verbs"
              :key="j"
              type="button"
              class="die-chip"
              :class="['sk-' + skills[j], { picked: val === j }]"
              :data-testid="`ob-mission-die-${idx}-${j}`"
              @click="pickMissionDie(idx, j)"
            >
              <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[j]" /></svg>
              <span>{{ v }}</span>
            </button>
          </div>
        </div>
        <div class="step-cta-row">
          <button type="button" class="sub-cta" @click="mobile.setOnboardingStep(2)">上一步</button>
          <button
            type="button"
            class="big-cta"
            data-testid="ob-next-step"
            @click="mobile.setOnboardingStep(4)"
          >
            <span>下一步：选逃生舱</span>
            <MobileIcon name="arrow-right" :size="16" />
          </button>
        </div>
      </template>

      <!-- STEP 4 LOWER: Dual Skill Dice (Landing) + Launch CTA -->
      <template v-else>
        <div v-for="(val, idx) in dice" :key="'l-' + idx" class="dice-group">
          <div class="dice-head">
            <span>第{{ idx === 0 ? '一' : '二' }}颗技能骰</span>
            <strong>{{ val === null ? '待选' : verbs[val] }}</strong>
          </div>
          <div class="dice-grid">
            <button
              v-for="(v, j) in verbs"
              :key="j"
              type="button"
              class="die-chip"
              :class="['sk-' + skills[j], { picked: val === j }]"
              :data-testid="`ob-land-die-${idx}-${j}`"
              @click="pickLandingDie(idx, j)"
            >
              <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[j]" /></svg>
              <span>{{ v }}</span>
            </button>
          </div>
        </div>

        <div class="step-cta-row">
          <button type="button" class="sub-cta" @click="mobile.setOnboardingStep(3)">上一步</button>
          <button
            type="button"
            class="big-cta"
            :disabled="!isReadOnlyRef && !result"
            data-testid="ob-confirm-landing"
            @click="handleConfirmLanding"
          >
            <template v-if="isReadOnlyRef">
              <span>返回局内</span>
              <MobileIcon name="arrow-right" :size="16" />
            </template>
            <template v-else-if="result">
              <span>一键降落至 {{ formatLocNumber(result) }} · 开启冒险</span>
              <MobileIcon name="arrow-right" :size="16" />
            </template>
            <template v-else>选齐双骰后降落</template>
          </button>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.mobile-onboarding {
  width: 100%;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
  overflow: hidden;
}

.ob-topbar {
  flex: 0 0 auto;
  padding: max(10px, env(safe-area-inset-top)) 14px 6px;
  background: var(--bg);
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
}

.ob-back {
  border: none;
  background: transparent;
  padding: 6px 4px;
  min-height: 36px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink);
  box-shadow: none;
}

.ob-title {
  text-align: center;
  font-size: 14.5px;
  font-weight: 850;
  color: var(--ink);
}

.ob-code {
  font-size: 12px;
  font-weight: 800;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--muted);
}

.step-bars {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  padding: 6px 14px 4px;
}

.step-seg {
  height: 6px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--border) 75%, transparent);
  box-shadow: none;
}

.step-seg.done {
  background: var(--ink);
}

.step-seg.now {
  background: #c59b38;
}

.ob-upper {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 14px 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
}

.readonly-banner {
  padding: 7px 11px;
  border-radius: 10px;
  background: var(--card);
  border: 1px dashed var(--border);
  font-size: 12px;
  color: var(--muted);
  text-align: center;
}

.hero-banner {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 16px 14px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  box-shadow: 0 6px 18px rgba(77, 60, 40, 0.08);
}

.hero-banner.hit {
  border-color: rgba(197, 155, 56, 0.6);
}

.banner-k {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--muted);
}

.banner-big {
  font-size: 28px;
  font-weight: 900;
  color: var(--ink);
  letter-spacing: 0.04em;
  line-height: 1.15;
}

.banner-sub {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
}

.banner-sub span,
.banner-note {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.45;
}

.token-row {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 6px 0 4px;
}

.t-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13.5px;
  font-weight: 800;
  padding: 6px 12px;
  border-radius: 999px;
}

.t-time {
  background: rgba(43, 99, 184, 0.14);
  color: #2b63b8;
}

.t-morale {
  background: rgba(197, 155, 56, 0.18);
  color: #9a6e1c;
}

.t-health {
  background: rgba(201, 74, 42, 0.14);
  color: #c94a2a;
}

:root[data-theme='dark'] .t-time { color: #67e8f9; }
:root[data-theme='dark'] .t-morale { color: #dfb753; }
:root[data-theme='dark'] .t-health { color: #fda4af; }

.doubles-pill {
  margin: 0;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: rgba(197, 155, 56, 0.16);
  color: #9a6e1c;
}

:root[data-theme='dark'] .doubles-pill {
  color: #dfb753;
}

.mission-apply-btn {
  margin-top: 4px;
  padding: 8px 16px;
  border-radius: 999px;
  min-height: 38px;
  background: var(--ink);
  color: var(--page);
  border-color: var(--ink);
  font-size: 13px;
  font-weight: 800;
}

.mission-apply-btn.applied {
  background: var(--sk-help);
  border-color: var(--sk-help);
  color: #fff;
}

.pod-row {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 5px;
}

.pod-pill {
  flex-direction: column;
  padding: 6px 2px;
  min-height: 44px;
  gap: 1px;
  border-radius: 10px;
  background: var(--card);
  border: 1.5px solid color-mix(in srgb, var(--sk-color) 35%, var(--border));
  color: var(--sk-color);
}

.pod-pill strong {
  font-size: 12px;
  line-height: 1.1;
}

.pod-pill span {
  font-size: 10px;
  opacity: 0.85;
}

.pod-pill.on {
  background: var(--sk-color);
  border-color: var(--sk-color);
  color: #ffffff;
}

.party-toggle-wrap,
.manual-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.party-pill,
.manual-toggle {
  border: none;
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  padding: 4px 10px;
  box-shadow: none;
}

.party-editor,
.manual-form {
  width: 100%;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.manual-form {
  flex-direction: row;
  align-items: center;
}

.manual-form input {
  flex: 1;
  min-height: 40px;
}

.party-row {
  display: flex;
  gap: 6px;
}

.party-row input,
.party-row select {
  flex: 1;
  min-height: 38px;
}

.party-save {
  width: 100%;
  min-height: 38px;
}

/* LOWER THUMB DECK */
.ob-lower {
  flex: 0 0 auto;
  background: var(--card);
  border-top: none;
  border-top-left-radius: 22px;
  border-top-right-radius: 22px;
  padding: 12px 14px max(14px, env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 -6px 18px rgba(77, 60, 40, 0.06);
}

.deck-caption {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--muted);
}

.char-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.char-tile {
  min-height: 50px;
  padding: 8px 11px;
  border-radius: 13px;
  background: var(--page);
  border: 1.5px solid var(--border);
  justify-content: flex-start;
  gap: 9px;
  text-align: left;
}

.char-tile.selected {
  border-color: var(--ink);
  background: color-mix(in srgb, var(--ink) 10%, var(--card));
}

.char-dot {
  width: 11px;
  height: 11px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.char-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.2;
}

.char-info strong {
  font-size: 13px;
  color: var(--ink);
}

.char-info span {
  font-size: 11.5px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
}

.diff-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.diff-tile {
  min-height: 62px;
  flex-direction: column;
  gap: 2px;
  border-radius: 14px;
  background: var(--page);
  border: 1.5px solid var(--border);
}

.diff-tile strong {
  font-size: 20px;
  font-weight: 900;
}

.diff-tile span {
  font-size: 12px;
  color: var(--muted);
}

.diff-tile.on {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--page);
}

.diff-tile.on span {
  color: var(--page);
  opacity: 0.9;
}

.dice-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dice-head {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--muted);
}

.dice-head strong {
  color: var(--ink);
}

.dice-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.die-chip {
  min-height: 38px;
  padding: 5px 6px;
  border-radius: 10px;
  background: var(--page);
  border: 1.5px solid var(--border);
  font-size: 12.5px;
  font-weight: 700;
  color: var(--text);
}

.die-chip.picked {
  background: var(--sk-color);
  border-color: var(--sk-color);
  color: #ffffff;
}

.sk-svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: var(--sk-color, currentColor);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.die-chip.picked .sk-svg {
  stroke: #ffffff;
}

.step-cta-row {
  display: flex;
  gap: 8px;
}

.sub-cta {
  flex: 0 0 88px;
  min-height: 46px;
  border-radius: 13px;
  font-weight: 700;
  background: var(--page);
}

.big-cta {
  flex: 1 1 auto;
  width: 100%;
  min-height: 46px;
  border-radius: 13px;
  background: var(--ink);
  border-color: var(--ink);
  color: var(--page);
  font-size: 14px;
  font-weight: 850;
  box-shadow: 0 4px 12px rgba(14, 68, 74, 0.22);
}
</style>
