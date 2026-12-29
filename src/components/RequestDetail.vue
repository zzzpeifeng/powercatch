<template>
  <div class="pane-detail min-w-[280px]">
    <div v-if="!request" class="flex items-center justify-center h-full" style="color:var(--text-3);font-size:13px">
      <div class="text-center">点击左侧请求查看详情</div>
    </div>

    <template v-else-if="request.isWebSocket">
      <WebSocketMessages :request-id="request.id" />
    </template>

    <template v-else>
      <div class="detail-head shrink-0">
        <div class="detail-url">
          <span :class="methodClass">{{ request.method }}</span>
          <span class="url">{{ request.url }}</span>
        </div>
        <div class="detail-meta">
          <span v-if="request.statusCode" :class="statusClass">{{ request.statusCode }}</span>
          <span v-if="request.duration !== null">{{ request.duration }}ms</span>
          <span>{{ request.deviceName || request.clientIp }}</span>
          <span>{{ formatHostWithProtocol(request.host, request.url) }}</span>
          <span>{{ formatTime(request.capturedAt) }}</span>
        </div>
      </div>

      <div ref="containerRef" class="flex-1 flex flex-col overflow-hidden min-h-0">
        <div :style="{ height: `calc(${splitPct}% - 2px)` }" class="overflow-auto shrink-0">
          <div class="sticky top-0 z-10" style="background:var(--surface-2);border-bottom:1px solid var(--line)">
            <div class="flex items-center gap-2 px-3 py-1.5">
              <span style="font-size:12px;font-weight:600;color:var(--text-2)">请求</span>
              <span v-if="request.method" :class="methodClass">{{ request.method }}</span>
              <div class="ml-auto flex items-center gap-1">
                <select
                  :value="forcedRequestMode || ''"
                  class="select"
                  @change="onRequestModeChange"
                >
                  <option value="">自动 ({{ autoRequestMode.toUpperCase() }})</option>
                  <option v-for="opt in previewModeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
              </div>
            </div>
            <div class="tab-bar">
              <div
                v-for="tab in requestTabs"
                :key="tab.key"
                class="tab-item"
                :class="{ active: requestTab === tab.key }"
                @click="requestTab = tab.key"
              >
                {{ tab.label }}
              </div>
            </div>
          </div>

          <div v-if="requestTab === 'requestHeaders'" class="px-3 py-2">
            <div v-if="!isEmpty(request.requestHeaders)">
              <div v-for="(value, key) in request.requestHeaders" :key="key" class="hrow">
                <span class="k truncate">{{ key }}</span>
                <span class="v">{{ formatHeaderValue(value) }}</span>
              </div>
            </div>
            <div v-else class="py-2" style="font-size:12px;color:var(--text-3)">无请求头数据</div>
          </div>

          <div v-if="requestTab === 'requestBody'" class="px-3 py-2">
            <BodyPreviewRouter
              :body="request.requestBody || ''"
              :content-type="getRequestContentType()"
              direction="request"
              :forced-mode="forcedRequestMode || undefined"
            />
          </div>
        </div>

        <div
          class="h-1 cursor-row-resize shrink-0"
          style="background:var(--surface-2);border-top:1px solid var(--line);border-bottom:1px solid var(--line)"
          @mousedown="onDividerMouseDown"
        ></div>

        <div :style="{ height: `calc(${100 - splitPct}% - 2px)` }" class="overflow-auto shrink-0">
          <div class="sticky top-0 z-10" style="background:var(--surface-2);border-bottom:1px solid var(--line)">
            <div class="flex items-center gap-2 px-3 py-1.5">
              <span style="font-size:12px;font-weight:600;color:var(--text-2)">响应</span>
              <span v-if="request.statusCode" :class="statusClass">{{ request.statusCode }}</span>
              <span v-if="request.duration !== null" style="font-size:12px;color:var(--text-2)">{{ request.duration }}ms</span>
              <div class="ml-auto flex items-center gap-1">
                <select
                  :value="forcedResponseMode || ''"
                  class="select"
                  @change="onResponseModeChange"
                >
                  <option value="">自动 ({{ autoResponseMode.toUpperCase() }})</option>
                  <option v-for="opt in previewModeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
              </div>
            </div>
            <div class="tab-bar">
              <div
                v-for="tab in responseTabs"
                :key="tab.key"
                class="tab-item"
                :class="{ active: responseTab === tab.key }"
                @click="responseTab = tab.key"
              >
                {{ tab.label }}
              </div>
            </div>
          </div>

          <div v-if="responseTab === 'responseHeaders'" class="px-3 py-2">
            <div v-if="!isEmpty(request.responseHeaders)">
              <div v-for="(value, key) in request.responseHeaders" :key="key" class="hrow">
                <span class="k truncate">{{ key }}</span>
                <span class="v">{{ formatHeaderValue(value) }}</span>
              </div>
            </div>
            <div v-else class="py-2" style="font-size:12px;color:var(--text-3)">无响应头数据</div>
          </div>

          <div v-if="responseTab === 'responseBody'" class="px-3 py-2">
            <BodyPreviewRouter
              :body="request.responseBody || ''"
              :content-type="getResponseContentType()"
              direction="response"
              :forced-mode="forcedResponseMode || undefined"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, type Ref } from 'vue'
