<script setup>
import { ref, computed, watch } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import { useCardImage } from '@/composables/useCardImage.js';
import { BOOK_LABELS, DIR_LABELS, formatLocNumber } from '@/core/dataStore.js';
import { skills, verbs } from '@/core/art.js';
import { parseChoiceBlock, BOOK_META } from '@/core/storyFormat.js';
import AtlasCanvas from '../AtlasCanvas.vue';
import CostStrip from '../CostStrip.vue';
import StoryTokens from '../StoryTokens.vue';
import StampPicker from '../StampPicker.vue';
import MobileIcon from './MobileIcon.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);

const playAtlasRef = ref(null);
const fullscreenAtlasRef = ref(null);

// Card artwork display (unified Android Tauri protocol + IPC fallback + async mediaPack readiness)
const loc = computed(() => store.currentSafeLocation);
const {
  imgSrc,
  imgError,
  imgLoading,
  missingPack,
  onImgError: onCardImgError,
  retry: retryCardImg,
} = useCardImage(loc, { preferThumb: false, mediaPack });

// D-Pad exit helpers (keys match DataStore.getLocationSafeSummary().exits)
const DIRS = [
  { dir: 'north', cls: 'up', icon: 'tri-up', label: '向北' },
  { dir: 'west', cls: 'left', icon: 'tri-left', label: '向西' },
  { dir: 'east', cls: 'right', icon: 'tri-right', label: '向东' },
  { dir: 'south', cls: 'down', icon: 'tri-down', label: '向南' },
];

function exitInfo(dir) {
  return loc.value?.exits?.[dir] || null;
}

function exitEnabled(dir) {
  const ex = exitInfo(dir);
  return Boolean(ex && (ex.availability === 'direct_adjacent' || ex.availability === 'storybook'));
}

function exitIsStar(dir) {
  return exitInfo(dir)?.availability === 'storybook';
}

function exitShortText(dir) {
  const ex = exitInfo(dir);
  if (!ex) return '';
  if (ex.availability === 'direct_adjacent') return formatLocNumber(ex.destination);
  if (ex.availability === 'storybook') return '星号离开';
  return '';
}

function handlePivotClick() {
  if (store.currentLocId == null) return;
  if (mobile.playSubView.value === 'map') {
    store.requestFly(store.currentLocId, 1, false);
  } else {
    store.inspectLocationCard(store.currentLocId);
  }
}

function actionForSkill(bookCode) {
  return loc.value?.actions?.find((a) => a.book === bookCode) || null;
}

// Lookup BottomSheet state
const lookupInput = ref('');
const BOOK_OPTIONS = [
  { key: 'move', label: '移动', color: 'var(--sk-move)' },
  { key: 'look', label: '查看', color: 'var(--sk-look)' },
  { key: 'engage', label: '接触', color: 'var(--sk-engage)' },
  { key: 'help', label: '帮助', color: 'var(--sk-help)' },
  { key: 'take', label: '获取', color: 'var(--sk-take)' },
  { key: 'overpower', label: '压制', color: 'var(--sk-overpower)' },
  { key: 'depart', label: '离开', color: 'var(--sk-depart)' },
  { key: 'secrets', label: '秘密', color: 'var(--sk-secrets)' },
];

function submitLookup() {
  if (!lookupInput.value.trim()) return;
  const val = lookupInput.value.trim();
  lookupInput.value = '';
  mobile.closeLookupSheet();
  store.manualLookup(store.selectedBook, val);
  if (store.openingState.step !== null) {
    mobile.openOnboarding({
      startStep: store.openingState.step >= 2 ? 4 : 1,
      pod: store.openingState.step >= 2 ? store.openingState.step : 2,
      returnTo: 'play',
    });
  }
}

// Reader / Departure state helpers
const s = computed(() => store.readerState);
const revealedEntry = computed(() => s.value.revealedEntry);
const selectedMeta = computed(() => s.value.selectedMeta);
const bookMeta = computed(() => BOOK_META[s.value.book] || BOOK_META.move);

const revealedChoiceIndexes = ref(new Set());
const showAllChoices = ref(false);

watch(
  () => revealedEntry.value?.uid,
  () => {
    revealedChoiceIndexes.value = new Set();
    showAllChoices.value = false;
  },
);

const choiceBlock = computed(() =>
  revealedEntry.value ? parseChoiceBlock(revealedEntry.value.text) : null,
);

const actionLabel = computed(() => {
  const idx = skills.indexOf(s.value.book);
  if (idx >= 0) {
    const printed = store.currentSafeLocation?.actions?.find((a) => a.action_uid === s.value.actionUid)?.action;
    return printed || verbs[idx];
  }
  return s.value.bookLabel || BOOK_LABELS[s.value.book] || '';
});

const displayEntryNumber = computed(() => {
  const n = revealedEntry.value?.entry ?? selectedMeta.value?.entry ?? s.value.entryNum;
  return n != null ? formatLocNumber(n) : '';
});

// M1: Only purple Look storybook prints region letters (A-P) alongside location entries.
const lookRegion = computed(() => {
  if (s.value.book !== 'look' || !store.db) return null;
  const n = revealedEntry.value?.entry ?? selectedMeta.value?.entry ?? s.value.entryNum;
  if (n == null) return null;
  return store.db.getLocation(n)?.region || null;
});

const activePrintedVerb = computed(() => {
  if (selectedMeta.value?.printedVerb) return selectedMeta.value.printedVerb;
  if (revealedEntry.value && store.db) return store.db.getPrintedVerb?.(revealedEntry.value) || '';
  return '';
});

const revealButtonLabel = computed(() => {
  if (String(selectedMeta.value?.cost) === '0') return '无需投骰 · 揭示正文';
  if (selectedMeta.value?.cost == null) return '已核对费用 · 揭示正文';
  return '掷骰完成 · 揭示正文';
});

const destinationChoices = computed(() => {
  const e = revealedEntry.value;
  if (!e || !store.canFollowStory) return [];
  const block = choiceBlock.value;
  const visible =
    block && !showAllChoices.value
      ? [
          block.intro,
          revealedChoiceIndexes.value.size ? block.outro : null,
          ...block.choices.map((item, i) =>
            revealedChoiceIndexes.value.has(i) ? item.prompt + ' ' + item.outcome : item.prompt,
          ),
        ].join(' ')
      : e.text || '';
  const numbers = new Set((visible.match(/\d+/g) || []).map(Number));
  const ids = (e.refs?.locations || []).filter(
    (id) => id >= 8 && store.db.getLocation(id) && (!block || numbers.has(id)),
  );
  if (/返回你最初进入/.test(visible) && store.returnLocation != null) ids.push(store.returnLocation);
  return [...new Set(ids)];
});

