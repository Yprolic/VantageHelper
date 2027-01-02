<script setup>
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { dataUrl } from '@/platform/index.js';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const logIcon = dataUrl('icons/mobile/tab-log.webp');
const bookIcon = dataUrl('icons/mobile/tab-book.webp');
const sessionIcon = dataUrl('icons/mobile/tab-session.webp');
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
  background: var(--mobile-bar-bg, #f3edde);
  border-top: 1px solid rgba(144, 116, 77, 0.12);
  padding: 5px 10px max(8px, env(safe-area-inset-bottom));
  box-shadow: 0 -4px 14px rgba(77, 60, 40, 0.05);
}

:root[data-theme='light'] .mobile-tab-bar {
  --mobile-bar-bg: #f8fbff;
  border-top-color: rgba(127, 151, 185, 0.14);
  box-shadow: 0 -4px 14px rgba(20, 53, 97, 0.05);
}

:root[data-theme='dark'] .mobile-tab-bar {
  --mobile-bar-bg: #111b33;
  border-top-color: rgba(162, 202, 250, 0.1);
  box-shadow: 0 -6px 20px rgba(0, 0, 0, 0.36);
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
  border-radius: 9px;
  overflow: hidden;
  border: 1.5px solid color-mix(in srgb, var(--border) 75%, transparent);
  background: var(--card);
  transition: transform 0.16s ease, border-color 0.16s ease;
}

.tab-btn.active .tab-ico {
  border-color: var(--ink);
  transform: translateY(-1px);
  box-shadow: 0 3px 8px color-mix(in srgb, var(--ink) 20%, transparent);
}

.tab-ico img {
  width: 100%;
  height: 100%;
  object-fit: cover;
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
  border: 3px solid var(--mobile-bar-bg, #f3edde);
  background: #0e444a;
  box-shadow:
    0 5px 14px rgba(14, 68, 74, 0.28),
    0 0 0 1.5px rgba(197, 155, 56, 0.55);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}

:root[data-theme='dark'] .tab-book-fab {
  box-shadow:
    0 6px 18px rgba(0, 0, 0, 0.5),
    0 0 0 1.5px rgba(223, 183, 83, 0.58);
}

.center-tab.active .tab-book-fab {
  transform: translateY(-1px) scale(1.02);
  box-shadow:
    0 6px 16px rgba(14, 68, 74, 0.34),
    0 0 0 2px #c59b38;
}

:root[data-theme='dark'] .center-tab.active .tab-book-fab {
  box-shadow:
    0 7px 20px rgba(56, 189, 248, 0.24),
    0 0 0 2px #dfb753;
}

.tab-book-fab img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.tab-label {
  font-size: 11px;
  font-weight: 800;
  line-height: 1.1;
}
</style>
