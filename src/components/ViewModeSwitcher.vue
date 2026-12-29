<template>
  <div class="viewseg shrink-0">
    <button
      v-for="m in modes"
      :key="m.value"
      type="button"
      :class="{ 'is-on': viewMode === m.value }"
      :title="m.label"
      @click="store.setViewMode(m.value)"
    >{{ m.label }}</button>
  </div>
</template>

<script setup lang="ts">
import { useRequestStore } from '../stores/request-store'
import { storeToRefs } from 'pinia'
import type { ViewMode } from '../services/types'

const store = useRequestStore()
const { viewMode } = storeToRefs(store)

const modes: { value: ViewMode; label: string }[] = [
  { value: 'list', label: '列表' },
  { value: 'group', label: '分组' },
  { value: 'tree', label: '树状' },
]
</script>