function toggleChoice(idx) {
  const next = showAllChoices.value
    ? new Set(choiceBlock.value.choices.keys())
    : new Set(revealedChoiceIndexes.value);
  showAllChoices.value = false;
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  revealedChoiceIndexes.value = next;
}

function confirmMobileDeparture() {
  const ev = store.confirmDirectDeparture();
  if (ev) {
    store.cardExpandedId = null;
    mobile.setPlaySubView('card');
  }
}

function handleRefClick(tok) {
  if (tok.refType === 'location') {
    if (destinationChoices.value.includes(tok.id)) {
      const ev = store.moveToLocation(tok.id, { uid: revealedEntry.value.uid });
      if (ev) {
        store.cardExpandedId = null;
        mobile.setPlaySubView('card');
      }
    }
  } else if (tok.refType === 'opening') {
    mobile.openOnboarding({ startStep: tok.id >= 2 ? 4 : 1, pod: tok.id >= 2 ? tok.id : 2, returnTo: 'play' });
  } else if (tok.refType === 'secret') {
    store.manualLookup('secrets', tok.id, true);
  } else if (tok.refType === 'story') {
    store.manualLookup(tok.book, tok.id, true);
  } else {
    store.manualLookup('card', tok.id, true);
  }
}

const readerHeaderTitle = computed(() => {
  if (store.departureState.pending) {
    return `向${DIR_LABELS[store.departureState.pending.direction][0]}移动`;
  }
  if (store.departureState.panel) return '四向离开';
  if (s.value.stage === 'L1_BRANCH') return `确认条目 #${displayEntryNumber.value}`;
  return `${BOOK_LABELS[s.value.book] || '查阅故事书'} #${displayEntryNumber.value}`;
});
</script>

