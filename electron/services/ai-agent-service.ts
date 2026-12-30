/**
 * PowerCatch AI Agent 运行时
 * Responses API 思考循环、工具回传、打码上下文、确认暂停、仓库工具开关
 */
import OpenAI from 'openai'
import type { BrowserWindow } from 'electron'
import type {
  AgentConversation,
  AgentReplayProposal,
  AgentResumePayload,
  AgentTurnResult,
  CaptureRequest,
  HttpMethod,
} from '../../src/services/types'
import { redactBody, redactHeaders, redactText, redactUrl, truncateForModel } from '../../src/services/agent-redact'
import { computeDiff } from '../../src/services/diff-engine'
import { AIAgentToolExecutor } from './ai-agent-tool-executor'
import { cloneRepoWithProgress, checkGitAvailability } from './repo-service'
import * as sqlite from '../db/sqlite'

const MAX_TOOL_ROUNDS = 16
const REPO_TOOLS = new Set([
  'list_directory',
  'read_file',
  'search_code',
  'get_file_tree',
  'get_callers',
  'get_struct_fields',
  'locate_route',
  'clone_repo',
])

type StreamSink = {
  chunk: (text: string) => void
  event: (payload: Record<string, unknown>) => void
}

type ResponseInputItem = Record<string, unknown>

const LEGACY_DEEPSEEK_MODELS = new Set([
  '',
  'deepseek-chat',
  'deepseek-reasoner',
  'deepseek-v4-flash',
  'deepseek-v4-flash-vision-exp',
])

let abortController: AbortController | null = null
let running = false
let stopAfterReplay = false

function nowIso(): string {
  return new Date().toISOString()
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function headerRecord(headers: CaptureRequest['requestHeaders']): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers || {})) {
    if (Array.isArray(value)) next[key] = value.join(', ')
    else if (value !== undefined) next[key] = String(value)
  }
  return next
}

function summarizeRequest(request: CaptureRequest, source: string) {
  const reqBody = truncateForModel(redactBody(request.requestBody))
  const resBody = truncateForModel(redactBody(request.responseBody))
  return {
    source,
    id: request.id,
    method: request.method,
    url: redactUrl(request.url),
    path: request.path,
    host: request.host,
    statusCode: request.statusCode,
    duration: request.duration,
    isWebSocket: !!request.isWebSocket,
    isGraphQL: !!request.isGraphQL,
    isAiReplay: !!request.isAiReplay,
    requestHeaders: redactHeaders(request.requestHeaders),
    requestBody: reqBody.text,
    requestBodyTruncated: reqBody.truncated,
    responseHeaders: redactHeaders(request.responseHeaders),
    responseBody: resBody.text,
    responseBodyTruncated: resBody.truncated,
  }
}

function inferOriginalRequest(
  originalId: string | undefined,
  requests: CaptureRequest[],
  conversation: AgentConversation,
): { request: CaptureRequest; source: string } | null {
  if (originalId) return findRequest(originalId, requests, conversation)

  const liveRefs = conversation.references
    .filter((item) => item.inList)
    .map((item) => findRequest(item.requestId, requests, conversation))
    .filter((item): item is { request: CaptureRequest; source: string } => Boolean(item))
  if (liveRefs.length === 1) return liveRefs[0]
  if (requests.length === 1) return { request: requests[0], source: '当前列表' }
  return null
}

function findRequest(
  id: string,
  requests: CaptureRequest[],
  conversation: AgentConversation,
): { request: CaptureRequest; source: string } | null {
  const live = requests.find((item) => item.id === id)
  if (live) return { request: live, source: '当前列表' }
  const ref = conversation.references.find((item) => item.requestId === id)
  if (ref) return { request: ref.snapshot, source: '对话快照' }
  return null
}

