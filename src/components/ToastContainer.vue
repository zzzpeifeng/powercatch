<template>
  <div class="fixed top-14 right-4 z-50 flex flex-col gap-2 max-w-sm">
    <TransitionGroup name="toast">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="toast-item"
        :class="'toast-' + toast.type"
        @click="remove(toast.id)"
      >
        <span>{{ toast.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>

<script setup lang="ts">
import { useToast } from '../composables/useToast'

const { toasts, remove } = useToast()
</script>

<style scoped>
.toast-item {
  padding: 10px 12px;
  border-radius: var(--r-lg);
  font-size: 13px;
  line-height: 18px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-2);
  cursor: pointer;
}
.toast-success { border-color: var(--ok); color: var(--ok); background: var(--ok-bg); }
.toast-error { border-color: var(--err); color: var(--err); background: var(--err-bg); }
.toast-warning { border-color: var(--warn); color: var(--warn); background: var(--warn-bg); }
.toast-info { border-color: var(--accent); color: var(--accent-text); background: var(--accent-soft); }
</style>
