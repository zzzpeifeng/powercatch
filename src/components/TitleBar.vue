<template>
  <header class="titlebar">
    <div class="flex items-center min-w-0">
      <span class="app-name">PowerCatch</span>
      <span v-if="route.path !== '/'" class="route">{{ titleMap[route.path] || '' }}</span>
    </div>

    <div class="tb-actions">
      <button
        v-if="route.path !== '/'"
        class="btn btn-secondary"
        type="button"
        @click="router.push('/')"
      >
        返回抓包
      </button>
      <button
        class="btn btn-secondary btn-settings"
        type="button"
        title="设置"
        :class="{ 'is-on': route.path === '/settings' }"
        @click="router.push('/settings')"
      >
        <svg class="ico ico-14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 15.2A3.2 3.2 0 1 0 12 8.8a3.2 3.2 0 0 0 0 6.4z" />
          <path d="M19.4 13.1a7.6 7.6 0 0 0 .05-2.2l2.05-1.45-1.95-3.38-2.42.78a7.4 7.4 0 0 0-1.9-1.1L14.8 3h-5.6l-.43 2.75a7.4 7.4 0 0 0-1.9 1.1l-2.42-.78-1.95 3.38 2.05 1.45a7.6 7.6 0 0 0 .05 2.2L2.55 14.55l1.95 3.38 2.42-.78a7.4 7.4 0 0 0 1.9 1.1L9.2 21h5.6l.43-2.75a7.4 7.4 0 0 0 1.9-1.1l2.42.78 1.95-3.38-2.05-1.45z" />
        </svg>
        设置
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { useRouter, useRoute } from 'vue-router'

const router = useRouter()
const route = useRoute()

const titleMap: Record<string, string> = {
  '/': 'PowerCatch',
  '/settings': '设置',
  '/ssl-errors': 'SSL 错误',
  '/diff': 'Diff 视图',
}
</script>
