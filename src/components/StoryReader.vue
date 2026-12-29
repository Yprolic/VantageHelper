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

const destinationChoices = computed(() => {
  const e = revealedEntry.value;
  if (!e || !store.db) return [];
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
  if (/返回你最初进入/.test(visible)) {
    const p = store.activePlayer;
    const entry = [...(store.activeSession?.timeline || [])]
      .reverse()
      .find(
        (a) =>
          a.playerId === p?.id &&
          a.type === 'move' &&
          store.db.getLocation(a.toLocId)?.atlas?.z === -3 &&
          store.db.getLocation(a.fromLocId)?.atlas?.z !== -3,
      );
    if (entry?.fromLocId) ids.push(entry.fromLocId);
  }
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
    store.moveToLocation(tok.id, {
      reason: revealedEntry.value?.book === 'depart' ? 'depart_star' : 'story_jump',
      dir: revealedEntry.value?.direction || '',
      cost: revealedEntry.value?.cost ?? null,
      uid: revealedEntry.value?.uid || null,
    });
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
    <p class="muted-note">选择故事书并输入编号（或切换至「跨书查卡」）。费用与正文分阶段揭示。</p>

    <section v-if="store.currentLocId != null" class="card-box">
      <div class="row" style="justify-content: space-between; margin-bottom: 8px">
        <strong>当前位置 · {{ formatLocNumber(store.currentLocId) }}</strong>
        <span v-if="store.currentSafeLocation?.region" class="region-tag">
          大区 {{ store.currentSafeLocation.region }}
        </span>
      </div>
      <div class="row">
        <button type="button" @click="store.cardExpandedId = store.currentLocId">查看地点牌</button>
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

    <section class="card-box">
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

    <div class="row">
      <button type="button" class="ghost" style="flex: 1" @click="store.openPdf('world', 1)">万境之书 PDF ↗</button>
      <button type="button" class="ghost" style="flex: 1" @click="store.openPdf('rulebook', 1)">中文规则书 PDF ↗</button>
    </div>
  </div>

  <!-- L1_BRANCH: Show real headings (#12b) -->
  <div v-else-if="s.stage === 'L1_BRANCH'" class="reader-section">
    <div class="entry-head">
      <h3 class="panel-title" style="margin: 0">确认条目 · {{ displayEntryNumber }}</h3>
      <span v-if="lookRegion" class="region-tag">大区 {{ lookRegion }}</span>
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
          <StoryTokens heading :text="c.heading || `行动 ${j + 1}`" />
        </div>
      </button>
    </div>

    <button type="button" class="ghost" style="margin-top: 10px" @click="store.resetReader()">取消查阅</button>
  </div>

  <!-- L2_COST: Show Action Heading BEFORE rolling dice (#10) -->
  <div v-else-if="s.stage === 'L2_COST'" class="reader-section">
    <div class="entry-head">
      <strong class="entry-num">{{ displayEntryNumber }}</strong>
      <span v-if="lookRegion" class="region-tag">大区 {{ lookRegion }}</span>
      <span class="skill-pill" :style="{ '--sk-color': bookMeta.color }">{{ actionLabel }}</span>
      <span v-if="selectedMeta?.directionLabel" class="dir-tag">{{ selectedMeta.directionLabel }}</span>
    </div>

    <!-- #10 Action title shown clearly BEFORE rolling dice -->
    <div v-if="selectedMeta?.heading" class="l2-action-title" :style="{ '--sk-color': bookMeta.color }">
      <span class="action-verb-tag">{{ actionLabel }}</span>
      <strong><StoryTokens heading :text="selectedMeta.heading" /></strong>
    </div>

    <CostStrip :cost="selectedMeta?.cost" />

    <div class="seal-box">
      <div class="seal-hint">结果正文已封印，完成桌面投骰后再揭示</div>
      <button type="button" class="primary reveal-btn" @click="store.revealStoryResult()">
        {{
          String(selectedMeta?.cost) === '0'
            ? '无需投骰 · 揭示正文'
            : selectedMeta?.cost == null
              ? '已核对费用 · 揭示正文'
              : '掷骰完成 · 揭示正文'
        }}
      </button>
    </div>

    <div class="row" style="margin-top: 10px; justify-content: space-between">
      <button type="button" class="ghost" @click="store.resetReader()">↶ 误点撤销（不记入日志）</button>
      <button v-if="s.candidates.length > 1" type="button" class="ghost" @click="store.backToL1()">重选分支</button>
    </div>
  </div>

  <!-- L3_RESULT: Clear title/prose separation (#5), semantic highlighting (#5/#6/#7/#13), choice reveal (#15) -->
  <div v-else-if="s.stage === 'L3_RESULT' && revealedEntry" class="reader-section">
    <div class="entry-head">
      <strong class="entry-num">{{ displayEntryNumber }}</strong>
      <span v-if="lookRegion" class="region-tag">大区 {{ lookRegion }}</span>
      <span v-if="selectedMeta?.cost != null" class="cost-mini" :title="selectedMeta.costHint">
        费 {{ selectedMeta.cost }}
      </span>
      <span class="skill-pill" :style="{ '--sk-color': bookMeta.color }">{{ actionLabel }}</span>
      <span v-if="revealedEntry.direction" class="dir-tag">
        {{ DIR_LABELS[revealedEntry.direction] || revealedEntry.direction }}
      </span>
    </div>

    <article class="prose-card">
      <!-- #5 Clear visual header & divider between title and body -->
      <header v-if="revealedEntry.heading" class="prose-header" :style="{ '--sk-color': bookMeta.color }">
        <span class="prose-verb">{{ actionLabel }}</span>
        <h4 class="prose-title"><StoryTokens heading :text="revealedEntry.heading" /></h4>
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
.seal-box {
  border: 1px dashed var(--border);
  border-radius: 12px;
  padding: 20px 14px;
  text-align: center;
  background: var(--shade);
  margin: 12px 0;
}
.seal-hint {
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 12px;
}
.reveal-btn {
  padding: 10px 20px;
  font-size: 14.5px;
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
