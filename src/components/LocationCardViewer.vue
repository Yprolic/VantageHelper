<script setup>
import { computed, ref, watch } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { formatLocNumber } from '@/core/dataStore.js';
import StampPicker from './StampPicker.vue';

const props = defineProps({
  fullscreenOnly: { type: Boolean, default: false },
});

const store = useGameStore();
const mediaPack = useMediaPackStore();
const imgError = ref(false);

const loc = computed(() => store.activeCardLocation);
const mode = computed(() => store.cardMode);
const imgSrc = ref('');
const missingPack = computed(() => mediaPack.native && !mediaPack.available);

watch(
  () => [loc.value?.id, mediaPack.available, mediaPack.versionTick],
  () => {
    const card = loc.value;
    imgSrc.value = mediaPack.resolveAsset(card?.image || card?.thumb);
    imgError.value = !imgSrc.value;
  },
  { immediate: true },
);

function onImageError() {
  const thumb = mediaPack.resolveAsset(loc.value?.thumb);
  if (thumb && imgSrc.value !== thumb) imgSrc.value = thumb;
  else imgError.value = true;
}

function closeLarge() {
  store.cardExpandedId = null;
}

function expandCurrent() {
  if (store.currentLocId != null) {
    store.cardExpandedId = store.currentLocId;
  }
}

function toggleCompact() {
  store.cardCollapsed = !store.cardCollapsed;
}
</script>

<template>
  <div v-if="mode === 'large'" class="card-shade" :class="{ 'is-fixed': props.fullscreenOnly }" @click="closeLarge" />

  <section
    v-if="loc && mode !== 'hidden' && (!props.fullscreenOnly || mode === 'large')"
    class="location-card-box"
    :class="['mode-' + mode, { 'is-mobile-fullscreen': props.fullscreenOnly }]"
    role="region"
    aria-label="地点原图"
  >
    <div v-if="mode !== 'compact'" class="card-art-wrap" @click="mode === 'small' && expandCurrent()">
      <img
        v-if="!imgError"
        :key="imgSrc" :src="imgSrc"
        :alt="`地点 ${formatLocNumber(loc.id)} 原图`"
        class="vantage-card-img"
        :class="{ calibrated: store.cardFilterEnabled }"
        @error="onImageError"
      />
      <div v-else-if="missingPack" class="art-fallback pack-missing-guide">
        <div class="pack-missing-title">尚未导入离线卡图资源包</div>
        <p class="pack-missing-sub">故事书与地图均正常可用；导入一次资源包即可查看全部高清地点牌与原书 PDF。</p>
        <button type="button" class="primary pack-import-cta" @click.stop="mediaPack.openModal()">
          导入离线资源包 →
        </button>
      </div>
      <div v-else class="art-fallback">原图暂不可用，请检查本地资源包</div>
    </div>

    <div class="card-tools">
      <strong class="card-num">{{ formatLocNumber(loc.id) }}</strong>
      <span v-if="store.activeCardContextLabel" class="card-context-pill">
        {{ store.activeCardContextLabel }}
      </span>
      <span
        v-if="loc.region"
        class="card-region-pill"
        :title="`所属区域 ${loc.region}`"
      >
        {{ loc.region }}区
      </span>
      <button
        type="button"
        class="mini-btn"
        :title="store.cardFilterEnabled ? '已开启实拍校准提亮滤镜' : '当前为原始扫描图'"
        @click="store.cardFilterEnabled = !store.cardFilterEnabled"
      >
        {{ store.cardFilterEnabled ? '☀ 校准亮' : '原图' }}
      </button>
      <StampPicker v-if="mode === 'large'" :loc-id="loc.id" placement="up" compact />
      <span v-if="mode === 'large' && !store.isViewingOtherCard && !store.isBrowseMode" class="hint">
        点背景收至左下角
      </span>
      <div class="spacer" />
      <button v-if="mode === 'large'" type="button" class="mini-btn primary" @click="closeLarge">
        {{ store.isViewingOtherCard || store.isBrowseMode ? '关闭' : '收起' }}
      </button>
      <button v-if="mode !== 'large'" type="button" class="mini-btn" aria-label="放大查看" @click="expandCurrent">
        ⤢
      </button>
      <button v-if="mode !== 'large'" type="button" class="mini-btn" aria-label="折叠" @click="toggleCompact">
        {{ mode === 'compact' ? '▴' : '▾' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.card-shade {
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.52);
  backdrop-filter: blur(3px);
  z-index: 35;
}

.card-shade.is-fixed {
  position: fixed;
  z-index: 84;
  background: rgba(10, 15, 28, 0.72);
}

.location-card-box.is-mobile-fullscreen.mode-large {
  position: fixed;
  z-index: 86;
  width: min(560px, calc(100vw - 24px));
  max-height: calc(100dvh - max(24px, env(safe-area-inset-top)) - max(24px, env(safe-area-inset-bottom)));
}

.location-card-box.is-mobile-fullscreen .card-tools {
  padding: 10px 12px;
  gap: 8px;
}

.location-card-box.is-mobile-fullscreen .mini-btn {
  min-height: 36px;
  padding: 6px 12px;
  font-size: 13px;
}

.location-card-box {
  position: absolute;
  z-index: 40;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--card);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  overflow: visible;
  transition: width 0.2s ease, transform 0.2s ease;
}

.mode-small {
  left: 14px;
  bottom: 14px;
  width: 220px;
}

.mode-compact {
  left: 14px;
  bottom: 14px;
  width: 210px;
}

.mode-large {
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: min(560px, calc(100% - 32px));
  max-height: calc(100% - 32px);
  display: flex;
  flex-direction: column;
}

.card-art-wrap {
  cursor: pointer;
  background: #111;
  overflow: hidden;
  border-radius: 13px 13px 0 0;
  flex: 1 1 auto;
}

.mode-large .card-art-wrap {
  cursor: default;
}

.art-fallback {
  padding: 24px 12px;
  text-align: center;
  font-size: 13px;
  color: #cbd5e1;
}

.pack-missing-guide {
  padding: 18px 14px;
  background: linear-gradient(160deg, #17253a, #0f172a);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.pack-missing-title {
  font-weight: 700;
  font-size: 13.5px;
  color: #f8fafc;
}

.pack-missing-sub {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #cbd5e1;
}

.pack-import-cta {
  margin-top: 2px;
  padding: 5px 12px;
  font-size: 12.5px;
}

.card-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 7px 10px;
  background: var(--card);
  border-top: 1px solid var(--border);
  border-radius: 0 0 13px 13px;
}

.mode-compact .card-tools {
  border-top: none;
  border-radius: 13px;
}

.card-context-pill {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
  color: var(--ink);
  background: color-mix(in srgb, var(--ink) 12%, var(--card));
  border: 1px solid color-mix(in srgb, var(--ink) 28%, var(--border));
}

.card-region-pill {
  font-size: 11px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
  color: var(--ink);
}

.card-num {
  font-size: 14px;
  color: var(--ink);
}

.hint {
  font-size: 12px;
  color: var(--muted);
}

.spacer {
  flex: 1;
}

.mini-btn {
  padding: 3px 8px;
  font-size: 12px;
  border-radius: 7px;
}
</style>