<template>
  <div class="mobile-play-book">
    <!-- ========================================================= -->
    <!-- STATE A: LOCATION CONTROL (REFINED A1 HANDHELD SPLIT)     -->
    <!-- ========================================================= -->
    <template v-if="!mobile.isReaderActive.value">
      <!-- Borderless Minimal Safe-Area Top Bar -->
      <header class="play-topbar">
        <div class="tb-left">
          <button
            type="button"
            class="tb-icon-btn"
            aria-label="返回主屏"
            data-testid="play-home-btn"
            @click="mobile.goHome()"
          >
            <MobileIcon name="home" :size="17" />
          </button>

          <strong class="loc-id" data-testid="play-loc-id">
            {{ store.currentLocId != null ? `#${formatLocNumber(store.currentLocId)}` : '未着陆' }}
          </strong>

          <span
            v-if="loc?.region"
            class="reg-dot"
            :title="`已揭示区域 ${loc.region}`"
            data-testid="play-region-dot"
          >
            {{ loc.region }}
          </span>

          <StampPicker
            v-if="store.currentLocId != null"
            :loc-id="store.currentLocId"
            placement="down"
            align="left"
            icon-only
          />
        </div>

        <div class="view-seg" role="group" aria-label="视图切换">
          <button
            type="button"
            :class="{ on: mobile.playSubView.value === 'card' }"
            data-testid="play-seg-card"
            @click="mobile.setPlaySubView('card')"
          >
            卡图
          </button>
          <button
            type="button"
            :class="{ on: mobile.playSubView.value === 'map' }"
            data-testid="play-seg-map"
            @click="mobile.setPlaySubView('map')"
          >
            星图
          </button>
        </div>
      </header>

      <!-- Upper Hero Display (~55%-60% height): Location Card OR Interactive Atlas -->
      <section class="upper-hero">
        <!-- Card Subview -->
        <template v-if="mobile.playSubView.value === 'card'">
          <div v-if="loc" class="card-stage-wrap" data-testid="play-card-showcase">
            <div class="big-card-frame">
              <img
                v-if="imgSrc && !imgError"
                :key="imgSrc"
                :src="imgSrc"
                :alt="`地点 ${formatLocNumber(loc.id)} 地点卡`"
                class="vantage-card-img hero-card-img"
                :class="{ calibrated: store.cardFilterEnabled }"
                @click="store.inspectLocationCard(loc.id)"
                @error="onCardImgError"
              />
              <div v-else-if="imgLoading" class="card-fallback-box card-loading-box">
                <strong>地点 #{{ formatLocNumber(loc.id) }}</strong>
                <p>正在加载本地卡图…</p>
              </div>
              <div v-else-if="missingPack" class="card-fallback-box">
                <strong>尚未导入离线卡图资源包</strong>
                <p>故事书与星图均可用；导入一次资源包即可查看高清地点卡与原书 PDF。</p>
                <button type="button" class="primary" @click="mediaPack.openModal()">导入离线资源包</button>
              </div>
              <div v-else class="card-fallback-box">
                <strong>地点 #{{ formatLocNumber(loc.id) }}</strong>
                <p>原图暂不可用，请检查本地资源包</p>
                <div class="fallback-actions">
                  <button type="button" class="primary fallback-btn" @click="retryCardImg()">重试加载</button>
                  <button v-if="mediaPack.canManage" type="button" class="fallback-btn ghost-light" @click="mediaPack.openModal()">
                    检查资源包
                  </button>
                </div>
              </div>

              <span v-if="store.isArchived" class="archived-badge">只读归档</span>
            </div>

            <div class="card-sub-tools">
              <button
                type="button"
                class="float-dot"
                :class="{ active: store.cardFilterEnabled }"
                :aria-label="store.cardFilterEnabled ? '切换原图亮度' : '开启提亮校准'"
                :title="store.cardFilterEnabled ? '校准提亮：开' : '原图'"
                @click.stop="store.cardFilterEnabled = !store.cardFilterEnabled"
              >
                <MobileIcon name="sun" :size="16" />
              </button>
              <button
                type="button"
                class="float-dot"
                aria-label="全屏查看原图"
                data-testid="play-card-expand"
                @click.stop="store.inspectLocationCard(loc.id)"
              >
                <MobileIcon name="expand" :size="15" />
              </button>
            </div>
          </div>

          <div v-else class="unlanded-showcase">
            <MobileIcon name="sparkle" :size="28" class="unlanded-icon" />
            <h3>尚未着陆</h3>
            <p>完成 4 步开局指引，选定角色、难度、使命与逃生舱落点。</p>
            <button
              type="button"
              class="primary unlanded-btn"
              @click="mobile.openOnboarding({ startStep: 1, returnTo: 'play' })"
            >
              <span>前往开局指引</span>
              <MobileIcon name="arrow-right" :size="15" />
            </button>
          </div>
        </template>

        <!-- Atlas Subview -->
        <div v-else class="inline-atlas-wrap" data-testid="play-atlas-showcase">
          <AtlasCanvas
            ref="playAtlasRef"
            hide-controls
            hide-browse-pill
            :on-open-onboarding="() => mobile.openOnboarding({ startStep: 1, returnTo: 'play' })"
          />

          <div class="atlas-float-top">
            <div class="atlas-mode-seg" role="group" aria-label="星图图层">
              <button
                type="button"
                :class="{ on: store.mode === 'session' }"
                data-testid="play-atlas-mode-session"
                @click="store.setMode('session')"
              >
                仅本局
              </button>
              <button
                type="button"
                :class="{ on: store.mode === 'global' }"
                data-testid="play-atlas-mode-global"
                @click="store.setMode('global')"
              >
                跨局叠加
              </button>
            </div>

            <div class="atlas-quick-btns">
              <button
                type="button"
                class="atlas-round-btn"
                aria-label="居中当前位置"
                @click="playAtlasRef?.centerActive()"
              >
                <MobileIcon name="target" :size="16" />
              </button>
              <button
                type="button"
                class="atlas-round-btn"
                aria-label="全屏星图"
                data-testid="play-atlas-fullscreen"
                @click="mobile.mobileFullscreenMap.value = true"
              >
                <MobileIcon name="expand" :size="15" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Lower Compact Controller Deck: Refined A1 Handheld Split -->
      <section class="controller-deck" aria-label="掌机操作区">
        <div class="handheld-row">
          <!-- Left: Unified Sculpted Gamepad D-Pad (single seamless SVG path, zero internal seam) -->
          <div class="dpad-shell" role="group" aria-label="四向移动十字键">
            <svg class="dpad-cross-svg" viewBox="0 0 116 116" aria-hidden="true">
              <path
                class="dpad-cross-path"
                d="M 48 0 H 68 A 12 12 0 0 1 80 12 V 32 A 4 4 0 0 0 84 36 H 104 A 12 12 0 0 1 116 48 V 68 A 12 12 0 0 1 104 80 H 84 A 4 4 0 0 0 80 84 V 104 A 12 12 0 0 1 68 116 H 48 A 12 12 0 0 1 36 104 V 84 A 4 4 0 0 0 32 80 H 12 A 12 12 0 0 1 0 68 V 48 A 12 12 0 0 1 12 36 H 32 A 4 4 0 0 0 36 32 V 12 A 12 12 0 0 1 48 0 Z"
              />
            </svg>

            <button
              type="button"
              class="dpad-pivot"
              :disabled="store.currentLocId == null"
              :aria-label="mobile.playSubView.value === 'map' ? '居中当前位置' : '放大地点卡原图'"
              data-testid="dpad-pivot"
              @click="handlePivotClick"
            >
              <span class="pivot-dot" aria-hidden="true" />
            </button>

            <button
              v-for="d in DIRS"
              :key="d.dir"
              type="button"
              class="dpad-arm"
              :class="[
                d.cls,
                {
                  star: exitIsStar(d.dir),
                  blocked: !exitEnabled(d.dir),
                },
              ]"
              :disabled="!exitEnabled(d.dir)"
              :aria-label="`${d.label} ${exitShortText(d.dir) || '不可通行'}`"
              :data-testid="`dpad-${d.dir}`"
              @click="store.chooseExitDirection(d.dir)"
            >
              <MobileIcon :name="d.icon" :size="11" class="dpad-tri" />
              <MobileIcon v-if="exitIsStar(d.dir)" name="asterisk" :size="11" :stroke-width="2.2" class="dpad-star-ico" />
              <span v-else-if="exitEnabled(d.dir)" class="dpad-num">{{ exitShortText(d.dir) }}</span>
            </button>
          </div>

          <!-- Right: 2x3 Calibrated F1 Six-Skill Pill Cluster -->
          <div class="action-cluster" role="group" aria-label="六技能故事书">
            <button
              v-for="(bookCode, i) in skills"
              :key="bookCode"
              type="button"
              class="game-pill"
              :class="'gp-' + bookCode"
              :data-testid="`mobile-skill-${bookCode}`"
              @click="store.openSkillAction(i)"
            >
              <span>{{ actionForSkill(bookCode)?.action || verbs[i] }}</span>
            </button>
          </div>
        </div>

        <!-- Slim Utility Capsule Row (SVG Icons, Warm Ivory Harmonized, Zero Overlap) -->
        <div class="util-strip">
          <button
            type="button"
            class="u-chip lookup-chip"
            data-testid="play-open-lookup"
            @click="mobile.openLookupSheet()"
          >
            <MobileIcon name="book-search" :size="16" />
            <span>查书</span>
          </button>
          <button
            type="button"
            class="u-chip undo-chip"
            :disabled="!store.recentDirectMove"
            data-testid="play-undo-move"
            @click="store.recentDirectMove && store.undoLastEvent(store.recentDirectMove.id)"
          >
            <MobileIcon name="undo" :size="15" />
            <span>撤销</span>
          </button>
        </div>
      </section>

      <!-- Fullscreen In-Play Map Overlay (when expanded from 星图 subview) -->
      <div v-if="mobile.mobileFullscreenMap.value" class="fullscreen-map-modal">
        <AtlasCanvas ref="fullscreenAtlasRef" hide-browse-pill />
        <div class="fs-map-bar">
          <button
            type="button"
            class="fs-close-btn"
            @click="mobile.mobileFullscreenMap.value = false"
          >
            <MobileIcon name="back" :size="15" />
            <span>返回操作台</span>
          </button>
          <div class="atlas-mode-seg">
            <button type="button" :class="{ on: store.mode === 'session' }" @click="store.setMode('session')">
              仅本局
            </button>
            <button type="button" :class="{ on: store.mode === 'global' }" @click="store.setMode('global')">
              跨局叠加
            </button>
          </div>
        </div>
      </div>

      <!-- Native BottomSheet: Manual Book & Number Lookup -->
      <div
        v-if="mobile.lookupSheetOpen.value"
        class="sheet-backdrop"
        @click.self="mobile.closeLookupSheet()"
      >
        <section
          class="lookup-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="查编号与书目"
          data-testid="mobile-lookup-sheet"
        >
          <div class="sheet-grab" />
          <div class="sheet-head">
            <strong>查阅故事书 / 编号</strong>
            <button type="button" class="sheet-close" aria-label="关闭" @click="mobile.closeLookupSheet()">
              <MobileIcon name="close" :size="16" />
            </button>
          </div>

          <div class="book-grid">
            <button
              v-for="opt in BOOK_OPTIONS"
              :key="opt.key"
              type="button"
              class="book-pill"
              :class="{ on: store.selectedBook === opt.key }"
              :style="{ '--bk-color': opt.color }"
              :data-testid="`lookup-book-${opt.key}`"
              @click="store.selectedBook = opt.key"
            >
              <span class="book-dot" />
              <span>{{ opt.label }}</span>
            </button>
          </div>

          <form class="lookup-input-row" @submit.prevent="submitLookup">
            <input
              v-model="lookupInput"
              type="text"
              inputmode="numeric"
              maxlength="4"
              placeholder="输入 1–4 位编号（如 148）"
              data-testid="mobile-lookup-input"
              required
            />
            <button type="submit" class="primary lookup-go" data-testid="mobile-lookup-submit">查询</button>
          </form>

          <div class="lookup-ref-row">
            <button type="button" class="ref-btn" @click="store.openPdf('world', 1)">
              <MobileIcon name="book-open" :size="14" />
              <span>万境之书 PDF</span>
            </button>
            <button type="button" class="ref-btn" @click="store.openPdf('rulebook', 1)">
              <MobileIcon name="book-open" :size="14" />
              <span>中文规则书 PDF</span>
            </button>
          </div>

          <button
            v-if="store.currentLocId != null"
            type="button"
            class="ref-opening-btn"
            @click="
              mobile.closeLookupSheet();
              mobile.openOnboarding({ startStep: 1, returnTo: 'play', readonly: true });
            "
          >
            回看开局参考（只读）
          </button>
        </section>
      </div>
    </template>

    <!-- ========================================================= -->
    <!-- STATE B: READER / DEPARTURE (UPPER READ · LOWER CONTROL)  -->
    <!-- ========================================================= -->
    <template v-else>
      <header class="reader-topbar">
        <button
          type="button"
          class="rb-back"
          data-testid="reader-back-card"
          @click="store.resetReader()"
        >
          <MobileIcon name="back" :size="16" />
          <span>回地点卡</span>
        </button>
        <strong class="rb-title">{{ readerHeaderTitle }}</strong>
        <span v-if="lookRegion" class="reg-dot" data-testid="reader-look-region">{{ lookRegion }}</span>
        <span v-else class="rb-spacer" />
      </header>

      <!-- Upper Scrollable Reading Area -->
      <section class="reader-scroll">
        <!-- B1: Direct Departure / Panel -->
        <template v-if="store.departureState.panel || store.departureState.pending">
          <div v-if="!store.departureState.pending" class="reader-card-stack">
            <p class="muted-note">数字方向为 1 费移动；星号方向请查阅离开故事书。</p>
            <button
              v-for="ex in Object.values(store.currentSafeLocation?.exits || {})"
              :key="ex.dir"
              type="button"
              class="dir-choice-btn"
              :disabled="ex.availability !== 'direct_adjacent' && ex.availability !== 'storybook'"
              @click="store.chooseExitDirection(ex.dir)"
            >
              <strong>{{ DIR_LABELS[ex.dir][0] }}</strong>
              <span>
                {{
                  ex.availability === 'direct_adjacent'
                    ? '前往 ' + formatLocNumber(ex.destination)
                    : ex.availability === 'storybook'
                      ? '查离开故事书'
                      : '此向不通'
                }}
              </span>
            </button>
          </div>

          <div v-else class="reader-card-stack" data-testid="mobile-departure-pending">
            <div class="entry-head">
              <strong class="entry-num">#{{ formatLocNumber(store.currentLocId) }}</strong>
              <span class="skill-pill" style="--sk-color: var(--sk-depart)">
                向{{ DIR_LABELS[store.departureState.pending.direction][0] }}移动 ·
                {{ formatLocNumber(store.departureState.pending.destination) }}
              </span>
            </div>
            <CostStrip
              :cost="store.departureState.pending.cost"
              :destination="store.departureState.pending.destination"
            />
            <p class="muted-note">在桌面结算移动费用后，点击下方确认前往。确认时才会更新地图与日志。</p>
          </div>
        </template>

        <!-- B2: L1_BRANCH -->
        <template v-else-if="s.stage === 'L1_BRANCH'">
          <div class="reader-card-stack" data-testid="mobile-reader-l1">
            <p class="muted-note">{{ s.ruleWarning || '请对照牌面，选择要执行的行动：' }}</p>
            <button
              v-for="(c, j) in s.candidates"
              :key="c.uid"
              type="button"
              class="branch-btn"
              :style="{ '--sk-color': (BOOK_META[c.book] || BOOK_META.move).color }"
              @click="store.selectBranch(c.uid)"
            >
              <div class="branch-top">
                <span class="branch-book-dot" />
                <span class="branch-book">{{ c.bookLabel }}</span>
                <span v-if="c.printedVerb" class="branch-dir">· {{ c.printedVerb }}</span>
                <span v-if="c.directionLabel" class="branch-dir">{{ c.directionLabel }}</span>
                <span class="branch-arrow">
                  <span>选择</span>
                  <MobileIcon name="chevron-right" :size="14" />
                </span>
              </div>
              <div class="branch-heading">
                <StoryTokens
                  heading
                  :book="c.book"
                  :printed-verb="c.printedVerb"
                  :text="c.heading || `行动 ${j + 1}`"
                />
              </div>
            </button>
          </div>
        </template>

        <!-- B3 / B4: L2_COST -> L3_RESULT -->
        <Transition v-else name="book-reveal" mode="out-in">
          <div
            v-if="s.stage === 'L2_COST'"
            :key="'mL2:' + s.selectedUid"
            class="reader-card-stack sealed-stage"
            data-testid="mobile-reader-l2"
          >
            <div class="entry-head">
              <strong class="entry-num">#{{ displayEntryNumber }}</strong>
              <span v-if="lookRegion" class="reg-dot">{{ lookRegion }}</span>
              <span class="skill-pill" :style="{ '--sk-color': bookMeta.color }">{{ actionLabel }}</span>
              <span v-if="selectedMeta?.directionLabel" class="dir-tag">{{ selectedMeta.directionLabel }}</span>
            </div>

            <div v-if="selectedMeta?.heading" class="l2-action-title" :style="{ '--sk-color': bookMeta.color }">
              <span class="action-verb-tag">{{ actionLabel }}</span>
              <strong>
                <StoryTokens heading :book="s.book" :printed-verb="activePrintedVerb" :text="selectedMeta.heading" />
              </strong>
            </div>

            <p v-if="s.ruleWarning" class="muted-note">{{ s.ruleWarning }}</p>
            <CostStrip :cost="selectedMeta?.cost" />

            <div class="seal" role="region" aria-label="正文已封印，掷骰后展开">
              <i></i><i></i><i></i><i></i>
              <div class="orbit" aria-hidden="true">
                <MobileIcon name="sparkle" :size="44" :stroke-width="1.3" />
              </div>
              <div class="seal-caption">
                <strong>正文已封印（掷骰前防剧透）</strong>
                <span>完成实体掷骰后点击下方大按钮揭示</span>
              </div>
            </div>
          </div>

          <div
            v-else-if="s.stage === 'L3_RESULT' && revealedEntry"
            :key="'mL3:' + revealedEntry.uid"
            class="reader-card-stack"
            data-testid="mobile-reader-l3"
          >
            <div class="entry-head">
              <strong class="entry-num">#{{ displayEntryNumber }}</strong>
              <span v-if="lookRegion" class="reg-dot">{{ lookRegion }}</span>
              <span v-if="selectedMeta?.cost != null" class="cost-mini">费 {{ selectedMeta.cost }}</span>
              <span class="skill-pill" :style="{ '--sk-color': bookMeta.color }">{{ actionLabel }}</span>
              <span v-if="revealedEntry.direction" class="dir-tag">
                {{ DIR_LABELS[revealedEntry.direction] || revealedEntry.direction }}
              </span>
            </div>

            <article class="prose-card">
              <header v-if="revealedEntry.heading" class="prose-header" :style="{ '--sk-color': bookMeta.color }">
                <span class="prose-verb">{{ actionLabel }}</span>
                <h4 class="prose-title">
                  <StoryTokens
                    heading
                    :book="revealedEntry.book"
                    :printed-verb="activePrintedVerb"
                    :text="revealedEntry.heading"
                  />
                </h4>
              </header>

              <div v-if="choiceBlock" class="prose-body">
                <p v-if="choiceBlock.intro" class="prose-intro">
                  <StoryTokens :text="choiceBlock.intro" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
                </p>

                <div class="choice-header-bar">
                  <strong>{{ choiceBlock.instruction }}</strong>
                  <button type="button" class="ghost tiny-btn" @click="showAllChoices = !showAllChoices">
                    {{ showAllChoices ? '收起未选' : '展开全部' }}
                  </button>
                </div>

                <div class="interactive-choices">
                  <div
                    v-for="(item, idx) in choiceBlock.choices"
                    :key="idx"
                    class="interactive-choice-card"
                    :class="{ revealed: showAllChoices || revealedChoiceIndexes.has(idx) }"
                  >
                    <button
                      type="button"
                      class="choice-prompt-btn"
                      :aria-expanded="showAllChoices || revealedChoiceIndexes.has(idx)"
                      @click="toggleChoice(idx)"
                    >
                      <span class="choice-index">{{ idx + 1 }}</span>
                      <span class="choice-prompt-text">
                        <StoryTokens :text="item.prompt" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
                      </span>
                      <span class="choice-state">
                        {{ showAllChoices || revealedChoiceIndexes.has(idx) ? '已揭示' : '展开' }}
                      </span>
                    </button>
                    <div v-if="showAllChoices || revealedChoiceIndexes.has(idx)" class="choice-outcome">
                      <StoryTokens :text="item.outcome" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
                    </div>
                  </div>
                </div>

                <p v-if="choiceBlock.outro && (showAllChoices || revealedChoiceIndexes.size)">
                  <StoryTokens :text="choiceBlock.outro" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
                </p>
              </div>

              <div v-else class="prose-body">
                <StoryTokens :text="revealedEntry.text" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
              </div>
            </article>
          </div>
        </Transition>
      </section>

      <!-- Lower Fixed Thumb Action Bar (generous bottom clearance above center fab) -->
      <section class="reader-thumb-dock">
        <!-- Direct Move Pending -->
        <template v-if="store.departureState.pending">
          <button
            type="button"
            class="big-cta"
            data-testid="mobile-confirm-departure"
            @click="confirmMobileDeparture"
          >
            <span>确认前往 {{ formatLocNumber(store.departureState.pending.destination) }}</span>
            <MobileIcon name="arrow-right" :size="16" />
          </button>
          <div class="sub-cta-row">
            <button type="button" class="sub-cta" @click="store.resetReader()">
              <MobileIcon name="undo" :size="15" />
              <span>取消移动</span>
            </button>
            <button
              v-if="store.canInspectLocationCard(store.departureState.pending.destination)"
              type="button"
              class="sub-cta"
              @click="store.inspectLocationCard(store.departureState.pending.destination)"
            >
              <MobileIcon name="card" :size="15" />
              <span>查看原图</span>
            </button>
          </div>
        </template>

        <!-- Departure Panel -->
        <template v-else-if="store.departureState.panel">
          <button type="button" class="sub-cta full" @click="store.resetReader()">取消离开</button>
        </template>

        <!-- L1 Branch -->
        <template v-else-if="s.stage === 'L1_BRANCH'">
          <button type="button" class="sub-cta full" @click="store.resetReader()">取消查阅</button>
        </template>

        <!-- L2 Sealed Cost -->
        <template v-else-if="s.stage === 'L2_COST'">
          <button
            type="button"
            class="big-cta"
            data-testid="mobile-reveal-btn"
            @click="store.revealStoryResult()"
          >
            {{ revealButtonLabel }}
          </button>
          <div class="sub-cta-row">
            <button
              type="button"
              class="sub-cta"
              data-testid="mobile-l2-cancel"
              @click="store.resetReader()"
            >
              <MobileIcon name="undo" :size="15" />
              <span>误点撤销</span>
            </button>
            <button
              v-if="s.candidates.length > 1"
              type="button"
              class="sub-cta"
              @click="store.backToL1()"
            >
              <span>重选分支</span>
            </button>
          </div>
        </template>

        <!-- L3 Revealed Result -->
        <template v-else-if="s.stage === 'L3_RESULT' && revealedEntry">
          <div v-if="destinationChoices.length" class="dest-cta-row">
            <button
              v-for="lid in destinationChoices"
              :key="lid"
              type="button"
              class="big-cta dest-cta"
              @click="handleRefClick({ refType: 'location', id: lid })"
            >
              <span>前往地点 {{ formatLocNumber(lid) }}</span>
              <MobileIcon name="arrow-right" :size="16" />
            </button>
          </div>
          <div class="sub-cta-row">
            <button
              type="button"
              class="big-cta"
              data-testid="mobile-continue-reading"
              @click="store.resetReader()"
            >
              继续查书
            </button>
            <button
              v-if="!store.isHistoryRead && s.committedEventId"
              type="button"
              class="sub-cta"
              @click="store.undoLastEvent(s.committedEventId)"
            >
              <MobileIcon name="undo" :size="15" />
              <span>撤销此步</span>
            </button>
            <button
              v-if="store.db?.getPdfs().some((p) => p.code === revealedEntry.book)"
              type="button"
              class="sub-cta"
              @click="store.openPdf(revealedEntry.book, revealedEntry.page)"
            >
              <MobileIcon name="book-open" :size="15" />
              <span>原书 P.{{ revealedEntry.page || 1 }}</span>
            </button>
          </div>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped>
