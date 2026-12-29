<template>
  <div
    class="flex items-center gap-2 px-3 py-2 text-xs"
    style="background: var(--warn-bg); color: var(--warn); border-bottom: 1px solid var(--line);"
  >
    <div class="flex-1 min-w-0">
      <div class="font-medium">
        本机代理已开启 ({{ portText }})
      </div>
      <div v-if="activeServices.length" class="opacity-80 truncate" style="font-size:12px">
        活跃网卡：{{ activeServices.join('、') }}
      </div>
    </div>

    <div class="flex items-center gap-1 shrink-0">
      <button
        class="btn btn-secondary"
        title="关闭本机系统代理"
        @click="$emit('disable')"
      >
        关闭代理
      </button>
      <button
        v-if="!hidden"
        class="btn btn-icon"
        title="隐藏此提示"
        @click="$emit('hide')"
      >
        <svg class="ico ico-14" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  activeServices: string[]
  port: number
  hidden: boolean
}>()

defineEmits<{
  (e: 'hide'): void
  (e: 'disable'): void
}>()

const portText = computed(() => `127.0.0.1:${props.port}`)
</script>
