<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { formatLocNumber } from '@/core/dataStore.js';
import { dataUrl } from '@/platform/index.js';
import MobileIcon from './MobileIcon.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const isDark = computed(() => store.theme === 'dark');
const brandIconUrl = computed(() =>
  dataUrl(isDark.value ? 'icons/mobile/home-logo-dark.webp' : 'icons/mobile/home-logo.webp'),
);
// Primary CTA card always uses a dark-teal / deep-ocean surface, so the luminous dark variant pops on all 3 themes
const adventureIconUrl = computed(() => dataUrl('icons/mobile/home-adventure-dark.webp'));
const atlasIconUrl = computed(() =>
  dataUrl(isDark.value ? 'icons/mobile/home-atlas-dark.webp' : 'icons/mobile/home-atlas.webp'),
);

const elapsedText = ref('00:00:00');
let clockTimer = null;

function updateClock() {
  const sec = Math.floor(store.sessionStore.getElapsedSec());
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  elapsedText.value = `${h}:${m}:${s}`;
}

onMounted(() => {
  updateClock();
  clockTimer = setInterval(updateClock, 1000);
});
onBeforeUnmount(() => clearInterval(clockTimer));

const hasActiveSession = computed(() => {
  const s = store.activeSession;
  return Boolean(s && s.status === 'active' && !s.ending);
});

const activeCharacterName = computed(() => {
  const cid = store.activePlayer?.characterId;
  if (!cid) return '';
  return store.characters.find((c) => Number(c.id) === Number(cid))?.name || '';
});

const archivedSessions = computed(() => store.sessions.filter((s) => s.status !== 'active' || s.ending));
const showPackControls = computed(() => mediaPack.canManage);

function pickSessionFromHistory(sessionId) {
  store.switchSession(sessionId);
  mobile.closeHistorySheet();
  mobile.enterPlay({ tab: 'book', subView: 'card' });
}
</script>