.mobile-play-book {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  overflow: hidden;
}

/* ===== STATE A: BORDERLESS MINIMAL TOP BAR ===== */
.play-topbar {
  flex: 0 0 auto;
  padding: max(10px, env(safe-area-inset-top)) 14px 6px;
  background: var(--bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tb-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.tb-icon-btn {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--ink);
  box-shadow: 0 1px 4px rgba(77, 60, 40, 0.08);
  flex: 0 0 auto;
}

.loc-id {
  font-size: 18px;
  font-weight: 900;
  color: var(--ink);
  letter-spacing: -0.02em;
}

.reg-dot {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--page);
  font-size: 11.5px;
  font-weight: 850;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}

.view-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 4px rgba(77, 60, 40, 0.06);
  flex: 0 0 auto;
}

.view-seg button {
  border: none;
  background: transparent;
  box-shadow: none;
  padding: 5px 13px;
  min-height: 28px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 800;
  color: var(--muted);
}

.view-seg button.on {
  background: var(--ink);
  color: var(--page);
}

/* ===== UPPER HERO DISPLAY (~55-60% height, pure warm Swiss linen) ===== */
.upper-hero {
  flex: 1 1 auto;
  min-height: 0;
  padding: 6px 14px 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: linear-gradient(180deg, var(--bg) 0%, var(--page) 100%);
  overflow: hidden;
}

