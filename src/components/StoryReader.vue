<script setup>
import { ref, computed, watch } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { BOOK_LABELS, DIR_LABELS, formatLocNumber } from '@/core/dataStore.js';
import { skills, verbs, SKILL_PATHS } from '@/core/art.js';
import { parseChoiceBlock, BOOK_META } from '@/core/storyFormat.js';
import BookSelector from './BookSelector.vue';
import CostStrip from './CostStrip.vue';
import StoryTokens from './StoryTokens.vue';
import OpeningGuide from './OpeningGuide.vue';

const store = useGameStore();
const lookupInput = ref('');
const locateInput = ref('');
const REGION_LETTERS = 'ABCDEFGHIJKLMNOP'.split('');
const regionPickerOpen = ref(false);

watch(
  () => store.currentLocId,
  () => {
    regionPickerOpen.value = false;
  },
);

function pickRegion(letter) {
  if (store.currentLocId == null) return;
  store.setLocationRegion(store.currentLocId, letter);
  regionPickerOpen.value = false;
}

function syncRegion() {
  if (store.currentLocId == null) return;
  store.syncLocationRegion(store.currentLocId);
  regionPickerOpen.value = false;
}

function clearRegion() {
  if (store.currentLocId == null) return;
  store.clearLocationRegion(store.currentLocId);
  regionPickerOpen.value = false;
}

// #15 Interactive "选择一项" reveal state
const revealedChoiceIndexes = ref(new Set());
const showAllChoices = ref(false);

const s = computed(() => store.readerState);
const revealedEntry = computed(() => s.value.revealedEntry);
const selectedMeta = computed(() => s.value.selectedMeta);
const bookMeta = computed(() => BOOK_META[s.value.book] || BOOK_META.move);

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

// #7 Keep normal entry numbers (never replace with '密封条目'!)
const displayEntryNumber = computed(() => {
  const n = revealedEntry.value?.entry ?? selectedMeta.value?.entry ?? s.value.entryNum;
  return n != null ? formatLocNumber(n) : '';
});

// M1: Only the purple Look storybook prints region letters (A-P) alongside location entry numbers.
const lookRegion = computed(() => {
  if (s.value.book !== 'look' || !store.db) return null;
  const n = revealedEntry.value?.entry ?? selectedMeta.value?.entry ?? s.value.entryNum;
  if (n == null) return null;
  return store.db.getLocation(n)?.region || null;
});

const needsOpeningGuide = computed(
  () => store.currentLocId == null && !store.activeSession?.ending,
);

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
  // A shortcut must not reveal destinations in unopened outcomes.
  const block = choiceBlock.value;
  const visible = block && !showAllChoices.value
    ? [block.intro, revealedChoiceIndexes.value.size ? block.outro : null, ...block.choices.map((item, i) =>
        revealedChoiceIndexes.value.has(i) ? item.prompt + ' ' + item.outcome : item.prompt,
      )].join(' ')
    : e.text || '';
  const numbers = new Set((visible.match(/\d+/g) || []).map(Number));
  const ids = (e.refs?.locations || []).filter((id) =>
    id >= 8 && store.db.getLocation(id) && (!block || numbers.has(id)),
  );
  if (/返回你最初进入/.test(visible) && store.returnLocation != null) ids.push(store.returnLocation);
  return [...new Set(ids)];
});

function submitLookup() {
  if (!lookupInput.value.trim()) return;
  store.manualLookup(store.selectedBook, lookupInput.value);
  lookupInput.value = '';
}

function submitLocate() {
  if (!locateInput.value.trim()) return;
  if (store.moveToLocation(Number(locateInput.value), { reason: 'manual_set' })) {
    locateInput.value = '';
  }
}

