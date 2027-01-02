import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { isMediaAvailable, resolveMediaAssetUrl } from '../core/mediaAssets.js';
import {
  clearTauriMediaDataUrlCache,
  getMediaPackStatus,
  isAndroidRuntime,
  isTauri,
  isWebMediaPending,
  pickAndImportMediaPackDir,
  pickAndImportMediaPackZip,
  readTauriMediaAssetDataUrl,
  removeInstalledMediaPack,
  resolveWebMediaBlobUrl,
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
  const canVerify = computed(() => isTauri());

  const status = ref({
    ready: false,
    state: 'checking',
    source: isTauri() ? 'native' : 'checking',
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
    bundledAvailable: false,
    error: null,
  });

  const busy = ref(false);
  const busyAction = ref(''); // 'import' | 'verify' | 'remove' | ''
  const progress = ref(null);
  const lastError = ref('');
  const modalOpen = ref(false);
  const versionTick = ref(0);

  const isChecking = computed(
    () => !simulatedMissing.value && status.value.state === 'checking',
  );

  const available = computed(() => {
    if (simulatedMissing.value) return false;
    return isMediaAvailable({
      isTauri: isTauri(),
      packStatus: status.value,
    });
  });

  const requiresPack = computed(() => {
    if (simulatedMissing.value) return true;
    return status.value.state !== 'checking' && !available.value;
  });

  const modalVisible = computed(() => modalOpen.value || requiresPack.value);

  const canManage = computed(
    () => isTauri() || simulatedMissing.value || status.value.source === 'web-idb' || !available.value,
  );

  function resolveAsset(relPath) {
    void versionTick.value;
    if (simulatedMissing.value) return '';
    return resolveMediaAssetUrl(relPath, {
      isTauri: isTauri(),
      packStatus: status.value,
      convertFileSrc: tauriConvertFileSrc,
      resolveWebAsset: (norm) =>
        resolveWebMediaBlobUrl(norm, () => {
          versionTick.value++;
        }),
    });
  }

  function isAssetPending(relPath) {
    void versionTick.value;
    if (simulatedMissing.value) return false;
    if (isChecking.value) return true;
    if (!isTauri() && status.value.source === 'web-idb' && status.value.ready) {
      return isWebMediaPending(relPath);
    }
    return false;
  }

  async function readNativeAssetFallback(relPath) {
    if (simulatedMissing.value || !isTauri() || !status.value?.ready) return '';
    return readTauriMediaAssetDataUrl(relPath);
  }

  async function refresh() {
    if (simulatedMissing.value) {
      status.value = {
        ...status.value,
        ready: false,
        state: 'missing',
        source: 'none',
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
      status.value = {
        ...status.value,
        ready: false,
        state: 'missing',
        bundledAvailable: false,
        error: lastError.value,
      };
      versionTick.value++;
      return status.value;
    }
  }

  async function importZip() {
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
        clearTauriMediaDataUrlCache();
        simulatedMissing.value = false;
        status.value = res.status;
        versionTick.value++;
        if (res.status.ready) {
          modalOpen.value = false;
        }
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
        clearTauriMediaDataUrlCache();
        simulatedMissing.value = false;
        status.value = res.status;
        versionTick.value++;
        if (res.status.ready) {
          modalOpen.value = false;
        }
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
      clearTauriMediaDataUrlCache();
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
    if (busy.value) return null;
    busy.value = true;
    busyAction.value = 'remove';
    lastError.value = '';
    progress.value = null;
    try {
      clearTauriMediaDataUrlCache();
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
    if (busy.value || requiresPack.value) return;
    modalOpen.value = false;
  }

  return {
    native,
    simulatedMissing,
    canPickDirectory,
    canVerify,
    canManage,
    status,
    busy,
    busyAction,
    progress,
    lastError,
    modalOpen,
    requiresPack,
    modalVisible,
    versionTick,
    isChecking,
    available,
    resolveAsset,
    isAssetPending,
    readNativeAssetFallback,
    refresh,
    importZip,
    importDirectory,
    verify,
    remove,
    openModal,
    closeModal,
  };
});