<template>
  <div class="mobile-home">
    <!-- Pure Warm Swiss Contour Hero -->
    <div class="home-hero">
      <svg class="contour-bg" viewBox="0 0 390 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <g fill="none" stroke="currentColor" stroke-width="1.1">
          <ellipse cx="195" cy="182" rx="78" ry="54" opacity="0.22" />
          <ellipse cx="195" cy="182" rx="120" ry="84" opacity="0.17" />
          <ellipse cx="195" cy="182" rx="166" ry="118" opacity="0.13" />
          <ellipse cx="195" cy="182" rx="214" ry="154" opacity="0.09" />
          <path d="M-20 84 Q 95 40, 195 74 T 410 66" opacity="0.16" />
          <path d="M-20 266 Q 112 298, 210 258 T 410 280" opacity="0.14" />
          <circle cx="88" cy="110" r="2.8" fill="currentColor" opacity="0.28" />
          <circle cx="312" cy="128" r="2.4" fill="currentColor" opacity="0.24" />
          <circle cx="294" cy="244" r="2.8" fill="currentColor" opacity="0.2" />
        </g>
      </svg>

      <!-- Top Safe-Area Toolbar -->
      <header class="home-top-tools">
        <button
          v-if="showPackControls"
          type="button"
          class="pack-pill"
          :class="{ ready: mediaPack.available }"
          @click="mediaPack.openModal()"
        >
          <span class="pack-dot" />
          <span>
            {{
              mediaPack.isChecking
                ? '检测资源包…'
                : mediaPack.available
                  ? '资源包已就绪'
                  : '未导入资源包'
            }}
          </span>
        </button>
        <span v-else class="home-top-spacer" />

        <div class="theme-seg" role="group" aria-label="外观主题">
          <button type="button" :class="{ on: store.theme === 'warm' }" @click="store.setTheme('warm')">暖</button>
          <button type="button" :class="{ on: store.theme === 'light' }" @click="store.setTheme('light')">亮</button>
          <button type="button" :class="{ on: store.theme === 'dark' }" @click="store.setTheme('dark')">暗</button>
        </div>
      </header>

      <!-- Brand Centerpiece -->
      <div class="home-brand-wrap">
        <div class="home-logo">
          <img :src="brandIconUrl" alt="万境奇旅 Logo" />
        </div>
        <h1 class="home-title">万境奇旅</h1>
        <p class="home-subtitle">VantageHelper · 掌中探险书与星图</p>
      </div>
    </div>

    <!-- Lower Thumb Action Zone -->
    <main class="home-actions">
      <!-- Lightweight Continue Card (Active Session) -->
      <button
        v-if="hasActiveSession"
        type="button"
        class="resume-card"
        data-testid="mobile-home-continue"
        @click="mobile.continueAdventure()"
      >
        <div class="resume-meta">
          <span class="resume-k">进行中的冒险</span>
          <strong class="resume-v">
            <template v-if="store.currentLocId != null">地点 #{{ formatLocNumber(store.currentLocId) }}</template>
            <template v-else>待完成开局着陆</template>
            <template v-if="activeCharacterName"> · {{ activeCharacterName }}</template>
          </strong>
          <span class="resume-clock">{{ elapsedText }}</span>
        </div>
        <span class="resume-go">
          <span>继续</span>
          <MobileIcon name="arrow-right" :size="14" />
        </span>
      </button>

      <!-- Entry 1: New Adventure -->
      <button
        type="button"
        class="hero-entry primary-entry"
        data-testid="mobile-home-new-adventure"
        @click="mobile.startNewAdventure()"
      >
        <div class="entry-ico">
          <img :src="adventureIconUrl" alt="新的冒险" />
        </div>
        <div class="entry-txt">
          <strong>新的冒险</strong>
          <span>进入竖屏开局指引 · 角色与双骰着陆</span>
        </div>
        <MobileIcon name="arrow-right" :size="18" class="entry-arr" />
      </button>

      <!-- Entry 2: Browse Atlas Map -->
      <button
        type="button"
        class="hero-entry secondary-entry"
        data-testid="mobile-home-browse-map"
        @click="mobile.openBrowseMap()"
      >
        <div class="entry-ico">
          <img :src="atlasIconUrl" alt="浏览地图" />
        </div>
        <div class="entry-txt">
          <strong>浏览地图</strong>
          <span>全图鉴赏 · 已访 {{ store.globalVisitedCount }} 处地点与几何印章</span>
        </div>
        <MobileIcon name="arrow-right" :size="18" class="entry-arr" />
      </button>

      <!-- Bottom Light Footer Links -->
      <footer class="home-foot">
        <button
          type="button"
          class="foot-link"
          data-testid="mobile-home-history"
          @click="mobile.openHistorySheet()"
        >
          历史归档对局 ({{ archivedSessions.length }})
        </button>
        <button
          v-if="showPackControls"
          type="button"
          class="foot-link"
          @click="mediaPack.openModal()"
        >
          离线资源包管理
        </button>
      </footer>
    </main>

    <!-- Compact History / Session Switcher BottomSheet -->
    <div
      v-if="mobile.historySheetOpen.value"
      class="sheet-backdrop"
      @click.self="mobile.closeHistorySheet()"
    >
      <section class="history-sheet" role="dialog" aria-modal="true" aria-label="对局列表">
        <div class="sheet-grab" />
        <div class="sheet-head">
          <strong>全部对局记录 ({{ store.sessions.length }})</strong>
          <button type="button" class="sheet-close" aria-label="关闭" @click="mobile.closeHistorySheet()">
            <MobileIcon name="close" :size="16" />
          </button>
        </div>

        <div v-if="store.sessions.length === 0" class="sheet-empty">暂无对局记录</div>
        <div v-else class="session-list">
          <button
            v-for="s in store.sessions"
            :key="s.id"
            type="button"
            class="session-row"
            :class="{ current: s.id === store.activeSession?.id }"
            @click="pickSessionFromHistory(s.id)"
          >
            <div class="session-row-main">
              <div class="session-row-title">
                <strong>{{ s.name }}</strong>
                <span v-if="s.ending || s.status !== 'active'" class="badge-archived">已归档</span>
                <span v-else-if="s.id === store.activeSession?.id" class="badge-active">当前</span>
              </div>
              <span class="session-row-sub">
                已访 {{ s.visitedLocations?.length || 0 }} 处地点 · {{ s.players?.length || 1 }} 人
              </span>
            </div>
            <MobileIcon name="chevron-right" :size="16" class="session-row-arr" />
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.mobile-home {
  position: relative;
  width: 100%;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
  overflow: hidden;
}

.home-hero {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  padding: max(14px, env(safe-area-inset-top)) 16px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  background: linear-gradient(180deg, var(--page) 0%, var(--bg) 100%);
  overflow: hidden;
}

.contour-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: #90744d;
  pointer-events: none;
}

:root[data-theme='light'] .contour-bg {
  color: #64748b;
}

:root[data-theme='dark'] .contour-bg {
  color: #7dd3fc;
}

.home-top-tools {
  position: relative;
  z-index: 2;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.home-top-spacer {
  flex: 1;
}

.pack-pill {
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: var(--card);
  border: 1px solid rgba(197, 155, 56, 0.45);
  color: #9a6e1c;
  min-height: 32px;
}

.pack-pill.ready {
  border-color: rgba(35, 138, 87, 0.35);
  color: #238a57;
}

:root[data-theme='dark'] .pack-pill {
  color: #dfb753;
}

:root[data-theme='dark'] .pack-pill.ready {
  color: #38ac72;
}

.pack-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: currentColor;
}

