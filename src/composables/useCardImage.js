import { computed, ref, watch } from 'vue';

/**
 * Unified, race-safe card/thumbnail image loader shared across:
 * - MobilePlayBook.vue (hero location card, preferThumb = false)
 * - MobileBrowseMap.vue (bottom-sheet thumbnail, preferThumb = true)
 * - LocationCardViewer.vue (desktop overlay & mobile fullscreen lightbox, preferThumb = false)
 *
 * Handles:
 * 1. Full reactive reset on location change OR mediaPack readiness/state/versionTick updates.
 * 2. Distinguishing async `checking` / `web-idb` loading states from permanent load errors.
 * 3. Deterministic multi-stage recovery:
 *    - Primary asset URL (custom protocol / web URL / blob URL)
 *    - Primary asset Tauri IPC data-URL fallback (immune to Android cleartext/protocol blocks)
 *    - Secondary asset URL (`card <-> thumb` bidirectional fallback)
 *    - Secondary asset Tauri IPC data-URL fallback
 * 4. Manual `retry()` hook that refreshes mediaPack status if needed and re-runs from primary.
 */
export function useCardImage(locRef, { preferThumb = false, mediaPack } = {}) {
  const imgSrc = ref('');
  const imgError = ref(false);
  const imgLoading = ref(false);
  const stage = ref('primary'); // 'primary' | 'primary-ipc' | 'secondary' | 'secondary-ipc' | 'failed'
  let loadSeq = 0;

  const isChecking = computed(() =>
    Boolean(mediaPack?.isChecking ?? mediaPack?.status?.state === 'checking'),
  );

  const missingPack = computed(() => {
    if (!mediaPack) return false;
    if (isChecking.value) return false;
    if (mediaPack.requiresPack) return true;
    return Boolean(mediaPack.native && !mediaPack.available);
  });

  function getCandidates(card) {
    if (!card) return { primaryRel: '', secondaryRel: '' };
    const primaryRel = preferThumb ? card.thumb || card.image || '' : card.image || card.thumb || '';
    const altRel = preferThumb ? card.image || '' : card.thumb || '';
    const secondaryRel = altRel && altRel !== primaryRel ? altRel : '';
    return { primaryRel, secondaryRel };
  }

  async function tryIpcFallback(relPath, seq) {
    if (!relPath || typeof mediaPack?.readNativeAssetFallback !== 'function') return '';
    imgLoading.value = true;
    const dataUrl = await mediaPack.readNativeAssetFallback(relPath);
    if (seq !== loadSeq) return null; // stale request
    imgLoading.value = false;
    return typeof dataUrl === 'string' && dataUrl ? dataUrl : '';
  }

  function resolveCurrent() {
    const seq = ++loadSeq;
    const card = locRef.value;
    const { primaryRel, secondaryRel } = getCandidates(card);

    stage.value = 'primary';
    imgError.value = false;
    imgLoading.value = false;

    if (!card || !primaryRel) {
      imgSrc.value = '';
      imgError.value = Boolean(card);
      return;
    }

    if (isChecking.value) {
      imgSrc.value = '';
      imgLoading.value = true;
      return;
    }

    if (mediaPack && !mediaPack.available) {
      imgSrc.value = '';
      imgError.value = true;
      return;
    }

    const primaryUrl = mediaPack ? mediaPack.resolveAsset(primaryRel) : '';
    if (primaryUrl) {
      imgSrc.value = primaryUrl;
      return;
    }

    if (mediaPack?.isAssetPending?.(primaryRel)) {
      imgSrc.value = '';
      imgLoading.value = true;
      return;
    }

    if (secondaryRel) {
      const secUrl = mediaPack ? mediaPack.resolveAsset(secondaryRel) : '';
      if (secUrl) {
        stage.value = 'secondary';
        imgSrc.value = secUrl;
        return;
      }
      if (mediaPack?.isAssetPending?.(secondaryRel)) {
        stage.value = 'secondary';
        imgSrc.value = '';
        imgLoading.value = true;
        return;
      }
    }

    // Both URL resolvers returned empty synchronously while pack is marked available ->
    // attempt native IPC recovery asynchronously if available (e.g. Android Tauri edge case).
    imgSrc.value = '';
    if (mediaPack?.native && mediaPack?.status?.ready) {
      void recoverViaIpc(primaryRel, secondaryRel, seq);
    } else {
      stage.value = 'failed';
      imgError.value = true;
    }
  }

  async function recoverViaIpc(primaryRel, secondaryRel, seq) {
    const primaryData = await tryIpcFallback(primaryRel, seq);
    if (primaryData === null) return;
    if (primaryData) {
      stage.value = 'primary-ipc';
      imgSrc.value = primaryData;
      imgError.value = false;
      return;
    }
    if (secondaryRel) {
      const secData = await tryIpcFallback(secondaryRel, seq);
      if (secData === null) return;
      if (secData) {
        stage.value = 'secondary-ipc';
        imgSrc.value = secData;
        imgError.value = false;
        return;
      }
    }
    if (seq !== loadSeq) return;
    stage.value = 'failed';
    imgError.value = true;
  }

  async function onImgError() {
    const seq = loadSeq;
    const card = locRef.value;
    if (!card) {
      imgError.value = true;
      return;
    }
    if (isChecking.value) {
      imgSrc.value = '';
      imgLoading.value = true;
      imgError.value = false;
      return;
    }
    if (mediaPack && !mediaPack.available) {
      imgSrc.value = '';
      imgLoading.value = false;
      imgError.value = true;
      return;
    }

    const { primaryRel, secondaryRel } = getCandidates(card);
    const currentSrc = imgSrc.value;

    // 1. If primary protocol URL failed, try native Tauri IPC data URL for full-res primary first.
    if (stage.value === 'primary' && primaryRel) {
      const primaryData = await tryIpcFallback(primaryRel, seq);
      if (primaryData === null) return;
      if (primaryData && primaryData !== currentSrc) {
        stage.value = 'primary-ipc';
        imgSrc.value = primaryData;
        imgError.value = false;
        return;
      }
    }

    // 2. Fall back to secondary asset (card -> thumb, or thumb -> card).
    if ((stage.value === 'primary' || stage.value === 'primary-ipc') && secondaryRel) {
      const secUrl = mediaPack ? mediaPack.resolveAsset(secondaryRel) : '';
      if (secUrl && secUrl !== currentSrc) {
        stage.value = 'secondary';
        imgSrc.value = secUrl;
        imgLoading.value = false;
        imgError.value = false;
        return;
      }
      if (!secUrl && mediaPack?.isAssetPending?.(secondaryRel)) {
        stage.value = 'secondary';
        imgSrc.value = '';
        imgLoading.value = true;
        imgError.value = false;
        return;
      }
      const secData = await tryIpcFallback(secondaryRel, seq);
      if (secData === null) return;
      if (secData && secData !== currentSrc) {
        stage.value = 'secondary-ipc';
        imgSrc.value = secData;
        imgError.value = false;
        return;
      }
    }

    // 3. If secondary protocol URL failed, try native Tauri IPC data URL for secondary.
    if (stage.value === 'secondary' && secondaryRel) {
      const secData = await tryIpcFallback(secondaryRel, seq);
      if (secData === null) return;
      if (secData && secData !== currentSrc) {
        stage.value = 'secondary-ipc';
        imgSrc.value = secData;
        imgError.value = false;
        return;
      }
    }

    if (seq !== loadSeq) return;
    stage.value = 'failed';
    imgLoading.value = false;
    imgError.value = true;
  }

  async function retry() {
    if (mediaPack && (!mediaPack.available || !mediaPack.status?.ready)) {
      await mediaPack.refresh?.();
    }
    resolveCurrent();
  }

  watch(
    () => [
      locRef.value?.id,
      locRef.value?.image,
      locRef.value?.thumb,
      mediaPack?.available,
      mediaPack?.status?.ready,
      mediaPack?.status?.state,
      mediaPack?.status?.source,
      mediaPack?.versionTick,
    ],
    () => {
      resolveCurrent();
    },
    { immediate: true },
  );

  return {
    imgSrc,
    imgError,
    imgLoading,
    missingPack,
    stage,
    onImgError,
    retry,
  };
}
