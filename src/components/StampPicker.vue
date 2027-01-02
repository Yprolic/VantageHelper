<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { LOCATION_STAMPS, getStampDef, stampColor } from '@/core/locationStamps.js';

const props = defineProps({
  locId: { type: Number, required: true },
  placement: { type: String, default: 'down' }, // 'down' | 'up'
  align: { type: String, default: 'right' }, // 'right' | 'left'
  compact: { type: Boolean, default: false },
  iconOnly: { type: Boolean, default: false },
});

const store = useGameStore();
const open = ref(false);
const rootEl = ref(null);

const activeStampId = computed(() => store.getLocationStamp(props.locId));
const activeDef = computed(() => getStampDef(activeStampId.value));
const activeColor = computed(() =>
  activeStampId.value ? stampColor(activeStampId.value, store.theme) : 'var(--muted)',
);

watch(
  () => props.locId,
  () => {
    open.value = false;
  },
);

function selectStamp(stampId) {
  store.setLocationStamp(props.locId, stampId);
  open.value = false;
}

function onDocPointerDown(e) {
  if (!open.value) return;
  if (rootEl.value && !rootEl.value.contains(e.target)) {
    open.value = false;
  }
}

onMounted(() => document.addEventListener('pointerdown', onDocPointerDown));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointerDown));
</script>

<template>
  <div ref="rootEl" class="stamp-picker" @pointerdown.stop>
    <button
      type="button"
      class="stamp-trigger"
      :class="{ active: Boolean(activeDef), compact, 'icon-only': iconOnly }"
      :style="activeDef ? { '--st-color': activeColor } : undefined"
      :aria-expanded="open"
      :title="activeDef ? `当前印章：${activeDef.label}（点击切换或取消）` : '为此地点加盖几何印章'"
      @click.stop="open = !open"
    >
      <svg viewBox="0 0 24 24" class="stamp-svg" aria-hidden="true">
        <path
          v-if="activeDef"
          :d="activeDef.svgPath"
          :fill="activeDef.id === 'circle' ? 'none' : 'currentColor'"
          stroke="currentColor"
          stroke-width="2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
        <circle v-if="activeDef && activeDef.id === 'circle'" cx="12" cy="12" r="2.6" fill="currentColor" />
        <path
          v-if="!activeDef"
          d="M12 4.5 L19.2 17.8 L4.8 17.8 Z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linejoin="round"
        />
      </svg>
      <span v-if="!iconOnly">{{ activeDef ? activeDef.label : '印章' }}</span>
    </button>

    <div
      v-if="open"
      class="stamp-bar"
      :class="['place-' + placement, 'align-' + align]"
      role="listbox"
      aria-label="选择地点印章"
    >
      <button
        v-for="s in LOCATION_STAMPS"
        :key="s.id"
        type="button"
        class="stamp-opt"
        :class="{ selected: activeStampId === s.id }"
        :style="{ '--st-color': stampColor(s.id, store.theme) }"
        :aria-label="s.label"
        :aria-selected="activeStampId === s.id"
        :title="activeStampId === s.id ? `取消${s.label}印章` : `${s.label}印章`"
        @click.stop="selectStamp(s.id)"
      >
        <svg viewBox="0 0 24 24" class="stamp-svg" aria-hidden="true">
          <path
            :d="s.svgPath"
            :fill="s.id === 'circle' ? 'none' : 'currentColor'"
            stroke="currentColor"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <circle v-if="s.id === 'circle'" cx="12" cy="12" r="2.6" fill="currentColor" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.stamp-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.stamp-trigger {
  gap: 4px;
  padding: 2px 9px;
  font-size: 12px;
  font-weight: 700;
  border-radius: 999px;
  background: var(--shade);
  border: 1px dashed var(--border);
  color: var(--muted);
}

.stamp-trigger.compact {
  padding: 3px 8px;
  border-radius: 7px;
}

.stamp-trigger.icon-only {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 999px;
  justify-content: center;
}

.stamp-bar.align-left {
  right: auto;
  left: 0;
}

.stamp-trigger.active {
  border-style: solid;
  border-color: color-mix(in srgb, var(--st-color) 50%, var(--border));
  color: var(--st-color);
  background: color-mix(in srgb, var(--st-color) 12%, var(--card));
}

.stamp-svg {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
}

.stamp-bar {
  position: absolute;
  right: 0;
  z-index: 65;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 6px;
  border-radius: 11px;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.24);
}

.stamp-bar.place-down {
  top: calc(100% + 6px);
}

.stamp-bar.place-up {
  bottom: calc(100% + 8px);
}

.stamp-opt {
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--st-color);
}

.stamp-opt:hover {
  background: color-mix(in srgb, var(--st-color) 13%, var(--card));
  border-color: color-mix(in srgb, var(--st-color) 35%, transparent);
  box-shadow: none;
}

.stamp-opt.selected {
  background: color-mix(in srgb, var(--st-color) 18%, var(--card));
  border-color: var(--st-color);
}
</style>
