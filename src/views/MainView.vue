<template>
  <div class="app-b flex-1 overflow-hidden">
    <ToolRail
      :checked-count="requestStore.checkedCount"
      :total-count="requestStore.totalCount"
      :can-compare="requestStore.canCompare"
      :breakpoint-count="breakpointStore.rules.length"
      :show-breakpoint-rules="showBreakpointRules"
      :map-local-count="mapLocalStore.rules.length"
      :show-map-local-rules="showMapLocalRules"
      :map-remote-count="mapRemoteStore.rules.length"
      :show-map-remote-rules="showMapRemoteRules"
      :auto-responder-count="autoResponderStore.rules.length"
      :show-auto-responder-rules="showAutoResponderRules"
      :rewrite-rules-count="rewriteRulesStore.rules.length"
      :show-rewrite-rules="showRewriteRules"
      :dns-override-count="dnsOverrideStore.rules.length"
      :show-dns-override-rules="showDnsOverrideRules"
      :cookie-count="cookieStore.cookieCount"
      :filter-panel-open="requestStore.isFilterPanelOpen"
      @focus-filter="handleFocusFilter"
      @toggle-breakpoint="showBreakpointRules = !showBreakpointRules"
      @toggle-map-local="showMapLocalRules = !showMapLocalRules"
      @toggle-map-remote="showMapRemoteRules = !showMapRemoteRules"
      @toggle-auto-responder="showAutoResponderRules = !showAutoResponderRules"
      @toggle-rewrite-rules="showRewriteRules = !showRewriteRules"
      @toggle-dns-override="showDnsOverrideRules = !showDnsOverrideRules"
      @toggle-cookie-manager="showCookieManager = !showCookieManager"
      @open-diff="openDiff"
      @toggle-session-manager="showSessionManager = !showSessionManager"
      @import-har="handleImportHar"
      @export-har="handleExportHar"
      @compare="handleCompare"
      @open-template-manager="showTemplateManager = true"
      @toggle-compare-workspace="toggleCompareWorkspace"
    />

    <div class="b-main">
      <SystemProxyBanner
        v-if="systemProxyStore.isActive"
        :active-services="systemProxyStore.activeServices"
        :port="systemProxyStore.port"
        :hidden="bannerHidden"
        @hide="bannerHidden = true"
        @disable="handleDisableProxy"
      />

      <DomainFilter
        ref="domainFilterRef"
        v-model="requestStore.domainFilters"
        @update:model-value="handleDomainFilterChange"
      />

      <RecordControl
        :is-recording="requestStore.isRecording"
        :total-count="requestStore.totalCount"
        :filtered-count="requestStore.filteredCount"
        :checked-count="requestStore.checkedCount"
        :can-compare="requestStore.canCompare"
        :compare-result="requestStore.compareResult"
        :loading-states="requestStore.loadingStates"
        :domain-filters="requestStore.domainFilters"
        :throttle-enabled="settingsStore.throttleEnabled"
        @toggle-record="handleToggleRecord"
        @compare="handleCompare"
        @export-result="showExportMenu = true"
        @clear="handleClear"
        @open-throttle="router.push('/settings')"
      />

      <BreakpointRules v-if="showBreakpointRules" @close="showBreakpointRules = false" />
      <MapLocalRules v-if="showMapLocalRules" @close="showMapLocalRules = false" />
      <MapRemoteRules v-if="showMapRemoteRules" @close="showMapRemoteRules = false" />
      <AutoResponderRules v-if="showAutoResponderRules" @close="showAutoResponderRules = false" />
      <RewriteRules v-if="showRewriteRules" @close="showRewriteRules = false" />
      <DnsOverrideRules v-if="showDnsOverrideRules" @close="showDnsOverrideRules = false" />
      <CookieManager v-if="showCookieManager" @close="showCookieManager = false" />
      <SessionManager v-if="showSessionManager" @close="showSessionManager = false" />
      <TemplateManager v-if="showTemplateManager" :visible="true" @close="showTemplateManager = false" />

      <div ref="containerRef" class="workspace">
        <div
          ref="topAreaRef"
          class="flex overflow-hidden min-w-0"
          :style="{ flex: '1 1 auto' }"
        >
          <RequestList
            class="pane-list pane-list-compact"
            :selected-request="requestStore.selectedRequest"
            :is-recording="requestStore.isRecording"
            :style="{ width: `${listWidthPx}px`, flex: '0 0 auto', minWidth: '300px' }"
            @select="handleSelectRequest"
            @toggle-check="requestStore.toggleCheck"
          />

          <div
            class="gutter-v"
            title="拖动调整列表宽度，双击恢复默认"
            @mousedown="onListSplitterMouseDown"
            @dblclick="resetListSplit"
          ></div>

          <RequestDetail :request="requestStore.selectedRequest" />
        </div>

        <template v-if="compareWorkspaceOpen">
          <div
            class="gutter-v"
            title="拖动调整对比工作区宽度，双击恢复默认"
            @mousedown="onCompareSplitterMouseDown"
            @dblclick="resetCompareSplit"
          ></div>
          <div
            class="compare-col"
            :style="{ width: `${compareWidthPx}px`, flex: '0 0 auto' }"
          >
            <CompareResult
              ref="compareResultRef"
              :compare-result="requestStore.compareResult"
              :streaming-text="requestStore.streamingText"
              :loading-states="requestStore.loadingStates"
              :request-a="requestStore.checkedRequests[0] ?? null"
              :request-b="requestStore.checkedRequests[1] ?? null"
              :diff-result="requestStore.diffResult"
              :default-minimized="false"
              @export-result="showExportMenu = true"
              @close="handleCloseCompare"
              @recompare="handleCompare"
              @minimize-change="onCompareMinimizeChange"
            />
          </div>
        </template>
      </div>

      <ExportButton
        v-if="showExportMenu"
        :disabled="!requestStore.compareResult"
        @export="handleExport"
        class="fixed bottom-20 right-8 z-50"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useRequestStore } from '../stores/request-store'
