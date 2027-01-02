<script setup>
import { ref, computed, watch } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { explored } from '@/core/atlasGraph.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { LOCATION_STAMPS, getStampDef, stampColor } from '@/core/locationStamps.js';
import AtlasCanvas from '../AtlasCanvas.vue';
import MobileIcon from './MobileIcon.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const atlasRef = ref(null);
const searchQuery = ref('');
const searchOpen = ref(false);
const thumbError = ref(false);
const thumbSrc = ref('');

const searchResults = computed(() => {
  if (!searchQuery.value.trim()) return [];
  return store.searchMap(searchQuery.value).slice(0, 10);
});

const sheetLoc = computed(() => {
  const id = mobile.browseSheetLocId.value;
  if (id == null) return null;
  return store.getSafeLocation(id);
});

const sheetStampId = computed(() =>
  sheetLoc.value ? store.getLocationStamp(sheetLoc.value.id) : null,
);

const missingPack = computed(() => mediaPack.native && !mediaPack.available);
const zoomPercent = computed(() => Math.round((atlasRef.value?.zoom ?? 1) * 100));

watch(
  () => [sheetLoc.value?.id, mediaPack.available, mediaPack.versionTick],
  () => {
    const loc = sheetLoc.value;
    thumbSrc.value = loc ? mediaPack.resolveAsset(loc.thumb || loc.image) : '';
    thumbError.value = !thumbSrc.value;
  },
  { immediate: true },
);

function handleBrowsePick(node) {
  if (!node) {
    mobile.closeBrowseSheet();
    return;
  }
  if (explored(node) && store.canInspectLocationCard(node.id)) {
    mobile.openBrowseSheet(node.id);
    store.requestFly(node.id, Math.max(atlasRef.value?.zoom ?? 0.9, 0.95), false);
  }
}

function pickSearchResult(node) {
  searchQuery.value = '';
  searchOpen.value = false;
  if (typeof document !== 'undefined') document.activeElement?.blur?.();
  mobile.openBrowseSheet(node.id);
  store.requestFly(node.id, 1.15, false);
}

function closeSearchLater() {
  window.setTimeout(() => {
    searchOpen.value = false;
  }, 180);
}

function openFullscreenCard() {
  if (!sheetLoc.value) return;
  store.inspectLocationCard(sheetLoc.value.id);
}
</script>

<template>
  <div class="mobile-browse-map">
    <AtlasCanvas
      ref="atlasRef"
      :on-pick-node="handleBrowsePick"
      hide-controls
      hide-browse-pill
      :on-open-onboarding="() => mobile.startNewAdventure()"
    />

    <!-- Top Floating Safe-Area Bar -->
    <header class="browse-topbar">
      <button
        type="button"
        class="float-back"
        aria-label="返回主屏"
        data-testid="browse-back-home"
        @click="mobile.goHome()"
      >
        <MobileIcon name="back" :size="18" />
      </button>

      <div class="search-wrap">
        <MobileIcon name="search" :size="15" class="search-ico" />
        <input
          v-model="searchQuery"
          class="float-search"
          placeholder="搜索编号 / 区域 / 印章…"
          data-testid="browse-search-input"
          @focus="searchOpen = true"
          @blur="closeSearchLater"
        />
        <div v-if="searchOpen && searchQuery.trim()" class="search-dropdown">
          <button
            v-for="n in searchResults"
            :key="n.id"
            type="button"
            class="search-item"
            @pointerdown.stop.prevent="pickSearchResult(n)"
          >
            <strong>#{{ formatLocNumber(n.id) }}</strong>
            <span v-if="n.region" class="reg-badge">{{ n.region }}</span>
            <span
              v-if="n.stamp && getStampDef(n.stamp)"
              class="stamp-mini"
              :style="{ color: stampColor(n.stamp, store.theme) }"
            >
              {{ getStampDef(n.stamp).label }}
            </span>
          </button>
          <div v-if="searchResults.length === 0" class="search-empty">无匹配已访地点</div>
        </div>
      </div>
    </header>

    <!-- Bottom Floating Controls (when sheet closed) -->
    <div v-if="!sheetLoc" class="browse-foot-bar">
      <span class="browse-status">浏览模式 · 已访 {{ store.graph.stats.visitedCount }} 处</span>
      <div class="zoom-group">
        <button type="button" aria-label="缩小" @click="atlasRef?.zoomOut()">
          <MobileIcon name="minus" :size="15" />
        </button>
        <button type="button" class="zoom-pct" @click="atlasRef?.toggleZoomPreset()">{{ zoomPercent }}%</button>
        <button type="button" aria-label="放大" @click="atlasRef?.zoomIn()">
          <MobileIcon name="plus" :size="15" />
        </button>
        <button type="button" aria-label="居中已访地点" @click="atlasRef?.centerActive()">
          <MobileIcon name="target" :size="15" />
        </button>
      </div>
    </div>

    <!-- Native BottomSheet Node Preview Drawer -->
    <section
      v-if="sheetLoc"
      class="node-sheet"
      role="region"
      aria-label="地点图鉴预览"
      data-testid="browse-node-sheet"
    >
      <div class="sheet-grab" />
      <div class="sheet-main">
        <button
          type="button"
          class="sheet-thumb"
          aria-label="展开全屏原图"
          @click="openFullscreenCard"
        >
          <img
            v-if="!thumbError"
            :src="thumbSrc"
            :alt="`地点 ${formatLocNumber(sheetLoc.id)}`"
            class="vantage-card-img"
            :class="{ calibrated: store.cardFilterEnabled }"
            @error="thumbError = true"
          />
          <span v-else class="thumb-fallback">{{ missingPack ? '缺包' : '无图' }}</span>
        </button>

        <div class="sheet-info">
          <div class="sheet-title-row">
            <strong class="sheet-loc-num">地点 #{{ formatLocNumber(sheetLoc.id) }}</strong>
            <span v-if="sheetLoc.region" class="reg-badge">{{ sheetLoc.region }}</span>
            <button
              type="button"
              class="sheet-close"
              aria-label="收起预览"
              @click="mobile.closeBrowseSheet()"
            >
              <MobileIcon name="close" :size="15" />
            </button>
          </div>

          <!-- Quick 6 Geometric Stamps -->
          <div class="sheet-stamps" role="group" aria-label="快速切换印章">
            <button
              v-for="s in LOCATION_STAMPS"
              :key="s.id"
              type="button"
              class="stamp-btn"
              :class="{ on: sheetStampId === s.id }"
              :style="{ '--st-color': stampColor(s.id, store.theme) }"
              :aria-label="s.label"
              @click="store.setLocationStamp(sheetLoc.id, s.id)"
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
      </div>

      <div class="sheet-actions">
        <button
          type="button"
          class="sheet-sub-btn"
          @click="store.cardFilterEnabled = !store.cardFilterEnabled"
        >
          <MobileIcon name="sun" :size="15" />
          <span>{{ store.cardFilterEnabled ? '校准亮' : '原图' }}</span>
        </button>
        <button
          type="button"
          class="primary sheet-full-btn"
          data-testid="browse-open-fullscreen"
          @click="openFullscreenCard"
        >
          <MobileIcon name="expand" :size="15" />
          <span>展开全屏原图</span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.mobile-browse-map {
  position: relative;
  width: 100%;
  height: 100dvh;
  background: var(--bg);
  overflow: hidden;
}

