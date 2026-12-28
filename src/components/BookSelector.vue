<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { BOOK_META } from '@/core/storyFormat.js';

const props = defineProps({
  modelValue: { type: String, default: 'move' },
});
const emit = defineEmits(['update:modelValue']);

const open = ref(false);
const rootEl = ref(null);

const BOOK_OPTIONS = [
  { key: 'move', label: '移动故事书', badge: '移动', color: 'var(--sk-move)', group: '技能书' },
  { key: 'look', label: '查看故事书', badge: '查看', color: 'var(--sk-look)', group: '技能书' },
  { key: 'engage', label: '接触故事书', badge: '接触', color: 'var(--sk-engage)', group: '技能书' },
  { key: 'help', label: '帮助故事书', badge: '帮助', color: 'var(--sk-help)', group: '技能书' },
  { key: 'take', label: '获取故事书', badge: '获取', color: 'var(--sk-take)', group: '技能书' },
  { key: 'overpower', label: '压制故事书', badge: '压制', color: 'var(--sk-overpower)', group: '技能书' },
  { key: 'depart', label: '离开故事书', badge: '离开', color: 'var(--sk-depart)', group: '其他' },
  { key: 'secrets', label: '秘密之书', badge: '秘密', color: 'var(--sk-secrets)', group: '其他' },
  { key: 'card', label: '跨书查卡', badge: '查卡', color: '#7c3aed', group: '其他' },
];

const current = computed(
  () => BOOK_OPTIONS.find((o) => o.key === props.modelValue) || BOOK_OPTIONS[0],
);

function select(key) {
  emit('update:modelValue', key);
  open.value = false;
}

function onDocClick(e) {
  if (rootEl.value && !rootEl.value.contains(e.target)) {
    open.value = false;
  }
}

onMounted(() => document.addEventListener('click', onDocClick));
onBeforeUnmount(() => document.removeEventListener('click', onDocClick));
</script>

<template>
  <div ref="rootEl" class="book-selector">
    <button
      type="button"
      class="selector-trigger"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="dot" :style="{ background: current.color }" />
      <span class="trigger-label">{{ current.label }}</span>
      <span class="caret">▾</span>
    </button>

    <div v-if="open" class="selector-menu" role="listbox">
      <div class="menu-section-title">六技能故事书</div>
      <div class="menu-grid">
        <button
          v-for="opt in BOOK_OPTIONS.slice(0, 6)"
          :key="opt.key"
          type="button"
          class="menu-item"
          :class="{ active: opt.key === modelValue }"
          @click="select(opt.key)"
        >
          <span class="dot" :style="{ background: opt.color }" />
          <span>{{ opt.label }}</span>
        </button>
      </div>
      <div class="menu-section-title">其他书目</div>
      <div class="menu-grid other-grid">
        <button
          v-for="opt in BOOK_OPTIONS.slice(6)"
          :key="opt.key"
          type="button"
          class="menu-item"
          :class="{ active: opt.key === modelValue }"
          @click="select(opt.key)"
        >
          <span class="dot" :style="{ background: opt.color }" />
          <span>{{ opt.label }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.book-selector {
  position: relative;
  flex: 1 1 140px;
}

.selector-trigger {
  width: 100%;
  justify-content: space-between;
  padding: 7px 10px;
  background: var(--card);
}

.trigger-label {
  flex: 1;
  text-align: left;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: 0 0 auto;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
}

.caret {
  font-size: 12px;
  opacity: 0.7;
}

.selector-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 280px;
  z-index: 60;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
}

.menu-section-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--muted);
  margin: 2px 0 6px;
  letter-spacing: 0.04em;
}

.menu-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  margin-bottom: 10px;
}

.other-grid {
  margin-bottom: 0;
}

.menu-item {
  justify-content: flex-start;
  padding: 7px 9px;
  font-size: 13px;
  border-radius: 8px;
  background: var(--page);
  border: 1px solid var(--border);
}

.menu-item.active {
  border-color: var(--ink);
  background: var(--shade);
  font-weight: 700;
}
</style>
