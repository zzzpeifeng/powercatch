<template>
  <div class="json-viewer">
    <div class="flex items-center gap-2 mb-2 flex-wrap">
      <div class="relative flex-1 min-w-[160px] max-w-[280px]">
        <input
          v-model="searchQuery"
          type="text"
          placeholder="搜索 key 或 value..."
          class="input w-full"
          style="padding-left: 26px"
        />
        <svg class="ico ico-14 absolute left-1.5 top-1/2 -translate-y-1/2" viewBox="0 0 24 24" style="color:var(--text-3)">
          <circle cx="11" cy="11" r="7"/><path d="M20 20l-3-3"/>
        </svg>
        <span v-if="searchQuery && matchCount > 0" class="absolute right-1.5 top-1/2 -translate-y-1/2" style="font-size:12px;color:var(--text-3)">
          {{ matchCount }} 条
        </span>
      </div>
      <button class="btn btn-secondary" type="button" @click="expandAll">展开全部</button>
      <button class="btn btn-secondary" type="button" @click="collapseAll">折叠全部</button>
      <button
        class="btn btn-ghost"
        type="button"
        :class="{ 'is-copied': copied }"
        title="复制 JSON"
        @click="copyJson"
      >
        <svg class="ico ico-14" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/></svg>
        {{ copied ? '已复制' : '复制' }}
      </button>
      <span v-if="isLarge" style="font-size:12px;color:var(--text-3)">数据量较大，已自动折叠</span>
    </div>

    <div class="json-tree-container overflow-auto" style="max-height: 50vh; background: transparent">
      <JsonPretty
        :key="forceRenderKey"
        :data="data"
        :deep="computedDeep"
        :show-line="false"
        :show-double-quotes="true"
        :highlight-selected-node="false"
        class="p-0"
        @node-click="onNodeClick"
      />
    </div>

    <div v-if="copiedPath" class="mt-1" style="font-size:12px;color:var(--ok)">
      已复制路径: {{ copiedPath }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import JsonPretty from 'vue-json-pretty'
import 'vue-json-pretty/lib/styles.css'

const props = defineProps<{
  data: any
  raw?: string
}>()

const searchQuery = ref('')
const copied = ref(false)
const copiedPath = ref('')

const isLarge = computed(() => {
  const raw = props.raw || JSON.stringify(props.data || '')
  return raw.length > 100 * 1024
})

const computedDeep = ref(isLarge.value ? 2 : 3)

const matchCount = computed(() => {
  if (!searchQuery.value) return 0
  const q = searchQuery.value.toLowerCase()
  return countMatches(props.data, q)
})

function countMatches(obj: any, query: string): number {
  if (obj === null || obj === undefined) return 0
  if (typeof obj !== 'object') {
    return String(obj).toLowerCase().includes(query) ? 1 : 0
  }
  let count = 0
  if (Array.isArray(obj)) {
    for (const item of obj) {
      count += countMatches(item, query)
    }
  } else {
    for (const [key, value] of Object.entries(obj)) {
      if (key.toLowerCase().includes(query)) count++
      count += countMatches(value, query)
    }
  }
  return count
}

function expandAll() {
  computedDeep.value = 999
  forceRenderKey.value++
}

function collapseAll() {
  computedDeep.value = isLarge.value ? 2 : 3
  forceRenderKey.value++
}

const forceRenderKey = ref(0)

function copyJson() {
  const text = props.raw || JSON.stringify(props.data, null, 2)
  navigator.clipboard.writeText(text).then(() => {
    copied.value = true
    setTimeout(() => { copied.value = false }, 1500)
  })
}

function onNodeClick(node: any) {
  const path = buildJsonPath(node)
  if (path) {
    navigator.clipboard.writeText(path).then(() => {
      copiedPath.value = path
      setTimeout(() => { copiedPath.value = '' }, 2000)
    })
  }
}

function buildJsonPath(node: any): string | null {
  if (!node) return null
  if (node.path !== undefined) {
    return '$' + node.path
  }
  return null
}
</script>

<style scoped>
.json-tree-container {
  font-family: var(--font-mono);
  background: transparent;
}
.json-viewer .btn-ghost.is-copied {
  color: var(--ok);
}

:deep(.vjs-tree) {
  font-size: 12px;
  font-family: var(--font-mono);
  background: transparent;
}

:deep(.vjs-key) {
  color: var(--json-key);
  font-weight: 500;
}

:deep(.vjs-value-string) {
  color: var(--json-str);
}

:deep(.vjs-value-number),
:deep(.vjs-value-boolean) {
  color: var(--json-num);
}

:deep(.vjs-value-null) {
  color: var(--text-3);
}

:deep(.vjs-tree-node:hover) {
  background: var(--hover);
}
</style>
