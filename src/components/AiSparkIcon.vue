<template>
  <svg
    class="ai-spark"
    :class="sizeClass"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="gid" x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#C084FC" />
        <stop offset="46%" stop-color="#60A5FA" />
        <stop offset="100%" stop-color="#22D3EE" />
      </linearGradient>
    </defs>
    <path
      :fill="`url(#${gid})`"
      d="M11.2 2.4c.32 4.18 2.42 6.28 6.6 6.6-4.18.32-6.28 2.42-6.6 6.6-.32-4.18-2.42-6.28-6.6-6.6 4.18-.32 6.28-2.42 6.6-6.6z"
    />
    <path
      :fill="`url(#${gid})`"
      d="M18.55 13.15c.18 2.18 1.27 3.27 3.45 3.45-2.18.18-3.27 1.27-3.45 3.45-.18-2.18-1.27-3.27-3.45-3.45 2.18-.18 3.27-1.27 3.45-3.45z"
    />
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'

const props = withDefaults(defineProps<{
  size?: 12 | 14 | 16 | 18
}>(), {
  size: 16,
})

const gid = `ai-spark-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
const sizeClass = computed(() => `ai-spark-${props.size}`)
</script>

<style scoped>
.ai-spark {
  display: inline-block;
  flex: 0 0 auto;
  overflow: visible;
}
.ai-spark-12 { width: 12px; height: 12px; }
.ai-spark-14 { width: 14px; height: 14px; }
.ai-spark-16 { width: 16px; height: 16px; }
.ai-spark-18 { width: 18px; height: 18px; }
</style>
