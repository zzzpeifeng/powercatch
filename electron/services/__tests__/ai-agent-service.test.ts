import { describe, expect, it } from 'vitest'
import type { AgentConversation, CaptureRequest } from '../../../src/services/types'
import {
  conversationToMessages,
  createEmptyConversation,
  executeAgentTool,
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

    const messages = conversationToMessages(conversation, [])
    const packed = JSON.stringify(messages)
    expect(packed).toContain('对话快照')
    expect(packed).not.toContain('secret-token')
    expect(packed).not.toContain('Bearer secret-token')
    expect(packed).toContain('***')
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
