<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { getStampDef, stampColor } from '@/core/locationStamps.js';
import { dataUrl } from '@/platform/index.js';
import AtlasCanvas from './components/AtlasCanvas.vue';
import LocationCardViewer from './components/LocationCardViewer.vue';
import StoryReader from './components/StoryReader.vue';
import ExploreLog from './components/ExploreLog.vue';
import SessionPanel from './components/SessionPanel.vue';
import ActionDock from './components/ActionDock.vue';
import MediaPackModal from './components/MediaPackModal.vue';
import MobileShell from './components/mobile/MobileShell.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);
const brandIconUrl = dataUrl('icons/icon-192.png');
const searchInput = ref(null);
const searchQuery = ref('');
const searchOpen = ref(false);

const searchResults = computed(() => {
  if (!searchQuery.value.trim()) return [];
  return store.searchMap(searchQuery.value).slice(0, 12);
});

function pickSearchResult(node) {
  searchQuery.value = '';
  searchOpen.value = false;
  store.selectedNodeId = node.id;
  store.requestFly(node.id, 1.2, false);
}

function handleKey(event) {
  if (event.key === 'Escape') {
    if (mobile.isMobile.value) {
      mobile.handleBack();
      return;
    }
    store.cardExpandedId = null;
    store.selectedNodeId = null;
    searchInput.value?.blur();
    searchOpen.value = false;
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    if (mobile.isMobile.value) return;
    event.preventDefault();
    store.cardExpandedId = null;
    searchInput.value?.focus();
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKey);
  mobile.unmount();
});
onMounted(() => {
  window.addEventListener('keydown', handleKey);
  mobile.mount();
  store.init();
});
</script>