.card-stage-wrap {
  width: 100%;
  max-height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.big-card-frame {
  position: relative;
  width: 100%;
  max-height: calc(100% - 42px);
  border-radius: 16px;
  overflow: hidden;
  border: 1.5px solid color-mix(in srgb, var(--border) 115%, transparent);
  box-shadow: 0 10px 24px rgba(77, 60, 40, 0.16);
  background: #1c1916;
  display: flex;
  align-items: center;
  justify-content: center;
}

.hero-card-img {
  width: 100%;
  height: auto;
  max-height: 100%;
  object-fit: contain;
  border-radius: 0;
  cursor: pointer;
}

.archived-badge {
  position: absolute;
  left: 10px;
  top: 10px;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.72);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 700;
  border: 1px solid rgba(255, 255, 255, 0.22);
}

.card-sub-tools {
  width: 100%;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.float-dot {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 999px;
  background: var(--card);
  color: var(--ink);
  border: 1px solid var(--border);
  box-shadow: 0 2px 6px rgba(77, 60, 40, 0.1);
}

.float-dot.active {
  background: color-mix(in srgb, #c59b38 18%, var(--card));
  color: #8f6412;
  border-color: rgba(197, 155, 56, 0.55);
}

:root[data-theme='dark'] .float-dot.active {
  background: rgba(223, 183, 83, 0.18);
  color: #dfb753;
  border-color: rgba(223, 183, 83, 0.45);
}

.card-fallback-box,
.unlanded-showcase {
  width: 100%;
  padding: 24px 18px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.card-fallback-box {
  color: #f1f5f9;
  background: linear-gradient(155deg, #1b283f, #111827);
}

.card-fallback-box p,
.unlanded-showcase p {
  margin: 0;
  font-size: 12.5px;
  opacity: 0.85;
  max-width: 280px;
}

.fallback-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
  flex-wrap: wrap;
}

.fallback-btn {
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 750;
}

.fallback-btn.ghost-light {
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.28);
  color: #f8fafc;
}

.unlanded-showcase {
  border-radius: 18px;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
}

.unlanded-icon {
  color: var(--ink);
}

.unlanded-showcase h3 {
  margin: 0;
  color: var(--ink);
}

.unlanded-btn {
  margin-top: 4px;
  min-height: 42px;
  padding: 0 18px;
  border-radius: 999px;
}

/* Inline Atlas Subview */
.inline-atlas-wrap {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 18px;
  overflow: hidden;
  border: 1px solid var(--border);
  box-shadow: 0 6px 18px rgba(77, 60, 40, 0.12);
}

.atlas-float-top {
  position: absolute;
  top: 10px;
  left: 10px;
  right: 10px;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  pointer-events: none;
}

.atlas-float-top > * {
  pointer-events: auto;
}

.atlas-mode-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(8px);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
}

.atlas-mode-seg button {
  border: none;
  background: transparent;
  box-shadow: none;
  padding: 4px 11px;
  min-height: 28px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 750;
  color: var(--muted);
}

.atlas-mode-seg button.on {
  background: var(--ink);
  color: var(--page);
}

.atlas-quick-btns {
  display: flex;
  gap: 6px;
}

.atlas-round-btn {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(8px);
  border: 1px solid var(--border);
  color: var(--ink);
  box-shadow: var(--shadow);
}

/* ===== LOWER REFINED A1 HANDHELD SPLIT DECK ===== */
.controller-deck {
  flex: 0 0 auto;
  background: var(--card);
  border-top: none;
  border-top-left-radius: 22px;
  border-top-right-radius: 22px;
  padding: 12px 14px 24px;
  display: flex;
  flex-direction: column;
  gap: 11px;
  box-shadow: 0 -6px 18px rgba(77, 60, 40, 0.06);
}

:root[data-theme='dark'] .controller-deck {
  box-shadow: 0 -8px 22px rgba(0, 0, 0, 0.3);
}

.handheld-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

/* Unified Sculpted Gamepad D-Pad */
.dpad-shell {
  --dpad-size: 132px;
  --dpad-arm: 44px;
  --dpad-inset: 8px;
  --dpad-body: #0e444a;
  --dpad-pivot-a: #093236;
  --dpad-pivot-b: #165960;
  position: relative;
  width: var(--dpad-size);
  height: var(--dpad-size);
  border-radius: 999px;
  background: radial-gradient(
    circle at 50% 45%,
    rgba(144, 116, 77, 0.09),
    rgba(144, 116, 77, 0.03) 68%,
    transparent 70%
  );
  border: 1px solid rgba(144, 116, 77, 0.18);
  flex: 0 0 auto;
}

:root[data-theme='dark'] .dpad-shell {
  --dpad-body: #184461;
  --dpad-pivot-a: #0f2c42;
  --dpad-pivot-b: #235d82;
  background: radial-gradient(
    circle at 50% 45%,
    rgba(125, 211, 252, 0.1),
    rgba(125, 211, 252, 0.03) 68%,
    transparent 70%
  );
  border-color: rgba(162, 202, 250, 0.2);
}

.dpad-cross-svg {
  position: absolute;
  inset: var(--dpad-inset);
  width: calc(100% - var(--dpad-inset) * 2);
  height: calc(100% - var(--dpad-inset) * 2);
  pointer-events: none;
  overflow: visible;
  filter: drop-shadow(0 5px 10px rgba(14, 68, 74, 0.24));
}

:root[data-theme='dark'] .dpad-cross-svg {
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.42));
}

