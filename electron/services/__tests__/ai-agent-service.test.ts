import { describe, expect, it } from 'vitest'
import type { AgentConversation, CaptureRequest } from '../../../src/services/types'
import {
  conversationToResponseInput,
  createEmptyConversation,
  executeAgentTool,
  resolveAgentModel,
} from '../ai-agent-service'

function makeRequest(overrides: Partial<CaptureRequest> = {}): CaptureRequest {
  return {
    id: 'req-1',
    method: 'POST',
    url: 'https://api.example.com/login?access_token=secret-token',
    path: '/login',
    host: 'api.example.com',
    statusCode: 200,
    duration: 20,
    requestHeaders: {
      Authorization: 'Bearer secret-token',
      Cookie: 'sid=abc',
      'Content-Type': 'application/json',
    },
    requestBody: '{"password":"p","name":"n"}',
    responseHeaders: { 'Set-Cookie': 'sid=abc' },
    responseBody: '{"ok":true}',
    clientIp: '127.0.0.1',
    deviceName: 'local',
    capturedAt: new Date().toISOString(),
    isRecorded: true,
    selected: false,
    checked: false,
    ...overrides,
  }
}

function makeConversation(overrides: Partial<AgentConversation> = {}): AgentConversation {
  return {
    ...createEmptyConversation(),
    ...overrides,
  }
}

describe('AI Agent runtime', () => {
  it('rejects repo tools until the user explicitly asks to read code', async () => {
    const conversation = makeConversation({ repoToolsEnabled: false })
    const executed = await executeAgentTool('read_file', { path: 'main.go' }, conversation, [], null)
    expect(executed.result).toMatchObject({
      success: false,
      error: '用户尚未明确要求看代码，仓库工具不可用',
    })
  })

  it('pauses on propose_replay and restores original secrets when the model reused masks', async () => {
    const request = makeRequest()
    const conversation = makeConversation()
    const executed = await executeAgentTool(
      'propose_replay',
      {
        method: 'POST',
        url: 'https://api.example.com/login?access_token=***',
        requestHeaders: { Authorization: '***', 'Content-Type': 'application/json' },
        requestBody: '{"password":"***","name":"n"}',
        originalRequestId: request.id,
      },
      conversation,
      [request],
      null,
    )

    expect(executed.pause?.kind).toBe('replay')
    expect(executed.pause?.proposal?.requestHeaders.Authorization).toBe('Bearer secret-token')
    expect(executed.pause?.proposal?.requestBody).toContain('"password":"p"')
    expect(executed.pause?.proposal?.url).toContain('access_token=secret-token')
    expect(conversation.pendingConfirm?.kind).toBe('replay')
  })

  it('infers the only list request as original when originalRequestId is omitted', async () => {
    const request = makeRequest()
    const conversation = makeConversation()
    const executed = await executeAgentTool(
      'propose_replay',
      { method: 'GET', url: 'https://example.com/', requestHeaders: { accept: '*/*' } },
      conversation,
      [request],
      null,
    )
    expect(executed.pause?.proposal?.originalRequestId).toBe(request.id)
    expect(executed.pause?.proposal?.originalUrl).toBe(request.url)
  })

  it('refuses WebSocket replay proposals', async () => {
    const request = makeRequest({ isWebSocket: true, url: 'wss://api.example.com/ws' })
    const conversation = makeConversation()
    const executed = await executeAgentTool(
      'propose_replay',
      { method: 'GET', url: request.url, originalRequestId: request.id },
      conversation,
      [request],
      null,
    )
    expect(executed.result).toMatchObject({ success: false, error: 'WebSocket 第一版不能重放' })
    expect(executed.pause).toBeUndefined()
  })

  it('redacts secrets in model context and marks snapshot sources', () => {
    const request = makeRequest()
    const conversation = makeConversation({
      references: [{ requestId: request.id, inList: false, snapshot: request }],
      messages: [{
        id: 'msg-1',
        role: 'user',
        content: 'Authorization: Bearer secret-token',
        createdAt: new Date().toISOString(),
      }],
    })

    const packedInput = conversationToResponseInput(conversation, [])
    const packed = JSON.stringify(packedInput)
    expect(packed).toContain('对话快照')
    expect(packed).not.toContain('secret-token')
    expect(packed).not.toContain('Bearer secret-token')
    expect(packed).toContain('***')
  })

  it('passes reasoning and tool results back as Responses input items', () => {
    const conversation = makeConversation({
      messages: [
        { id: 'u1', role: 'user', content: '看这条请求', createdAt: new Date().toISOString() },
        {
          id: 'r1',
          role: 'reasoning',
          content: '先读取请求再判断',
          createdAt: new Date().toISOString(),
          providerItem: JSON.stringify({
            type: 'reasoning',
            content: [{ type: 'reasoning_text', text: '先读取请求再判断' }],
          }),
        },
        {
          id: 'a1',
          role: 'assistant',
          content: '',
          createdAt: new Date().toISOString(),
          toolCalls: [{ id: 'call-1', name: 'get_request', arguments: '{"id":"req-1"}' }],
        },
        {
          id: 't1',
          role: 'tool',
          content: '{"id":"req-1"}',
          createdAt: new Date().toISOString(),
          toolName: 'get_request',
          toolCallId: 'call-1',
        },
      ],
    })

    const packed = conversationToResponseInput(conversation, [])
    expect(packed.input).toEqual(expect.arrayContaining([
      { role: 'user', content: '看这条请求' },
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: '先读取请求再判断' }] },
      { type: 'function_call', call_id: 'call-1', name: 'get_request', arguments: '{"id":"req-1"}' },
      { type: 'function_call_output', call_id: 'call-1', output: '{"id":"req-1"}' },
    ]))
  })

  it('maps legacy DeepSeek chat models to the Responses thinking model', () => {
    expect(resolveAgentModel('deepseek-chat', 'https://api.deepseek.com/v1')).toBe('deepseek-flash')
    expect(resolveAgentModel('deepseek-v4-pro', 'https://api.deepseek.com')).toBe('deepseek-v4-pro')
    expect(resolveAgentModel('gpt-4o', 'https://api.openai.com/v1')).toBe('gpt-4o')
  })

  it('get_request returns redacted copies for the model', async () => {
    const request = makeRequest()
    const conversation = makeConversation()
    const executed = await executeAgentTool('get_request', { id: request.id }, conversation, [request], null)
    const packed = JSON.stringify(executed.result)
    expect(packed).toContain('***')
    expect(packed).not.toContain('Bearer secret-token')
    expect(packed).not.toContain('access_token=secret-token')
    expect(packed).not.toContain('"password":"p"')
  })
})
