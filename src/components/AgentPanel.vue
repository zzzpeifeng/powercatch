<template>
  <aside class="agent-panel">
    <header class="agent-header">
      <div class="agent-title">
        <AiSparkIcon :size="16" />
        Agent
      </div>
      <div class="agent-actions">
        <button type="button" class="btn btn-ghost btn-sm" @click="agentStore.showHistory = !agentStore.showHistory">历史</button>
        <button type="button" class="btn btn-ghost btn-sm" @click="agentStore.startNewConversation()">新对话</button>
        <button type="button" class="btn btn-ghost btn-sm" @click="agentStore.togglePanel()">收起</button>
      </div>
    </header>

    <div v-if="agentStore.showHistory" class="agent-history">
      <div class="history-toolbar">
        <span>历史对话</span>
        <button type="button" class="btn btn-ghost btn-sm" @click="agentStore.clearHistory()">清空</button>
      </div>
      <div v-if="agentStore.history.length === 0" class="muted">暂无历史</div>
      <div v-for="item in agentStore.history" :key="item.id" class="history-item">
        <button type="button" class="history-open" @click="agentStore.openHistory(item.id)">
          <strong>{{ item.title }}</strong>
          <span>{{ item.messageCount }} 条</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" @click="agentStore.deleteHistory(item.id)">删除</button>
      </div>
    </div>

    <div v-if="requestStore.checkedCount === 2" class="compare-bar">
      <button type="button" class="btn btn-secondary btn-sm" @click="agentStore.compareChecked()">
        <AiSparkIcon :size="14" />
        对比已勾选的两条
      </button>
    </div>

    <div v-if="agentStore.current.references.length > 0" class="ref-bar">
      <div class="ref-head">
        <span>引用 {{ agentStore.current.references.length }}</span>
        <button type="button" class="btn btn-ghost btn-sm" @click="agentStore.clearReferences()">清空引用</button>
      </div>
      <div v-for="refItem in agentStore.current.references" :key="refItem.requestId" class="ref-chip">
        <span>{{ refItem.snapshot.method }} {{ refItem.snapshot.path }}</span>
        <span v-if="!refItem.inList" class="muted">已不在当前列表</span>
        <button type="button" @click="agentStore.removeReference(refItem.requestId)">×</button>
      </div>
    </div>

    <div v-if="agentStore.repoFormVisible" class="repo-form">
      <div class="muted">看代码前请填写仓库配置</div>
      <input v-model="agentStore.repoForm.repoUrl" class="field" placeholder="仓库 URL" />
      <input v-model="agentStore.repoForm.branch" class="field" placeholder="分支" />
      <input v-model="agentStore.repoForm.accessToken" class="field" type="password" placeholder="Access Token" />
      <select v-model="agentStore.repoForm.authMethod" class="field">
        <option value="http">HTTP Token</option>
        <option value="ssh">SSH</option>
      </select>
      <button type="button" class="btn btn-primary btn-sm" @click="agentStore.saveRepoConfig()">保存配置</button>
    </div>

    <div ref="messageBox" class="agent-messages">
      <div v-if="!settingsStore.apiKey" class="empty-hint">请先在设置页面配置 API Key，然后才能发送。</div>
      <div v-else-if="agentStore.current.messages.length === 0 && !agentStore.streamingText && !agentStore.streamingThinking" class="empty-hint">
        可以直接提问。选中请求会把报文加入引用。
      </div>
      <div
        v-for="message in visibleMessages"
        :key="message.id"
        class="msg"
        :class="message.role"
      >
        <div v-if="message.role === 'user' || message.role === 'assistant'" class="msg-role">
          <AiSparkIcon v-if="message.role === 'assistant'" :size="12" />
          {{ roleLabel(message.role) }}
        </div>
        <div v-if="message.role === 'user'" class="msg-bubble user-bubble">{{ displayContent(message.content) }}</div>
        <details v-else-if="message.role === 'reasoning'" class="think-block">
          <summary>思考</summary>
          <pre>{{ displayContent(message.content) }}</pre>
        </details>
        <div v-else-if="message.role === 'tool'" class="tool-step">
          调用 {{ message.toolName || '工具' }}
        </div>
        <div
          v-else
          class="msg-bubble assistant-bubble md-content"
          v-html="renderAssistant(message.content)"
          @click="onMarkdownClick"
        />
      </div>
      <div v-if="agentStore.streamingThinking" class="msg reasoning">
        <details class="think-block" open>
          <summary>思考中</summary>
          <pre>{{ displayContent(agentStore.streamingThinking) }}</pre>
        </details>
      </div>
      <div v-for="(toolName, index) in agentStore.streamingTools" :key="`${toolName}-${index}`" class="msg tool">
        <div class="tool-step">调用 {{ toolName }}</div>
      </div>
      <div v-if="agentStore.streamingText" class="msg assistant">
        <div class="msg-role">
          <AiSparkIcon :size="12" />
          Agent
        </div>
        <div
          class="msg-bubble assistant-bubble md-content"
          v-html="renderAssistant(agentStore.streamingText)"
          @click="onMarkdownClick"
        />
      </div>
    </div>

    <div v-if="pendingReplay" class="confirm-card">
      <div class="confirm-title">确认发出请求</div>
      <div v-if="hostChanged" class="host-warn">目标主机已改为 {{ nextHost }}</div>
      <div v-if="changeSummary.length" class="muted">改动：{{ changeSummary.join('；') }}</div>
      <label>Method</label>
      <select v-model="editProposal.method" class="field">
        <option v-for="method in methods" :key="method" :value="method">{{ method }}</option>
      </select>
      <label>URL</label>
      <input v-model="editProposal.url" class="field" />
      <label>Headers <button type="button" class="link" @click="showSecrets = !showSecrets">{{ showSecrets ? '打码' : '展开原文' }}</button></label>
      <textarea v-model="headersText" class="field area" rows="5" />
      <label>Body</label>
      <textarea v-model="editProposal.requestBody" class="field area" rows="5" />
      <div class="confirm-actions">
        <button type="button" class="btn btn-primary btn-sm" @click="confirmReplay">确认发出</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="agentStore.rejectPending()">拒绝</button>
      </div>
    </div>

    <div v-else-if="agentStore.current.pendingConfirm?.kind === 'clone'" class="confirm-card">
      <div class="confirm-title">确认克隆仓库</div>
      <div>仓库：{{ agentStore.current.pendingConfirm.repoUrl }}</div>
      <div>分支：{{ agentStore.current.pendingConfirm.branch }}</div>
      <div class="confirm-actions">
        <button type="button" class="btn btn-primary btn-sm" @click="agentStore.confirmPending()">确认克隆</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="agentStore.rejectPending()">拒绝</button>
      </div>
    </div>

    <div v-if="agentStore.error" class="agent-error">{{ agentStore.error }}</div>

    <footer class="agent-input">
      <div class="composer" :class="{ 'is-disabled': !settingsStore.apiKey }">
        <textarea
          ref="inputRef"
          v-model="draft"
          class="composer-input"
          rows="1"
          :disabled="!settingsStore.apiKey"
          placeholder="询问当前抓包数据，或明确说看代码"
          @keydown.enter.exact.prevent="submit"
          @input="resizeComposer"
        />
        <div class="composer-bar">
          <button
            v-if="agentStore.running"
            type="button"
            class="composer-action"
            aria-label="停止"
            @click="agentStore.stop()"
          >
            <span class="stop-mark" />
          </button>
          <button
            v-else
            type="button"
            class="composer-action"
            aria-label="发送"
            :disabled="!agentStore.canSend || !draft.trim()"
            @click="submit"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 12.5V3.8M4.7 6.8 8 3.5l3.3 3.3" />
            </svg>
          </button>
        </div>
      </div>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import AiSparkIcon from './AiSparkIcon.vue'
