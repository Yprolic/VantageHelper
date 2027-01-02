<script setup>
import { computed } from 'vue';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useGameStore } from '@/stores/game.js';
import { formatBytes } from '@/core/mediaAssets.js';

const mediaPack = useMediaPackStore();
const game = useGameStore();

const st = computed(() => mediaPack.status);

const progressPercent = computed(() => {
  const p = mediaPack.progress;
  if (!p) return 0;
  if (p.bytesTotal > 0) return Math.min(100, Math.round((p.bytesDone / p.bytesTotal) * 100));
  if (p.total > 0) return Math.min(100, Math.round((p.current / p.total) * 100));
  return p.stage === 'done' ? 100 : 0;
});

const PACK_DOWNLOAD_URL = 'https://pan.baidu.com/s/1mtZs6bWE6xbP5t_Xb8X9Vw?pwd=4khc';
const PACK_DOWNLOAD_PWD = '4khc';

const statusBadgeText = computed(() => {
  if (st.value.ready) return `已就绪 · v${st.value.packVersion || '1'}`;
  if (st.value.bundledAvailable) return '已内置资源';
  if (st.value.state === 'corrupted') return '资源包不完整';
  if (mediaPack.requiresPack) return '必须导入';
  return '未导入';
});

async function copyDownloadInfo() {
  const text = `vantage-assets-v1.zip 百度网盘：${PACK_DOWNLOAD_URL} 提取码：${PACK_DOWNLOAD_PWD}`;
  try {
    await navigator.clipboard.writeText(text);
    game.toast('已复制网盘链接与提取码');
  } catch {
    game.toast(`提取码：${PACK_DOWNLOAD_PWD}`);
  }
}

async function handleImportZip() {
  const res = await mediaPack.importZip();
  if (res && !res.cancelled && !res.error && res.status?.ready) {
    game.toast('离线资源包导入并校验成功');
  }
}

async function handleImportDir() {
  const res = await mediaPack.importDirectory();
  if (res && !res.cancelled && !res.error && res.status?.ready) {
    game.toast('离线资源包目录导入成功');
  }
}

async function handleVerify() {
  const next = await mediaPack.verify();
  if (next?.ready) {
    game.toast('全部离线资源 SHA-256 校验通过');
  } else if (next?.error) {
    game.toast('校验未通过，建议重新导入资源包');
  }
}

async function handleRemove() {
  if (!window.confirm('确认移除已导入的离线卡图与 PDF 资源包？（不会影响对局存档与故事书文字）')) return;
  const next = await mediaPack.remove();
  if (next) {
    game.toast('已移除离线资源包');
  }
}
</script>

<template>
  <div
    v-if="mediaPack.modalVisible"
    class="pack-modal-backdrop"
    :class="{ blocking: mediaPack.requiresPack }"
    @click.self="!mediaPack.requiresPack && mediaPack.closeModal()"
  >
    <section class="pack-modal-card" role="dialog" aria-modal="true" aria-label="离线资源包管理">
      <div class="row" style="justify-content: space-between; margin-bottom: 10px">
        <div class="row" style="gap: 8px">
          <h3 class="pack-title">{{ mediaPack.requiresPack ? '请先导入离线资源包' : '离线资源包' }}</h3>
          <span
            class="status-pill"
            :class="{
              ok: st.ready || st.bundledAvailable,
              warn: st.state === 'corrupted' || mediaPack.requiresPack,
            }"
          >
            {{ statusBadgeText }}
          </span>
        </div>
        <button
          v-if="!mediaPack.requiresPack"
          type="button"
          class="ghost tiny-btn"
          :disabled="mediaPack.busy"
          aria-label="关闭"
          @click="mediaPack.closeModal()"
        >
          ×
        </button>
      </div>

      <p v-if="mediaPack.requiresPack" class="pack-desc">
        当前未检测到卡图与原书 PDF 资源。请先下载并导入独立离线资源包
        <code>vantage-assets-v1.zip</code>，导入完成后即可开始游玩；一次导入后会在本地持久化保存，后续升级无需重复导入。
      </p>
      <p v-else class="pack-desc">
        离线资源包包含全部高清地点卡图、缩略图与原书 PDF 校对文件。导入一次
        <code>vantage-assets-v1.zip</code> 后会在本地持久化保存，后续覆盖升级自动复用。
      </p>

      <!-- Download Guide (shown when pack not ready) -->
      <div v-if="!st.ready && !st.bundledAvailable" class="pack-download-box">
        <div class="download-head">
          <strong>获取离线资源包</strong>
          <span class="download-meta">vantage-assets-v1.zip · 约 417 MB</span>
        </div>
        <div class="download-info">
          <span>百度网盘提取码：<code>{{ PACK_DOWNLOAD_PWD }}</code></span>
        </div>
        <div class="row" style="gap: 8px; margin-top: 8px">
          <a
            :href="PACK_DOWNLOAD_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="download-link-btn"
          >
            前往百度网盘下载
          </a>
          <button type="button" class="ghost tiny-copy-btn" @click="copyDownloadInfo">
            复制链接与提取码
          </button>
        </div>
      </div>

      <!-- Ready Summary -->
      <div v-if="st.ready" class="pack-summary">
        <div class="stat-grid">
          <div class="stat-cell">
            <small>高清卡图</small>
            <strong>{{ st.cards }}</strong>
          </div>
          <div class="stat-cell">
            <small>缩略图</small>
            <strong>{{ st.thumbs }}</strong>
          </div>
          <div class="stat-cell">
            <small>原书 PDF</small>
            <strong>{{ st.pdfs }}</strong>
          </div>
          <div class="stat-cell">
            <small>占用空间</small>
            <strong>{{ formatBytes(st.totalBytes) }}</strong>
          </div>
        </div>
        <div v-if="st.installDir" class="pack-path" :title="st.installDir">
          持久化路径：<code>{{ st.installDir }}</code>
        </div>
      </div>

      <!-- Progress Bar -->
      <div v-if="mediaPack.busy || mediaPack.progress" class="progress-box">
        <div class="row" style="justify-content: space-between; font-size: 12.5px; margin-bottom: 5px">
          <span>{{ mediaPack.progress?.message || (mediaPack.busyAction === 'verify' ? '正在逐文件校验 SHA-256…' : '处理中…') }}</span>
          <strong v-if="mediaPack.progress?.total > 0">{{ progressPercent }}%</strong>
        </div>
        <div class="progress-track">
          <div
            class="progress-fill"
            :class="{ indeterminate: mediaPack.busy && !mediaPack.progress?.total }"
            :style="{ width: `${mediaPack.progress?.total ? progressPercent : 35}%` }"
          />
        </div>
        <div v-if="mediaPack.progress?.bytesTotal > 0" class="progress-sub">
          {{ formatBytes(mediaPack.progress.bytesDone) }} / {{ formatBytes(mediaPack.progress.bytesTotal) }}
        </div>
      </div>

      <!-- Error Banner -->
      <div v-if="mediaPack.lastError" class="pack-error" role="alert">
        {{ mediaPack.lastError }}
      </div>

      <!-- Actions -->
      <div class="pack-actions">
        <button
          type="button"
          class="primary full-btn"
          :disabled="mediaPack.busy"
          @click="handleImportZip"
        >
          {{ st.ready ? '重新导入离线资源包 (.zip)' : '选择离线资源包 (.zip) 导入' }}
        </button>

        <button
          v-if="mediaPack.canPickDirectory"
          type="button"
          class="ghost full-btn"
          :disabled="mediaPack.busy"
          @click="handleImportDir"
        >
          从本地已解压目录导入
        </button>

        <div v-if="st.ready" class="row" style="margin-top: 2px">
          <button
            v-if="mediaPack.canVerify"
            type="button"
            class="ghost"
            style="flex: 1"
            :disabled="mediaPack.busy"
            @click="handleVerify"
          >
            完整性校验 (SHA-256)
          </button>
          <button
            type="button"
            class="ghost danger"
            :style="{ flex: mediaPack.canVerify ? undefined : 1 }"
            :disabled="mediaPack.busy"
            @click="handleRemove"
          >
            移除资源包
          </button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.pack-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(3px);
  z-index: 95;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
}

