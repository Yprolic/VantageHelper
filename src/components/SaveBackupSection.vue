<script setup>
import { ref } from 'vue';
import { useGameStore } from '@/stores/game.js';
import { readTextFromClipboard } from '@/platform/index.js';

const props = defineProps({
  mobile: { type: Boolean, default: false },
});

const store = useGameStore();

const pasteOpen = ref(false);
const pasteText = ref('');
const lastExportPath = ref('');
const errorMsg = ref('');
const pendingImport = ref(null); // { sourceLabel, rawText, summary }

function clearFeedback() {
  errorMsg.value = '';
  pendingImport.value = null;
}

async function handleExportFile() {
  clearFeedback();
  const res = await store.exportBackup();
  if (res?.saved && res.path && (res.mode === 'android_app_dir' || res.mode === 'tauri_app_dir')) {
    lastExportPath.value = res.path;
  }
}

async function handleCopyJson() {
  clearFeedback();
  await store.copyBackupToClipboard();
}

async function handlePickFile() {
  clearFeedback();
  const text = await store.pickBackupFileText();
  if (!text) return;
  const check = store.previewSaveImport(text);
  if (!check.valid) {
    errorMsg.value = check.error;
    return;
  }
  pendingImport.value = {
    sourceLabel: '所选文件',
    rawText: text,
    summary: check.summary,
  };
}

function togglePastePanel() {
  pasteOpen.value = !pasteOpen.value;
  if (!pasteOpen.value) {
    clearFeedback();
  }
}

async function fillFromClipboard() {
  clearFeedback();
  const txt = await readTextFromClipboard();
  if (!txt) {
    errorMsg.value = '未能读取剪贴板，请在下方输入框长按手动粘贴';
    return;
  }
  pasteText.value = txt;
  validatePastedText();
}

function validatePastedText() {
  clearFeedback();
  const check = store.previewSaveImport(pasteText.value);
  if (!check.valid) {
    errorMsg.value = check.error;
    return;
  }
  pendingImport.value = {
    sourceLabel: '粘贴文本',
    rawText: pasteText.value,
    summary: check.summary,
  };
}

function confirmPendingImport() {
  if (!pendingImport.value) return;
  const res = store.applySaveImport(pendingImport.value.rawText);
  if (!res.ok) {
    errorMsg.value = res.error || '导入失败，已保留原存档';
    return;
  }
  pendingImport.value = null;
  pasteText.value = '';
  pasteOpen.value = false;
  errorMsg.value = '';
}
</script>