import { useSettingsStore } from '../stores/settings-store'
import { useToast } from '../composables/useToast'
import { useKeyboardShortcuts, createMainShortcuts } from '../utils/keyboard'
import { useDebounce } from '../composables/useDebounce'
import type { CaptureRequest, ExportFormat } from '../services/types'
import { exportHarFile } from '../services/har-export'
import { importHarFile } from '../services/har-import'

import { ipc } from '../services/ipc'
import { useSystemProxyStore } from '../stores/system-proxy-store'
import { useBreakpointStore } from '../stores/breakpoint-store'
import { useMapLocalStore } from '../stores/map-local-store'
import { useMapRemoteStore } from '../stores/map-remote-store'
import { useAutoResponderStore } from '../stores/auto-responder-store'
import { useCookieStore } from '../stores/cookie-store'
import { useRewriteRulesStore } from '../stores/rewrite-rules-store'
import { useDnsOverrideStore } from '../stores/dns-override-store'
import { useDiffStore } from '../stores/diff-store'
import SystemProxyBanner from '../components/SystemProxyBanner.vue'
import DomainFilter from '../components/DomainFilter.vue'
import RecordControl from '../components/RecordControl.vue'
import RequestList from '../components/RequestList.vue'
import RequestDetail from '../components/RequestDetail.vue'
import CompareResult from '../components/CompareResult.vue'
import ExportButton from '../components/ExportButton.vue'
import BreakpointRules from '../components/BreakpointRules.vue'
import MapLocalRules from '../components/MapLocalRules.vue'
import MapRemoteRules from '../components/MapRemoteRules.vue'
import AutoResponderRules from '../components/AutoResponderRules.vue'
import CookieManager from '../components/CookieManager.vue'
import RewriteRules from '../components/RewriteRules.vue'
import DnsOverrideRules from '../components/DnsOverrideRules.vue'
import SessionManager from '../components/SessionManager.vue'
import TemplateManager from '../components/TemplateManager.vue'
import ToolRail from '../components/ToolRail.vue'

const router = useRouter()
const requestStore = useRequestStore()
const settingsStore = useSettingsStore()
const systemProxyStore = useSystemProxyStore()
const breakpointStore = useBreakpointStore()
const mapLocalStore = useMapLocalStore()
const mapRemoteStore = useMapRemoteStore()
const autoResponderStore = useAutoResponderStore()
const cookieStore = useCookieStore()
const rewriteRulesStore = useRewriteRulesStore()
const dnsOverrideStore = useDnsOverrideStore()
const diffStore = useDiffStore()
const toast = useToast()

