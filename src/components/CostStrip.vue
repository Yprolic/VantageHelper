<script setup>
import { computed } from 'vue';
import { costSummary } from '@/core/art.js';

const props = defineProps({
  cost: { type: [String, Number, null], default: null },
  destination: { type: Number, default: null },
});

const info = computed(() => costSummary(props.cost, props.destination));
</script>

<template>
  <div class="cost-strip" role="group" :aria-label="info.prompt">
    <div class="cost-layout">
      <strong class="gold-mark" aria-hidden="true">{{ info.badge }}</strong>
      <div class="cost-prompt">
        <strong>{{ info.prompt }}</strong>
        <small v-if="info.hint">{{ info.hint }}</small>
      </div>
      <div v-if="info.amount && info.amount > 0" class="dice-run" aria-hidden="true">
        <svg
          v-for="n in Math.min(info.amount, 8)"
          :key="n"
          class="challenge-die"
          viewBox="0 0 32 34"
        >
          <path d="M2 10Q2 7 6 6L20 3Q23 2 25 4L30 9V26Q30 29 27 30L11 33Q8 33 6 31L2 26Z" fill="#0b0e14" />
          <path d="M2 10 7 14V30L2 25Z" fill="#343941" />
          <path d="M3 8 21 4Q23 4 24 5L29 9 8 14Z" fill="#545a62" />
          <path d="M8 15Q8 13 11 13L27 10Q30 10 30 13V26Q30 29 27 29L12 32Q8 32 8 29Z" fill="#14181f" />
          <path d="M9 15 28 11" stroke="#8b929b" stroke-width=".9" />
          <g fill="#fff9e7">
            <ellipse cx="14" cy="18" rx="2.1" ry="2.3" />
            <ellipse cx="19" cy="21" rx="2.1" ry="2.3" />
            <ellipse cx="24" cy="24" rx="2.1" ry="2.3" />
            <ellipse cx="16" cy="8.4" rx="3" ry="1.45" />
          </g>
        </svg>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cost-strip {
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
  background: var(--shade);
  margin: 10px 0;
}

.cost-layout {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.gold-mark {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #d97706, #b45309);
  color: #fffbeb;
  font-size: 16px;
  font-weight: 800;
  flex: 0 0 auto;
}

.cost-prompt {
  display: flex;
  flex-direction: column;
  flex: 1 1 130px;
}

.cost-prompt strong {
  font-size: 14px;
}

.cost-prompt small {
  font-size: 12px;
  color: var(--muted);
}

.dice-run {
  display: inline-flex;
  gap: 3px;
  align-items: center;
}

.challenge-die {
  width: 22px;
  height: 24px;
}
</style>
