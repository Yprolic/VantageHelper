<script setup>
import { computed } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { DIR_LABELS, formatLocNumber } from '@/core/dataStore.js';
import { skills, verbs, SKILL_PATHS } from '@/core/art.js';

const store = useGameStore();
const loc = computed(() => store.currentSafeLocation);

function actionForSkill(bookCode) {
  return loc.value?.actions?.find((a) => a.book === bookCode) || null;
}
</script>

<template>
  <div class="action-dock">
    <div v-if="loc" class="exits-bar">
      <button type="button" class="loc-btn" @pointerdown.stop @click="store.cardExpandedId = store.currentLocId">
        {{ formatLocNumber(store.currentLocId) }}
      </button>
      <button
        v-for="ex in Object.values(loc.exits)"
        :key="ex.dir"
        type="button"
        class="exit-btn"
        :class="{ star: ex.availability === 'storybook' }"
        :disabled="ex.availability !== 'direct_adjacent' && ex.availability !== 'storybook'"
        @click="store.chooseExitDirection(ex.dir)"
      >
        {{ DIR_LABELS[ex.dir][0] }}
        {{
          ex.availability === 'direct_adjacent'
            ? formatLocNumber(ex.destination)
            : ex.availability === 'storybook'
              ? '✳'
              : '—'
        }}
      </button>
    </div>

    <div class="skills-bar">
      <button
        v-for="(bookCode, i) in skills"
        :key="bookCode"
        type="button"
        class="skill-btn"
        :class="'sk-' + bookCode"
        :title="actionForSkill(bookCode)?.used ? '已有行动记录，可按规则再次使用' : verbs[i] + '故事书'"
        @click="store.openSkillAction(i)"
      >
        <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[i]" /></svg>
        <span>{{ actionForSkill(bookCode)?.action || verbs[i] }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.action-dock {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.exits-bar {
  display: grid;
  grid-template-columns: auto repeat(4, 1fr);
  gap: 5px;
}

.loc-btn {
  padding: 5px 9px;
  font-size: 12.5px;
  font-weight: 800;
  color: var(--ink);
  background: var(--shade);
}

.exit-btn {
  padding: 5px 4px;
  font-size: 12px;
  font-weight: 600;
  background: var(--page);
}

.exit-btn.star {
  color: #b45309;
  border-color: rgba(217, 119, 6, 0.45);
}

:root[data-theme='dark'] .exit-btn.star {
  color: #fbbf24;
}

.skills-bar {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 5px;
}

.skill-btn {
  flex-direction: column;
  padding: 6px 2px;
  gap: 2px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--sk-color);
  background: var(--page);
  border-color: color-mix(in srgb, var(--sk-color) 35%, var(--border));
}

.skill-btn span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sk-svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: var(--sk-color);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