.dpad-cross-path {
  fill: var(--dpad-body);
  stroke: rgba(255, 255, 255, 0.14);
  stroke-width: 1;
  stroke-linejoin: round;
}

.dpad-pivot {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 999px;
  background: radial-gradient(circle at 38% 35%, var(--dpad-pivot-a), var(--dpad-pivot-b));
  border: 1.5px solid rgba(255, 251, 242, 0.22);
  z-index: 5;
  box-shadow: none;
}

.pivot-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 251, 242, 0.72);
}

.dpad-pivot:active:not(:disabled) {
  transform: translate(-50%, -50%) scale(0.94);
}

.dpad-arm {
  position: absolute;
  z-index: 4;
  border: none;
  background: transparent;
  box-shadow: none;
  padding: 0;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  color: #fffbf2;
  font-weight: 850;
  line-height: 1.02;
}

.dpad-arm:hover:not(:disabled) {
  box-shadow: none;
  background: rgba(255, 255, 255, 0.08);
}

.dpad-arm.up {
  left: calc((var(--dpad-size) - var(--dpad-arm)) / 2);
  top: var(--dpad-inset);
  width: var(--dpad-arm);
  height: calc((var(--dpad-size) - var(--dpad-inset) * 2) / 2 - 14px);
}

.dpad-arm.down {
  left: calc((var(--dpad-size) - var(--dpad-arm)) / 2);
  bottom: var(--dpad-inset);
  width: var(--dpad-arm);
  height: calc((var(--dpad-size) - var(--dpad-inset) * 2) / 2 - 14px);
}

