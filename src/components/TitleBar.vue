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
        class="btn btn-icon"
        type="button"
        title="设置"
        :class="{ 'is-on': route.path === '/settings' }"
        @click="router.push('/settings')"
      >
        <svg class="ico" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
        </svg>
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
  '/ai-analysis': 'AI 代码分析',
  '/ai-analysis/progress': 'AI 分析进度',
  '/ai-analysis/result': 'AI 分析结果',
  '/settings': '设置',
  '/ssl-errors': 'SSL 错误',
  '/diff': 'Diff 视图',
}
</script>
