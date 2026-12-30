/**
 * 请求数据状态管理
 * 内存优先策略：录制中仅存内存 Map，不写 DB
 *
 * 性能优化：
 * - requestIndexMap: O(1) 按 ID 查找请求，替代 findIndex O(n)
 * - push 代替 unshift: O(1) 追加，避免每次 flush 移动整个数组
 * - filteredRequests 反转输出: 新请求在顶部显示
 * - 动态 flush 间隔: 列表越大刷新越慢，减少渲染压力
 */
import { defineStore } from 'pinia'
import { ref, computed, reactive } from 'vue'
import type { CaptureRequest, RequestUpdate, CompareResult, LoadingStates, ProxyStatus, DomainSortMode, DomainNode, FlatTreeNode, PathNode, ViewMode, FilterState, CaptureSession, DiffResult } from '../services/types'
import { ipc } from '../services/ipc'
import { generateMatchKey } from '../utils/request-matcher'
import { buildDomainTree, flattenTree, matchSearch, buildPathTree, flattenPathTree, getPathKey } from '../utils/tree-builder'
import { matchFilters } from '../utils/filter-engine'
import { isGraphQLRequest, parseOperationName, parseOperationType } from '../utils/graphql-detector'
import { computeDiff } from '../services/diff-engine'

/** 最小批量刷新间隔（ms） */
const FLUSH_INTERVAL_MIN = 50
/** 最大批量刷新间隔（ms） */
const FLUSH_INTERVAL_MAX = 500

/** localStorage key：折叠的域名集合 */
const COLLAPSED_DOMAINS_KEY = 'powercatch-collapsed-domains'

/** 从 localStorage 加载折叠的域名集合 */
function loadCollapsedDomains(): Set<string> {
  try {
    const stored = localStorage.getItem(COLLAPSED_DOMAINS_KEY)
    if (stored) return new Set(JSON.parse(stored))
  } catch {}
  return new Set()
}

/** 保存折叠的域名集合到 localStorage */
function saveCollapsedDomains(domains: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_DOMAINS_KEY, JSON.stringify([...domains]))
  } catch {}
}

