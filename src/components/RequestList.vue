<template>
  <div class="flex flex-col h-full min-h-0">
    <div class="list-tools">
      <ViewModeSwitcher />
      <input
        :value="searchQuery"
        @input="store.setSearchQuery(($event.target as HTMLInputElement).value)"
        class="input flex-1"
        :placeholder="viewMode === 'list' ? '搜索路径、状态码...' : '搜索域名、路径、状态码、方法...'"
      />
      <button
        class="btn"
        :class="isFilterPanelOpen || hasActiveFilters ? 'btn-primary' : 'btn-secondary'"
        @click="store.toggleFilterPanel()"
      >
        过滤{{ activeFilterCount > 0 ? ` · ${activeFilterCount}` : '' }}
      </button>
      <div v-if="viewMode === 'group' || viewMode === 'tree'" class="tree-tools">
        <select
          :value="domainSortMode"
          @change="store.setDomainSortMode(($event.target as HTMLSelectElement).value as DomainSortMode)"
          class="select"
        >
          <option value="latest">最新活动</option>
          <option value="count">请求量</option>
          <option value="alphabetical">字母序</option>
          <option value="firstSeen">首次出现</option>
        </select>
        <template v-if="viewMode === 'tree'">
          <button
            class="btn btn-secondary"
            title="展开全部（含中间节点）"
            @click="store.expandAllPaths()"
          >展开</button>
          <button
            class="btn btn-secondary"
            title="折叠全部"
            @click="store.collapseAllPaths()"
          >折叠</button>
        </template>
      </div>
    </div>

    <!-- 过滤面板（展开态） -->
    <FilterPanel v-if="isFilterPanelOpen" />

    <!-- 激活条件标签行（折叠态 + 有过滤条件） -->
    <ActiveFilterTags v-if="!isFilterPanelOpen && hasActiveFilters" />

    <!-- 虚拟滚动列表（始终渲染，避免异步创建时高度计算失败） -->
    <RecycleScroller
      ref="scrollerRef"
      class="flex-1 request-list-scroller"
      :items="displayRows"
      :item-size="viewMode === 'tree' ? 26 : 36"
      :style="{ '--row-h': viewMode === 'tree' ? '26px' : '36px' }"
      key-field="key"
      v-slot="{ item }"
      @scroll="onScroll"
    >
      <!-- 域名根行（group + tree 共用） -->
      <div
        v-if="item.type === 'domain' || item.nodeKind === 'domain'"
        class="scroller-item tree-row-ui domain-row cursor-pointer"
        style="padding-left: 8px; height: 26px; min-height: 26px;"
        @click="item.nodeKind === 'domain' ? store.togglePathExpand(item.pathKey!) : store.toggleDomainExpand(item.host!)"
      >
        <svg class="tree-chevron" :class="{ 'is-collapsed': !item.expanded }" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.2L6 7.8l3.5-3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span class="truncate flex-1" style="font-weight:600;color:var(--text)">{{ item.displayHost }}</span>
        <span v-if="item.hasChecked" class="tree-checked" title="含已选请求"></span>
        <span v-if="item.hasError" class="tree-err" title="含错误请求"></span>
        <span v-if="item.pendingCount && item.pendingCount > 0" class="tree-count">{{ item.pendingCount }}</span>
        <span class="tree-count">{{ item.count }}{{ item.totalCount ? `/${item.totalCount}` : '' }}</span>
      </div>

      <div
        v-else-if="item.nodeKind === 'intermediate'"
        class="scroller-item tree-row-ui row-intermediate cursor-pointer group"
        :style="{ paddingLeft: (item.depth * 12 + 8) + 'px', height: '26px', minHeight: '26px' }"
        @click="store.togglePathExpand(item.pathKey!)"
      >
        <svg class="tree-chevron" :class="{ 'is-collapsed': !item.expanded }" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.2L6 7.8l3.5-3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span class="truncate flex-1" style="font-family:var(--font-mono);color:var(--text-2)">{{ item.segmentLabel }}</span>
        <span v-if="item.hasCheckedDescendant" class="tree-checked"></span>
        <span v-if="item.hasErrorDescendant" class="tree-err"></span>
        <span v-if="item.pendingCount && item.pendingCount > 0" class="tree-count">{{ item.pendingCount }}</span>
        <span class="tree-count opacity-0 group-hover:opacity-100">{{ item.descendantCount }}</span>
      </div>

      <div
        v-else-if="item.nodeKind === 'leaf'"
        class="scroller-item tree-row-ui row-leaf overflow-hidden"
        :style="{ paddingLeft: (item.depth * 12 + 8) + 'px', height: '26px', minHeight: '26px' }"
        :class="{
          selected: selectedRequest?.id === item.request!.id,
          'is-sel': selectedRequest?.id === item.request!.id,
        }"
        @click="$emit('select', item.request!)"
        @contextmenu.prevent="handleContextMenu($event, item.request!)"
      >
        <input
          type="checkbox"
          :checked="item.request!.checked"
          class="flex-shrink-0 cursor-pointer"
          @click.stop="$emit('toggle-check', item.request!)"
        />
        <span class="shrink-0" :class="methodClass(item.request!.method)">{{ item.request!.method }}</span>
        <span
          class="truncate flex-1 min-w-0"
          style="font-family:var(--font-mono);color:var(--text)"
          :title="item.request!.path"
        ><span :class="{ 'font-bold': isSegmentHighlighted(item) }">{{ item.segmentLabel }}</span></span>
        <span
          v-if="item.request!.isGraphQL && item.request!.graphQLOperationName"
          class="badge shrink-0"
          :class="graphQLOperationClass(item.request!.graphQLOperationType)"
        >
          {{ item.request!.graphQLOperationName }}
        </span>
        <span
          v-if="item.request!.isWebSocket"
          class="method-ws shrink-0"
          title="WebSocket 连接"
        >WS</span>
        <span
          v-if="item.request!.isAiReplay"
          class="badge badge-ai shrink-0"
          title="AI 重放"
        >
          <AiSparkIcon :size="12" />
          AI 重放
        </span>
        <span class="shrink-0" :class="item.request!.statusCode ? statusClass(item.request!.statusCode) : ''" style="color: inherit">{{ item.request!.statusCode ?? '-' }}</span>
        <span v-if="item.request!.statusCode !== null" class="dur shrink-0">{{ item.request!.duration }}ms</span>
      </div>

      <div
        v-else
        class="scroller-item req-row-ui row-request"
        :style="{ paddingLeft: `${item.depth * 12 + 8}px` }"
        :class="{
          selected: selectedRequest?.id === item.request!.id,
        }"
        @click="$emit('select', item.request!)"
        @contextmenu.prevent="handleContextMenu($event, item.request!)"
      >
        <input
          type="checkbox"
          :checked="item.request!.checked"
          class="flex-shrink-0 cursor-pointer"
          @click.stop="$emit('toggle-check', item.request!)"
        />
        <span class="shrink-0" :class="methodClass(item.request!.method)">{{ item.request!.method }}</span>
        <div class="pathline">
          <div class="path">{{ item.request!.path }}</div>
          <div class="host">{{ formatHostWithProtocol(item.request!.host, item.request!.url) }}</div>
        </div>
        <span
          v-if="item.request!.isGraphQL && item.request!.graphQLOperationName"
          class="badge shrink-0"
        >{{ item.request!.graphQLOperationName }}</span>
        <span v-if="item.request!.isWebSocket" class="method-ws shrink-0">WS</span>
        <span v-if="item.request!.isAiReplay" class="badge badge-ai shrink-0" title="AI 重放">
          <AiSparkIcon :size="12" />
          AI 重放
        </span>
        <span class="shrink-0" :class="item.request!.statusCode ? statusClass(item.request!.statusCode) : ''">{{ item.request!.statusCode ?? '-' }}</span>
        <span v-if="item.request!.statusCode !== null" class="dur shrink-0">{{ item.request!.duration }}ms</span>
        <span class="req-time shrink-0">{{ formatTime(item.request!.capturedAt) }}</span>
      </div>
    </RecycleScroller>

    <!-- 空状态（displayRows 为空时显示） -->
    <div
      v-if="displayRows.length === 0"
      class="flex-1 flex items-center justify-center h-full"
      style="color:var(--text-3);font-size:13px"
    >
      <div class="text-center">
        <div v-if="searchQuery.trim() && filteredRequests.length > 0 && displayRows.length === 0">
          未找到匹配的请求
        </div>
        <div v-else-if="!isRecording">
          点击录制按钮开始抓包
        </div>
        <div v-else>
          等待请求中...
        </div>
      </div>
    </div>
    <RequestContextMenu
      :visible="contextMenu.visible"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :request="contextMenu.request"
      @close="contextMenu.visible = false"
      @toast="handleToast"
      @replay="handleReplay"
      @edit-and-replay="handleEditAndReplay"
    />
    <ReplayDialog
      :visible="replayDialog.visible"
      :request="replayDialog.request"
      @close="replayDialog.visible = false"
      @toast="handleToast"
    />
  </div>
