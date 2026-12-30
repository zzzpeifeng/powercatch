<template>
  <div class="toolbar">
    <button
      class="rec"
      :class="{ 'is-on': isRecording }"
      type="button"
      :disabled="loadingStates.startingProxy"
      @click="$emit('toggle-record')"
    >
      <span v-if="loadingStates.startingProxy" class="spinner" style="width:12px;height:12px;border-color:rgba(0,0,0,0.15);border-top-color:currentColor"></span>
      <span v-else class="dot"></span>
      {{ loadingStates.startingProxy ? '启动中...' : (isRecording ? '录制中' : '录制') }}
    </button>

    <span class="stats">
      已捕获 <strong>{{ totalCount }}</strong>
      <template v-if="domainFilters.length > 0"> · 过滤后 <strong>{{ filteredCount }}</strong></template>
      <template v-if="checkedCount > 0"> · 已选 <strong>{{ checkedCount }}/2</strong></template>
    </span>

    <div class="grow"></div>

    <button
      class="btn btn-secondary"
      type="button"
      :title="throttleEnabled ? '节流已开启，点击前往设置' : '节流已关闭，点击前往设置'"
      @click="$emit('open-throttle')"
    >
      节流 · {{ throttleEnabled ? '开' : '关' }}
    </button>
    <button
      class="btn btn-ghost btn-danger"
      type="button"
      :disabled="totalCount === 0"
      @click="$emit('clear')"
    >
      清空
    </button>
  </div>
</template>

<script setup lang="ts">
import type { LoadingStates } from '../services/types'

defineProps<{
  isRecording: boolean
  totalCount: number
  filteredCount: number
  checkedCount: number
  loadingStates: LoadingStates
  domainFilters: string[]
  throttleEnabled: boolean
}>()

defineEmits<{
  (e: 'toggle-record'): void
  (e: 'clear'): void
  (e: 'open-throttle'): void
}>()
</script>