export const useRequestStore = defineStore('request', () => {
  // ===== State =====

  /** 内存中的请求列表（录制中）
   *  顺序：[oldest, ..., newest]（push 追加，O(1)）
   */
  const requests = ref<CaptureRequest[]>([])

  /** 当前选中的请求（用于详情查看） */
  const selectedRequest = ref<CaptureRequest | null>(null)

  /** 被勾选的请求（用于对比，最多 2 个） */
  const checkedRequests = ref<CaptureRequest[]>([])

  /** 域名过滤器 */
  const domainFilters = ref<string[]>([])

  /** 录制状态 */
  const isRecording = ref<boolean>(false)

  /** 代理状态 */
  const proxyStatus = ref<ProxyStatus>('stopped')

  /** 代理端口 */
  const proxyPort = ref<number>(8888)

  /** 本机 IP */
  const localIp = ref<string>('127.0.0.1')

  /** AI 对比结果 */
  const compareResult = ref<CompareResult | null>(null)

  /** 流式对比文本 */
  const streamingText = ref<string>('')

  /** 结构化 diff 结果（前端本地计算，独立于 AI） */
  const diffResult = ref<DiffResult | null>(null)

  /** Loading 状态 */
  const loadingStates = reactive<LoadingStates>({
    comparing: false,
    exporting: false,
    testingConnection: false,
    startingProxy: false,
  })

  /** 设备别名 */
  const deviceAliases = ref<Record<string, string>>({})

  /** 视图模式：list（列表）/ group（域名分组）/ tree（树状路径），默认 tree（决策#1） */
  const viewMode = ref<ViewMode>('tree')

  /** 搜索关键词（从 RequestList 迁移到 Store，供树形 computed 使用） */
  const searchQuery = ref<string>('')

  /** 折叠的域名集合（存"已折叠"，默认展开）— group 模式使用 */
  const collapsedDomains = ref<Set<string>>(loadCollapsedDomains())

  /** 树模式展开状态（存"已展开"，默认空=全折叠，决策#2）— v1 不持久化（U4） */
  const expandedPathKeys = ref<Set<string>>(new Set())

  /** 域名排序模式（默认「首次出现」：新增请求不改变根域名相对顺序） */
  const domainSortMode = ref<DomainSortMode>('firstSeen')

  /** 高级过滤条件（不持久化，刷新后清空） */
  const filterState = ref<FilterState>({
    methods: [],
    statusGroups: [],
    contentTypes: [],
    durationRanges: [],
    sizeRanges: [],
    clientIps: [],
    graphQLOperations: [],
  })

  /** 过滤面板展开状态（不持久化） */
  const isFilterPanelOpen = ref<boolean>(false)

  // ===== 会话管理 State =====

  /** 已保存的会话列表 */
  const sessions = ref<CaptureSession[]>([])

  /** 当前加载的会话 ID（null 表示实时模式） */
  const currentSessionId = ref<number | null>(null)

  /** 内存最大条数 */
  const MAX_MEMORY_REQUESTS = 5000

  /** ID → 数组索引 映射，加速 O(1) 查找 */
  const requestIndexMap = new Map<string, number>()

  /** 批量缓冲（非响应式，避免频繁 trigger） */
  const pendingRequests: CaptureRequest[] = []

  /** flush 定时器 ID */
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  // ===== Index Map Helpers =====

  /** 重建完整索引映射（O(n)） */
  function rebuildIndexMap(): void {
    requestIndexMap.clear()
    for (let i = 0; i < requests.value.length; i++) {
      requestIndexMap.set(requests.value[i].id, i)
    }
  }

  /** 增量追加新条目到索引映射 */
  function appendToIndexMap(startIdx: number, items: CaptureRequest[]): void {
    for (let i = 0; i < items.length; i++) {
      requestIndexMap.set(items[i].id, startIdx + i)
    }
  }

  // ===== Flush Logic =====

  /** 动态计算 flush 间隔：列表越大，间隔越长 */
  function getFlushInterval(): number {
    const count = requests.value.length
    if (count < 1000) return FLUSH_INTERVAL_MIN
    if (count < 3000) return 200
    return FLUSH_INTERVAL_MAX
  }

  /** 向内存追加（批量写入，减少响应式触发次数） */
  function flushPending(): void {
    if (pendingRequests.length === 0) return
    const batch = pendingRequests.splice(0, pendingRequests.length)
    const startIdx = requests.value.length
    requests.value.push(...batch)
    console.log(`[Store] flushPending: 写入 ${batch.length} 条，内存总数 ${requests.value.length}`)

    // 增量更新索引（避免全量重建）
    appendToIndexMap(startIdx, batch)

    evictExcessRequests()
  }

  function evictExcessRequests(): void {
    if (requests.value.length <= MAX_MEMORY_REQUESTS) return
    const excess = requests.value.length - MAX_MEMORY_REQUESTS
    const toRemoveIds = new Set<string>()

    for (let i = 0; i < requests.value.length && toRemoveIds.size < excess; i++) {
      const req = requests.value[i]
      if (!req.selected && !req.checked) {
        toRemoveIds.add(req.id)
      }
    }

    if (toRemoveIds.size < excess) {
      for (let i = 0; i < requests.value.length && toRemoveIds.size < excess; i++) {
        const req = requests.value[i]
        if (!toRemoveIds.has(req.id)) {
          toRemoveIds.add(req.id)
        }
      }
    }

    requests.value = requests.value.filter((r) => !toRemoveIds.has(r.id))
    rebuildIndexMap()

    if (selectedRequest.value && toRemoveIds.has(selectedRequest.value.id)) {
      selectedRequest.value = null
    }
    checkedRequests.value = checkedRequests.value.filter((r) => !toRemoveIds.has(r.id))
  }

  /** 启动 flush 定时器（递归 setTimeout，支持动态间隔） */
  function startFlushTimer(): void {
    if (flushTimer) return
    function scheduleNext(): void {
      flushTimer = setTimeout(() => {
        flushPending()
        scheduleNext()
      }, getFlushInterval())
    }
    scheduleNext()
  }

  /** 停止 flush 定时器 */
  function stopFlushTimer(): void {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    // 退出前把剩余缓冲全部写入
    flushPending()
  }

  // ===== 自动订阅新请求事件（store 初始化时执行）=====
  let unsubNewRequests: (() => void) | null = null
  let unsubStream: (() => void) | null = null

  if (typeof window !== 'undefined') {
    // 启动批量刷新定时器
    startFlushTimer()
    console.log('[Store] 初始化完成，flush 定时器已启动')
    // 订阅新请求推送
    unsubNewRequests = subscribeToNewRequests()
    // 订阅 AI 流式对比事件
    unsubStream = subscribeToStreamEvents()
  }

  // ===== Computed =====

  /** 是否有激活的高级过滤条件 */
  const hasActiveFilters = computed(() => {
    const f = filterState.value
    return f.methods.length > 0 ||
           f.statusGroups.length > 0 ||
           f.contentTypes.length > 0 ||
           f.durationRanges.length > 0 ||
           f.sizeRanges.length > 0 ||
           f.clientIps.length > 0 ||
           f.graphQLOperations.length > 0
  })

  /** 激活条件数（按维度计数，非按 chip 计数） */
  const activeFilterCount = computed(() => {
    const f = filterState.value
    let count = 0
    if (f.methods.length > 0) count++
    if (f.statusGroups.length > 0) count++
    if (f.contentTypes.length > 0) count++
    if (f.durationRanges.length > 0) count++
    if (f.sizeRanges.length > 0) count++
    if (f.clientIps.length > 0) count++
    if (f.graphQLOperations.length > 0) count++
    return count
  })

  /** 动态提取当前请求列表中所有设备 IP（供 FilterPanel 渲染 chip） */
  const availableClientIps = computed<string[]>(() => {
    const ips = new Set<string>()
    for (const req of requests.value) {
      if (req.clientIp) ips.add(req.clientIp)
    }
    return [...ips].sort()
  })

  /**
   * 域名过滤后的请求数（高级过滤前）
   * 用于过滤面板底部 "匹配 X/Y 条" 的分母
   */
  const preAdvancedFilterCount = computed(() => {
    const source = requests.value
    if (domainFilters.value.length === 0) return source.length
    return source.filter((req) => {
      return domainFilters.value.some((filter) => {
        if (filter.includes('*')) {
          const pattern = filter
            .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
            .replace(/\*/g, '.*')
          return new RegExp(`^${pattern}$`, 'i').test(req.host)
        }
        return req.host === filter
      })
    }).length
  })

  /**
   * 域名过滤 + 高级过滤后的请求列表（反转顺序：最新在前）
   *
   * 数据流：requests → 域名过滤 → 高级过滤 → 反转
   */
  const filteredRequests = computed<CaptureRequest[]>(() => {
    const source = requests.value

    // Step 1: 域名过滤（过滤掉无效值）
    const validDomainFilters = domainFilters.value.filter(
      (f): f is string => typeof f === 'string' && f.length > 0
    )
    let domainFiltered: CaptureRequest[]
    if (validDomainFilters.length === 0) {
      domainFiltered = source
    } else {
      domainFiltered = source.filter((req) => {
        return validDomainFilters.some((filter) => {
          if (filter.includes('*')) {
            const pattern = filter
              .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
              .replace(/\*/g, '.*')
            return new RegExp(`^${pattern}$`, 'i').test(req.host)
          }
          return req.host === filter
        })
      })
    }

    // Step 2: 高级过滤（有激活条件时才执行）
    let result: CaptureRequest[]
    if (hasActiveFilters.value) {
      result = domainFiltered.filter(req => matchFilters(req, filterState.value))
    } else {
      result = domainFiltered
    }

    // Step 3: 反转（最新在前）
    return result.slice().reverse()
  })

  /**
   * 高级过滤后的请求数（复用 filteredRequests，不再重复扫描）
   */
  const advancedFilteredCount = computed(() => {
    return filteredRequests.value.length
  })

  /** 已捕获总数 */
  const totalCount = computed(() => requests.value.length)

  /** 过滤后数量 */
  const filteredCount = computed(() => filteredRequests.value.length)

  /** 已勾选数量 */
  const checkedCount = computed(() => checkedRequests.value.length)

  /** 是否可以对比（必须勾选 2 个） */
  const canCompare = computed(() => checkedRequests.value.length === 2)

  /** 按域名分组的树结构 */
  const groupedTreeRequests = computed<DomainNode[]>(() => {
    return buildDomainTree(filteredRequests.value, domainSortMode.value)
  })

  /** 展平的树行（group 模式，含搜索过滤+折叠） */
  const flatTreeRows = computed<FlatTreeNode[]>(() => {
    return flattenTree(groupedTreeRequests.value, collapsedDomains.value, searchQuery.value)
  })

  /** tree 模式：按 host 分组 → path 递归建路径树（域名根按 domainSortMode 排序） */
  const pathTreeRequests = computed<PathNode[]>(() => {
    return buildPathTree(filteredRequests.value, domainSortMode.value)
  })

  /** tree 模式展平行：非搜索态按 expandedPathKeys 展开；搜索态聚焦式呈现（决策#7） */
  const flatPathRows = computed<FlatTreeNode[]>(() => {
    const searching = searchQuery.value.trim().length > 0
    return flattenPathTree(pathTreeRequests.value, expandedPathKeys.value, searchQuery.value, searching)
  })

  /** 统一显示行（按 viewMode 三态分发：list / group / tree） */
  const displayRows = computed<FlatTreeNode[]>(() => {
    if (viewMode.value === 'list') {
      const query = searchQuery.value.trim().toLowerCase()
      const source = query
        ? filteredRequests.value.filter(req => matchSearch(req, query))
        : filteredRequests.value
      return source.map(req => ({
        type: 'request' as const,
        key: req.id,
        depth: 0,
        request: req,
      }))
    }
    if (viewMode.value === 'tree') {
      return flatPathRows.value
    }
    return flatTreeRows.value
  })

  /** 获取设备名称 */
  const getDeviceName = computed(() => {
    return (ip: string) => deviceAliases.value[ip] || ip
  })

  // ===== Actions =====

  /** 添加新请求或更新已有请求（来自代理） */
  function addRequest(request: CaptureRequest): void {
    const id = request.id
    // O(1) 查找：检查是否已有相同 ID 的请求（响应已到达的更新）
    const idx = requestIndexMap.get(id)
    if (idx !== undefined) {
      // 找到：原地更新响应字段（触发 Vue 响应式）
      const target = requests.value[idx]
      if (request.statusCode !== null && request.statusCode !== undefined) {
        target.statusCode = request.statusCode
        target.duration = request.duration
        target.requestHeaders = request.requestHeaders
        target.requestBody = request.requestBody
        target.responseHeaders = request.responseHeaders
        target.responseBody = request.responseBody
      }
      return
    }
    // 还未 flush 到内存（在 pendingRequests 里）：就地更新缓冲
    // pendingRequests 通常很小（几十条），线性查找可接受
    const pendingIdx = pendingRequests.findIndex(r => r.id === id)
    if (pendingIdx >= 0) {
      const target = pendingRequests[pendingIdx]
      if (request.statusCode !== null && request.statusCode !== undefined) {
        target.statusCode = request.statusCode
        target.duration = request.duration
        target.requestHeaders = request.requestHeaders
        target.requestBody = request.requestBody
        target.responseHeaders = request.responseHeaders
        target.responseBody = request.responseBody
      }
      console.log('[Store] 更新 pending 中的请求响应:', id)
      return
    }

    // 新请求：清掉内部字段，关联设备别名，放入批量缓冲
    delete (request as any)._isUpdate
    delete (request as any)._arrivedAt
    request.deviceName = deviceAliases.value[request.clientIp] || request.clientIp
    request.selected = false
    request.checked = false
    if (request.isAiReplay === undefined) request.isAiReplay = false

    // GraphQL 检测
    if (isGraphQLRequest(request)) {
      request.isGraphQL = true
      request.graphQLOperationName = parseOperationName(request) ?? undefined
      request.graphQLOperationType = parseOperationType(request) ?? undefined
    }

    pendingRequests.push(request)
  }

  /** 更新已有请求的响应数据（来自 onRequestUpdated 事件） */
  function updateRequest(update: RequestUpdate): void {
    const { id, statusCode, duration, requestHeaders, requestBody, responseHeaders, responseBody } = update

    // O(1) 查找
    const idx = requestIndexMap.get(id)
    if (idx !== undefined) {
      const target = requests.value[idx]
      if (statusCode !== null && statusCode !== undefined) {
        target.statusCode = statusCode
        target.duration = duration
        target.requestHeaders = requestHeaders
        target.requestBody = requestBody
        target.responseHeaders = responseHeaders
        target.responseBody = responseBody
      }
      console.log('[Store] 更新请求响应:', id, statusCode)
      return
    }

    // 还在 pending 中：就地更新缓冲
    const pendingIdx = pendingRequests.findIndex(r => r.id === id)
    if (pendingIdx >= 0) {
      const target = pendingRequests[pendingIdx]
      if (statusCode !== null && statusCode !== undefined) {
        target.statusCode = statusCode
        target.duration = duration
        target.requestHeaders = requestHeaders
        target.requestBody = requestBody
        target.responseHeaders = responseHeaders
        target.responseBody = responseBody
      }
      console.log('[Store] 更新 pending 中的请求响应:', id)
      return
    }

    console.warn('[Store] updateRequest: 未找到请求 ID', id)
  }

  /** 将 Agent 确认后的重放结果写回当前列表，不改变选中 */
  function insertAiReplayRequest(input: {
    method: CaptureRequest['method']
    url: string
    requestHeaders: CaptureRequest['requestHeaders']
    requestBody: string
    statusCode: number | null
    duration: number | null
    responseHeaders: CaptureRequest['responseHeaders']
    responseBody: string
  }): CaptureRequest {
    let host = ''
    let path = input.url
    try {
      const parsed = new URL(input.url)
      host = parsed.host
      path = parsed.pathname || '/'
    } catch {
      host = ''
    }
    const request: CaptureRequest = {
      id: `ai-replay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      method: input.method,
      url: input.url,
      path,
      host,
      statusCode: input.statusCode,
      duration: input.duration,
      requestHeaders: input.requestHeaders,
      requestBody: input.requestBody,
      responseHeaders: input.responseHeaders,
      responseBody: input.responseBody,
      clientIp: 'ai-replay',
      deviceName: 'AI 重放',
      capturedAt: new Date().toISOString(),
      isRecorded: false,
      selected: false,
      checked: false,
      isAiReplay: true,
    }
    requests.value.push(request)
    requestIndexMap.set(request.id, requests.value.length - 1)
    evictExcessRequests()
    return request
  }

  /** 清空所有请求 */
  function clearRequests(): void {
    pendingRequests.length = 0  // 清空批量缓冲
    requests.value = []
    requestIndexMap.clear()      // 清空索引
    selectedRequest.value = null
    checkedRequests.value = []
    compareResult.value = null
    streamingText.value = ''
    diffResult.value = null
  }

  /** 删除单个请求 */
  function removeRequest(id: string): void {
    const idx = requestIndexMap.get(id)
    if (idx !== undefined) {
      // 如果是选中的请求，清除选中状态
      if (selectedRequest.value?.id === id) {
        selectedRequest.value = null
      }
      // 从勾选列表中移除
      const checkedIdx = checkedRequests.value.findIndex(r => r.id === id)
      if (checkedIdx >= 0) {
        checkedRequests.value.splice(checkedIdx, 1)
      }
      // 从列表中移除
      requests.value.splice(idx, 1)
      // 重建索引
      requestIndexMap.clear()
      requests.value.forEach((r, i) => requestIndexMap.set(r.id, i))
    }
  }

  /** 选中请求查看详情（设置 request.selected 防止被淘汰逻辑误删） */
  function selectRequest(request: CaptureRequest | null): void {
    // 清除旧选中状态
    if (selectedRequest.value) {
      selectedRequest.value.selected = false
    }
    // 设置新选中
    selectedRequest.value = request
    if (request) {
      request.selected = true
    }
  }

  /** 勾选/取消勾选请求（用于对比） */
  function toggleCheck(request: CaptureRequest): void {
    const idx = checkedRequests.value.findIndex((r) => r.id === request.id)
    if (idx >= 0) {
      checkedRequests.value.splice(idx, 1)
      request.checked = false
    } else {
      if (checkedRequests.value.length >= 2) {
        // 最多选 2 个，替换第一个
        const removed = checkedRequests.value.shift()
        if (removed) removed.checked = false
      }
      checkedRequests.value.push(request)
      request.checked = true
    }
  }

  /** 启动录制 */
  async function startRecording(): Promise<boolean> {
    loadingStates.startingProxy = true
    try {
      const result = await ipc.proxy.start(proxyPort.value)
      if (result.success) {
        isRecording.value = true
        proxyStatus.value = 'running'
        return true
      } else {
        return false
      }
    } catch {
      return false
    } finally {
      loadingStates.startingProxy = false
    }
  }

  /** 停止录制 */
  async function stopRecording(): Promise<void> {
    try {
      await ipc.proxy.stop()
      isRecording.value = false
      proxyStatus.value = 'stopped'
    } catch (error) {
      console.error('Failed to stop recording:', error)
    }
  }

  /** 切换录制状态 */
  async function toggleRecording(): Promise<boolean> {
    if (isRecording.value) {
      await stopRecording()
      return false
    } else {
      return await startRecording()
    }
  }

  /** 执行 AI 对比 */
  async function doCompare(): Promise<void> {
    if (checkedRequests.value.length !== 2) {
      console.warn('[Store] doCompare: 勾选请求数量不等于 2，当前:', checkedRequests.value.length)
      return
    }

    loadingStates.comparing = true
    compareResult.value = null
    streamingText.value = ''
    diffResult.value = null

    try {
      const [reqA, reqB] = checkedRequests.value
      // 前端独立计算结构化 diff（无论 AI 是否成功都保证 Tab 可用）
      diffResult.value = computeDiff(reqA, reqB)
      const result = await ipc.ai.compare(reqA, reqB)

      if (result.success && result.result) {
        compareResult.value = result.result
        // 优先使用服务端返回的结构化 diff 作为单一数据源；AI 失败(result.result 为 null)时保留客户端兜底
        if (result.result?.diffResult) {
          diffResult.value = result.result.diffResult
        }
      } else if (result.error) {
        throw new Error(result.error)
      }
    } catch (error: any) {
      throw error
    } finally {
      loadingStates.comparing = false
    }
  }

  /** 追加流式文本 */
  function appendStreamChunk(chunk: string): void {
    streamingText.value += chunk
  }

  /** 设置对比结果 */
  function setCompareResult(result: CompareResult): void {
    compareResult.value = result
    loadingStates.comparing = false
  }

  /** 导出对比结果 */
  async function doExport(format: 'json' | 'html' | 'txt'): Promise<boolean> {
    if (!compareResult.value || checkedRequests.value.length !== 2) return false

    loadingStates.exporting = true
    try {
      const [reqA, reqB] = checkedRequests.value
      const result = await ipc.export.file(format, compareResult.value, reqA, reqB)
      return result.success
    } catch {
      return false
    } finally {
      loadingStates.exporting = false
    }
  }

  /** 加载代理状态 */
  async function loadProxyStatus(): Promise<void> {
    try {
      const info = await ipc.proxy.status()
      proxyStatus.value = info.status
      proxyPort.value = info.port
      localIp.value = info.localIp
    } catch {
      // 忽略错误
    }
  }

  /** 加载设备别名 */
  async function loadDeviceAliases(): Promise<void> {
    try {
      const aliases = await ipc.device.getAliases()
      deviceAliases.value = aliases
    } catch {
      // 忽略错误
    }
  }

  /** 订阅新请求事件 */
  function subscribeToNewRequests(): () => void {
    console.log('[Store] subscribeToNewRequests: 正在订阅 IPC 事件')
    const unsub = ipc.proxy.onNewRequest((request: CaptureRequest) => {
      console.log('[Store] onNewRequest 回调触发！收到请求:', request.id, request.method, request.path)
      addRequest(request)
    })
    const unsubUpdate = ipc.proxy.onRequestUpdated((update: RequestUpdate) => {
      console.log('[Store] onRequestUpdated 回调触发！更新请求:', update.id, update.statusCode)
      updateRequest(update)
    })
    
    // 订阅断点状态更新
    const unsubBreakpointStatus = ipc.breakpoint.onStatusUpdate((data: { requestId: string; status: string }) => {
      console.log('[Store] breakpointStatus 更新:', data.requestId, data.status)
      const idx = requestIndexMap.get(data.requestId)
      if (idx !== undefined) {
        requests.value[idx].breakpointStatus = data.status as any
      }
    })
    
    console.log('[Store] subscribeToNewRequests: 订阅完成')
    return () => {
      unsub()
      unsubUpdate()
      unsubBreakpointStatus()
    }
  }

  /** 订阅流式对比事件 */
  function subscribeToStreamEvents(): () => void {
    const unsubChunk = ipc.ai.onStreamChunk((chunk: string) => {
      appendStreamChunk(chunk)
    })
    const unsubEnd = ipc.ai.onStreamEnd((result: CompareResult) => {
      setCompareResult(result)
    })
    return () => {
      unsubChunk()
      unsubEnd()
    }
  }

  /** 切换视图模式（list → group → tree → list 循环） */
  function toggleViewMode(): void {
    const order: ViewMode[] = ['list', 'group', 'tree']
    const idx = order.indexOf(viewMode.value)
    viewMode.value = order[(idx + 1) % order.length]
  }

  /** 设置视图模式（Tab 切换用） */
  function setViewMode(mode: ViewMode): void {
    viewMode.value = mode
  }

  /** 设置搜索关键词 */
  function setSearchQuery(query: string): void {
    searchQuery.value = query
  }

  /** 切换域名展开/折叠 */
  function toggleDomainExpand(host: string): void {
    const next = new Set(collapsedDomains.value)
    if (next.has(host)) next.delete(host)
    else next.add(host)
    collapsedDomains.value = next
    saveCollapsedDomains(next)
  }

  /** 域名是否展开 */
  function isDomainExpanded(host: string): boolean {
    return !collapsedDomains.value.has(host)
  }

  /** 设置域名排序模式 */
  function setDomainSortMode(mode: DomainSortMode): void {
    domainSortMode.value = mode
  }

  /** 展开所有域名 */
  function expandAllDomains(): void {
    collapsedDomains.value = new Set()
    saveCollapsedDomains(new Set())
  }

  /** 折叠所有域名 */
  function collapseAllDomains(): void {
    const all = new Set<string>()
    for (const node of groupedTreeRequests.value) {
      all.add(node.host)
    }
    collapsedDomains.value = all
    saveCollapsedDomains(all)
  }

  // ===== 树模式（tree）展开/折叠 Actions =====

  /** 切换树节点展开/折叠（domain 根或 intermediate 路径段） */
  function togglePathExpand(key: string): void {
    const next = new Set(expandedPathKeys.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    expandedPathKeys.value = next
  }

  /** 树节点是否展开 */
  function isPathExpanded(key: string): boolean {
    return expandedPathKeys.value.has(key)
  }

  /** 收集所有可展开节点（domain 根 + 全部 intermediate）的 pathKey */
  function collectAllPathKeys(): string[] {
    const keys: string[] = []
    function walk(node: PathNode): void {
      if (node.kind === 'domain' || node.kind === 'intermediate') {
        keys.push(node.pathKey)
      }
      for (const child of node.children) walk(child)
    }
    for (const root of pathTreeRequests.value) walk(root)
    return keys
  }

  /** 展开树中所有节点（含中间节点，U7） */
  function expandAllPaths(): void {
    expandedPathKeys.value = new Set(collectAllPathKeys())
  }

  /** 折叠树中所有节点（回到全折叠，U7） */
  function collapseAllPaths(): void {
    expandedPathKeys.value = new Set()
  }

  // ===== 高级过滤 Actions =====

  /**
   * 切换某个过滤维度的某个值
   * @param category 过滤维度（FilterState 的 key）
   * @param value 要切换的值
   */
  function toggleFilter<K extends keyof FilterState>(
    category: K,
    value: FilterState[K][number]
  ): void {
    const arr = filterState.value[category] as any[]
    const idx = arr.indexOf(value)
    if (idx >= 0) {
      arr.splice(idx, 1)
    } else {
      arr.push(value)
    }
    // 触发响应式（数组原地修改需要重新赋值）
    filterState.value = { ...filterState.value }
  }

  /** 切换过滤面板展开/折叠 */
  function toggleFilterPanel(): void {
    isFilterPanelOpen.value = !isFilterPanelOpen.value
  }

  /** 清除所有过滤条件 */
  function clearAllFilters(): void {
    filterState.value = {
      methods: [],
      statusGroups: [],
      contentTypes: [],
      durationRanges: [],
      sizeRanges: [],
      clientIps: [],
      graphQLOperations: [],
    }
  }

  /**
   * 移除某个维度的整组过滤条件
   * @param category 要清除的维度
   */
  function removeFilterGroup<K extends keyof FilterState>(category: K): void {
    filterState.value = {
      ...filterState.value,
      [category]: [],
    }
  }

  // ===== 会话管理 Actions =====

  /**
   * 保存当前录制中的数据为一个命名会话
   * @param name 会话名称
   */
  async function saveCurrentSession(name: string): Promise<void> {
    if (requests.value.length === 0) {
      throw new Error('当前没有请求数据，无法保存会话')
    }

    const firstReq = requests.value[0]
    const lastReq = requests.value[requests.value.length - 1]

    const session: Omit<CaptureSession, 'id' | 'createdAt'> = {
      name,
      startTime: firstReq.capturedAt,
      endTime: lastReq.capturedAt,
      requestCount: requests.value.length,
      filtersJson: JSON.stringify(filterState.value),
      viewMode: viewMode.value,
      domainFiltersJson: JSON.stringify(domainFilters.value),
    }

    const result = await ipc.session.save({
      session,
      requests: JSON.parse(JSON.stringify(requests.value)),
    })
    if (!result.success) {
      throw new Error(result.error || '保存会话失败')
    }

    // 刷新会话列表
    await loadSessions()
  }

  /**
   * 从数据库加载指定会话的请求数据并恢复 UI 状态
   * @param sessionId 会话 ID
   */
  async function loadSession(sessionId: number): Promise<void> {
    const result = await ipc.session.loadRequests(sessionId)
    if (!result.success || !result.requests) {
      throw new Error(result.error || '加载会话失败')
    }

    // 停止 flush 定时器，清除旧数据
    stopFlushTimer()
    clearRequests()

    // 加载请求到内存（DB 请求已经是 CaptureRequest 格式）
    const loadedRequests = result.requests
    requests.value = loadedRequests
    rebuildIndexMap()

    // 设置当前会话 ID
    currentSessionId.value = sessionId

    // 恢复会话的 UI 状态
    const session = sessions.value.find((s) => s.id === sessionId)
    if (session) {
      // 恢复视图模式
      viewMode.value = session.viewMode || 'group'

      // 恢复过滤条件
      if (session.filtersJson) {
        try {
          filterState.value = JSON.parse(session.filtersJson)
        } catch {}
      }

      // 恢复域名过滤
      if (session.domainFiltersJson) {
        try {
          domainFilters.value = JSON.parse(session.domainFiltersJson)
        } catch {}
      }
    }

    // 重启 flush 定时器
    startFlushTimer()
  }

  /**
   * 加载会话列表
   */
  async function loadSessions(): Promise<void> {
    const result = await ipc.session.list()
    if (result.success && result.sessions) {
      sessions.value = result.sessions
    }
  }

  /**
   * 删除会话
   * @param sessionId 会话 ID
   */
  async function deleteSession(sessionId: number): Promise<void> {
    const result = await ipc.session.delete(sessionId)
    if (!result.success) {
      throw new Error(result.error || '删除会话失败')
    }
    // 如果删除的是当前加载的会话，清除当前会话 ID
    if (currentSessionId.value === sessionId) {
      currentSessionId.value = null
    }
    await loadSessions()
  }

  /**
   * 重命名会话
   * @param sessionId 会话 ID
   * @param newName 新名称
   */
  async function renameSession(sessionId: number, newName: string): Promise<void> {
    const result = await ipc.session.rename(sessionId, newName)
    if (!result.success) {
      throw new Error(result.error || '重命名会话失败')
    }
    await loadSessions()
  }

  /**
   * 切换回实时模式（清空加载的会话数据）
   */
  function exitSession(): void {
    currentSessionId.value = null
    clearRequests()
    filterState.value = {
      methods: [],
      statusGroups: [],
      contentTypes: [],
      durationRanges: [],
      sizeRanges: [],
      clientIps: [],
      graphQLOperations: [],
    }
    domainFilters.value = []
    viewMode.value = 'group'
  }

  return {
    // ===== 既有 State =====
    requests,
    selectedRequest,
    checkedRequests,
    domainFilters,
    isRecording,
    proxyStatus,
    proxyPort,
    localIp,
    compareResult,
    streamingText,
    diffResult,
    loadingStates,
    deviceAliases,
    viewMode,
    searchQuery,
    collapsedDomains,
    expandedPathKeys,
    domainSortMode,
    // ===== 新增 State =====
    filterState,
    isFilterPanelOpen,
    sessions,
    currentSessionId,
    // ===== 既有 Computed =====
    filteredRequests,
    totalCount,
    filteredCount,
    checkedCount,
    canCompare,
    groupedTreeRequests,
    flatTreeRows,
    pathTreeRequests,
    flatPathRows,
    displayRows,
    getDeviceName,
    // ===== 新增 Computed =====
    hasActiveFilters,
    activeFilterCount,
    availableClientIps,
    preAdvancedFilterCount,
    advancedFilteredCount,
    // ===== 既有 Actions =====
    addRequest,
    insertAiReplayRequest,
    clearRequests,
    removeRequest,
    selectRequest,
    toggleCheck,
    startRecording,
    stopRecording,
    toggleRecording,
    doCompare,
    appendStreamChunk,
    setCompareResult,
    doExport,
    loadProxyStatus,
    loadDeviceAliases,
    subscribeToNewRequests,
    subscribeToStreamEvents,
    toggleViewMode,
    setViewMode,
    setSearchQuery,
    toggleDomainExpand,
    isDomainExpanded,
    setDomainSortMode,
    expandAllDomains,
    collapseAllDomains,
    togglePathExpand,
    isPathExpanded,
    expandAllPaths,
    collapseAllPaths,
    /** 手动刷新缓冲（调试用） */
    flushPending,
    /** 销毁 store（清理定时器） */
    destroy: stopFlushTimer,
    // ===== 新增 Actions =====
    toggleFilter,
    toggleFilterPanel,
    clearAllFilters,
    removeFilterGroup,
    // ===== 会话管理 Actions =====
    saveCurrentSession,
    loadSession,
    loadSessions,
    deleteSession,
    renameSession,
    exitSession,
  }
})