function buildSystemPrompt(conversation: AgentConversation): string {
  return [
    '你是 PowerCatch 抓包工具里的接口助手。用中文回答。',
    '回答可以使用 Markdown，例如标题、列表、表格、引用和代码块。',
    '你可以检索当前抓包列表和对话引用/快照，解释请求，对比两条请求，提出改参后的重放。',
    '每一次对外 HTTP 请求都必须调用 propose_replay，等待用户确认。不要声称已经发出请求。',
    '基于某条已有请求改参或换主机时，propose_replay 必须带 originalRequestId。',
    'WebSocket 只能解释，不能重放。GraphQL 按普通 HTTP 处理。',
    '不要修改断点、Rewrite、Map、Cookie 或其他抓包规则。',
    conversation.repoToolsEnabled
      ? '用户已明确要求看代码。可以在克隆完成后使用仓库工具。优先用用户点名的请求；若引用里只有一条，用这一条；若有多条引用或无法唯一确定，先问用户要看哪一条。定位不到时如实说明，不要编造。先写链路说明；curl 和 Python 断言等用户追问再生成。'
      : '用户还没有明确要求看代码。不要尝试克隆仓库或读取代码文件。',
    '发给你的请求头、查询参数和报文密钥字段已经打码。不要猜测被打码的原文。',
    '引用了请求时写明来源是当前列表还是对话快照。',
    '重放完成后：有原响应就比较差异并给出下一步（再改、再打、或可以停）；没有原请求就说明没有对照基准。',
  ].join('\n')
}