.dpad-arm.left {
  left: var(--dpad-inset);
  top: calc((var(--dpad-size) - var(--dpad-arm)) / 2);
  width: calc((var(--dpad-size) - var(--dpad-inset) * 2) / 2 - 14px);
  height: var(--dpad-arm);
}

.dpad-arm.right {
  right: var(--dpad-inset);
  top: calc((var(--dpad-size) - var(--dpad-arm)) / 2);
  width: calc((var(--dpad-size) - var(--dpad-inset) * 2) / 2 - 14px);
  height: var(--dpad-arm);
}

.dpad-arm.star {
  color: #f4d378;
}

.dpad-arm.blocked {
  opacity: 0.28;
}

.dpad-tri {
  opacity: 0.88;
}

.dpad-star-ico {
  margin-top: 1px;
}

.dpad-num {
  font-size: 11px;
  letter-spacing: -0.02em;
}

/* Right 2x3 Calibrated F1 Six-Skill Pill Cluster */
.action-cluster {
  flex: 1 1 auto;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.game-pill {
  height: 39px;
  padding: 0 8px;
  border: none;
  border-radius: 999px;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 800;
  box-shadow:
    0 2px 6px rgba(32, 24, 14, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.28);
  overflow: hidden;
}

.game-pill span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gp-move { background: var(--sk-move); }
.gp-look { background: var(--sk-look); }
.gp-engage { background: var(--sk-engage); }
.gp-help { background: var(--sk-help); }
.gp-take { background: var(--sk-take); }
.gp-overpower { background: var(--sk-overpower); }

/* Slim Utility Capsule Row (Harmonized Warm Ivory Surface + Vector SVG) */
.util-strip {
  display: flex;
  align-items: center;
  gap: 10px;
}

.u-chip {
  flex: 1;
  height: 38px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--ink);
  font-size: 13px;
  font-weight: 800;
  gap: 6px;
  box-shadow: 0 2px 6px rgba(77, 60, 40, 0.08);
}

.u-chip.lookup-chip {
  flex: 1.35;
  border-color: rgba(197, 155, 56, 0.48);
}

.u-chip.undo-chip:disabled {
  opacity: 0.4;
  background: var(--card);
  color: var(--ink);
  box-shadow: none;
}

:root[data-theme='dark'] .u-chip {
  background: var(--page);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
}

:root[data-theme='dark'] .u-chip.lookup-chip {
  border-color: rgba(223, 183, 83, 0.42);
}

/* 360px Narrow Android Tuning */
@media (max-width: 375px) {
  .controller-deck {
    padding: 10px 10px 22px;
    gap: 9px;
  }
  .handheld-row {
    gap: 9px;
  }
  .dpad-shell {
    --dpad-size: 120px;
    --dpad-arm: 40px;
    --dpad-inset: 7px;
  }
  .dpad-pivot {
    width: 28px;
    height: 28px;
  }
  .dpad-num {
    font-size: 10.5px;
  }
  .game-pill {
    height: 36px;
    font-size: 11.5px;
    padding: 0 6px;
  }
  .action-cluster {
    gap: 6px;
  }
  .u-chip {
    height: 36px;
    font-size: 12.5px;
  }
}

/* Fullscreen Map Overlay */
.fullscreen-map-modal {
  position: fixed;
  inset: 0;
  z-index: 65;
  background: var(--bg);
}

.fs-map-bar {
  position: absolute;
  top: max(10px, env(safe-area-inset-top));
  left: 12px;
  right: 12px;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fs-close-btn {
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--glass);
  backdrop-filter: blur(8px);
  border: 1px solid var(--border);
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 800;
  box-shadow: var(--shadow);
}

/* Lookup BottomSheet */
.sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(15, 23, 42, 0.5);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: flex-end;
}

.lookup-sheet {
  width: 100%;
  background: var(--card);
  border-top: none;
  border-top-left-radius: 22px;
  border-top-right-radius: 22px;
  padding: 10px 16px max(18px, env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 11px;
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
  font-size: 15px;
  color: var(--ink);
}

.sheet-close {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 999px;
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 7px;
}

.book-pill {
  min-height: 38px;
  padding: 5px 6px;
  border-radius: 10px;
  background: var(--page);
  border: 1.5px solid var(--border);
  font-size: 12.5px;
  font-weight: 700;
  gap: 5px;
}

.book-pill.on {
  border-color: var(--bk-color);
  background: color-mix(in srgb, var(--bk-color) 16%, var(--card));
  color: var(--bk-color);
}

.book-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--bk-color);
  flex: 0 0 auto;
}

.lookup-input-row {
  display: flex;
  gap: 8px;
}

.lookup-input-row input {
  flex: 1;
  min-height: 44px;
  font-size: 15px;
  font-weight: 700;
  border-radius: 12px;
}

.lookup-go {
  min-width: 82px;
  min-height: 44px;
  border-radius: 12px;
  font-weight: 800;
}

.lookup-ref-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.ref-btn,
.ref-opening-btn {
  min-height: 38px;
  font-size: 12.5px;
  font-weight: 700;
  border-radius: 10px;
  background: var(--page);
  color: var(--ink);
}

/* ===== STATE B: BORDERLESS READER / DEPARTURE ===== */
.reader-topbar {
  flex: 0 0 auto;
  padding: max(10px, env(safe-area-inset-top)) 14px 6px;
  background: var(--bg);
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
}

.rb-back {
  border: none;
  background: transparent;
  box-shadow: none;
  padding: 5px 4px;
  min-height: 34px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink);
}

.rb-title {
  text-align: center;
  font-size: 14.5px;
  font-weight: 850;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rb-spacer {
  width: 22px;
}

.reader-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px 14px 16px;
  -webkit-overflow-scrolling: touch;
}

.reader-card-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.muted-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
}