const domainFilterRef = ref<InstanceType<typeof DomainFilter> | null>(null)
const showExportMenu = ref<boolean>(false)
const containerRef = ref<HTMLElement | null>(null)
const bannerHidden = ref<boolean>(false)
const showBreakpointRules = ref<boolean>(false)
const showMapLocalRules = ref<boolean>(false)
const showMapRemoteRules = ref<boolean>(false)
const showAutoResponderRules = ref<boolean>(false)
const showCookieManager = ref<boolean>(false)
const showRewriteRules = ref<boolean>(false)
const showDnsOverrideRules = ref<boolean>(false)
const showSessionManager = ref<boolean>(false)
const showTemplateManager = ref<boolean>(false)

/** 当前键盘导航焦点在 displayRows 中的索引（group 模式专用，含域名头） */
const navigationIndex = ref<number>(-1)

// 切换视图模式时重置焦点
watch(() => requestStore.viewMode, () => {
  navigationIndex.value = -1
})

const compareResultRef = ref<{ expand: () => void } | null>(null)
const compareWorkspaceOpen = ref<boolean>(true)

/** 布局 B：列表默认约 440px，对比工作区约 360px */
const listWidthPx = ref<number>(440)
const compareWidthPx = ref<number>(360)
const topAreaRef = ref<HTMLElement | null>(null)

// 从 localStorage 恢复上次的比例
onMounted(() => {
  const savedList = localStorage.getItem('main-view-list-width-px')
  if (savedList) {
    const v = Number(savedList)
    if (!isNaN(v) && v >= 300 && v <= 720) listWidthPx.value = v
  }

  const savedCompare = localStorage.getItem('main-view-compare-width-px')
  if (savedCompare) {
    const v = Number(savedCompare)
    if (!isNaN(v) && v >= 280 && v <= 560) compareWidthPx.value = v
  }

  const savedOpen = localStorage.getItem('main-view-compare-open')
  if (savedOpen === '0') compareWorkspaceOpen.value = false

  // 启动系统代理状态轮询（开启时 banner 才能正确显示）
  systemProxyStore.startPolling()

  // 加载 Map Local、Map Remote、Auto Responder、Rewrite Rules、DNS 覆盖规则和 Cookie
  mapLocalStore.loadRules()
  mapRemoteStore.loadRules()
  autoResponderStore.loadRules()
  rewriteRulesStore.loadRules()
  dnsOverrideStore.loadRules()
  cookieStore.loadCookies()
})

onUnmounted(() => {
  systemProxyStore.stopPolling()
})

function onCompareMinimizeChange(minimized: boolean): void {
  if (minimized) {
    compareWorkspaceOpen.value = false
    localStorage.setItem('main-view-compare-open', '0')
  }
}

function toggleCompareWorkspace(): void {
  compareWorkspaceOpen.value = !compareWorkspaceOpen.value
  localStorage.setItem('main-view-compare-open', compareWorkspaceOpen.value ? '1' : '0')
  if (compareWorkspaceOpen.value) {
    compareResultRef.value?.expand()
  }
}

function handleCloseCompare(): void {
  requestStore.compareResult = null
}

function handleFocusFilter(): void {
  requestStore.toggleFilterPanel()
  if (requestStore.isFilterPanelOpen) {
    domainFilterRef.value?.focusInput()
  }
}

