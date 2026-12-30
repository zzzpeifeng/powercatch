import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type {
  AgentConversation,
  AgentHistoryItem,
  AgentReplayProposal,
  CaptureRequest,
} from '../services/types'
import { ipc } from '../services/ipc'
import { userAskedToReadCode } from '../services/agent-intent'
import { useRequestStore } from './request-store'
import { useSettingsStore } from './settings-store'

const HISTORY_LIMIT = 50

function emptyConversation(): AgentConversation {
  const stamp = new Date().toISOString()
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: '新对话',
    messages: [],
    references: [],
    pendingConfirm: null,
    repoToolsEnabled: false,
    cloneConfirmed: false,
    clonePath: '',
    createdAt: stamp,
    updatedAt: stamp,
  }
}

function cloneRequest(request: CaptureRequest): CaptureRequest {
  return JSON.parse(JSON.stringify(request))
}

export const useAgentStore = defineStore('agent', () => {
  const requestStore = useRequestStore()
  const settingsStore = useSettingsStore()

  const panelOpen = ref(true)
  const current = ref<AgentConversation>(emptyConversation())
  const history = ref<AgentHistoryItem[]>([])
  const streamingText = ref('')
  const streamingThinking = ref('')
  const streamingTools = ref<string[]>([])
  const running = ref(false)
  const error = ref('')
  const showHistory = ref(false)
  const repoFormVisible = ref(false)
  const repoForm = ref({
    repoUrl: '',
    branch: 'main',
    accessToken: '',
    authMethod: 'http' as 'http' | 'ssh',
  })
  const inputFocusNonce = ref(0)
  const pendingHistorySwitch = ref<null | (() => Promise<void>)>(null)
  let activeTurn: Promise<unknown> | null = null
  let acceptStream = false

  const canSend = computed(() => Boolean(settingsStore.apiKey) && !running.value && !current.value.pendingConfirm)

  function persistCurrent(): Promise<unknown> {
    current.value.updatedAt = new Date().toISOString()
    return ipc.agent.saveConversation(current.value, true)
  }

  async function refreshHistory(): Promise<void> {
    const result = await ipc.agent.listHistory()
    if (result.success) history.value = result.history ?? []
  }

  function syncReferences(): void {
    const liveIds = new Set(requestStore.requests.map((item) => item.id))
    current.value.references = current.value.references.map((ref) => {
      const live = requestStore.requests.find((item) => item.id === ref.requestId)
      if (live) {
        return { requestId: ref.requestId, inList: true, snapshot: cloneRequest(live) }
      }
      return { ...ref, inList: liveIds.has(ref.requestId) ? ref.inList : false }
    })
  }

  watch(
    () => requestStore.requests.map((item) => `${item.id}:${item.statusCode}:${item.responseBody?.length ?? 0}`).join('|'),
    () => {
      syncReferences()
    },
  )

  async function loadState(): Promise<void> {
    const result = await ipc.agent.loadState()
    if (result.success && result.current) {
      current.value = result.current
      history.value = result.history ?? []
      syncReferences()
    }
    if (!settingsStore.apiKey) {
      error.value = '请先在设置页面配置 API Key'
    }
    try {
      const settings = await ipc.settings.getAll()
      const config = settings?.aiCodeAnalysisConfig
      if (config) {
        repoForm.value = {
          repoUrl: config.repoUrl || '',
          branch: config.branch || 'main',
          accessToken: config.accessToken || '',
          authMethod: config.authMethod || 'http',
        }
      }
    } catch {
      // ignore
    }
  }

  function addReference(request: CaptureRequest): void {
    if (current.value.references.some((ref) => ref.requestId === request.id)) return
    current.value.references.push({
      requestId: request.id,
      inList: true,
      snapshot: cloneRequest(request),
    })
    persistCurrent()
  }

  function removeReference(requestId: string): void {
    current.value.references = current.value.references.filter((ref) => ref.requestId !== requestId)
    persistCurrent()
  }

  function clearReferences(): void {
    current.value.references = []
    persistCurrent()
  }

  function openPanel(): void {
    panelOpen.value = true
  }

  function togglePanel(): void {
    panelOpen.value = !panelOpen.value
  }

  function focusInput(): void {
    panelOpen.value = true
    inputFocusNonce.value += 1
  }

  async function ensureHistorySlot(): Promise<boolean> {
    const listed = await ipc.agent.listHistory()
    const count = listed.historyCount ?? listed.history?.length ?? 0
    if (count < HISTORY_LIMIT) return true
    const ok = window.confirm('历史对话已满 50 份，删除最旧的一份后才能切换。是否删除？')
    if (!ok) return false
    if (listed.oldestId) {
      await ipc.agent.deleteHistory(listed.oldestId)
    }
    return true
  }

  async function settleActiveTurn(): Promise<void> {
    if (running.value) {
      await ipc.agent.stop()
    }
    if (activeTurn) {
      try {
        await activeTurn
      } catch {
        // 切换对话时等待当前轮结束即可
      }
    }
    running.value = false
  }

  async function archiveCurrentIfNeeded(): Promise<boolean> {
    const hasContent = running.value
      || Boolean(current.value.pendingConfirm)
      || current.value.messages.length > 0
      || current.value.references.length > 0
    if (hasContent) {
      const allowed = await ensureHistorySlot()
      if (!allowed) return false
    }
    await settleActiveTurn()
    current.value.pendingConfirm = null
    if (current.value.messages.length > 0 || current.value.references.length > 0) {
      await ipc.agent.saveConversation(current.value, false)
    }
    return true
  }

  async function archiveCurrentAndStartNew(): Promise<boolean> {
    const archived = await archiveCurrentIfNeeded()
    if (!archived) return false
    current.value = emptyConversation()
    streamingText.value = ''
    streamingThinking.value = ''
    streamingTools.value = []
    error.value = ''
    await persistCurrent()
    await refreshHistory()
    return true
  }

  async function startNewConversation(): Promise<void> {
    await archiveCurrentAndStartNew()
  }

  async function openHistory(id: string): Promise<boolean> {
    const archived = await archiveCurrentIfNeeded()
    if (!archived) return false
    const loaded = await ipc.agent.getConversation(id)
    if (!loaded.success || !loaded.conversation) return false
    current.value = loaded.conversation
    current.value.pendingConfirm = null
    syncReferences()
    error.value = ''
    await persistCurrent()
    await refreshHistory()
    showHistory.value = false
    return true
  }

  async function deleteHistory(id: string): Promise<void> {
    await ipc.agent.deleteHistory(id)
    await refreshHistory()
  }

  async function clearHistory(): Promise<void> {
    await ipc.agent.clearHistory()
    history.value = []
  }

  async function saveRepoConfig(): Promise<void> {
    await ipc.settings.saveAll({
      aiCodeAnalysisConfig: {
        repoUrl: repoForm.value.repoUrl,
        branch: repoForm.value.branch,
        accessToken: repoForm.value.accessToken,
        authMethod: repoForm.value.authMethod,
        cloneDir: '',
        repoUrlHistory: repoForm.value.repoUrl ? [repoForm.value.repoUrl] : [],
      },
    })
    repoFormVisible.value = false
  }

  async function send(text: string): Promise<void> {
    const content = text.trim()
    if (!content) return
    if (!settingsStore.apiKey) {
      error.value = '请先在设置页面配置 API Key'
      return
    }
    if (running.value || current.value.pendingConfirm) {
      error.value = '上一轮还在进行'
      return
    }

    error.value = ''
    if (userAskedToReadCode(content)) {
      current.value.repoToolsEnabled = true
      const settings = await ipc.settings.getAll()
      if (!settings?.aiCodeAnalysisConfig?.repoUrl) {
        repoFormVisible.value = true
      }
    }

    running.value = true
    beginStream()
    const turn = (async () => {
      const result = await ipc.agent.send({
        conversation: JSON.parse(JSON.stringify(current.value)),
        requests: JSON.parse(JSON.stringify(requestStore.requests)),
        userText: content,
      })
      running.value = false
      if (result.conversation) current.value = result.conversation
      resetStream()
      if (!result.success) error.value = result.error || '发送失败'
      await persistCurrent()
    })()
    activeTurn = turn
    try {
      await turn
    } finally {
      if (activeTurn === turn) activeTurn = null
    }
  }

  async function confirmPending(edited?: AgentReplayProposal): Promise<void> {
    const pending = current.value.pendingConfirm
    if (!pending) return

    if (pending.kind === 'clone') {
      running.value = true
      beginStream()
      const turn = (async () => {
        const result = await ipc.agent.resume({
          conversation: JSON.parse(JSON.stringify(current.value)),
          requests: JSON.parse(JSON.stringify(requestStore.requests)),
          action: 'confirm',
        })
        running.value = false
        if (result.conversation) current.value = result.conversation
        resetStream()
        await persistCurrent()
      })()
      activeTurn = turn
      try {
        await turn
      } finally {
        if (activeTurn === turn) activeTurn = null
      }
      return
    }

    const proposal = edited ?? pending.proposal
    if (!proposal) return

    running.value = true
    beginStream()
    const turn = (async () => {
      let replayResult
      try {
        replayResult = await ipc.request.replay({
          method: proposal.method,
          url: proposal.url,
          requestHeaders: proposal.requestHeaders,
          requestBody: proposal.requestBody,
        })
      } catch (err: any) {
        replayResult = {
          success: false,
          error: err?.message || '重放失败',
        }
      }

      let replayRequestId: string | undefined
      if (replayResult.success) {
        const written = requestStore.insertAiReplayRequest({
          method: proposal.method,
          url: proposal.url,
          requestHeaders: proposal.requestHeaders,
          requestBody: proposal.requestBody,
          statusCode: replayResult.statusCode ?? null,
          duration: replayResult.duration ?? null,
          responseHeaders: replayResult.responseHeaders ?? {},
          responseBody: replayResult.responseBody ?? '',
        })
        replayRequestId = written.id
        const hidden = !requestStore.filteredRequests.some((item) => item.id === written.id)
        if (hidden) {
          current.value.messages.push({
            id: `msg-${Date.now()}`,
            role: 'assistant',
            content: '已写回列表，但当前过滤条件下这条 AI 重放记录不可见。',
            createdAt: new Date().toISOString(),
          })
        }
      } else {
        current.value.messages.push({
          id: `msg-${Date.now()}`,
          role: 'assistant',
          content: `请求发送失败：${replayResult.error || '未知错误'}。没有写回列表。`,
          createdAt: new Date().toISOString(),
        })
      }

      const result = await ipc.agent.resume({
        conversation: JSON.parse(JSON.stringify(current.value)),
        requests: JSON.parse(JSON.stringify(requestStore.requests)),
        action: 'confirm',
        editedProposal: proposal,
        replayResult,
        replayRequestId,
      })
      running.value = false
      if (result.conversation) current.value = result.conversation
      resetStream()
      if (!result.success) error.value = result.error || '继续对话失败'
      await persistCurrent()
    })()
    activeTurn = turn
    try {
      await turn
    } finally {
      if (activeTurn === turn) activeTurn = null
    }
  }

  async function rejectPending(): Promise<void> {
    if (!current.value.pendingConfirm) return
    running.value = true
    beginStream()
    const turn = (async () => {
      const result = await ipc.agent.resume({
        conversation: JSON.parse(JSON.stringify(current.value)),
        requests: JSON.parse(JSON.stringify(requestStore.requests)),
        action: 'reject',
      })
      running.value = false
      if (result.conversation) current.value = result.conversation
      resetStream()
      await persistCurrent()
    })()
    activeTurn = turn
    try {
      await turn
    } finally {
      if (activeTurn === turn) activeTurn = null
    }
  }

  async function stop(): Promise<void> {
    await ipc.agent.stop()
  }

  async function compareChecked(): Promise<void> {
    if (requestStore.checkedRequests.length !== 2) return
    openPanel()
    addReference(requestStore.checkedRequests[0])
    addReference(requestStore.checkedRequests[1])
    await send(`请对比已勾选的两条请求：${requestStore.checkedRequests[0].id} 和 ${requestStore.checkedRequests[1].id}`)
  }

  function beginStream(): void {
    streamingText.value = ''
    streamingThinking.value = ''
    streamingTools.value = []
    acceptStream = true
  }

  function resetStream(): void {
    acceptStream = false
    streamingText.value = ''
    streamingThinking.value = ''
    streamingTools.value = []
  }

  function appendStreamChunk(chunk: string): void {
    if (!acceptStream) return
    streamingText.value += chunk
  }

  function handleAgentEvent(event: { type?: string; delta?: string; name?: string }): void {
    if (!acceptStream) return
    if (event?.type === 'round') {
      streamingText.value = ''
      if (streamingThinking.value && !streamingThinking.value.endsWith('\n\n')) {
        streamingThinking.value += '\n\n'
      }
      return
    }
    if (event?.type === 'thinking' && event.delta) {
      streamingThinking.value += event.delta
      return
    }
    if (event?.type === 'tool' && event.name) {
      streamingTools.value = [...streamingTools.value, event.name]
    }
  }

  return {
    panelOpen,
    current,
    history,
    streamingText,
    streamingThinking,
    streamingTools,
    running,
    error,
    showHistory,
    repoFormVisible,
    repoForm,
    inputFocusNonce,
    canSend,
    loadState,
    addReference,
    removeReference,
    clearReferences,
    openPanel,
    togglePanel,
    focusInput,
    archiveCurrentAndStartNew,
    startNewConversation,
    openHistory,
    deleteHistory,
    clearHistory,
    saveRepoConfig,
    send,
    confirmPending,
    rejectPending,
    stop,
    compareChecked,
    appendStreamChunk,
    handleAgentEvent,
    persistCurrent,
    refreshHistory,
  }
})