</template>

<script setup lang="ts">
import { RecycleScroller } from 'vue-virtual-scroller'
import { ref, computed, watch, nextTick } from 'vue'
import { useRequestStore } from '../stores/request-store'
import { storeToRefs } from 'pinia'
import type { CaptureRequest, DomainSortMode, FlatTreeNode } from '../services/types'
import { formatHostWithProtocol } from '../utils/url-formatter'
import FilterPanel from './FilterPanel.vue'
import ActiveFilterTags from './ActiveFilterTags.vue'
import RequestContextMenu from './RequestContextMenu.vue'
import ReplayDialog from './ReplayDialog.vue'
import ViewModeSwitcher from './ViewModeSwitcher.vue'
import AiSparkIcon from './AiSparkIcon.vue'
import { useToast } from '../composables/useToast'
import { ipc } from '../services/ipc'

const store = useRequestStore()
const {
  searchQuery, displayRows, viewMode, filteredRequests, domainSortMode,
  isFilterPanelOpen, hasActiveFilters, activeFilterCount,
} = storeToRefs(store)

const scrollerRef = ref<InstanceType<typeof RecycleScroller> | null>(null)
const userScrolled = ref(false)
const contextMenu = ref({ visible: false, x: 0, y: 0, request: null as CaptureRequest | null })
const replayDialog = ref({ visible: false, request: null as CaptureRequest | null })
const toast = useToast()