function toolDefs(repoEnabled: boolean): OpenAI.Chat.Completions.ChatCompletionTool[] {
  const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
      type: 'function',
      function: {
        name: 'list_requests',
        description: '列出当前抓包列表和当前对话快照中的请求摘要',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '按 path、host、method 过滤的关键字' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_request',
        description: '读取一条请求的打码详情',
        parameters: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'compute_diff',
        description: '对比两条请求的结构化差异',
        parameters: {
          type: 'object',
          properties: {
            leftId: { type: 'string' },
            rightId: { type: 'string' },
          },
          required: ['leftId', 'rightId'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'propose_replay',
        description: '提议一条待用户确认的 HTTP 请求。调用后必须停止，等待确认。',
        parameters: {
          type: 'object',
          properties: {
            method: { type: 'string' },
            url: { type: 'string' },
            requestHeaders: { type: 'object' },
            requestBody: { type: 'string' },
            originalRequestId: { type: 'string' },
            reason: { type: 'string' },
          },
          required: ['method', 'url'],
        },
      },
    },
  ]

  if (repoEnabled) {
    tools.push(
      {
        type: 'function',
        function: {
          name: 'clone_repo',
          description: '在用户确认仓库地址和分支后克隆或更新仓库',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function',
        function: {
          name: 'locate_route',
          description: '按请求 path/method 在 Go、Java、Python、Node.js 仓库中搜索路由和处理器',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              method: { type: 'string' },
            },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'list_directory',
          description: '列出仓库目录',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: '读取仓库文件',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'search_code',
          description: '在仓库中搜索关键字',
          parameters: {
            type: 'object',
            properties: {
              keyword: { type: 'string' },
              filePattern: { type: 'string' },
            },
            required: ['keyword'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'get_file_tree',
          description: '获取仓库文件树',
          parameters: { type: 'object', properties: {} },
        },
      },
    )
  }

  return tools
}

function endpointHost(apiUrl: string): string {
  try {
    return new URL(apiUrl).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function isDeepSeekEndpoint(apiUrl: string): boolean {
  return endpointHost(apiUrl).endsWith('deepseek.com')
}

export function agentBaseURL(apiUrl: string): string {
  if (isDeepSeekEndpoint(apiUrl)) return 'https://api.deepseek.com'
  return apiUrl || 'https://api.openai.com/v1'
}

export function resolveAgentModel(modelName: string, apiUrl: string): string {
  const model = (modelName || '').trim()
  if (isDeepSeekEndpoint(apiUrl) && LEGACY_DEEPSEEK_MODELS.has(model)) return 'deepseek-flash'
  return model || (isDeepSeekEndpoint(apiUrl) ? 'deepseek-flash' : 'gpt-4o')
}

function supportsThinking(model: string, apiUrl: string): boolean {
  if (isDeepSeekEndpoint(apiUrl)) return true
  return /^(o[1-9]|gpt-5)|reasoner|deepseek-(flash|v4|reasoner)/i.test(model)
}

function responseTools(repoEnabled: boolean) {
  return toolDefs(repoEnabled).map((tool) => ({
    type: 'function' as const,
    name: tool.function.name,
    description: tool.function.description || '',
    parameters: (tool.function.parameters || { type: 'object', properties: {} }) as Record<string, unknown>,
    strict: false,
  }))
}

function reasoningTextFromItem(item: any): string {
  if (!item || typeof item !== 'object') return ''
  if (typeof item.content === 'string') return item.content
  if (Array.isArray(item.content)) {
    const text = item.content.map((part: any) => part?.text || '').join('')
    if (text) return text
  }
  if (Array.isArray(item.summary)) {
    return item.summary.map((part: any) => part?.text || '').join('\n')
  }
  return ''
}

function messageTextFromItem(item: any): string {
  if (!item) return ''
  if (typeof item.content === 'string') return item.content
  if (!Array.isArray(item.content)) return ''
  return item.content
    .filter((part: any) => part?.type === 'output_text' || part?.type === 'text' || typeof part?.text === 'string')
    .map((part: any) => part.text || '')
    .join('')
}

function reasoningInputItem(text: string, providerItem?: string): ResponseInputItem {
  if (providerItem) {
    try {
      const parsed = JSON.parse(providerItem)
      if (parsed && parsed.type === 'reasoning') {
        const next = { ...parsed }
        delete next.status
        if (!reasoningTextFromItem(next) && text) {
          next.content = [{ type: 'reasoning_text', text }]
        }
        return next
      }
    } catch {
      // 旧记录没有可回传的原始推理项时，按正文重建
    }
  }
  return {
    type: 'reasoning',
    content: [{ type: 'reasoning_text', text }],
  }
}

function storedReasoningItem(item: any, text: string): string {
  const next = item && typeof item === 'object' ? { ...item } : { type: 'reasoning' }
  delete next.status
  next.type = 'reasoning'
  if (!reasoningTextFromItem(next) && text) {
    next.content = [{ type: 'reasoning_text', text }]
  }
  return JSON.stringify(next)
}

function parseArgs(raw: string): any {
  try {
    return JSON.parse(raw || '{}')
  } catch {
    return {}
  }
}

export async function executeAgentTool(
  name: string,
  args: any,
  conversation: AgentConversation,
  requests: CaptureRequest[],
  mainWindow: BrowserWindow | null,
): Promise<{ result: unknown; pause?: AgentConversation['pendingConfirm'] }> {
  if (REPO_TOOLS.has(name) && !conversation.repoToolsEnabled) {
    return { result: { success: false, error: '用户尚未明确要求看代码，仓库工具不可用' } }
  }

  if (name === 'list_requests') {
    const query = String(args.query || '').toLowerCase()
    const live = requests.map((item) => ({
      source: '当前列表',
      id: item.id,
      method: item.method,
      path: item.path,
      host: item.host,
      statusCode: item.statusCode,
      isWebSocket: !!item.isWebSocket,
      isAiReplay: !!item.isAiReplay,
    }))
    const snaps = conversation.references
      .filter((ref) => !requests.some((item) => item.id === ref.requestId))
      .map((ref) => ({
        source: '对话快照',
        id: ref.requestId,
        method: ref.snapshot.method,
        path: ref.snapshot.path,
        host: ref.snapshot.host,
        statusCode: ref.snapshot.statusCode,
        isWebSocket: !!ref.snapshot.isWebSocket,
        isAiReplay: !!ref.snapshot.isAiReplay,
      }))
    const all = [...live, ...snaps].filter((item) => {
      if (!query) return true
      return `${item.method} ${item.path} ${item.host}`.toLowerCase().includes(query)
    })
    return { result: { count: all.length, requests: all.slice(0, 80) } }
  }

  if (name === 'get_request') {
    const found = findRequest(String(args.id || ''), requests, conversation)
    if (!found) return { result: { success: false, error: '找不到该请求' } }
    return { result: summarizeRequest(found.request, found.source) }
  }

  if (name === 'compute_diff') {
    const left = findRequest(String(args.leftId || ''), requests, conversation)
    const right = findRequest(String(args.rightId || ''), requests, conversation)
    if (!left || !right) return { result: { success: false, error: '对比双方都必须能找到' } }
    const diff = computeDiff(left.request, right.request)
    return {
      result: {
        left: { id: left.request.id, source: left.source, path: left.request.path },
        right: { id: right.request.id, source: right.source, path: right.request.path },
        overview: diff.overview,
      },
    }
  }

  if (name === 'propose_replay') {
    const originalId = args.originalRequestId ? String(args.originalRequestId) : undefined
    const original = inferOriginalRequest(originalId, requests, conversation)
    const proposedUrl = String(args.url || original?.request.url || '')
    if (original?.request.isWebSocket || /^wss?:\/\//i.test(proposedUrl)) {
      return { result: { success: false, error: 'WebSocket 第一版不能重放' } }
    }

    let headers = (args.requestHeaders || {}) as Record<string, string>
    let body = typeof args.requestBody === 'string' ? args.requestBody : ''
    let url = String(args.url || '')
    if (original) {
      // 模型看到的是打码内容；若它沿用打码占位，回填原文
      const originalHeaders = headerRecord(original.request.requestHeaders)
      const merged: Record<string, string> = { ...originalHeaders }
      for (const [key, value] of Object.entries(headers)) {
        if (value === '***' && originalHeaders[key]) merged[key] = originalHeaders[key]
        else merged[key] = String(value)
      }
      headers = merged
      if (!body || body.includes('***')) {
        body = original.request.requestBody || body
      }
      if (!url) url = original.request.url
      if (url.includes('***')) url = original.request.url
    }

    const proposal: AgentReplayProposal = {
      id: makeId('replay'),
      method: String(args.method || original?.request.method || 'GET').toUpperCase() as HttpMethod,
      url,
      requestHeaders: headers,
      requestBody: body,
      originalRequestId: original?.request.id,
      originalUrl: original?.request.url,
      reason: args.reason ? String(args.reason) : '',
    }
    conversation.pendingConfirm = { kind: 'replay', proposal }
    return {
      result: { success: true, paused: true, message: '已提交确认，等待用户确认后才会发出' },
      pause: conversation.pendingConfirm,
    }
  }

  if (name === 'clone_repo') {
    const git = await checkGitAvailability()
    if (!git.available) {
      return { result: { success: false, error: git.error || '未检测到 Git，请先安装 Git' } }
    }
    const settings = sqlite.getAllSettings()
    const config = settings.aiCodeAnalysisConfig
    if (!config?.repoUrl || !config.branch) {
      return { result: { success: false, error: '还没有可用的仓库配置，请先在对话栏填写' } }
    }
    if (!conversation.cloneConfirmed) {
      conversation.pendingConfirm = {
        kind: 'clone',
        repoUrl: config.repoUrl,
        branch: config.branch,
      }
      return {
        result: { success: true, paused: true, message: '等待用户确认仓库地址和分支' },
        pause: conversation.pendingConfirm,
      }
    }
    if (!mainWindow) {
      return { result: { success: false, error: '窗口不可用，无法克隆' } }
    }
    const info = await cloneRepoWithProgress(
      {
        repoUrl: config.repoUrl,
        branch: config.branch,
        accessToken: config.accessToken || '',
        authMethod: config.authMethod || 'http',
        cloneDir: config.cloneDir,
      },
      mainWindow,
    )
    conversation.clonePath = info.clonePath
    return { result: { success: true, clonePath: info.clonePath, projectType: info.projectType } }
  }

  if (!conversation.clonePath) {
    return { result: { success: false, error: '仓库尚未克隆，请先确认并克隆' } }
  }

  const executor = new AIAgentToolExecutor(conversation.clonePath)

  if (name === 'locate_route') {
    const pathValue = String(args.path || '')
    const method = String(args.method || '')
    const segment = pathValue.split('/').filter(Boolean).slice(-1)[0] || pathValue
    const searches = [
      executor.executeTool('search_code', { keyword: pathValue }),
      executor.executeTool('search_code', { keyword: segment }),
    ]
    if (method) {
      searches.push(executor.executeTool('search_code', { keyword: `${method}.*${segment}` }))
    }
    const results = await Promise.all(searches)
    return {
      result: {
        languageHint: '按 Go / Java / Python / Node.js 路由特征搜索，找不到时请如实说明',
        path: pathValue,
        method,
        matches: results.map((item) => item.result ?? item.error),
      },
    }
  }

  const repoResult = await executor.executeTool(name, args)
  return { result: repoResult }
}

async function readResponseStream(
  stream: AsyncIterable<any>,
  sink: StreamSink,
  signal: AbortSignal,
): Promise<{ reasoning: string; content: string; output: any[] }> {
  let reasoning = ''
  let content = ''
  const items: any[] = []
  let completed: any = null

  for await (const event of stream) {
    if (signal.aborted) break
    const type = String(event?.type || '')
    const delta = typeof event?.delta === 'string' ? event.delta : ''

    if (
      delta
      && (
        type === 'response.reasoning_text.delta'
        || type === 'response.reasoning.delta'
        || type === 'response.reasoning_summary_text.delta'
        || type === 'response.reasoning_summary.delta'
      )
    ) {
      reasoning += delta
      sink.event({ type: 'thinking', delta })
      continue
    }

    if (type === 'response.output_text.delta' && delta) {
      content += delta
      sink.chunk(delta)
      continue
    }

    if (type === 'response.output_item.done' && event.item) {
      items.push(event.item)
      continue
    }

    if (type === 'response.completed' || type === 'response.incomplete') {
      completed = event.response
      continue
    }

    if (type === 'response.failed') {
      throw new Error(event.response?.error?.message || '模型响应失败')
    }
  }

  const completedOutput = Array.isArray(completed?.output) ? completed.output : []
  const output = completedOutput.length > 0 ? completedOutput : items
  if (!reasoning) {
    reasoning = output.filter((item) => item?.type === 'reasoning').map(reasoningTextFromItem).join('\n')
    if (reasoning) sink.event({ type: 'thinking', delta: reasoning })
  }
  if (!content) {
    content = output.filter((item) => item?.type === 'message').map(messageTextFromItem).join('')
    if (content) sink.chunk(content)
  }

  return { reasoning, content, output }
}

function appendReasoningMessage(conversation: AgentConversation, text: string, item?: any): void {
  if (!text.trim() && !item) return
  conversation.messages.push({
    id: makeId('think'),
    role: 'reasoning',
    content: text,
    createdAt: nowIso(),
    providerItem: storedReasoningItem(item, text),
  })
}

async function runLoop(
  conversation: AgentConversation,
  requests: CaptureRequest[],
  packed: { instructions: string; input: ResponseInputItem[] },
  sink: StreamSink,
  mainWindow: BrowserWindow | null,
): Promise<AgentTurnResult> {
  const settings = sqlite.getAllSettings()
  if (!settings.apiKey) {
    return { success: false, status: 'error', conversation, error: '请先在设置页面配置 API Key' }
  }

  const apiUrl = settings.apiUrl || 'https://api.openai.com/v1'
  const model = resolveAgentModel(settings.modelName || '', apiUrl)
  const client = new OpenAI({
    apiKey: settings.apiKey,
    baseURL: agentBaseURL(apiUrl),
  })

  const input = packed.input
  abortController = new AbortController()
  running = true
  let partialAssistant = ''
  let partialReasoning = ''

  const keepPartial = () => {
    if (partialReasoning.trim()) {
      const last = conversation.messages[conversation.messages.length - 1]
      if (!(last?.role === 'reasoning' && last.content === partialReasoning)) {
        appendReasoningMessage(conversation, partialReasoning)
      }
    }
    if (!partialAssistant.trim()) return
    const last = conversation.messages[conversation.messages.length - 1]
    if (last?.role === 'assistant' && last.content === partialAssistant) return
    conversation.messages.push({
      id: makeId('msg'),
      role: 'assistant',
      content: partialAssistant,
      createdAt: nowIso(),
    })
    conversation.updatedAt = nowIso()
  }

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (abortController.signal.aborted) {
        keepPartial()
        return { success: true, status: 'stopped', conversation }
      }

      sink.event({ type: 'round', round: round + 1 })
      const request: Record<string, unknown> = {
        model,
        instructions: packed.instructions,
        input,
        tools: responseTools(conversation.repoToolsEnabled),
        tool_choice: 'auto',
        stream: true,
      }
      if (supportsThinking(model, apiUrl)) {
        request.reasoning = { effort: 'high' }
        if (!isDeepSeekEndpoint(apiUrl)) {
          request.include = ['reasoning.encrypted_content']
          request.store = false
        }
      }

      const stream = await client.responses.create(request as any, { signal: abortController.signal })
      const parsed = await readResponseStream(stream as AsyncIterable<any>, sink, abortController.signal)
      partialReasoning = parsed.reasoning
      partialAssistant = parsed.content

      if (abortController.signal.aborted) {
        keepPartial()
        return { success: true, status: 'stopped', conversation }
      }

      const reasoningItem = parsed.output.find((item) => item?.type === 'reasoning')
      if (parsed.reasoning.trim() || reasoningItem) {
        appendReasoningMessage(conversation, parsed.reasoning, reasoningItem)
        input.push(reasoningInputItem(parsed.reasoning, storedReasoningItem(reasoningItem, parsed.reasoning)))
      }

      const toolCalls = parsed.output
        .filter((item) => item?.type === 'function_call' && item.name)
        .map((item) => ({
          id: String(item.call_id || item.id || makeId('tool')),
          name: String(item.name),
          arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {}),
        }))

      if (toolCalls.length === 0) {
        if (parsed.content.trim()) {
          conversation.messages.push({
            id: makeId('msg'),
            role: 'assistant',
            content: parsed.content,
            createdAt: nowIso(),
          })
        } else if (!parsed.reasoning.trim()) {
          conversation.messages.push({
            id: makeId('msg'),
            role: 'assistant',
            content: '这一轮没有得到可用回复，请再问一次。',
            createdAt: nowIso(),
          })
        }
        conversation.updatedAt = nowIso()
        conversation.pendingConfirm = null
        partialAssistant = ''
        partialReasoning = ''
        return { success: true, status: 'done', conversation }
      }

      if (parsed.content.trim()) {
        conversation.messages.push({
          id: makeId('msg'),
          role: 'assistant',
          content: parsed.content,
          createdAt: nowIso(),
          toolCalls,
        })
        input.push({ role: 'assistant', content: redactText(parsed.content) })
      } else {
        conversation.messages.push({
          id: makeId('msg'),
          role: 'assistant',
          content: '',
          createdAt: nowIso(),
          toolCalls,
        })
      }
      partialAssistant = ''
      partialReasoning = ''

      for (const call of toolCalls) {
        input.push({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        })
      }

      let paused = false
      for (const call of toolCalls) {
        sink.event({ type: 'tool', name: call.name })
        let executed: { result: unknown; pause?: AgentConversation['pendingConfirm'] }
        if (paused) {
          executed = { result: { success: false, error: '等待用户确认，本轮后续工具未执行' } }
        } else {
          try {
            executed = await executeAgentTool(call.name, parseArgs(call.arguments), conversation, requests, mainWindow)
          } catch (error: any) {
            executed = { result: { success: false, error: error?.message || '工具执行失败' } }
          }
        }
        const output = JSON.stringify(executed.result)
        input.push({
          type: 'function_call_output',
          call_id: call.id,
          output,
        })
        conversation.messages.push({
          id: makeId('tool'),
          role: 'tool',
          content: output,
          createdAt: nowIso(),
          toolName: call.name,
          toolCallId: call.id,
        })
        if (executed.pause) {
          paused = true
          sink.event({ type: 'pending', pending: executed.pause })
        }
      }

      if (paused) {
        conversation.updatedAt = nowIso()
        return { success: true, status: 'paused', conversation }
      }
    }

    conversation.messages.push({
      id: makeId('msg'),
      role: 'assistant',
      content: '已达到本轮工具调用上限，请把问题拆小后再问。',
      createdAt: nowIso(),
    })
    conversation.updatedAt = nowIso()
    return { success: true, status: 'done', conversation }
  } catch (error: any) {
    if (abortController?.signal.aborted || error?.name === 'AbortError') {
      keepPartial()
      return { success: true, status: 'stopped', conversation }
    }
    const message = error?.message || 'Agent 调用失败'
    const hint = /404|not found|responses/i.test(message)
      ? `${message}。Agent 需要支持 Responses API 的接口。`
      : message
    return { success: false, status: 'error', conversation, error: hint }
  } finally {
    running = false
  }
}

export function conversationToResponseInput(
  conversation: AgentConversation,
  requests: CaptureRequest[],
): { instructions: string; input: ResponseInputItem[] } {
  const refs = conversation.references.map((ref) => {
    const live = requests.find((item) => item.id === ref.requestId)
    const request = live ?? ref.snapshot
    return summarizeRequest(request, live ? '当前列表' : '对话快照')
  })

  const instructions = [
    buildSystemPrompt(conversation),
    '先思考再行动。需要事实时先调用工具，拿到结果后继续推理，再给出结论。',
    `当前引用（已打码）：${JSON.stringify(refs)}\n当前列表请求数：${requests.length}`,
  ].join('\n')

  const input: ResponseInputItem[] = []
  for (const message of conversation.messages) {
    if (message.role === 'user') {
      input.push({ role: 'user', content: redactText(message.content) })
      continue
    }
    if (message.role === 'reasoning') {
      input.push(reasoningInputItem(message.content, message.providerItem))
      continue
    }
    if (message.role === 'assistant') {
      if (message.content.trim()) {
        input.push({ role: 'assistant', content: redactText(message.content) })
      }
      for (const call of message.toolCalls || []) {
        input.push({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments: call.arguments,
        })
      }
      continue
    }
    if (message.role === 'tool') {
      if (message.toolCallId) {
        input.push({
          type: 'function_call_output',
          call_id: message.toolCallId,
          output: message.content,
        })
      } else {
        input.push({
          role: 'user',
          content: redactText(`工具 ${message.toolName || ''} 结果：${message.content}`),
        })
      }
    }
  }
  return { instructions, input }
}

export function isAgentRunning(): boolean {
  return running
}

export function stopAgent(): void {
  stopAfterReplay = true
  abortController?.abort()
}

export async function sendAgentTurn(
  conversation: AgentConversation,
  requests: CaptureRequest[],
  userText: string,
  sink: StreamSink,
  mainWindow: BrowserWindow | null,
): Promise<AgentTurnResult> {
  if (running) {
    return { success: false, status: 'error', conversation, error: '上一轮还在进行' }
  }
  stopAfterReplay = false
  conversation.messages.push({
    id: makeId('msg'),
    role: 'user',
    content: userText,
    createdAt: nowIso(),
  })
  conversation.updatedAt = nowIso()
  if (!conversation.title || conversation.title === '新对话') {
    conversation.title = userText.slice(0, 24) || '新对话'
  }
  const packed = conversationToResponseInput(conversation, requests)
  return runLoop(conversation, requests, packed, sink, mainWindow)
}

export async function resumeAgentTurn(
  payload: AgentResumePayload,
  sink: StreamSink,
  mainWindow: BrowserWindow | null,
): Promise<AgentTurnResult> {
  if (running) {
    return { success: false, status: 'error', conversation: payload.conversation, error: '上一轮还在进行' }
  }

  const conversation = payload.conversation
  const pending = conversation.pendingConfirm
  conversation.pendingConfirm = null

  let resumeNote = ''
  if (pending?.kind === 'clone') {
    if (payload.action === 'confirm') {
      conversation.cloneConfirmed = true
      resumeNote = '用户已确认仓库地址和分支，可以克隆。'
    } else {
      resumeNote = '用户拒绝了克隆仓库。'
    }
  } else if (pending?.kind === 'replay') {
    if (payload.action === 'reject') {
      resumeNote = '用户拒绝发出这条请求。'
    } else {
      const result = payload.replayResult
      if (!result?.success) {
        resumeNote = `请求发送失败：${result?.error || '未知错误'}。没有写回列表。`
      } else {
        const original = pending.proposal?.originalRequestId
          ? findRequest(pending.proposal.originalRequestId, payload.requests, conversation)
          : null
        resumeNote = [
          `请求已发出。状态码 ${result.statusCode}，耗时 ${result.duration}ms。`,
          `响应体（打码截断）：${truncateForModel(redactBody(result.responseBody || '')).text}`,
          original
            ? '存在原请求，请给出与原响应的差异和下一步。'
            : '没有原请求，请说明没有对照基准，并给出下一步。',
          payload.replayRequestId ? `写回列表的请求 ID：${payload.replayRequestId}` : '',
        ].join('\n')
      }
    }
  }

  conversation.messages.push({
    id: makeId('msg'),
    role: 'user',
    content: resumeNote,
    createdAt: nowIso(),
  })

  if (stopAfterReplay) {
    conversation.updatedAt = nowIso()
    return { success: true, status: 'stopped', conversation }
  }

  try {
    const packed = conversationToResponseInput(conversation, payload.requests)
    return await runLoop(conversation, payload.requests, packed, sink, mainWindow)
  } catch (error: any) {
    return { success: false, status: 'error', conversation, error: error?.message || '继续对话失败' }
  }
}

export function createEmptyConversation(): AgentConversation {
  const stamp = nowIso()
  return {
    id: makeId('conv'),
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