<template>
  <!-- #3 Global SVG Filter for real-time physical-card brightness calibration (zero mutation of originals) -->
  <svg width="0" height="0" style="position: absolute; pointer-events: none" aria-hidden="true">
    <defs>
      <filter id="vantage-card-filter" color-interpolation-filters="sRGB">
        <feComponentTransfer>
          <feFuncR type="gamma" amplitude="1.03" exponent="0.68" offset="0.03" />
          <feFuncG type="gamma" amplitude="1.00" exponent="0.69" offset="0.03" />
          <feFuncB type="gamma" amplitude="0.93" exponent="0.72" offset="0.025" />
        </feComponentTransfer>
      </filter>
    </defs>
  </svg>

  <div v-if="store.loadError" class="loading-screen">
    <h2>数据加载失败</h2>
    <p>{{ store.loadError }}</p>
  </div>

  <div v-else-if="!store.ready" class="loading-screen">
    <p>正在加载《万境奇旅》星图与故事书数据…</p>
  </div>

  <MobileShell v-else-if="mobile.isMobile.value" />

  <div v-else class="app-shell">
    <!-- Left / Top: Fixed-height Map Pane (#1 zero height jitter) -->
    <main class="map-pane">
      <AtlasCanvas />

      <!-- Floating Top Header -->
      <header class="map-header">
        <strong class="brand">
          <img :src="brandIconUrl" alt="VantageHelper" class="brand-icon" />
          万境奇旅
        </strong>

        <div class="finder-box">
          <input
            ref="searchInput"
            v-model="searchQuery"
            placeholder="搜索编号 / 区域 / 印章"
            @focus="searchOpen = true"
            @blur="setTimeout(() => (searchOpen = false), 180)"
          />
          <div v-if="searchOpen && searchQuery.trim()" class="finder-dropdown">
            <button
              v-for="n in searchResults"
              :key="n.id"
              type="button"
              class="finder-item"
              @mousedown.prevent="pickSearchResult(n)"
            >
              <strong>{{ formatLocNumber(n.id) }}</strong>
              <span v-if="n.region" class="finder-region" :title="`区域 ${n.region}`">{{ n.region }}</span>
              <span
                v-if="n.stamp && getStampDef(n.stamp)"
                class="finder-stamp"
                :style="{ color: stampColor(n.stamp, store.theme) }"
                :title="getStampDef(n.stamp).label"
              >
                <svg viewBox="0 0 24 24" class="finder-stamp-svg" aria-hidden="true">
                  <path
                    :d="getStampDef(n.stamp).svgPath"
                    :fill="n.stamp === 'circle' ? 'none' : 'currentColor'"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linejoin="round"
                  />
                  <circle v-if="n.stamp === 'circle'" cx="12" cy="12" r="2.6" fill="currentColor" />
                </svg>
                {{ getStampDef(n.stamp).label }}
              </span>
              <span v-if="n.tags?.length" class="finder-tag">{{ n.tags[0] }}</span>
            </button>
            <div v-if="searchResults.length === 0" class="finder-empty">无匹配已探索节点</div>
          </div>
        </div>

        <div class="seg mode-seg" role="group" aria-label="地图视图模式">
          <button type="button" :class="{ on: store.mode === 'session' }" @click="store.setMode('session')">
            仅本局
          </button>
          <button type="button" :class="{ on: store.mode === 'global' }" @click="store.setMode('global')">
            跨局叠加
          </button>
          <button type="button" :class="{ on: store.mode === 'browse' }" @click="store.setMode('browse')">
            浏览
          </button>
        </div>

        <div class="seg">
          <button type="button" :class="{ on: store.theme === 'warm' }" @click="store.setTheme('warm')">暖</button>
          <button type="button" :class="{ on: store.theme === 'light' }" @click="store.setTheme('light')">亮</button>
          <button type="button" :class="{ on: store.theme === 'dark' }" @click="store.setTheme('dark')">暗</button>
        </div>
      </header>

      <LocationCardViewer />
    </main>

    <!-- Right / Bottom: Fixed-height Side Pane with Independent Scroll (#1, #16.5) -->
    <aside class="side-pane" @pointerdown="store.cardExpandedId = null">
      <nav class="side-nav">
        <button type="button" :class="{ on: store.activeTab === 'log' }" @click="store.setTab('log')">日志</button>
        <button type="button" :class="{ on: store.activeTab === 'book' }" @click="store.setTab('book')">故事书</button>
        <button type="button" :class="{ on: store.activeTab === 'session' }" @click="store.setTab('session')">
          对局
        </button>
      </nav>

      <div class="side-body">
        <StoryReader v-if="store.activeTab === 'book'" />
        <ExploreLog v-else-if="store.activeTab === 'log'" />
        <SessionPanel v-else />
      </div>

      <footer v-if="store.activeTab === 'book' && store.openingState.step === null" class="side-footer">
        <ActionDock />
      </footer>
    </aside>
  </div>

  <MediaPackModal />

  <div v-if="store.toastMessage" class="toast-banner" :class="{ 'mobile-toast': mobile.isMobile.value }" role="status">
    {{ store.toastMessage }}
  </div>
</template>

<style scoped>
.loading-screen {
  height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--muted);
}

.map-header {
  position: absolute;
  top: 12px;
  left: 12px;
  right: 12px;
  z-index: 24;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  pointer-events: none;
}

.map-header > * {
  pointer-events: auto;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--glass);
  backdrop-filter: blur(8px);
  color: var(--ink);
  font-size: 14.5px;
}

.brand-icon {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  object-fit: cover;
  display: block;
}

.finder-box {
  position: relative;
  flex: 1 1 160px;
  max-width: 240px;
}

.finder-box input {
  width: 100%;
  background: var(--glass);
  backdrop-filter: blur(8px);
  padding: 6px 10px;
  font-size: 13px;
}

.finder-dropdown {
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  right: 0;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 5px;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.2);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.finder-item {
  justify-content: flex-start;
  padding: 6px 8px;
  font-size: 13px;
  border: none;
  background: transparent;
}

.finder-item:hover {
  background: var(--shade);
}

.finder-tag {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--muted);
}

.finder-region {
  font-size: 11.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
  min-width: 22px;
  text-align: center;
}

.finder-stamp {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11.5px;
  font-weight: 700;
}

.finder-stamp-svg {
  width: 13px;
  height: 13px;
}

.finder-empty {
  padding: 8px;
  font-size: 12.5px;
  color: var(--muted);
  text-align: center;
}
</style>