.pack-modal-card {
  width: min(460px, 100%);
  max-height: 88dvh;
  overflow-y: auto;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
}

.pack-title {
  margin: 0;
  font-size: 16px;
  color: var(--ink);
}

.tiny-btn {
  padding: 2px 8px;
  font-size: 14px;
}

.status-pill {
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--shade);
  border: 1px solid var(--border);
  color: var(--muted);
}

.status-pill.ok {
  color: #15803d;
  border-color: rgba(22, 163, 74, 0.4);
  background: rgba(22, 163, 74, 0.12);
}

:root[data-theme='dark'] .status-pill.ok {
  color: #4ade80;
}

.status-pill.warn {
  color: #b45309;
  border-color: rgba(217, 119, 6, 0.45);
  background: rgba(245, 158, 11, 0.14);
}

.pack-desc {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted);
}

.pack-desc code,
.pack-path code {
  font-size: 12px;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--shade);
  color: var(--text);
  word-break: break-all;
}

.pack-summary {
  padding: 10px;
  border-radius: 10px;
  background: var(--shade);
  border: 1px solid var(--border);
  margin-bottom: 12px;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}

.stat-cell {
  text-align: center;
  padding: 6px 4px;
  border-radius: 8px;
  background: var(--card);
  border: 1px solid var(--border);
}

.stat-cell small {
  display: block;
  font-size: 11px;
  color: var(--muted);
}

.stat-cell strong {
  font-size: 13.5px;
  color: var(--ink);
}

.pack-path {
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--muted);
  word-break: break-all;
}

.progress-box {
  margin-bottom: 12px;
  padding: 9px 10px;
  border-radius: 10px;
  background: var(--shade);
  border: 1px solid var(--border);
}

.progress-track {
  height: 7px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--ink);
  transition: width 0.16s ease;
}

.progress-fill.indeterminate {
  animation: pack-pulse 1.2s ease-in-out infinite;
}

@keyframes pack-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
}

.progress-sub {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--muted);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.pack-error {
  margin-bottom: 12px;
  padding: 8px 10px;
  border-radius: 9px;
  font-size: 12.5px;
  color: #dc2626;
  background: rgba(220, 38, 38, 0.1);
  border: 1px solid rgba(220, 38, 38, 0.35);
}

.pack-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pack-modal-backdrop.blocking {
  background: rgba(15, 23, 42, 0.78);
  backdrop-filter: blur(8px);
}

.pack-download-box {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--shade);
  border: 1px solid var(--border);
}

.download-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
  font-size: 13px;
  color: var(--ink);
}

.download-meta {
  font-size: 11.5px;
  color: var(--muted);
}

.download-info {
  font-size: 12.5px;
  color: var(--muted);
}

.download-info code {
  font-size: 12.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--ink);
}

.download-link-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 700;
  text-decoration: none;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--ink);
}

.download-link-btn:hover {
  border-color: var(--ink);
}

.tiny-copy-btn {
  font-size: 12.5px;
  padding: 6px 10px;
}

.full-btn {
  width: 100%;
}
</style>
