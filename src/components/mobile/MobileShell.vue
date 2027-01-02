<script setup>
import { useGameStore } from '@/stores/game.js';
import { useMediaPackStore } from '@/stores/mediaPack.js';
import { useMobileShell } from '@/composables/useMobileShell.js';
import MobileHome from './MobileHome.vue';
import MobileOnboarding from './MobileOnboarding.vue';
import MobileBrowseMap from './MobileBrowseMap.vue';
import MobilePlayShell from './MobilePlayShell.vue';
import LocationCardViewer from '../LocationCardViewer.vue';

const store = useGameStore();
const mediaPack = useMediaPackStore();
const mobile = useMobileShell(store, mediaPack);
</script>

<template>
  <div class="mobile-shell" :data-mobile-view="mobile.mobileView.value">
    <MobileHome v-if="mobile.mobileView.value === 'home'" />
    <MobileOnboarding v-else-if="mobile.mobileView.value === 'onboarding'" />
    <MobileBrowseMap v-else-if="mobile.mobileView.value === 'browse-map'" />
    <MobilePlayShell v-else />

    <!-- Fullscreen Location Card Lightbox (only rendered when expanded on mobile) -->
    <LocationCardViewer fullscreen-only />
  </div>
</template>

<style scoped>
.mobile-shell {
  position: relative;
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg);
}
</style>