.browse-topbar {
  position: absolute;
  top: max(10px, env(safe-area-inset-top));
  left: 12px;
  right: 12px;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.browse-topbar > * {
  pointer-events: auto;
}

.float-back {
  width: 40px;
  height: 40px;
  padding: 0;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(10px);
  border: 1px solid var(--border);
  color: var(--ink);
  box-shadow: var(--shadow);
  flex: 0 0 auto;
}

.search-wrap {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
}

.search-ico {
  position: absolute;
  left: 13px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--muted);
  pointer-events: none;
  z-index: 2;
}

.float-search {
  width: 100%;
  height: 40px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(10px);
  border: 1px solid var(--border);
  padding: 0 14px 0 36px;
  font-size: 13.5px;
  box-shadow: var(--shadow);
  outline: none;
}

.float-search:focus {
  border-color: var(--ink);
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 6px;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.2);
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 260px;
  overflow-y: auto;
}

.search-item {
  justify-content: flex-start;
  gap: 8px;
  min-height: 38px;
  padding: 6px 10px;
  border: none;
  background: transparent;
}

.search-item:hover {
  background: var(--shade);
}

.search-empty {
  padding: 10px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}

.reg-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--page);
  font-size: 11px;
  font-weight: 800;
}

.stamp-mini {
  margin-left: auto;
  font-size: 12px;
  font-weight: 700;
}

.browse-foot-bar {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: max(14px, env(safe-area-inset-bottom));
  z-index: 28;
  padding: 7px 9px 7px 14px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(10px);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.browse-status {
  font-size: 12px;
  font-weight: 750;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zoom-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.zoom-group button {
  min-width: 34px;
  height: 34px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: var(--card);
  color: var(--ink);
}

/* Native BottomSheet */
.node-sheet {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: max(12px, env(safe-area-inset-bottom));
  z-index: 32;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 20px;
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 12px 32px rgba(77, 60, 40, 0.22);
}

.sheet-grab {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: var(--border);
  margin: 0 auto;
}

.sheet-main {
  display: flex;
  align-items: center;
  gap: 11px;
}

.sheet-thumb {
  width: 96px;
  height: 66px;
  padding: 0;
  border-radius: 11px;
  overflow: hidden;
  background: #1b1814;
  border: 1.5px solid var(--border);
  flex: 0 0 auto;
}

.sheet-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 0;
}

.thumb-fallback {
  font-size: 12px;
  color: #cbd5e1;
}

.sheet-info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sheet-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sheet-loc-num {
  font-size: 15px;
  font-weight: 850;
  color: var(--ink);
}

.sheet-close {
  margin-left: auto;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 999px;
}

.sheet-stamps {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 4px;
}

.stamp-btn {
  height: 32px;
  padding: 0;
  border-radius: 8px;
  background: var(--page);
  border: 1px solid var(--border);
  color: var(--st-color);
}

.stamp-btn.on {
  background: color-mix(in srgb, var(--st-color) 18%, var(--card));
  border-color: var(--st-color);
}

.stamp-svg {
  width: 15px;
  height: 15px;
}

.sheet-actions {
  display: flex;
  gap: 8px;
}

.sheet-sub-btn {
  min-height: 40px;
  padding: 0 13px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 750;
  color: var(--ink);
  background: var(--card);
}

.sheet-full-btn {
  flex: 1 1 auto;
  min-height: 40px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 800;
}
</style>