import { useAgentStore } from '../stores/agent-store'
import { useRequestStore } from '../stores/request-store'
import { useSettingsStore } from '../stores/settings-store'
import { ipc } from '../services/ipc'
import { redactBody, redactHeaders, redactText, redactUrl, restoreCollapsedReplayFields } from '../services/agent-redact'
import { hostsDiffer, extractHost } from '../services/agent-intent'
import { renderMarkdown } from '../utils/markdown'
import type { AgentReplayProposal, HttpMethod } from '../services/types'

const agentStore = useAgentStore()
const requestStore = useRequestStore()
const settingsStore = useSettingsStore()

const draft = ref('')
const showSecrets = ref(false)
const messageBox = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLTextAreaElement | null>(null)
const methods: HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']

const editProposal = reactive<AgentReplayProposal>({
  id: '',
  method: 'GET',
  url: '',
  requestHeaders: {},
  requestBody: '',
})
const headersText = ref('{}')

const pendingReplay = computed(() => agentStore.current.pendingConfirm?.kind === 'replay')
const visibleMessages = computed(() => agentStore.current.messages.filter((item) => {
  if (item.role === 'system') return false
  if (item.role === 'assistant' && !item.content.trim()) return false
  if (item.role === 'reasoning' && !item.content.trim()) return false
  return true
}))

