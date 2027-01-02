<script setup>
import { computed } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { dataUrl } from '@/platform/index.js';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const isDark = computed(() => store.theme === 'dark');
const logIcon = computed(() => dataUrl(isDark.value ? 'icons/mobile/tab-log-dark.webp' : 'icons/mobile/tab-log.webp'));
const bookIcon = computed(() =>
  dataUrl(isDark.value ? 'icons/mobile/tab-book-dark.webp' : 'icons/mobile/tab-book.webp'),
);
const sessionIcon = computed(() =>
  dataUrl(isDark.value ? 'icons/mobile/tab-session-dark.webp' : 'icons/mobile/tab-session.webp'),
);
</script>

<template>
  <nav class="mobile-tab-bar" role="tablist" aria-label="局内主导航">
    <!-- Left Tab: Log -->
    <button
      type="button"
      role="tab"
      class="tab-btn"
      :class="{ active: store.activeTab === 'log' }"
      :aria-selected="store.activeTab === 'log'"
      data-testid="mobile-tab-log"
      @click="mobile.switchPlayTab('log')"
    >
      <span class="tab-ico">
        <img :src="logIcon" alt="" />
      </span>
      <span class="tab-label">日志</span>
    </button>

    <!-- Center Primary Tab: Book (Icon B Elevated Circular Medallion) -->
    <button
      type="button"
      role="tab"
      class="tab-btn center-tab"
      :class="{ active: store.activeTab === 'book' }"
      :aria-selected="store.activeTab === 'book'"
      data-testid="mobile-tab-book"
      @click="mobile.switchPlayTab('book')"
    >
      <span class="tab-fab tab-book-fab">
        <img :src="bookIcon" alt="" />
      </span>
      <span class="tab-label">读书</span>
    </button>

    <!-- Right Tab: Session -->
    <button
      type="button"
      role="tab"
      class="tab-btn"
      :class="{ active: store.activeTab === 'session' }"
      :aria-selected="store.activeTab === 'session'"
      data-testid="mobile-tab-session"
      @click="mobile.switchPlayTab('session')"
    >
      <span class="tab-ico">
        <img :src="sessionIcon" alt="" />
      </span>
      <span class="tab-label">对局</span>
    </button>
  </nav>
</template>

<style scoped>
.mobile-tab-bar {
  position: relative;
  z-index: 40;
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: 1fr 1.18fr 1fr;
  align-items: end;
  background: var(--mobile-bar-bg, var(--card));
  border-top: none;
  padding: 6px 10px max(8px, env(safe-area-inset-bottom));
  box-shadow: 0 -10px 24px -8px rgba(77, 60, 40, 0.08);
}

:root[data-theme='light'] .mobile-tab-bar {
  --mobile-bar-bg: var(--card);
  border-top: none;
  box-shadow: 0 -10px 24px -8px rgba(20, 53, 97, 0.08);
}

:root[data-theme='dark'] .mobile-tab-bar {
  --mobile-bar-bg: var(--card);
  border-top: none;
  box-shadow: 0 -12px 28px -8px rgba(0, 0, 0, 0.42);
}

.tab-btn {
  border: none;
  background: transparent;
  box-shadow: none;
  padding: 2px 4px 1px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
  color: var(--muted);
  min-height: 46px;
}

.tab-btn:hover:not(:disabled) {
  box-shadow: none;
  filter: none;
}

.tab-btn.active {
  color: var(--ink);
}

.tab-ico {
  width: 28px;
  height: 28px;
  border-radius: 0;
  overflow: visible;
  border: none;
  background: transparent;
  opacity: 0.72;
  transition: transform 0.16s ease, opacity 0.16s ease, filter 0.16s ease;
}

.tab-btn.active .tab-ico {
  opacity: 1;
  transform: translateY(-1px) scale(1.06);
  filter: drop-shadow(0 3px 6px color-mix(in srgb, var(--ink) 22%, transparent));
}

.tab-ico img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.center-tab {
  position: relative;
}

/* Converged 10-12px protrusion so upper deck buttons always keep >=8px clear gap */
.tab-book-fab {
  width: 48px;
  height: 48px;
  margin-top: -12px;
  border-radius: 999px;
  overflow: hidden;
  border: 3px solid var(--mobile-bar-bg, var(--card));
  background: transparent;
  box-shadow: 0 5px 14px rgba(14, 68, 74, 0.24);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}

:root[data-theme='dark'] .tab-book-fab {
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
}

.center-tab.active .tab-book-fab {
  transform: translateY(-1px) scale(1.03);
  box-shadow:
    0 6px 16px rgba(14, 68, 74, 0.3),
    0 0 0 1.5px rgba(197, 155, 56, 0.65);
}

:root[data-theme='dark'] .center-tab.active .tab-book-fab {
  box-shadow:
    0 7px 20px rgba(56, 189, 248, 0.22),
    0 0 0 1.5px rgba(223, 183, 83, 0.72);
}

.tab-book-fab img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.tab-label {
  font-size: 11px;
  font-weight: 800;
  line-height: 1.1;
}
</style>