<template>
  <section
    class="save-backup-card"
    :class="props.mobile ? 'm-card is-mobile' : 'card-box is-desktop'"
    data-testid="save-backup-section"
  >
    <div class="save-head">
      <h4>数据与存档管理</h4>
      <span class="save-stat-pill">
        {{ store.sessions.length }} 局 · {{ store.globalVisitedCount }} 处地点
      </span>
    </div>

    <p class="save-desc">
      支持导出 JSON 文件与一键复制文本双通道备份，跨设备导入前自动校验 v1/v2 格式并预览摘要。
    </p>

    <div class="save-btn-grid">
      <button
        type="button"
        class="save-btn"
        data-testid="save-export-file"
        @click="handleExportFile"
      >
        导出文件 (.json)
      </button>
      <button
        type="button"
        class="save-btn"
        data-testid="save-copy-json"
        @click="handleCopyJson"
      >
        复制存档 JSON
      </button>
      <button
        type="button"
        class="save-btn"
        data-testid="save-import-file"
        @click="handlePickFile"
      >
        从文件导入
      </button>
      <button
        type="button"
        class="save-btn"
        :class="{ active: pasteOpen }"
        data-testid="save-open-paste"
        @click="togglePastePanel"
      >
        {{ pasteOpen ? '收起粘贴区' : '粘贴文本导入' }}
      </button>
    </div>

    <div v-if="lastExportPath" class="export-path-note">
      已保存至应用目录：<code>{{ lastExportPath }}</code>（也可点击上方「复制存档 JSON」发给其他设备）
    </div>

    <!-- Collapsible Paste Import Box -->
    <div v-if="pasteOpen" class="paste-box" data-testid="save-paste-panel">
      <textarea
        v-model="pasteText"
        class="paste-area"
        rows="4"
        placeholder="在此粘贴完整的 JSON 存档文本…"
        data-testid="save-paste-textarea"
      />
      <div class="paste-actions">
        <button type="button" class="save-mini-btn" @click="fillFromClipboard">从剪贴板粘贴</button>
        <button
          type="button"
          class="primary save-mini-btn"
          data-testid="save-paste-validate"
          @click="validatePastedText"
        >
          校验并预览
        </button>
      </div>
    </div>

    <!-- Validation Error Banner -->
    <div v-if="errorMsg" class="save-error" role="alert" data-testid="save-import-error">
      {{ errorMsg }}
    </div>

    <!-- Pre-import Summary Confirmation Card -->
    <div v-if="pendingImport" class="save-preview" data-testid="save-import-preview">
      <div class="preview-title">
        校验通过（{{ pendingImport.sourceLabel }} · v{{ pendingImport.summary.version }}）
      </div>
      <div class="preview-metrics">
        <span>对局数：<strong>{{ pendingImport.summary.sessionCount }} 局</strong>（归档 {{ pendingImport.summary.archivedCount }} 局）</span>
        <span>历史已访地点：<strong>{{ pendingImport.summary.globalVisitedCount }} 处</strong></span>
        <span v-if="pendingImport.summary.stampCount > 0">
          几何印章：<strong>{{ pendingImport.summary.stampCount }} 枚</strong>
        </span>
      </div>
      <p class="preview-warn">确认后将用该存档替换本机现有对局与全局星图，并立即生效。</p>
      <div class="preview-actions">
        <button type="button" class="save-mini-btn" @click="clearFeedback">取消</button>
        <button
          type="button"
          class="primary save-mini-btn"
          data-testid="save-confirm-import"
          @click="confirmPendingImport"
        >
          确认覆盖导入
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.save-backup-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.save-backup-card.is-mobile {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 11px 12px;
  box-shadow: 0 2px 8px rgba(77, 60, 40, 0.05);
}

.save-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.save-head h4 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 800;
  color: var(--ink);
}

.save-stat-pill {
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
  color: var(--muted);
}

.save-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted);
}

.save-btn-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.save-btn {
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 750;
  background: var(--page);
  color: var(--ink);
  border: 1px solid var(--border);
}

.is-mobile .save-btn {
  min-height: 44px;
  border-radius: 12px;
  font-size: 13px;
}

.save-btn.active {
  border-color: var(--ink);
  background: var(--shade);
}

.export-path-note {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--muted);
  word-break: break-all;
  padding: 7px 9px;
  border-radius: 9px;
  background: var(--page);
  border: 1px solid var(--border);
}

.export-path-note code {
  font-size: 11px;
  color: var(--ink);
}

.paste-box {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 2px;
}

.paste-area {
  width: 100%;
  border-radius: 10px;
  padding: 8px 10px;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: var(--page);
  color: var(--text);
  resize: vertical;
}

.paste-actions,
.preview-actions {
  display: flex;
  gap: 7px;
}

.save-mini-btn {
  flex: 1;
  min-height: 34px;
  padding: 5px 10px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 750;
}

.is-mobile .save-mini-btn {
  min-height: 40px;
  border-radius: 11px;
}

.save-error {
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
  color: #dc2626;
  background: rgba(220, 38, 38, 0.1);
  border: 1px solid rgba(220, 38, 38, 0.32);
}

:root[data-theme='dark'] .save-error {
  color: #fca5a5;
}

.save-preview {
  padding: 10px 11px;
  border-radius: 11px;
  background: var(--shade);
  border: 1px solid color-mix(in srgb, var(--ink) 35%, var(--border));
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.preview-title {
  font-size: 12.5px;
  font-weight: 800;
  color: var(--ink);
}

.preview-metrics {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  color: var(--text);
}

.preview-warn {
  margin: 0;
  font-size: 11.5px;
  color: var(--muted);
}
</style>