// 注意：行高曾用 sizeField + sizedRows 可变方案，但 vue-virtual-scroller 在 itemSize=null 时
// 依赖 sizes 缓存的响应式计算，真实 Electron 渲染首帧可能高度计算失败导致列表空白；
// 已回退为「非空固定 :item-size」（见下方模板 RecycleScroller）：tree 模式 30、其余 40，
// 由 scoped 样式用 --row-h 变量统一驱动可见高度，二者取值同步、绝不取 null。

function onScroll(): void {
  if (scrollerRef.value) {
    const el = (scrollerRef.value as any).$el as HTMLElement
    userScrolled.value = el.scrollTop > 10
  }
}

function handleContextMenu(event: MouseEvent, request: CaptureRequest): void {
  contextMenu.value = {
    visible: true,
    x: event.clientX,
    y: event.clientY,
    request,
  }
}

function handleToast(message: string, type: string): void {
  if (type === 'success') {
    toast.success(message)
  } else if (type === 'error') {
    toast.error(message)
  } else {
    toast.info(message)
  }
}

async function handleReplay(request: CaptureRequest): Promise<void> {
  try {
    const result = await ipc.request.replay({
      method: request.method,
      url: request.url,
      requestHeaders: request.requestHeaders,
      requestBody: request.requestBody,
    })

    if (result.success) {
      toast.success(`重发成功: ${result.statusCode} (${result.duration}ms)`)
    } else {
      toast.error(`重发失败: ${result.error}`)
    }
  } catch (error: any) {
    toast.error(`重发失败: ${error.message}`)
  }
}

function handleEditAndReplay(request: CaptureRequest): void {
  replayDialog.value = {
    visible: true,
    request,
  }
}

watch(
  () => store.displayRows,
  () => {
    if (store.isRecording && !userScrolled.value && !store.searchQuery) {
      nextTick(() => {
        scrollerRef.value?.scrollToItem(0)
      })
    }
  }
)

const props = defineProps<{
  selectedRequest: CaptureRequest | null
  isRecording: boolean
}>()

defineEmits<{
  (e: 'select', request: CaptureRequest): void
  (e: 'toggle-check', request: CaptureRequest): void
}>()

function methodClass(method: string): string {
  const classes: Record<string, string> = {
    GET: 'method-get',
    POST: 'method-post',
    PUT: 'method-put',
    DELETE: 'method-delete',
    PATCH: 'method-patch',
  }
  if (method === 'WS' || method === 'WEBSOCKET') return 'method-ws'
  return classes[method] || 'badge'
}

/** 搜索命中段高亮判定：查询词命中末段标签 */
function isSegmentHighlighted(item: FlatTreeNode): boolean {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q || !item.segmentLabel) return false
  return item.segmentLabel.toLowerCase().includes(q)
}

function graphQLOperationClass(type?: string): string {
  const classes: Record<string, string> = {
    query: 'badge-accent',
    mutation: 'badge-warn',
    subscription: 'badge-info',
  }
  return classes[type || ''] || ''
}

function statusClass(code: number | null): string {
  if (!code) return ''
  if (code >= 200 && code < 300) return 'st-2'
  if (code >= 300 && code < 400) return 'st-3'
  if (code >= 400 && code < 500) return 'st-4'
  if (code >= 500) return 'st-5'
  return ''
}

/**
 * 格式化请求时间戳
 * - 当天：HH:mm:ss
 * - 往年：MM-DD HH:mm
 */
function formatTime(iso: string | null | undefined): string {
  if (!iso) return '--:--:--'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '--:--:--'

  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')

  const hh = pad(d.getHours())
  const mm = pad(d.getMinutes())
  const ss = pad(d.getSeconds())

  // 是否是今天
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()

  if (isToday) {
    return `${hh}:${mm}:${ss}`
  }
  // 往年：月日 + 时分
  const MM = pad(d.getMonth() + 1)
  const DD = pad(d.getDate())
  return `${MM}-${DD} ${hh}:${mm}`
}
</script>

<style scoped>
/* 连接线已移除：树状模式改用纯缩进区分子级（各 tree 行 paddingLeft = depth*12+20），避免拐角形似【「】 */


/* ── 行高（覆盖全局 .scroller-item 的 48px）──
   滚动定位由 :item-size 驱动、可见行高由 --row-h 变量驱动，二者取值同步。
   item-size 始终是【非空固定数字】（tree=30 / 其它=40），绝不取 null，
   因此不走 sizeField 缓存路径（后者在 itemSize=null 时真机首帧可能白屏，历史教训）。
   仅调整高度，不改变任何文本、箭头、徽章、菜单等行为。 */
.scroller-item {
  height: var(--row-h, 36px);
  min-height: var(--row-h, 36px);
}
.tree-row-ui.scroller-item {
  border-bottom: 0;
}
</style>