.entry-head {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.entry-num {
  font-size: 19px;
  font-weight: 900;
  color: var(--ink);
}

.skill-pill {
  font-size: 12px;
  font-weight: 800;
  padding: 2px 10px;
  border-radius: 999px;
  color: var(--sk-color);
  background: color-mix(in srgb, var(--sk-color) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--sk-color) 36%, transparent);
}

.dir-tag,
.cost-mini {
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
}

.dir-choice-btn,
.branch-btn {
  width: 100%;
  min-height: 48px;
  padding: 11px 13px;
  border-radius: 13px;
  background: var(--card);
  border: 1px solid var(--border);
  text-align: left;
  white-space: normal;
}

.dir-choice-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.branch-btn {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  border-left: 4px solid var(--sk-color);
}

.branch-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.branch-book-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--sk-color);
}

.branch-book {
  font-weight: 800;
  color: var(--sk-color);
}

.branch-dir {
  color: var(--muted);
}

.branch-arrow {
  margin-left: auto;
  color: var(--ink);
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.branch-heading {
  font-size: 14px;
  font-weight: 700;
  line-height: 1.45;
}

.l2-action-title {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--card);
  border: 1px solid var(--border);
  border-left: 4px solid var(--sk-color);
  line-height: 1.45;
}

.action-verb-tag,
.prose-verb {
  flex: 0 0 auto;
  font-size: 11.5px;
  font-weight: 800;
  padding: 2px 8px;
  border-radius: 6px;
  color: #ffffff;
  background: var(--sk-color);
}

/* Sealed anti-spoiler visual */
.seal {
  min-height: 170px;
  position: relative;
  display: grid;
  place-items: center;
  background: linear-gradient(120deg, #f3e8d1, #fcf6e8 66%, #eee1cb);
  border: 1px solid rgba(200, 172, 130, 0.4);
  border-radius: 14px;
  overflow: hidden;
  padding: 18px;
}

.seal i {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.seal i::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(165deg, #fffaf0, #f3e9d5);
  clip-path: polygon(0 0, 100% 0, 58% 40%, 50% 42%, 44% 40%);
}

.seal i:nth-child(2)::before {
  transform: rotate(180deg);
  background: linear-gradient(165deg, #eee0c7, #fff9e9 38%, #dac5a7);
}

.seal i:nth-child(3)::before {
  clip-path: polygon(100% 0, 89% 2%, 29% 46%, 28% 52%, 89% 98%, 100% 100%);
  background: linear-gradient(100deg, #e7d5b9, #fff9eb 51%, #f4ead7 97%, #eadcc3);
}

.seal i:nth-child(4)::before {
  clip-path: polygon(0 0, 11% 2%, 77% 48%, 77% 52%, 11% 98%, 0 100%);
  background: linear-gradient(75deg, #e9dac1, #fbf5e6 28%, #f5ebd7 88%, #fffbed);
}

.orbit {
  display: none;
  pointer-events: none;
}

:root:not([data-theme='warm']) .seal i {
  display: none;
}

:root[data-theme='light'] .seal {
  background: linear-gradient(90deg, transparent 46%, #e3efff 46% 54%, transparent 54%), #f8fbff;
  border: 1px dashed #77a4d7;
}

:root[data-theme='dark'] .seal {
  background: radial-gradient(circle, #18415a, #0f192f 64%);
  border: 1px solid rgba(223, 183, 83, 0.44);
}

:root[data-theme='dark'] .orbit {
  display: grid;
  place-items: center;
  color: #dfb753;
  position: absolute;
  width: 148px;
  height: 148px;
  border-radius: 50%;
  border: 1px solid rgba(223, 183, 83, 0.4);
  opacity: 0.35;
}

.seal-caption {
  position: relative;
  z-index: 2;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 14px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--card) 92%, transparent);
  border: 1px solid var(--border);
}

.seal-caption strong {
  font-size: 13px;
  color: var(--ink);
}

.seal-caption span {
  font-size: 11.5px;
  color: var(--muted);
}

/* L3 Prose */
.prose-card {
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--card);
  overflow: hidden;
}

.prose-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--sk-color) 8%, var(--card));
}

.prose-title {
  margin: 0;
  font-size: 14.5px;
  line-height: 1.45;
}

.prose-body {
  padding: 12px;
  font-size: 14.5px;
  line-height: 1.72;
  white-space: pre-wrap;
  word-break: break-word;
}

.prose-intro {
  margin: 0 0 10px;
}

.choice-header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12.5px;
  color: var(--ink);
}

.tiny-btn {
  padding: 3px 9px;
  font-size: 12px;
}

.interactive-choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.interactive-choice-card {
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--page);
  overflow: hidden;
}

.interactive-choice-card.revealed {
  border-color: var(--ink);
}

.choice-prompt-btn {
  width: 100%;
  min-height: 44px;
  padding: 9px 10px;
  border: none;
  border-radius: 0;
  background: transparent;
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
  box-shadow: none;
}

.choice-index {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--page);
  font-size: 11.5px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}

.choice-prompt-text {
  flex: 1;
  font-size: 13.5px;
  font-weight: 700;
}

.choice-state {
  font-size: 11.5px;
  color: var(--ink);
  font-weight: 700;
  flex: 0 0 auto;
}

.choice-outcome {
  padding: 9px 11px 11px;
  border-top: 1px dashed var(--border);
  background: var(--card);
  font-size: 13.5px;
}

/* Lower Fixed Thumb Action Bar (generous 24px bottom clearance above center fab) */
.reader-thumb-dock {
  flex: 0 0 auto;
  background: var(--card);
  border-top: none;
  border-top-left-radius: 20px;
  border-top-right-radius: 20px;
  padding: 12px 14px 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: 0 -6px 18px rgba(77, 60, 40, 0.06);
}

:root[data-theme='dark'] .reader-thumb-dock {
  box-shadow: 0 -8px 22px rgba(0, 0, 0, 0.32);
}

.big-cta {
  flex: 1 1 auto;
  min-height: 44px;
  border-radius: 13px;
  background: var(--ink);
  border-color: var(--ink);
  color: var(--page);
  font-size: 14px;
  font-weight: 850;
}

.dest-cta-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dest-cta {
  background: var(--sk-depart);
  border-color: var(--sk-depart);
  color: #ffffff;
}

.sub-cta-row {
  display: flex;
  gap: 8px;
}

.sub-cta {
  flex: 1;
  min-height: 40px;
  border-radius: 999px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--ink);
  font-size: 13px;
  font-weight: 750;
  gap: 6px;
  box-shadow: 0 1px 4px rgba(77, 60, 40, 0.06);
}

:root[data-theme='dark'] .sub-cta {
  background: var(--page);
}

.sub-cta.full {
  width: 100%;
}

.book-reveal-enter-active {
  animation: book-unfold 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

@keyframes book-unfold {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