function onListSplitterMouseDown(e: MouseEvent): void {
  e.preventDefault()
  const startX = e.clientX
  const startWidth = listWidthPx.value
  function onMouseMove(ev: MouseEvent): void {
    const next = startWidth + (ev.clientX - startX)
    listWidthPx.value = Math.round(Math.max(300, Math.min(720, next)))
  }
  function onMouseUp(): void {
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    localStorage.setItem('main-view-list-width-px', String(listWidthPx.value))
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

function resetListSplit(): void {
  listWidthPx.value = 440
  localStorage.setItem('main-view-list-width-px', '440')
}

function onCompareSplitterMouseDown(e: MouseEvent): void {
  e.preventDefault()
  const startX = e.clientX
  const startWidth = compareWidthPx.value
  function onMouseMove(ev: MouseEvent): void {
    const next = startWidth - (ev.clientX - startX)
    compareWidthPx.value = Math.round(Math.max(280, Math.min(560, next)))
  }
  function onMouseUp(): void {
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    localStorage.setItem('main-view-compare-width-px', String(compareWidthPx.value))
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

function resetCompareSplit(): void {
  compareWidthPx.value = 360
  localStorage.setItem('main-view-compare-width-px', '360')
}

// 域名过滤防抖保存
const debouncedDomainSave = useDebounce((filters: string[]) => {
  settingsStore.saveDomainFilters(filters)
  ipc.proxy.setDomainFilters(filters).catch(() => {})
}, 300)

function handleDomainFilterChange(filters: string[]): void {
  requestStore.domainFilters = filters
  debouncedDomainSave(filters)
}

async function handleToggleRecord(): Promise<void> {
  const success = await requestStore.toggleRecording()
  if (success) {
    toast.success('录制已开始')
  } else if (requestStore.isRecording) {
    toast.error('录制启动失败，端口可能被占用')
  } else {
    toast.info('录制已停止')
  }
}

async function handleCompare(): Promise<void> {
  if (!requestStore.canCompare) {
    toast.warning('请先勾选两个请求')
    return
  }
  if (!settingsStore.apiKey) {
    toast.error('请先在设置页面配置 API Key')
    return
  }
  try {
    compareWorkspaceOpen.value = true
    localStorage.setItem('main-view-compare-open', '1')
    await requestStore.doCompare()
    toast.success('对比完成')
  } catch (error: any) {
    toast.error(error.message || '对比失败')
  }
}

function handleSelectRequest(request: CaptureRequest): void {
  requestStore.selectRequest(request)
  // 同步 navigationIndex 到该请求在 displayRows 中的位置
  if (requestStore.viewMode === 'group') {
    const idx = requestStore.displayRows.findIndex(r => r.type === 'request' && r.request?.id === request.id)
    if (idx >= 0) navigationIndex.value = idx
  }
}

async function handleExport(format: ExportFormat): Promise<void> {
  showExportMenu.value = false
  const success = await requestStore.doExport(format)
  if (success) {
    toast.success('导出成功')
  } else {
    toast.error('导出失败或已取消')
  }
}

function handleClear(): void {
  requestStore.clearRequests()
  toast.info('已清空所有请求')
}

/** 打开 Diff 视图 */
function openDiff(): void {
  const checked = requestStore.checkedRequests
  if (checked.length !== 2) {
    toast.warning('请先勾选 2 个请求')
    return
  }
  diffStore.setRequests(checked[0], checked[1])
  router.push('/diff')
}

/** 提示条：关闭本机代理 */

/** 导入 HAR 文件 */
async function handleImportHar(): Promise<void> {
  try {
    const requests = await importHarFile()
    if (requests.length === 0) {
      toast.warning('HAR 文件中没有请求数据')
      return
    }
    // 清空现有数据并加载导入的请求
    requestStore.clearRequests()
    for (const req of requests) {
      requestStore.addRequest(req)
    }
    toast.success(`已导入 ${requests.length} 条请求`)
  } catch (error: any) {
    if (error.message !== '已取消') {
      toast.error(error.message || '导入 HAR 文件失败')
    }
  }
}

/** 导出为 HAR 文件 */
function handleExportHar(): void {
  const requests = requestStore.filteredRequests
  if (requests.length === 0) {
    toast.warning('没有可导出的请求数据')
    return
  }
  exportHarFile(requests)
  toast.success(`已导出 ${requests.length} 条请求为 HAR 文件`)
}
async function handleDisableProxy(): Promise<void> {
  try {
    const result = await systemProxyStore.disable()
    if (result.success) {
      toast.success(result.message)
      bannerHidden.value = true
    } else {
      toast.error(result.message)
    }
  } catch (error: any) {
    toast.error('关闭失败：' + error.message)
  }
}

/** 列表键盘导航 — 上移 */
function handleNavigateUp(): void {
  const rows = requestStore.displayRows
  if (rows.length === 0) return

  if (requestStore.viewMode === 'list') {
    // list 模式：在请求行间移动（跳过域名行）
    const reqRows = rows.filter(r => r.type === 'request')
    if (reqRows.length === 0) return
    const curReqIdx = requestStore.selectedRequest
      ? reqRows.findIndex(r => r.request!.id === requestStore.selectedRequest!.id)
      : -1
    const newReqIdx = curReqIdx <= 0 ? reqRows.length - 1 : curReqIdx - 1
    requestStore.selectRequest(reqRows[newReqIdx].request!)
    return
  }

  // group 模式：在所有可见行间移动（含域名头）
  const newIndex = navigationIndex.value <= 0 ? rows.length - 1 : navigationIndex.value - 1
  navigationIndex.value = newIndex
  const row = rows[newIndex]
  if (row.type === 'request' && row.request) {
    requestStore.selectRequest(row.request)
  }
}

/** 列表键盘导航 — 下移 */
function handleNavigateDown(): void {
  const rows = requestStore.displayRows
  if (rows.length === 0) return

  if (requestStore.viewMode === 'list') {
    const reqRows = rows.filter(r => r.type === 'request')
    if (reqRows.length === 0) return
    const curReqIdx = requestStore.selectedRequest
      ? reqRows.findIndex(r => r.request!.id === requestStore.selectedRequest!.id)
      : -1
    const newReqIdx = curReqIdx < 0 || curReqIdx >= reqRows.length - 1 ? 0 : curReqIdx + 1
    requestStore.selectRequest(reqRows[newReqIdx].request!)
    return
  }

  const newIndex = navigationIndex.value < 0 || navigationIndex.value >= rows.length - 1
    ? 0
    : navigationIndex.value + 1
  navigationIndex.value = newIndex
  const row = rows[newIndex]
  if (row.type === 'request' && row.request) {
    requestStore.selectRequest(row.request)
  }
}

/** 空格键：请求行 toggleCheck / 域名行 toggle 展开折叠 */
function handleToggleSelect(): void {
  const activeEl = document.activeElement
  if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || (activeEl as HTMLElement).isContentEditable)) {
    return
  }

  // group 模式下检查焦点是否在域名行
  if (requestStore.viewMode === 'group' && navigationIndex.value >= 0) {
    const row = requestStore.displayRows[navigationIndex.value]
    if (row?.type === 'domain' && row.host) {
      requestStore.toggleDomainExpand(row.host)
      return
    }
  }

  // 请求行：toggle check
  if (requestStore.selectedRequest) {
    requestStore.toggleCheck(requestStore.selectedRequest)
  }
}

/** ← 键盘：域名头折叠 / 请求行跳到父域名头 */
function handleNavigateLeft(): void {
  if (requestStore.viewMode !== 'group') return
  const rows = requestStore.displayRows
  if (rows.length === 0) return

  // 确定当前焦点索引
  let idx = navigationIndex.value
  if (idx < 0 || idx >= rows.length) {
    // 没有焦点时，尝试从 selectedRequest 反查
    if (requestStore.selectedRequest) {
      idx = rows.findIndex(r => r.type === 'request' && r.request?.id === requestStore.selectedRequest!.id)
    }
    if (idx < 0) return
  }

  const currentRow = rows[idx]

  if (currentRow.type === 'domain') {
    // 域名头：折叠
    requestStore.toggleDomainExpand(currentRow.host!)
  } else if (currentRow.depth > 0) {
    // 请求行：跳到父域名头
    for (let i = idx - 1; i >= 0; i--) {
      if (rows[i].type === 'domain') {
        navigationIndex.value = i
        break
      }
    }
  }
}

/** → 键盘：域名头展开 */
function handleNavigateRight(): void {
  if (requestStore.viewMode !== 'group') return
  const rows = requestStore.displayRows
  if (rows.length === 0) return

  let idx = navigationIndex.value
  if (idx < 0 || idx >= rows.length) return

  const currentRow = rows[idx]

  if (currentRow.type === 'domain') {
    requestStore.toggleDomainExpand(currentRow.host!)
  }
  // 请求行：无操作
}

// 键盘快捷键
useKeyboardShortcuts(
  createMainShortcuts({
    toggleRecord: handleToggleRecord,
    compare: handleCompare,
    exportResult: () => {
      if (requestStore.compareResult) {
        handleExport('json')
      }
    },
    openSettings: () => router.push('/settings'),
    focusDomainFilter: () => domainFilterRef.value?.focusInput(),
    cancel: () => {
      showExportMenu.value = false
      requestStore.selectRequest(null)
    },
    navigateUp: handleNavigateUp,
    navigateDown: handleNavigateDown,
    toggleSelect: handleToggleSelect,
    navigateLeft: handleNavigateLeft,
    navigateRight: handleNavigateRight,
  })
)
</script>
