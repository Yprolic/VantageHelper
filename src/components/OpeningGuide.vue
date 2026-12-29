<script setup>
import { computed } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { DIFFICULTY_PRESETS } from '@/core/sessionStore.js';
import { skills, verbs, SKILL_PATHS } from '@/core/art.js';

const store = useGameStore();

const op = computed(() => store.openingState);
const step = computed(() => op.value.step);
const dice = computed(() => op.value.dice);
const result = computed(() => op.value.result);
const isDoubles = computed(() => result.value && dice.value[0] === dice.value[1]);
const activeDifficulty = computed(() => store.activeSession?.difficultyValue || 4);
const currentCharId = computed(() => store.activePlayer?.characterId || null);

const heading = computed(() => {
  if (step.value === 0) return '万境之书 · 开局准备';
  if (step.value === 1) return '秘密之书 · 逃生舱分配';
  return `逃生舱 ${formatLocNumber(step.value)}`;
});

const CHARACTER_SKILLS = {
  1435: { skill: 'move', label: '移动', color: 'var(--sk-move)' },
  1436: { skill: 'look', label: '查看', color: 'var(--sk-look)' },
  1437: { skill: 'engage', label: '接触', color: 'var(--sk-engage)' },
  1438: { skill: 'help', label: '帮助', color: 'var(--sk-help)' },
  1439: { skill: 'take', label: '获取', color: 'var(--sk-take)' },
  1440: { skill: 'overpower', label: '压制', color: 'var(--sk-overpower)' },
};

const selectedCharacter = computed(() =>
  store.characters.find((c) => Number(c.id) === Number(currentCharId.value)) || null,
);
const isReadOnlyRef = computed(
  () => store.currentLocId != null || store.activeSession?.status !== 'active',
);
</script>