import type { CaptureRequest } from '../services/types'
import { formatHostWithProtocol } from '../utils/url-formatter'
import { parseBody, type PreviewMode } from '../utils/body-preview-parser'
import BodyPreviewRouter from './body-preview/BodyPreviewRouter.vue'
import WebSocketMessages from './WebSocketMessages.vue'

const props = defineProps<{
  request: CaptureRequest | null
}>()

// 分割线位置（上区百分比，默认 50%）
const splitPct = ref(50)
const containerRef: Ref<HTMLElement | null> = ref(null)

// 请求区 Tab 状态
const requestTabs = [
  { key: 'requestHeaders', label: '请求头' },
  { key: 'requestBody', label: '请求体' },
]
const requestTab = ref('requestHeaders')

// 响应区 Tab 状态
const responseTabs = [
  { key: 'responseHeaders', label: '响应头' },
  { key: 'responseBody', label: '响应体' },
]
const responseTab = ref('responseHeaders')

// 预览模式切换（null = 自动检测）
const forcedResponseMode = ref<PreviewMode | null>(null)
const forcedRequestMode = ref<PreviewMode | null>(null)

// 拖拽分割线
function onDividerMouseDown(e: MouseEvent) {
  e.preventDefault()
  if (!containerRef.value) return

  const startY = e.clientY
  const startPct = splitPct.value

  function onMouseMove(e: MouseEvent) {
    const rect = containerRef.value!.getBoundingClientRect()
    const delta = e.clientY - startY
    const deltaPct = (delta / rect.height) * 100
    let newPct = startPct + deltaPct
    newPct = Math.max(10, Math.min(90, newPct))
    splitPct.value = Math.round(newPct * 10) / 10
  }

  function onMouseUp() {
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }

  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

const methodClass = computed(() => {
  const classes: Record<string, string> = {
    GET: 'method-get',
    POST: 'method-post',
    PUT: 'method-put',
    DELETE: 'method-delete',
    PATCH: 'method-patch',
  }
  return classes[props.request?.method || ''] || 'badge'
})

const statusClass = computed(() => {
  const code = props.request?.statusCode
  if (!code) return ''
  if (code >= 200 && code < 300) return 'st-2'
  if (code >= 300 && code < 400) return 'st-3'
  if (code >= 400 && code < 500) return 'st-4'
  if (code >= 500) return 'st-5'
  return ''
})

// 时间格式化
function formatTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// Content-Type 提取
function getResponseContentType(): string {
  if (!props.request?.responseHeaders) return ''
  const ct = props.request.responseHeaders['content-type'] || props.request.responseHeaders['Content-Type'] || ''
  return Array.isArray(ct) ? ct[0] || '' : ct
}

function getRequestContentType(): string {
  if (!props.request?.requestHeaders) return ''
  const ct = props.request.requestHeaders['content-type'] || props.request.requestHeaders['Content-Type'] || ''
  return Array.isArray(ct) ? ct[0] || '' : ct
}

// 自动检测的预览模式
const autoResponseMode = computed(() => {
  if (!props.request?.responseBody) return 'text' as PreviewMode
  return parseBody(props.request.responseBody, getResponseContentType()).mode
})

const autoRequestMode = computed(() => {
  if (!props.request?.requestBody) return 'text' as PreviewMode
  return parseBody(props.request.requestBody, getRequestContentType()).mode
})

// 预览模式选项
const previewModeOptions: { value: PreviewMode; label: string }[] = [
  { value: 'json', label: 'JSON' },
  { value: 'html', label: 'HTML' },
  { value: 'xml', label: 'XML' },
  { value: 'css', label: 'CSS' },
  { value: 'js', label: 'JS' },
  { value: 'image', label: '图片' },
  { value: 'hex', label: 'Hex' },
  { value: 'text', label: '纯文本' },
]

function formatHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join(', ')
  return value || ''
}

function isEmpty(obj: Record<string, any>): boolean {
  return !obj || Object.keys(obj).length === 0
}

function onResponseModeChange(e: Event) {
  const val = (e.target as HTMLSelectElement).value
  forcedResponseMode.value = val ? (val as PreviewMode) : null
}

function onRequestModeChange(e: Event) {
  const val = (e.target as HTMLSelectElement).value
  forcedRequestMode.value = val ? (val as PreviewMode) : null
}
</script>

<style scoped>
.pane-detail {
  background: var(--surface);
}
</style>
