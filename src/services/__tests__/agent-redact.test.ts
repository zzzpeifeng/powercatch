import { describe, expect, it } from 'vitest'
import { redactBody, redactHeaders, redactUrl, restoreCollapsedReplayFields } from '../agent-redact'
import { userAskedToReadCode } from '../agent-intent'

describe('agent-redact', () => {
  it('masks sensitive headers', () => {
    const headers = redactHeaders({
      Authorization: 'Bearer secret',
      Cookie: 'sid=abc',
      'Content-Type': 'application/json',
    })
    expect(headers.Authorization).toBe('***')
    expect(headers.Cookie).toBe('***')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('masks sensitive query params and json fields', () => {
    expect(redactUrl('https://api.example.com/v1?access_token=abcd&ok=1')).toContain('access_token=***')
    expect(redactBody('{"password":"p","name":"n"}')).toContain('"password":"***"')
    expect(redactBody('{"password":"p","name":"n"}')).toContain('"name":"n"')
  })

  it('restores collapsed secrets while keeping non-secret edits', () => {
    const restored = restoreCollapsedReplayFields(
      {
        url: 'https://api.example.com/login?access_token=secret-token',
        requestHeaders: { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json', Accept: 'application/json' },
        requestBody: '{"password":"p","name":"n"}',
      },
      {
        url: 'https://api.example.com/login?access_token=***',
        requestHeaders: { Authorization: '***', 'Content-Type': 'application/json', Accept: 'text/plain' },
        requestBody: '{"password":"***","name":"changed"}',
      },
    )
    expect(restored.url).toContain('access_token=secret-token')
    expect(restored.requestHeaders.Authorization).toBe('Bearer secret-token')
    expect(restored.requestHeaders.Accept).toBe('text/plain')
    expect(restored.requestBody).toContain('"password":"p"')
    expect(restored.requestBody).toContain('"name":"changed"')
  })
})

describe('agent-intent', () => {
  it('detects explicit code reading requests', () => {
    expect(userAskedToReadCode('请看代码，这个接口怎么实现')).toBe(true)
    expect(userAskedToReadCode('帮我改一下这个参数再重放')).toBe(false)
    expect(userAskedToReadCode('请只根据当前列表解释这条请求为什么返回 403，不要看代码。')).toBe(false)
    expect(userAskedToReadCode('不要只看报文，请看代码')).toBe(true)
  })
})
