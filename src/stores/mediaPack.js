import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { isMediaAvailable, resolveMediaAssetUrl } from '../core/mediaAssets.js';
import {
  getMediaPackStatus,
  isAndroidRuntime,
  isTauri,
  pickAndImportMediaPackDir,
  pickAndImportMediaPackZip,
  removeInstalledMediaPack,
  tauriConvertFileSrc,
  verifyInstalledMediaPack,
} from '../platform/index.js';

function readSimulatedPackMode() {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  try {
    const mode = new URLSearchParams(window.location.search).get('mediaPack');
    return mode === 'missing' ? 'missing' : null;
  } catch {
    return null;
  }
}

export const useMediaPackStore = defineStore('mediaPack', () => {
  const simulatedMissing = ref(readSimulatedPackMode() === 'missing');
  const native = computed(() => isTauri() || simulatedMissing.value);
  const canPickDirectory = computed(() => isTauri() && !isAndroidRuntime());

  const status = ref({
    ready: !isTauri() && !simulatedMissing.value,
    state: isTauri() ? 'checking' : simulatedMissing.value ? 'missing' : 'web',
    packVersion: null,
    schemaVersion: null,
    rootSha256: null,
    cards: 0,
    thumbs: 0,
    pdfs: 0,
    totalFiles: 0,
    totalBytes: 0,
    installDir: '',
    platform: isTauri() ? 'native' : 'web',
    bundledAvailable: !isTauri() && !simulatedMissing.value,
    error: null,
  });

  const busy = ref(false);
  const busyAction = ref(''); // 'import' | 'verify' | 'remove' | ''
  const progress = ref(null);
  const lastError = ref('');
  const modalOpen = ref(false);
  const versionTick = ref(0);

  const available = computed(() => {
    if (simulatedMissing.value) return false;
    return isMediaAvailable({
      isTauri: isTauri(),
      packStatus: status.value,
    });
  });

  function resolveAsset(relPath) {
    void versionTick.value;
    if (simulatedMissing.value) return '';
    return resolveMediaAssetUrl(relPath, {
      isTauri: isTauri(),
      packStatus: status.value,
      convertFileSrc: tauriConvertFileSrc,
    });
  }

  async function refresh() {
    if (simulatedMissing.value) {
      status.value = {
        ...status.value,
        ready: false,
        state: 'missing',
        bundledAvailable: false,
        error: null,
      };
      return status.value;
    }
    try {
      const next = await getMediaPackStatus();
      status.value = next;
      lastError.value = next.error || '';
      versionTick.value++;
      return next;
    } catch (err) {
      lastError.value = String(err?.message || err);
      return status.value;
    }
  }

  async function importZip() {
    if (busy.value) return null;
    if (simulatedMissing.value) {
      lastError.value = '当前为浏览器降级预览模式，请在桌面/Android 客户端中导入 .zip 资源包';
      return null;
    }
    busy.value = true;
    busyAction.value = 'import';
    lastError.value = '';
    progress.value = {
      stage: 'preparing',
      current: 0,
      total: 0,
      bytesDone: 0,
      bytesTotal: 0,
      message: '等待选择离线资源包 (.zip)…',
    };
    try {
      const res = await pickAndImportMediaPackZip((p) => {
        progress.value = p;
      });
      if (res?.cancelled) {
        progress.value = null;
        return { cancelled: true };
      }
      if (res?.status) {
        status.value = res.status;
        versionTick.value++;
      }
      return { cancelled: false, status: status.value };
    } catch (err) {
      lastError.value = String(err?.message || err);
      progress.value = null;
      return { cancelled: false, error: lastError.value };
    } finally {
      busy.value = false;
      busyAction.value = '';
    }
  }

  async function importDirectory() {
    if (busy.value) return null;
    busy.value = true;
    busyAction.value = 'import';
    lastError.value = '';
    progress.value = {
      stage: 'preparing',
      current: 0,
      total: 0,
      bytesDone: 0,
      bytesTotal: 0,
      message: '等待选择资源包目录…',
    };
    try {
      const res = await pickAndImportMediaPackDir((p) => {
        progress.value = p;
      });
      if (res?.cancelled) {
        progress.value = null;
        return { cancelled: true };
      }
      if (res?.status) {
        status.value = res.status;
        versionTick.value++;
      }
      return { cancelled: false, status: status.value };
    } catch (err) {
      lastError.value = String(err?.message || err);
      progress.value = null;
      return { cancelled: false, error: lastError.value };
    } finally {
      busy.value = false;
      busyAction.value = '';
    }
  }

  async function verify() {
    if (busy.value || !isTauri()) return null;
    busy.value = true;
    busyAction.value = 'verify';
    lastError.value = '';
    try {
      const next = await verifyInstalledMediaPack();
      status.value = next;
      if (!next.ready && next.error) lastError.value = next.error;
      versionTick.value++;
      return next;
    } catch (err) {
      lastError.value = String(err?.message || err);
      return null;
    } finally {
      busy.value = false;
      busyAction.value = '';
    }
  }

  async function remove() {
    if (busy.value || !isTauri()) return null;
    busy.value = true;
    busyAction.value = 'remove';
    lastError.value = '';
    progress.value = null;
    try {
      const next = await removeInstalledMediaPack();
      status.value = next;
      versionTick.value++;
      return next;
    } catch (err) {
      lastError.value = String(err?.message || err);
      return null;
    } finally {
      busy.value = false;
      busyAction.value = '';
    }
  }

  function openModal() {
    modalOpen.value = true;
  }

  function closeModal() {
    if (busy.value) return;
    modalOpen.value = false;
  }

  return {
    native,
    simulatedMissing,
    canPickDirectory,
    status,
    busy,
    busyAction,
    progress,
    lastError,
    modalOpen,
    versionTick,
    available,
    resolveAsset,
    refresh,
    importZip,
    importDirectory,
    verify,
    remove,
    openModal,
    closeModal,
  };
});
