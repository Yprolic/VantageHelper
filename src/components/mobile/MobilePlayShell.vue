<script setup>
import { useGameStore } from '@/stores/game.js';
import MobilePlayBook from './MobilePlayBook.vue';
import MobileLogTab from './MobileLogTab.vue';
import MobileSessionTab from './MobileSessionTab.vue';
import MobileTabBar from './MobileTabBar.vue';

const store = useGameStore();
</script>

<template>
  <div class="mobile-play-shell">
    <main class="mobile-play-stage">
      <MobilePlayBook v-if="store.activeTab === 'book'" />
      <MobileLogTab v-else-if="store.activeTab === 'log'" />
      <MobileSessionTab v-else />
    </main>
    <MobileTabBar />
  </div>
</template>

<style scoped>
.mobile-play-shell {
  width: 100%;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  overflow: hidden;
}

.mobile-play-stage {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
</style>