const nextHost = computed(() => extractHost(editProposal.url))

function resolveOriginalRequest() {
  const proposal = agentStore.current.pendingConfirm?.proposal
  const originalId = proposal?.originalRequestId
  if (originalId) {
    return requestStore.requests.find((item) => item.id === originalId)
      ?? agentStore.current.references.find((item) => item.requestId === originalId)?.snapshot
      ?? null
  }
  const liveRefs = agentStore.current.references.filter((item) => item.inList)
  if (liveRefs.length === 1) return liveRefs[0].snapshot
  if (requestStore.requests.length === 1) return requestStore.requests[0]
  return null
}

const originalUrlForCard = computed(() => {
  const proposal = agentStore.current.pendingConfirm?.proposal
  if (proposal?.originalUrl) return proposal.originalUrl
  return resolveOriginalRequest()?.url
})

const hostChanged = computed(() => {
  if (hostsDiffer(originalUrlForCard.value, editProposal.url)) return true
  const next = nextHost.value
  if (!next) return false
  const knownHosts = new Set(
    agentStore.current.references
      .filter((item) => item.inList)
      .map((item) => extractHost(item.snapshot.url))
      .filter(Boolean),
  )
  if (knownHosts.size === 0) {
    for (const item of requestStore.requests) {
      const host = extractHost(item.url)
      if (host) knownHosts.add(host)
    }
  }
  return knownHosts.size > 0 && ![...knownHosts].includes(next)
})

const changeSummary = computed(() => {
  const original = resolveOriginalRequest()
  if (!original) {
    const next = nextHost.value
    const knownHosts = new Set(
      agentStore.current.references
        .filter((item) => item.inList)
        .map((item) => extractHost(item.snapshot.url))
        .filter(Boolean),
    )
    if (next && knownHosts.size > 0 && ![...knownHosts].includes(next)) return ['URL 已修改']
    return [] as string[]
  }
  const proposal = agentStore.current.pendingConfirm?.proposal
  const currentUrl = proposal && !showSecrets.value && editProposal.url === redactUrl(proposal.url)
    ? proposal.url
    : editProposal.url
  const currentBody = proposal && !showSecrets.value && editProposal.requestBody === redactBody(proposal.requestBody)
    ? proposal.requestBody
    : editProposal.requestBody
  const changes: string[] = []
  if (original.method !== editProposal.method) changes.push(`方法 ${original.method} → ${editProposal.method}`)
  if (original.url !== currentUrl) changes.push('URL 已修改')
  if ((original.requestBody || '') !== (currentBody || '')) changes.push('请求体已修改')
  if (JSON.stringify(original.requestHeaders || {}) !== JSON.stringify(proposal?.requestHeaders || {})) {
    changes.push('请求头已修改')
  }
  return changes
})