<template>
  <div class="opening-guide">
    <div class="guide-head">
      <span class="step-badge">{{ formatLocNumber(step) }}</span>
      <strong>{{ heading }}</strong>
      <span v-if="isReadOnlyRef" class="readonly-pill">只读参考</span>
      <button type="button" class="ghost mini" @click="store.resetReader()">返回查书</button>
    </div>

    <!-- Step 000: Preparation + Character Card # + Difficulty Tokens (#4) + Initial Mission (#2) -->
    <template v-if="step === 0">
      <section class="card-box">
        <h4>1. 选择角色牌（对照实体牌号取牌）</h4>
        <div class="char-grid">
          <button
            v-for="ch in store.characters"
            :key="ch.id"
            type="button"
            class="char-btn"
            :class="{ selected: Number(currentCharId) === Number(ch.id) }"
            @click="store.setCharacter(ch.id)"
          >
            <span class="char-dot" :style="{ background: CHARACTER_SKILLS[ch.id]?.color || 'var(--ink)' }" />
            <span class="char-num">{{ ch.number }}</span>
            <span class="char-name">{{ ch.name }}</span>
          </button>
        </div>
        <div v-if="selectedCharacter" class="highlight-banner">
          <span>实体角色牌：</span>
          <strong class="big-code">{{ selectedCharacter.number }}</strong>
          <span>{{ selectedCharacter.name }}</span>
          <small>（置于 3×3 网格中心并结算放置收益）</small>
        </div>
      </section>

      <!-- #4 Status tokens & difficulty presets -->
      <section class="card-box">
        <h4>2. 放置三种状态指示物（难度初值）</h4>
        <p class="desc">
          在玩家面板上放置 <strong>时间 (T)</strong>、<strong>士气 (M)</strong>、<strong>生命 (H)</strong>
          三种状态指示物，按所选难度设定初始数值（共用挑战骰池放入 8 颗，每人再加 2 颗）：
        </p>
        <div class="diff-grid">
          <button
            v-for="d in DIFFICULTY_PRESETS"
            :key="d.id"
            type="button"
            class="diff-btn"
            :class="{ active: activeDifficulty === d.value }"
            @click="store.setDifficulty(d.value)"
          >
            <strong>{{ d.value }}</strong>
            <span>{{ d.label.replace(/\s*\(\d+.*?\)/, '') }}</span>
          </button>
        </div>
        <div class="token-pills">
          <span class="t-pill t-time">⏱ 时间 {{ activeDifficulty }}</span>
          <span class="t-pill t-morale">✦ 士气 {{ activeDifficulty }}</span>
          <span class="t-pill t-health">♥ 生命 {{ activeDifficulty }}</span>
        </div>
      </section>

      <!-- Initial Mission Roll (#2) -->
      <section class="card-box">
        <h4>3. 起始玩家抽取初始使命</h4>
        <p class="desc">掷 2 颗技能骰并点选桌面骰面，取出对应编号的<strong>使命卡</strong>放入中央区：</p>
        <div v-for="(val, idx) in dice" :key="idx" class="die-block">
          <div class="die-label">
            技能骰 {{ idx + 1 }}：<strong>{{ val === null ? '待选' : verbs[val] }}</strong>
          </div>
          <div class="faces-grid">
            <button
              v-for="(v, j) in verbs"
              :key="j"
              type="button"
              class="face-btn"
              :class="['sk-' + skills[j], { active: val === j }]"
              @click="store.chooseOpeningDie(idx, j)"
            >
              <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[j]" /></svg>
              <span>{{ v }}</span>
            </button>
          </div>
        </div>
        <p v-if="isDoubles" class="doubles-note">两颗同面，可保留或重掷这对技能骰后改选。</p>
        <div v-if="result" class="result-banner mission-hit">
          <div>
            <small>初始使命卡编号</small>
            <strong class="big-code">使命 {{ result }}</strong>
          </div>
          <button type="button" class="primary" @click="store.applyOpeningMission(result)">
            设为本局使命
          </button>
        </div>
      </section>

      <button type="button" class="primary full-btn" @click="store.openOpeningGuide(1)">
        下一步：前往 001 · 秘密之书 →
      </button>
    </template>

    <!-- Step 001: Escape Pod Selection -->
    <template v-else-if="step === 1">
      <section class="card-box">
        <h4>选择逃生舱（002 – 007）</h4>
        <p class="desc">
          每位玩家获得 1 点不同的技能（可自选或随机分配），把对应编号的逃生舱参考卡放上牌架，点下方图标进入落点查询：
        </p>
        <div class="pods-grid">
          <button
            v-for="(v, i) in verbs"
            :key="i"
            type="button"
            class="pod-btn"
            :class="'sk-' + skills[i]"
            @click="store.openOpeningGuide(i + 2)"
          >
            <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[i]" /></svg>
            <strong>{{ formatLocNumber(i + 2) }}</strong>
            <small>{{ v }}</small>
          </button>
        </div>
        <p class="desc" style="margin-top: 10px">
          检查清单：各自完成后应有 <strong>4 个技能标记</strong>（起始玩家另有 2 个），每位玩家角色牌上应有
          <strong>2 点强化</strong>。
        </p>
      </section>
      <button type="button" class="ghost" @click="store.openOpeningGuide(0)">← 返回 000 · 万境之书</button>
    </template>

    <!-- Step 002-007: Landing Location Roll (#2) -->
    <template v-else>
      <section class="card-box">
        <div class="row" style="justify-content: space-between; margin-bottom: 8px">
          <button type="button" class="ghost mini" @click="store.openOpeningGuide(1)">← 返回 001</button>
          <span class="ref-tag">参考卡 0{{ formatLocNumber(step) }}</span>
        </div>

        <div class="pods-grid compact-pods">
          <button
            v-for="(v, i) in verbs"
            :key="i"
            type="button"
            class="pod-btn"
            :class="['sk-' + skills[i], { active: step === i + 2 }]"
            @click="store.openOpeningGuide(i + 2)"
          >
            <strong>{{ formatLocNumber(i + 2) }}</strong>
            <small>{{ v }}</small>
          </button>
        </div>

        <h4 style="margin-top: 12px">掷 2 颗技能骰确定着陆地点</h4>
        <p class="desc">获得 2 点随机技能；两颗技能骰不分先后，点选图标即可计算着陆地点编号：</p>

        <div v-for="(val, idx) in dice" :key="idx" class="die-block">
          <div class="die-label">
            技能骰 {{ idx + 1 }}：<strong>{{ val === null ? '待选' : verbs[val] }}</strong>
          </div>
          <div class="faces-grid">
            <button
              v-for="(v, j) in verbs"
              :key="j"
              type="button"
              class="face-btn"
              :class="['sk-' + skills[j], { active: val === j }]"
              @click="store.chooseOpeningDie(idx, j)"
            >
              <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[j]" /></svg>
              <span>{{ v }}</span>
            </button>
          </div>
        </div>

        <p v-if="isDoubles" class="doubles-note">两颗同面，可保留或重掷后改选。</p>

        <div v-if="result" class="result-banner landing-hit">
          <div>
            <small>着陆初始地点编号</small>
            <strong class="big-code">地点 {{ formatLocNumber(result) }}</strong>
          </div>
          <button
            v-if="store.currentLocId == null && store.activeSession?.status === 'active'"
            type="button"
            class="primary"
            @click="store.confirmOpeningLanding()"
          >
            一键降落 →
          </button>
          <small v-else class="desc">（已登记位置或对局已归档，仅供查阅）</small>
        </div>
        <p v-else class="desc" style="text-align: center; margin-top: 8px">选齐两颗骰面后显示着陆地点编号</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.guide-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.step-badge {
  background: var(--ink);
  color: var(--page);
  font-weight: 800;
  padding: 2px 9px;
  border-radius: 8px;
  font-size: 13px;
}
.guide-head strong {
  flex: 1;
  font-size: 15px;
}
.mini {
  padding: 4px 9px;
  font-size: 12.5px;
}
h4 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--ink);
}
.desc {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--muted);
}
.char-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}
.char-btn {
  justify-content: flex-start;
  padding: 7px 9px;
  font-size: 12.5px;
  background: var(--page);
}
.char-btn.selected {
  border-color: var(--ink);
  background: var(--shade);
  font-weight: 700;
}
.char-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex: 0 0 auto;
}
.char-num {
  font-weight: 800;
  color: var(--ink);
}
.char-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.highlight-banner {
  margin-top: 9px;
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--shade);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 13px;
}
.big-code {
  font-size: 18px;
  font-weight: 900;
  color: var(--ink);
  letter-spacing: 0.03em;
}
.diff-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin-bottom: 8px;
}
.diff-btn {
  flex-direction: column;
  gap: 2px;
  padding: 7px 4px;
  background: var(--page);
}
.diff-btn strong {
  font-size: 16px;
}
.diff-btn span {
  font-size: 12px;
  color: var(--muted);
}
.diff-btn.active {
  background: var(--ink);
  color: var(--page);
  border-color: var(--ink);
}
.diff-btn.active span {
  color: var(--page);
  opacity: 0.9;
}
.token-pills {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.t-pill {
  font-size: 12.5px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
}
.t-time {
  background: rgba(6, 182, 212, 0.16);
  color: #0e7490;
}
.t-morale {
  background: rgba(245, 158, 11, 0.18);
  color: #b45309;
}
.t-health {
  background: rgba(244, 63, 94, 0.16);
  color: #be123c;
}
:root[data-theme='dark'] .t-time { color: #67e8f9; }
:root[data-theme='dark'] .t-morale { color: #fcd34d; }
:root[data-theme='dark'] .t-health { color: #fda4af; }

.die-block {
  margin-bottom: 10px;
}
.die-label {
  font-size: 12.5px;
  color: var(--muted);
  margin-bottom: 5px;
}
.faces-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.face-btn {
  padding: 6px 6px;
  font-size: 12.5px;
  background: var(--page);
  border-color: var(--border);
}
.face-btn.active {
  border-color: var(--sk-color);
  background: color-mix(in srgb, var(--sk-color) 16%, var(--card));
  color: var(--sk-color);
  font-weight: 700;
}
.sk-svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: var(--sk-color, currentColor);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.pods-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.compact-pods {
  grid-template-columns: repeat(6, 1fr);
  gap: 5px;
}
.pod-btn {
  flex-direction: column;
  padding: 8px 4px;
  gap: 2px;
  background: var(--page);
  border-color: color-mix(in srgb, var(--sk-color) 40%, var(--border));
}
.pod-btn.active {
  background: color-mix(in srgb, var(--sk-color) 18%, var(--card));
  border-color: var(--sk-color);
}
.pod-btn strong {
  color: var(--sk-color);
  font-size: 14px;
}
.pod-btn small {
  font-size: 11.5px;
  color: var(--muted);
}
.doubles-note {
  font-size: 12.5px;
  color: #b45309;
  margin: 4px 0 8px;
}
.result-banner {
  margin-top: 10px;
  padding: 11px 12px;
  border-radius: 11px;
  border: 2px solid var(--ink);
  background: var(--shade);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.result-banner small {
  display: block;
  font-size: 11.5px;
  color: var(--muted);
}
.full-btn {
  width: 100%;
  padding: 10px 14px;
}
.ref-tag {
  font-size: 12px;
  color: var(--muted);
  font-weight: 600;
}
.readonly-pill {
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--shade);
  color: var(--muted);
  border: 1px solid var(--border);
}
</style>