function handleRefClick(tok) {
  if (tok.refType === 'location') {
    if (destinationChoices.value.includes(tok.id)) store.moveToLocation(tok.id, { uid: revealedEntry.value.uid });
  } else if (tok.refType === 'opening') {
    store.openOpeningGuide(tok.id);
  } else if (tok.refType === 'secret') {
    store.manualLookup('secrets', tok.id, true);
  } else if (tok.refType === 'story') {
    store.manualLookup(tok.book, tok.id, true);
  } else {
    store.manualLookup('card', tok.id, true);
  }
}

function toggleChoice(idx) {
  const next = showAllChoices.value
    ? new Set(choiceBlock.value.choices.keys())
    : new Set(revealedChoiceIndexes.value);
  showAllChoices.value = false;
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  revealedChoiceIndexes.value = next;
}
</script>

<template>
  <!-- Departure Flow -->
  <div v-if="store.departureState.panel || store.departureState.pending" class="reader-section">
    <div class="entry-head">
      <strong class="entry-num">{{ formatLocNumber(store.currentLocId) }}</strong>
      <span class="skill-pill" style="--sk-color: var(--sk-depart)">
        {{
          store.departureState.pending
            ? '向' + DIR_LABELS[store.departureState.pending.direction][0] + '移动'
            : '四向离开'
        }}
      </span>
    </div>

    <template v-if="!store.departureState.pending">
      <p class="muted-note">数字方向为 1 费移动；星号（✳）方向请查阅离开故事书。</p>
      <div class="dir-list">
        <button
          v-for="ex in Object.values(store.currentSafeLocation?.exits || {})"
          :key="ex.dir"
          type="button"
          class="choice-btn"
          :disabled="ex.availability !== 'direct_adjacent' && ex.availability !== 'storybook'"
          @click="store.chooseExitDirection(ex.dir)"
        >
          <strong>{{ DIR_LABELS[ex.dir][0] }}</strong>
          <span class="choice-sub">
            {{
              ex.availability === 'direct_adjacent'
                ? '前往 ' + formatLocNumber(ex.destination)
                : ex.availability === 'storybook'
                  ? '✳ 查离开故事书'
                  : '此向不通'
            }}
          </span>
        </button>
      </div>
      <button type="button" class="ghost" style="margin-top: 8px" @click="store.resetReader()">返回查书</button>
    </template>

    <template v-else>
      <CostStrip
        :cost="store.departureState.pending.cost"
        :destination="store.departureState.pending.destination"
      />
      <p class="muted-note">在桌面结算移动费用后，确认前往。确认时才会更新地图与日志。</p>
      <button type="button" class="primary full-btn" @click="store.confirmDirectDeparture()">
        确认前往 {{ formatLocNumber(store.departureState.pending.destination) }} →
      </button>
      <div class="row" style="margin-top: 8px">
        <button type="button" class="ghost" @click="store.resetReader()">取消移动</button>
        <button type="button" class="ghost" @click="store.openDeparturePanel()">重选方向</button>
      </div>
    </template>
  </div>

  <!-- Opening Guide (#2, #4) -->
  <OpeningGuide v-else-if="store.openingState.step !== null" />

  <!-- IDLE: Lookup + Current Location + Opening Entry -->
  <div v-else-if="s.stage === 'IDLE'" class="reader-section">
    <h3 class="panel-title">查阅故事书</h3>
    <form class="lookup-form" @submit.prevent="submitLookup">
      <!-- #11 Custom 6-color storybook dropdown -->
      <BookSelector v-model="store.selectedBook" />
      <input
        v-model="lookupInput"
        class="num-input"
        placeholder="编号"
        inputmode="numeric"
        maxlength="4"
        required
      />
      <button type="submit" class="primary">查询</button>
    </form>
    <p class="muted-note">选择故事书并输入编号，费用与正文按规则分阶段揭示。</p>

    <p v-if="store.isArchived" class="archived-notice">
      当前为已归档对局（只读复盘模式），如需继续探索请在「对局」中切换或新建进行中对局。
    </p>
    <section v-if="store.currentLocId != null" class="card-box">
      <div class="row" style="justify-content: space-between; margin-bottom: 8px">
        <strong>当前位置 · {{ formatLocNumber(store.currentLocId) }}</strong>
        <button
          type="button"
          class="region-trigger"
          :class="{ recorded: Boolean(store.currentSafeLocation?.region) }"
          :title="store.currentSafeLocation?.region ? `当前已记录区域 ${store.currentSafeLocation.region}，点击修改` : '记录当前地点所属区域（A-P）'"
          @click="regionPickerOpen = !regionPickerOpen"
        >
          {{ store.currentSafeLocation?.region ? `区域 ${store.currentSafeLocation.region}` : '+ 记录区域' }}
        </button>
      </div>
      <div v-if="regionPickerOpen" class="region-picker">
        <div class="region-grid">
          <button
            v-for="letter in REGION_LETTERS"
            :key="letter"
            type="button"
            class="region-btn"
            :class="{ active: store.currentSafeLocation?.region === letter }"
            @click="pickRegion(letter)"
          >
            {{ letter }}
          </button>
        </div>
        <div class="row region-picker-actions">
          <button type="button" class="ghost tiny-ref" @click="syncRegion">同步真实区域</button>
          <button
            v-if="store.currentSafeLocation?.region"
            type="button"
            class="ghost tiny-ref"
            @click="clearRegion"
          >
            清除
          </button>
          <button type="button" class="ghost tiny-ref" style="margin-left: auto" @click="regionPickerOpen = false">
            收起
          </button>
        </div>
      </div>
      <div class="row">
        <button type="button" @pointerdown.stop @click="store.cardExpandedId = store.currentLocId">查看地点牌</button>
        <button type="button" @click="store.openDeparturePanel()">四向离开</button>
        <button
          v-if="store.recentDirectMove"
          type="button"
          class="ghost"
          @click="store.undoLastEvent(store.recentDirectMove.id)"
        >
          ↶ 撤销移动
        </button>
      </div>
    </section>

    <!-- #2 Prominent opening guide ONLY before first landing; auto-hidden once landed or archived -->
    <section v-if="needsOpeningGuide" class="card-box opening-guide-card">
      <div class="row" style="justify-content: space-between; margin-bottom: 8px">
        <strong>开局指引（000 → 001 → 逃生舱）</strong>
      </div>
      <div class="row" style="margin-bottom: 10px">
        <button type="button" class="primary" @click="store.openOpeningGuide(0)">000 · 万境之书</button>
        <button type="button" @click="store.openOpeningGuide(1)">001 · 秘密之书</button>
      </div>
      <div class="pods-mini">
        <button
          v-for="(v, i) in verbs"
          :key="i"
          type="button"
          class="pod-mini-btn"
          :class="'sk-' + skills[i]"
          @click="store.openOpeningGuide(i + 2)"
        >
          <svg viewBox="0 0 24 24" class="sk-svg"><path :d="SKILL_PATHS[i]" /></svg>
          <span>{{ formatLocNumber(i + 2) }}</span>
        </button>
      </div>
      <form class="row" style="margin-top: 10px" @submit.prevent="submitLocate">
        <input
          v-model="locateInput"
          style="flex: 1"
          placeholder="手动登记已抵达地点编号"
          inputmode="numeric"
          maxlength="4"
          required
        />
        <button type="submit">登记位置</button>
      </form>
    </section>

    <div class="row ref-footer-row">
      <button type="button" class="ghost" style="flex: 1" @click="store.openPdf('world', 1)">万境之书 PDF ↗</button>
      <button type="button" class="ghost" style="flex: 1" @click="store.openPdf('rulebook', 1)">中文规则书 PDF ↗</button>
    </div>
    <div v-if="!needsOpeningGuide" class="row" style="margin-top: 8px; justify-content: flex-end">
      <button type="button" class="ghost tiny-ref" @click="store.openOpeningGuide(0)">回看开局参考</button>
    </div>
  </div>

  <!-- L1_BRANCH: Show real headings (#12b, #7b) -->
  <div v-else-if="s.stage === 'L1_BRANCH'" class="reader-section">
    <div class="entry-head">
      <h3 class="panel-title" style="margin: 0">确认条目 · {{ displayEntryNumber }}</h3>
      <span v-if="lookRegion" class="region-tag" :title="`区域 ${lookRegion}`">{{ lookRegion }}</span>
    </div>
    <p class="muted-note">{{ s.ruleWarning || '请对照牌面，选择要执行的行动：' }}</p>

    <div class="branch-list">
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
          <span class="branch-arrow">选择 →</span>
        </div>
        <!-- #12b Always display real action heading in L1 -->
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

    <button type="button" class="ghost" style="margin-top: 10px" @click="store.resetReader()">取消查阅</button>
  </div>

  <!-- L2_COST -> L3_RESULT with restored aa51135 origami seal & book-open unfold transition -->
  <Transition v-else name="book-reveal" mode="out-in">
    <!-- L2_COST: Show Action Heading BEFORE rolling dice (#10) + aa51135 folded seal -->
    <div v-if="s.stage === 'L2_COST'" :key="'L2:' + s.selectedUid" class="reader-section sealed-stage">
      <div class="entry-head">
        <strong class="entry-num">{{ displayEntryNumber }}</strong>
        <span v-if="lookRegion" class="region-tag" :title="`区域 ${lookRegion}`">{{ lookRegion }}</span>
        <span class="skill-pill" :style="{ '--sk-color': bookMeta.color }">{{ actionLabel }}</span>
        <span v-if="selectedMeta?.directionLabel" class="dir-tag">{{ selectedMeta.directionLabel }}</span>
      </div>

      <!-- #10 Action title shown clearly BEFORE rolling dice (#7b book-color verb) -->
      <div v-if="selectedMeta?.heading" class="l2-action-title" :style="{ '--sk-color': bookMeta.color }">
        <span class="action-verb-tag">{{ actionLabel }}</span>
        <strong>
          <StoryTokens heading :book="s.book" :printed-verb="activePrintedVerb" :text="selectedMeta.heading" />
        </strong>
      </div>

      <p v-if="s.ruleWarning" class="muted-note action-reminder">{{ s.ruleWarning }}</p>
      <CostStrip :cost="selectedMeta?.cost" />

      <div class="seal" role="region" aria-label="封印结果，掷骰后展开">
        <i></i><i></i><i></i><i></i>
        <div class="orbit" aria-hidden="true">✧</div>
        <button type="button" class="reveal-btn" @click="store.revealStoryResult()">
          <svg viewBox="0 0 24 24" class="seal-die-svg" aria-hidden="true">
            <path d="M12 2 22 7v10l-10 5-10-5V7ZM2 7l10 5 10-5M12 12v10M7 13v.6m9-1v.6m3 1v.6M12 7v.6" />
          </svg>
          <span>{{ revealButtonLabel }}</span>
        </button>
      </div>

      <div class="row" style="margin-top: 10px; justify-content: space-between">
        <button type="button" class="ghost" @click="store.resetReader()">↶ 误点撤销（不记入日志）</button>
        <button v-if="s.candidates.length > 1" type="button" class="ghost" @click="store.backToL1()">重选分支</button>
      </div>
    </div>

    <!-- L3_RESULT: Clear title/prose separation (#5), semantic highlighting (#5/#6/#7/#13), choice reveal (#15) -->
    <div v-else-if="s.stage === 'L3_RESULT' && revealedEntry" :key="'L3:' + revealedEntry.uid" class="reader-section revealed-stage">
      <div class="entry-head">
        <strong class="entry-num">{{ displayEntryNumber }}</strong>
        <span v-if="lookRegion" class="region-tag" :title="`区域 ${lookRegion}`">{{ lookRegion }}</span>
        <span v-if="selectedMeta?.cost != null" class="cost-mini" :title="selectedMeta.costHint">
          费 {{ selectedMeta.cost }}
        </span>
        <span class="skill-pill" :style="{ '--sk-color': bookMeta.color }">{{ actionLabel }}</span>
        <span v-if="revealedEntry.direction" class="dir-tag">
          {{ DIR_LABELS[revealedEntry.direction] || revealedEntry.direction }}
        </span>
      </div>

      <p v-if="s.ruleWarning && selectedMeta?.cost == null" class="muted-note action-reminder">{{ s.ruleWarning }}</p>
      <article class="prose-card">
        <!-- #5 Clear visual header & divider between title and body (#7b book-color verb) -->
        <header v-if="revealedEntry.heading" class="prose-header" :style="{ '--sk-color': bookMeta.color }">
          <span class="prose-verb">{{ actionLabel }}</span>
          <h4 class="prose-title">
            <StoryTokens heading :book="revealedEntry.book" :printed-verb="activePrintedVerb" :text="revealedEntry.heading" />
          </h4>
        </header>

        <!-- #15 Interactive two-stage "选择一项" rendering -->
        <div v-if="choiceBlock" class="prose-body">
          <p v-if="choiceBlock.intro" class="prose-intro">
            <StoryTokens :text="choiceBlock.intro" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
          </p>

          <div class="choice-header-bar">
            <strong>{{ choiceBlock.instruction }}（点选揭示，再点收起）</strong>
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
                  {{ showAllChoices || revealedChoiceIndexes.has(idx) ? '已揭示' : '点此选择 →' }}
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

        <!-- Standard prose -->
        <div v-else class="prose-body">
          <StoryTokens :text="revealedEntry.text" :refs="revealedEntry.refs" @ref-click="handleRefClick" />
        </div>
      </article>

      <!-- Destination quick move buttons -->
      <div v-if="destinationChoices.length" class="dest-list">
        <button
          v-for="(lid, j) in destinationChoices"
          :key="lid"
          type="button"
          class="choice-btn dest-btn"
          @click="handleRefClick({ refType: 'location', id: lid })"
        >
          <span>前往地点 · {{ String(j + 1).padStart(2, '0') }}</span>
          <strong>{{ formatLocNumber(lid) }} →</strong>
        </button>
      </div>

      <div class="row" style="margin-top: 10px; justify-content: space-between">
        <button
          v-if="store.db.getPdfs().some(p => p.code === revealedEntry.book)"
          type="button"
          class="ghost"
          @click="store.openPdf(revealedEntry.book, revealedEntry.page)"
        >
          校对原书 · 第 {{ revealedEntry.page || 1 }} 页{{ revealedEntry.page_source === 'inferred' ? '（推算）' : '' }}
        </button>
        <div class="row">
          <button
            v-if="!store.isHistoryRead && s.committedEventId"
            type="button"
            class="ghost"
            @click="store.undoLastEvent(s.committedEventId)"
          >
            撤销此步
          </button>
          <button type="button" class="primary" @click="store.resetReader()">继续查书</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.panel-title {
  margin: 0 0 10px;
  font-size: 16px;
  color: var(--ink);
}
.muted-note {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--muted);
}
.lookup-form {
  display: flex;
  gap: 6px;
  align-items: stretch;
  margin-bottom: 8px;
}
.num-input {
  width: 78px;
  text-align: center;
  font-weight: 700;
}
.region-tag,
.dir-tag,
.cost-mini {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
}
.region-tag {
  min-width: 24px;
  text-align: center;
}
.region-trigger {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px dashed var(--border);
  color: var(--muted);
}
.region-trigger.recorded {
  border-style: solid;
  color: var(--ink);
}
.region-picker {
  margin-bottom: 10px;
  padding: 8px;
  border-radius: 10px;
  background: var(--shade);
  border: 1px solid var(--border);
}
.region-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 4px;
}
.region-btn {
  padding: 4px 0;
  font-size: 12px;
  font-weight: 700;
  border-radius: 6px;
  background: var(--page);
  border: 1px solid var(--border);
  color: var(--ink);
}
.region-btn.active {
  background: var(--ink);
  color: var(--page);
  border-color: var(--ink);
}
.region-picker-actions {
  margin-top: 6px;
  gap: 6px;
}
.archived-notice {
  margin: 0 0 8px;
  padding: 6px 9px;
  border-radius: 8px;
  font-size: 12.5px;
  color: var(--muted);
  background: var(--shade);
  border: 1px dashed var(--border);
}
.pods-mini {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 5px;
}
.pod-mini-btn {
  flex-direction: column;
  padding: 6px 2px;
  gap: 2px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--sk-color);
  background: var(--page);
}
.sk-svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: var(--sk-color, currentColor);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.entry-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.entry-num {
  font-size: 20px;
  font-weight: 900;
  color: var(--ink);
  letter-spacing: 0.03em;
}
.skill-pill {
  font-size: 12.5px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 999px;
  color: var(--sk-color);
  background: color-mix(in srgb, var(--sk-color) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--sk-color) 36%, transparent);
}
.branch-list,
.dir-list,
.dest-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}
.branch-btn {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  padding: 10px 12px;
  text-align: left;
  white-space: normal;
  background: var(--card);
  border-left: 4px solid var(--sk-color);
}
.branch-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}
.branch-book-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--sk-color);
}
.branch-book {
  font-weight: 700;
  color: var(--sk-color);
}
.branch-dir {
  color: var(--muted);
}
.branch-arrow {
  margin-left: auto;
  font-weight: 600;
  color: var(--ink);
}
.branch-heading {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
  line-height: 1.45;
}
.l2-action-title {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--card);
  border: 1px solid var(--border);
  border-left: 4px solid var(--sk-color);
  margin-bottom: 10px;
  line-height: 1.5;
}
.action-verb-tag,
.prose-verb {
  flex: 0 0 auto;
  font-size: 12px;
  font-weight: 800;
  padding: 2px 8px;
  border-radius: 6px;
  color: #fff;
  background: var(--sk-color);
}
.tiny-ref {
  font-size: 12px;
  padding: 3px 9px;
  color: var(--muted);
}