.theme-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 4px rgba(77, 60, 40, 0.06);
}

.theme-seg button {
  border: none;
  background: transparent;
  padding: 4px 11px;
  min-height: 28px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: var(--muted);
  box-shadow: none;
}

.theme-seg button.on {
  background: var(--ink);
  color: var(--page);
}

.home-brand-wrap {
  position: relative;
  z-index: 2;
  margin: auto 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
}

.home-logo {
  width: 82px;
  height: 82px;
  border-radius: 0;
  overflow: visible;
  border: none;
  box-shadow: none;
  background: transparent;
  filter: drop-shadow(0 8px 16px rgba(77, 60, 40, 0.14));
}

:root[data-theme='dark'] .home-logo {
  filter: drop-shadow(0 8px 18px rgba(0, 0, 0, 0.45));
}

.home-logo img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.home-title {
  margin: 4px 0 0;
  font-size: 24px;
  font-weight: 900;
  color: var(--ink);
  letter-spacing: 0.06em;
  line-height: 1.2;
}

.home-subtitle {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  font-weight: 600;
}

.home-actions {
  flex: 0 0 auto;
  padding: 12px 16px max(16px, env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 11px;
  background: var(--bg);
}

.resume-card {
  width: 100%;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid rgba(197, 155, 56, 0.5);
  background: var(--card);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  box-shadow: 0 4px 12px rgba(77, 60, 40, 0.08);
}

.resume-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.resume-k {
  font-size: 11px;
  font-weight: 700;
  color: #9a6e1c;
}

:root[data-theme='dark'] .resume-k {
  color: #dfb753;
}

.resume-v {
  font-size: 14px;
  font-weight: 800;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
}

.resume-clock {
  font-size: 11.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.resume-go {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 7px 14px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--page);
  font-size: 12.5px;
  font-weight: 800;
}

.hero-entry {
  width: 100%;
  min-height: 74px;
  padding: 13px 14px;
  border-radius: 18px;
  display: flex;
  align-items: center;
  gap: 13px;
  text-align: left;
  white-space: normal;
  box-shadow: 0 5px 14px rgba(77, 60, 40, 0.09);
}

.primary-entry {
  background: #0e444a;
  border: 1px solid #0e444a;
  color: #fffbf2;
}

:root[data-theme='dark'] .primary-entry {
  background: linear-gradient(135deg, #164f68, #0e384b);
  border-color: rgba(125, 211, 252, 0.42);
  color: #f0f9ff;
}

.secondary-entry {
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--text);
}

.entry-ico {
  width: 48px;
  height: 48px;
  border-radius: 0;
  overflow: visible;
  flex: 0 0 auto;
  border: none;
  box-shadow: none;
  background: transparent;
}

.entry-ico img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.entry-txt {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.entry-txt strong {
  font-size: 16px;
  font-weight: 850;
  line-height: 1.25;
}

.secondary-entry .entry-txt strong {
  color: var(--ink);
}

.entry-txt span {
  font-size: 12px;
  opacity: 0.84;
  line-height: 1.35;
}

.entry-arr {
  opacity: 0.72;
  flex: 0 0 auto;
}

.home-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.foot-link {
  border: none;
  background: transparent;
  padding: 6px 4px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--muted);
  box-shadow: none;
}

.foot-link:hover:not(:disabled) {
  box-shadow: none;
  color: var(--ink);
}

/* History BottomSheet */
.sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: 75;
  background: rgba(15, 23, 42, 0.5);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: flex-end;
}

.history-sheet {
  width: 100%;
  max-height: 76dvh;
  background: var(--card);
  border-top: none;
  border-top-left-radius: 22px;
  border-top-right-radius: 22px;
  padding: 10px 16px max(16px, env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.22);
}

.sheet-grab {
  width: 38px;
  height: 4px;
  border-radius: 999px;
  background: var(--border);
  margin: 0 auto;
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--ink);
  font-size: 15px;
}

.sheet-close {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 999px;
}

.sheet-empty {
  text-align: center;
  padding: 20px;
  color: var(--muted);
  font-size: 13px;
}

.session-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
}

.session-row {
  width: 100%;
  padding: 12px 13px;
  border-radius: 13px;
  background: var(--page);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  white-space: normal;
}

.session-row.current {
  border-color: var(--ink);
  background: var(--shade);
}

.session-row-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.session-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.session-row-sub {
  font-size: 12px;
  color: var(--muted);
}

.badge-archived,
.badge-active {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
}

.badge-archived {
  background: var(--shade);
  color: var(--muted);
  border: 1px solid var(--border);
}

.badge-active {
  background: var(--ink);
  color: var(--page);
}

.session-row-arr {
  color: var(--ink);
}
</style>
