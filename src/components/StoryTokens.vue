<script setup>
import { computed } from 'vue';
import { tokenizeHeading, tokenizeStoryText } from '@/core/storyFormat.js';

const props = defineProps({
  text: { type: String, default: '' },
  heading: Boolean,
  book: { type: String, default: '' },
  printedVerb: { type: String, default: '' },
  refs: { type: Object, default: () => ({}) },
});

const emit = defineEmits(['ref-click']);

const tokens = computed(() =>
  props.heading
    ? tokenizeHeading(props.text, { book: props.book, printedVerb: props.printedVerb })
    : tokenizeStoryText(props.text, props.refs),
);

function pointClass(tok) {
  const classes = ['tok-point'];
  if (tok.isLoss) classes.push('is-loss');
  if (tok.kind === 'skill') {
    classes.push(tok.skill === 'any' ? 'pt-any-skill' : `pt-skill-${tok.skill}`);
  } else if (tok.kind === 'resource') {
    classes.push(`pt-res-${tok.resource}`);
  }
  return classes;
}
</script>

<template>
  <span class="story-tokens">
    <template v-for="(tok, idx) in tokens" :key="idx">
      <template v-if="tok.type === 'text'">{{ tok.text }}</template>

      <span v-else-if="tok.type === 'continue'" class="tok-continue">{{ tok.text }}</span>

      <span v-else-if="tok.type === 'skill-word'" class="tok-skill-word" :class="'pt-skill-' + tok.skill">{{ tok.text }}</span>

      <span v-else-if="tok.type === 'point'" :class="pointClass(tok)">{{ tok.text }}</span>

      <!-- #6 Range card refs: render full range + individual clickable card chips -->
      <span v-else-if="tok.type === 'range'" class="tok-range">
        <span class="range-label">{{ tok.text }}</span>
        <button
          v-for="cid in tok.ids"
          :key="cid"
          type="button"
          class="tok-chip"
          @click="emit('ref-click', { refType: 'card', book: 'card', id: cid })"
        >
          {{ cid }}
        </button>
      </span>

      <!-- #7 Single ref chip (never hides secret numbers!) -->
      <button
        v-else-if="tok.type === 'ref'"
        type="button"
        class="tok-chip"
        :class="'chip-' + tok.refType"
        @click="emit('ref-click', tok)"
      >
        {{ tok.label }}
      </button>
    </template>
  </span>
</template>

<style scoped>
.story-tokens {
  white-space: pre-line;
  line-height: 1.75;
  word-break: break-word;
}

.pt-res-coin {
  background: #f8d675;
  color: #573400;
}

.tok-continue {
  display: inline-block;
  padding: 0 6px;
  margin: 0 2px;
  border-radius: 6px;
  font-weight: 700;
  background: rgba(245, 158, 11, 0.22);
  color: #b45309;
  border: 1px solid rgba(245, 158, 11, 0.45);
}

:root[data-theme='dark'] .tok-continue {
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.2);
}

.tok-point {
  display: inline-block;
  padding: 0 6px;
  margin: 0 2px;
  border-radius: 6px;
  font-weight: 700;
  font-size: 0.94em;
}

/* #7a & #7b Printed-book style colored bold skill/action words (no heavy pill box) */
.tok-skill-word {
  font-weight: 800;
  background: transparent !important;
  padding: 0;
  margin: 0;
}

/* 6 Skill Semantic Colors (#5, #13) */
.pt-skill-move {
  color: var(--sk-move);
  background: rgba(37, 99, 235, 0.13);
}
.pt-skill-look {
  color: var(--sk-look);
  background: rgba(147, 51, 234, 0.13);
}
.pt-skill-engage {
  color: var(--sk-engage);
  background: rgba(234, 88, 12, 0.13);
}
.pt-skill-help {
  color: var(--sk-help);
  background: rgba(22, 163, 74, 0.14);
}
.pt-skill-take {
  color: var(--sk-take);
  background: rgba(202, 138, 4, 0.16);
}
.pt-skill-overpower {
  color: var(--sk-overpower);
  background: rgba(220, 38, 38, 0.14);
}
.pt-any-skill {
  color: var(--ink);
  background: var(--shade);
  border: 1px solid var(--border);
}

/* Resource Semantic Colors (#13: Boost is obsidian/black cube, NOT green!) */
.pt-res-boost {
  color: #f8fafc;
  background: #1e293b;
  border: 1px solid #475569;
}
.pt-res-time {
  color: #0e7490;
  background: rgba(6, 182, 212, 0.15);
}
.pt-res-morale {
  color: #b45309;
  background: rgba(245, 158, 11, 0.16);
}
.pt-res-health {
  color: #be123c;
  background: rgba(244, 63, 94, 0.15);
}
:root[data-theme='dark'] .pt-res-time {
  color: #67e8f9;
}
:root[data-theme='dark'] .pt-res-morale {
  color: #fcd34d;
}
:root[data-theme='dark'] .pt-res-health {
  color: #fda4af;
}

.tok-range {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
  margin: 0 2px;
  padding: 1px 4px;
  border-radius: 8px;
  background: var(--shade);
}

.range-label {
  font-weight: 700;
  font-size: 0.9em;
  color: var(--muted);
  margin-right: 2px;
}

.tok-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  margin: 0 2px;
  border-radius: 999px;
  font-size: 0.88em;
  font-weight: 700;
  border: 1px solid var(--ink);
  background: var(--card);
  color: var(--ink);
  line-height: 1.45;
  vertical-align: baseline;
}

.chip-secret {
  border-color: var(--sk-secrets);
  color: var(--sk-secrets);
}

.chip-location {
  border-color: var(--sk-depart);
  color: var(--sk-depart);
}
</style>