/* Restored aa51135 origami folded seal & 3-theme reveal animation */
.sealed-stage {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
.seal {
  flex: 1 1 auto;
  min-height: 220px;
  position: relative;
  display: grid;
  place-items: center;
  margin: 10px 0 4px;
  background: linear-gradient(120deg, #f3e8d1, #fcf6e8 66%, #eee1cb);
  box-shadow:
    0 12px 22px rgba(105, 69, 36, 0.13),
    0 3px 5px rgba(85, 56, 32, 0.22),
    inset 0 0 14px rgba(160, 120, 68, 0.15);
  border: 1px solid rgba(200, 172, 130, 0.38);
  overflow: hidden;
  border-radius: 10px;
}
.seal i {
  position: absolute;
  inset: 0;
  filter: drop-shadow(1px 2px 2px rgba(129, 84, 49, 0.33));
  transition: transform 0.2s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s ease;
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
.seal i:nth-child(4) {
  filter: drop-shadow(2px 5px 5px rgba(104, 68, 35, 0.35));
}
.seal i:nth-child(4)::before {
  clip-path: polygon(0 0, 11% 2%, 77% 48%, 77% 52%, 11% 98%, 0 100%);
  background: linear-gradient(75deg, #e9dac1, #fbf5e6 28%, #f5ebd7 88%, #fffbed);
}
.orbit {
  display: none;
  pointer-events: none;
  transition: transform 0.2s ease, opacity 0.2s ease;
}
.reveal-btn {
  position: relative;
  z-index: 2;
  padding: 10px 18px;
  font-size: 15px;
  font-weight: 700;
  gap: 8px;
  background: var(--card);
  color: var(--ink);
  border-color: var(--border);
  box-shadow:
    0 6px 14px rgba(110, 71, 37, 0.22),
    0 1px 3px rgba(112, 70, 26, 0.2);
}
.seal-die-svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
:root:not([data-theme='warm']) .seal i {
  display: none;
}
:root[data-theme='light'] .seal {
  background: linear-gradient(90deg, transparent 46%, #e3efff 46% 54%, transparent 54%), #f8fbff;
  border: 1px dashed #77a4d7;
  box-shadow: none;
}
:root[data-theme='dark'] .seal {
  background: radial-gradient(circle, #18415a, #0f192f 64%);
  border: 1px solid rgba(236, 193, 118, 0.44);
  box-shadow: inset 0 0 32px rgba(7, 14, 32, 0.5);
}
:root[data-theme='dark'] .orbit {
  display: grid;
  place-items: center;
  color: #fcd685;
  position: absolute;
  width: 66%;
  max-width: 210px;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 1px solid rgba(239, 195, 118, 0.47);
  outline: 1px dashed rgba(236, 193, 118, 0.45);
  outline-offset: 11px;
  font-size: 56px;
  padding-bottom: 26%;
}
:root[data-theme='dark'] .reveal-btn {
  color: #fcd685;
  border-color: rgba(236, 193, 118, 0.53);
}

/* Book-open / fold-peel reveal transition (L2 -> L3) */
.book-reveal-leave-active {
  pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.book-reveal-leave-to {
  opacity: 0;
  transform: scale(0.985);
}
.book-reveal-leave-to .seal i:nth-child(1) {
  transform: translateY(-28%);
  opacity: 0;
}
.book-reveal-leave-to .seal i:nth-child(2) {
  transform: translateY(28%);
  opacity: 0;
}
.book-reveal-leave-to .seal i:nth-child(3) {
  transform: translateX(28%);
  opacity: 0;
}
.book-reveal-leave-to .seal i:nth-child(4) {
  transform: translateX(-28%);
  opacity: 0;
}
.book-reveal-leave-to .orbit {
  transform: scale(1.22) rotate(18deg);
  opacity: 0;
}
.book-reveal-enter-active {
  animation: book-page-unfold 0.3s cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: top center;
}
@keyframes book-page-unfold {
  from {
    opacity: 0;
    transform: perspective(900px) rotateX(-7deg) translateY(10px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: perspective(900px) rotateX(0deg) translateY(0) scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .seal i,
  .orbit,
  .book-reveal-leave-active,
  .book-reveal-enter-active {
    transition: none !important;
    animation: none !important;
  }
}
.prose-card {
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--card);
  overflow: hidden;
  margin-bottom: 12px;
}
.prose-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 11px 13px;
  background: var(--shade);
  border-bottom: 2px solid color-mix(in srgb, var(--sk-color) 45%, var(--border));
}
.prose-title {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  line-height: 1.45;
  color: var(--text);
}
.prose-body {
  padding: 13px;
  font-size: 14.5px;
}
.prose-intro {
  margin: 0 0 10px;
}
.choice-header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--ink);
}
.tiny-btn {
  padding: 2px 8px;
  font-size: 12px;
}
.interactive-choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.interactive-choice-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--page);
}
.interactive-choice-card.revealed {
  border-color: var(--ink);
}
.choice-prompt-btn {
  width: 100%;
  border: none;
  border-radius: 0;
  background: transparent;
  justify-content: flex-start;
  align-items: flex-start;
  text-align: left;
  white-space: normal;
  padding: 9px 10px;
  gap: 8px;
}
.choice-index {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--ink);
  color: var(--page);
  font-size: 12px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  margin-top: 2px;
}
.choice-prompt-text {
  flex: 1;
  font-weight: 600;
  font-size: 13.5px;
}
.choice-state {
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
  margin-top: 2px;
}
.choice-outcome {
  padding: 9px 12px 11px 38px;
  border-top: 1px dashed var(--border);
  background: var(--card);
  font-size: 13.5px;
}
.choice-btn {
  justify-content: space-between;
  padding: 10px 12px;
  background: var(--card);
}
.choice-sub {
  color: var(--muted);
  font-size: 13px;
}
.full-btn {
  width: 100%;
  padding: 10px;
}
</style>
