<script setup>
defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 18 },
  strokeWidth: { type: [Number, String], default: 1.8 },
});
</script>

<template>
  <svg
    class="mobile-svg-icon"
    viewBox="0 0 24 24"
    :width="size"
    :height="size"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <!-- Smooth curved undo arrow -->
    <template v-if="name === 'undo'">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </template>

    <!-- Open book with search lens -->
    <template v-else-if="name === 'book-search'">
      <path d="M3.5 6.5A2.5 2.5 0 0 1 6 4h4.5a2.5 2.5 0 0 1 2.5 2.5V19a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V6.5Z" />
      <path d="M20.5 10.5V6.5A2.5 2.5 0 0 0 18 4h-2.5A2.5 2.5 0 0 0 13 6.5" />
      <circle cx="17.5" cy="16.5" r="3" />
      <path d="m21 20-1.4-1.4" />
    </template>

    <!-- Open book -->
    <template v-else-if="name === 'book-open'">
      <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H10a2.5 2.5 0 0 1 2 1v14a2 2 0 0 0-2-1.2H5.5A2.5 2.5 0 0 0 3 20V6.5Z" />
      <path d="M21 6.5A2.5 2.5 0 0 0 18.5 4H14a2.5 2.5 0 0 0-2 1v14a2 2 0 0 1 2-1.2h4.5A2.5 2.5 0 0 1 21 20V6.5Z" />
    </template>

    <!-- Minimal rounded home -->
    <template v-else-if="name === 'home'">
      <path d="M4 10.5 12 4l8 6.5" />
      <path d="M6.5 9.5V19a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5V9.5" />
      <path d="M10 20.5v-5a2 2 0 0 1 4 0v5" />
    </template>

    <!-- Calibration sun -->
    <template v-else-if="name === 'sun'">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.8v2.2M12 19v2.2M4.8 4.8l1.6 1.6M17.6 17.6l1.6 1.6M2.8 12H5M19 12h2.2M4.8 19.2l1.6-1.6M17.6 6.4l1.6-1.6" />
    </template>

    <!-- Fullscreen 4-corner expand -->
    <template v-else-if="name === 'expand'">
      <path d="M15 4h5v5M20 4l-5.5 5.5" />
      <path d="M9 20H4v-5M4 20l5.5-5.5" />
      <path d="M4 9V4h5" />
      <path d="M20 15v5h-5" />
    </template>

    <!-- Native left back arrow -->
    <template v-else-if="name === 'back'">
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </template>

    <!-- Right forward arrow -->
    <template v-else-if="name === 'arrow-right'">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </template>

    <!-- Map recenter target crosshair -->
    <template v-else-if="name === 'target'">
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </template>

    <!-- Plus -->
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14M5 12h14" />
    </template>

    <!-- Minus -->
    <template v-else-if="name === 'minus'">
      <path d="M5 12h14" />
    </template>

    <!-- Search -->
    <template v-else-if="name === 'search'">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </template>

    <!-- Close X -->
    <template v-else-if="name === 'close'">
      <path d="M6 6l12 12M18 6 6 18" />
    </template>

    <!-- Pause -->
    <template v-else-if="name === 'pause'">
      <rect x="6" y="5" width="4" height="14" rx="1.2" />
      <rect x="14" y="5" width="4" height="14" rx="1.2" />
    </template>

    <!-- Play -->
    <template v-else-if="name === 'play'">
      <path d="M7 5.5 19 12 7 18.5V5.5Z" />
    </template>

    <!-- Clock (Time) -->
    <template v-else-if="name === 'clock'">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </template>

    <!-- Sparkle (Morale) -->
    <template v-else-if="name === 'sparkle'">
      <path d="M12 3.5 14.3 9.7 20.5 12l-6.2 2.3L12 20.5l-2.3-6.2L3.5 12l6.2-2.3L12 3.5Z" />
    </template>

    <!-- Heart (Health) -->
    <template v-else-if="name === 'heart'">
      <path d="M12 19.5s-7-4.4-8.5-8.6C2.3 7.4 4.8 4.5 8 4.5c1.8 0 3.2 1 4 2.3.8-1.3 2.2-2.3 4-2.3 3.2 0 5.7 2.9 4.5 6.4-1.5 4.2-8.5 8.6-8.5 8.6Z" />
    </template>

    <!-- Star (Mission / Star exit) -->
    <template v-else-if="name === 'star'">
      <path d="m12 3.5 2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.5l-5.1 2.7 1-5.7-4.1-4 5.7-.8L12 3.5Z" />
    </template>

    <!-- Crisp 6-spoke starburst for depart star exit -->
    <template v-else-if="name === 'asterisk'">
      <path d="M12 4v16M5.1 8l13.8 8M18.9 8 5.1 16" />
    </template>

    <!-- Map pin -->
    <template v-else-if="name === 'map-pin'">
      <path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11Z" />
      <circle cx="12" cy="10" r="2.2" />
    </template>

    <!-- Location card preview -->
    <template v-else-if="name === 'card'">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="m4.5 16 4.8-4.5 3.4 3.2 2.4-2.2 4.4 3.5" />
      <circle cx="15.5" cy="9.5" r="1.2" fill="currentColor" stroke="none" />
    </template>

    <!-- Chevrons -->
    <template v-else-if="name === 'chevron-up'">
      <path d="m6 15 6-6 6 6" />
    </template>
    <template v-else-if="name === 'chevron-down'">
      <path d="m6 9 6 6 6-6" />
    </template>
    <template v-else-if="name === 'chevron-left'">
      <path d="m15 6-6 6 6 6" />
    </template>
    <template v-else-if="name === 'chevron-right'">
      <path d="m9 6 6 6-6 6" />
    </template>

    <!-- D-Pad directional triangles (filled, crisp) -->
    <template v-else-if="name === 'tri-up'">
      <path d="M12 7 18 16H6l6-9Z" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'tri-down'">
      <path d="M12 17 6 8h12l-6 9Z" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'tri-left'">
      <path d="M7 12 16 6v12l-9-6Z" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'tri-right'">
      <path d="M17 12 8 18V6l9 6Z" fill="currentColor" stroke="none" />
    </template>
  </svg>
</template>

<style scoped>
.mobile-svg-icon {
  display: block;
  flex: 0 0 auto;
}
</style>