watch(
  () => agentStore.current.pendingConfirm,
  (pending) => {
    showSecrets.value = false
    if (pending?.kind === 'replay' && pending.proposal) {
      Object.assign(editProposal, JSON.parse(JSON.stringify(pending.proposal)))
      headersText.value = JSON.stringify(redactHeaders(pending.proposal.requestHeaders), null, 2)
      editProposal.url = redactUrl(pending.proposal.url)
      editProposal.requestBody = redactBody(pending.proposal.requestBody)
    }
  },
  { immediate: true },
)

watch(showSecrets, (open) => {
  const proposal = agentStore.current.pendingConfirm?.proposal
  if (!proposal) return
  headersText.value = JSON.stringify(open ? proposal.requestHeaders : redactHeaders(proposal.requestHeaders), null, 2)
  if (!open) {
    editProposal.url = redactUrl(proposal.url)
    editProposal.requestBody = redactBody(proposal.requestBody)
  } else {
    editProposal.url = proposal.url
    editProposal.requestBody = proposal.requestBody
  }
})

watch(() => agentStore.inputFocusNonce, async () => {
  await nextTick()
  inputRef.value?.focus()
  resizeComposer()
})

watch(draft, async () => {
  await nextTick()
  resizeComposer()
})

function resizeComposer(): void {
  const el = inputRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 140)}px`
}

watch(
  () => [agentStore.current.messages.length, agentStore.streamingText, agentStore.streamingThinking, agentStore.streamingTools.length],
  async () => {
    await nextTick()
    if (messageBox.value) messageBox.value.scrollTop = messageBox.value.scrollHeight
  },
)

function roleLabel(role: string): string {
  if (role === 'user') return '我'
  if (role === 'assistant') return 'Agent'
  if (role === 'reasoning') return '思考'
  if (role === 'tool') return '工具'
  return role
}

function displayContent(content: string): string {
  return redactText(content)
}

function renderAssistant(content: string): string {
  return renderMarkdown(redactText(content))
}

function onMarkdownClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  const anchor = target?.closest('a')
  if (!anchor) return
  const href = anchor.getAttribute('href') || ''
  if (!/^https?:\/\//i.test(href)) return
  event.preventDefault()
  void ipc.system.openUrl(href)
}

async function submit(): Promise<void> {
  const text = draft.value
  draft.value = ''
  await agentStore.send(text)
}

async function confirmReplay(): Promise<void> {
  let headers = editProposal.requestHeaders
  try {
    headers = JSON.parse(headersText.value)
  } catch {
    agentStore.error = 'Headers 需要是 JSON'
    return
  }
  const original = agentStore.current.pendingConfirm?.proposal
  if (!showSecrets.value && original) {
    const restored = restoreCollapsedReplayFields(
      {
        url: original.url,
        requestHeaders: original.requestHeaders as Record<string, unknown>,
        requestBody: original.requestBody,
      },
      {
        url: editProposal.url,
        requestHeaders: headers as Record<string, unknown>,
        requestBody: editProposal.requestBody,
      },
    )
    editProposal.url = restored.url
    editProposal.requestBody = restored.requestBody
    headers = restored.requestHeaders
  }
  await agentStore.confirmPending({
    ...editProposal,
    requestHeaders: headers,
  })
}

let offChunk: (() => void) | null = null
let offEvent: (() => void) | null = null

onMounted(async () => {
  await agentStore.loadState()
  offChunk = ipc.agent.onStreamChunk((chunk) => agentStore.appendStreamChunk(chunk))
  offEvent = ipc.agent.onEvent((event) => agentStore.handleAgentEvent(event))
})

onUnmounted(() => {
  offChunk?.()
  offEvent?.()
  void agentStore.persistCurrent()
})
</script>

<style scoped>
.agent-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  background: var(--surface);
}
.agent-header, .history-toolbar, .ref-head, .confirm-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.agent-header, .agent-history, .compare-bar, .ref-bar, .repo-form, .confirm-card, .agent-error {
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
}
.agent-input {
  padding: 8px 10px 12px;
  border-top: 1px solid var(--line);
  background: var(--surface);
}
.composer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 8px 8px 12px;
  border: 1px solid var(--line-strong);
  border-radius: 18px;
  background: var(--surface);
  box-shadow: var(--shadow-1);
}
.composer:focus-within {
  border-color: var(--accent);
  box-shadow: var(--focus);
}
.composer.is-disabled {
  background: var(--surface-2);
}
.composer-input {
  width: 100%;
  min-height: 24px;
  max-height: 140px;
  padding: 2px 4px 0 0;
  border: 0;
  resize: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
}
.composer-input::placeholder { color: var(--text-3); }
.composer-input:disabled { color: var(--text-3); }
.composer-bar {
  display: flex;
  justify-content: flex-end;
}
.composer-action {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: linear-gradient(135deg, #f472b6 0%, #a78bfa 34%, #60a5fa 68%, #22d3ee 100%);
  color: #ffffff;
  box-shadow: 0 1px 2px rgba(96, 165, 250, 0.28);
  cursor: pointer;
}
.composer-action svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.composer-action:hover {
  background: linear-gradient(135deg, #fb7ec0 0%, #b79cff 34%, #7ab4fb 68%, #4ae0f0 100%);
}
.composer-action:disabled {
  background: var(--surface-3);
  color: var(--text-3);
  box-shadow: none;
  cursor: default;
}
.stop-mark {
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: currentColor;
}
.agent-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.agent-messages {
  flex: 1;
  overflow: auto;
  padding: 10px;
}
.msg {
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
}
.msg.user { align-items: flex-end; }
.msg.assistant { align-items: flex-start; }
.msg-role {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--text-3);
  margin-bottom: 4px;
}
.msg-bubble {
  max-width: 92%;
  word-break: break-word;
}
.user-bubble {
  padding: 8px 12px;
  border-radius: 16px 16px 4px 16px;
  background: linear-gradient(135deg, #f472b6 0%, #8b7cf6 42%, #60a5fa 74%, #22d3ee 100%);
  color: #ffffff;
  white-space: pre-wrap;
  font-size: 13px;
  line-height: 1.5;
  box-shadow: 0 1px 2px rgba(96, 165, 250, 0.22);
}
.assistant-bubble {
  width: 100%;
  max-width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 4px 14px 14px 14px;
  background: var(--surface-2);
}
.think-block {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface-2);
  padding: 6px 8px;
}
.think-block summary {
  cursor: pointer;
  color: var(--text-3);
  font-size: 12px;
}
.think-block pre {
  margin: 6px 0 0;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-2, var(--text-3));
  font-size: 12px;
  line-height: 1.5;
  font-family: inherit;
}
.tool-step {
  font-size: 12px;
  color: var(--text-3);
}
.assistant-bubble :deep(p:last-child),
.assistant-bubble :deep(ul:last-child),
.assistant-bubble :deep(ol:last-child),
.assistant-bubble :deep(pre:last-child) {
  margin-bottom: 0;
}
.assistant-bubble :deep(h1),
.assistant-bubble :deep(h2),
.assistant-bubble :deep(h3) {
  margin-top: 0;
}
.ref-chip, .history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
}
.history-open {
  flex: 1;
  text-align: left;
  background: transparent;
  border: 0;
  color: inherit;
  cursor: pointer;
}
.field {
  width: 100%;
  margin: 4px 0 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--text);
  padding: 6px 8px;
}
.area { resize: vertical; font-family: var(--font-mono, ui-monospace, monospace); font-size: 12px; }
.muted, .empty-hint { color: var(--text-3); font-size: 12px; }
.host-warn { color: var(--warn); font-size: 12px; margin: 6px 0; }
.agent-error { color: var(--err); font-size: 12px; }
.link { border: 0; background: transparent; color: var(--accent-text); cursor: pointer; }
</style>
