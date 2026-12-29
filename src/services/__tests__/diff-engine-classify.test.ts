/**
 * 阶段 1：数组业务键对齐、差异分级、Prompt 预算。
 * 运行：npx vitest run src/services/__tests__/diff-engine-classify.test.ts
 */
import { describe, it, expect } from 'vitest'
import { buildIgnoreRuleFromDiffEntry, classifyDelta, computeDiff, serializeDiffForPrompt } from '../diff-engine'
import type { CaptureRequest } from '../types'

function makePair(bodyA: unknown, bodyB: unknown): { a: CaptureRequest; b: CaptureRequest } {
  const base = {
    id: 'a',
    method: 'POST' as const,
    url: 'https://api.example.com/order',
    path: '/order',
    host: 'api.example.com',
    statusCode: 200,
    duration: 1,
    requestHeaders: { 'Content-Type': 'application/json' },
    requestBody: '{}',
    responseHeaders: { 'Content-Type': 'application/json' },
    responseBody: '{}',
    clientIp: '10.0.0.1',
    deviceName: 'DeviceA',
    capturedAt: '',
    isRecorded: false,
    selected: false,
    checked: false,
  }
  return {
    a: { ...base, responseBody: JSON.stringify(bodyA) },
    b: { ...base, id: 'b', responseBody: JSON.stringify(bodyB) },
  }
}

describe('数组按业务键对齐', () => {
  it('同一 sku 换序后只保留真正变化的字段', () => {
    const { a, b } = makePair(
      { items: [{ sku: 'A', price: 10 }, { sku: 'B', price: 20 }] },
      { items: [{ sku: 'B', price: 20 }, { sku: 'A', price: 12 }] },
    )
    const diff = computeDiff(a, b)
    const paths = (diff.responseBody.delta || []).map((d: { path: string }) => d.path)
    expect(paths).toEqual(['items[sku=A].price'])
    expect(diff.responseBody.delta[0].oldValue).toBe(10)
    expect(diff.responseBody.delta[0].newValue).toBe(12)
  })

  it('键值重复时退回按下标比较', () => {
    const { a, b } = makePair(
      { items: [{ sku: 'A', price: 1 }, { sku: 'A', price: 2 }] },
      { items: [{ sku: 'A', price: 3 }, { sku: 'A', price: 4 }] },
    )
    const paths = (computeDiff(a, b).responseBody.delta || []).map((d: { path: string }) => d.path)
    expect(paths).toContain('items[0].price')
    expect(paths).toContain('items[1].price')
  })

  it('没有稳定键的字符串数组仍按下标比较', () => {
    const { a, b } = makePair(['a', 'b'], ['b', 'a'])
    const paths = (computeDiff(a, b).responseBody.delta || []).map((d: { path: string }) => d.path)
    expect(paths).toEqual(['[0]', '[1]'])
  })
})

describe('数值相等不产生差异', () => {
  it('"14.03" 与 14.030 没有 delta', () => {
    const { a, b } = makePair({ price: '14.03' }, { price: 14.03 })
    expect(computeDiff(a, b).responseBody.delta).toEqual([])
  })

  it('类型不同且数值不等时注明精度或类型', () => {
    const { a, b } = makePair({ price: '14.03' }, { price: 14.05 })
    const delta = computeDiff(a, b).responseBody.delta[0]
    expect(delta.note).toBe('精度或类型')
    expect(delta.path).toBe('price')
  })

  it('非金额字段的 "1001" 与 1001 仍然是差异', () => {
    const { a, b } = makePair({ orderId: '1001' }, { orderId: 1001 })
    const delta = computeDiff(a, b).responseBody.delta[0]
    expect(delta.path).toBe('orderId')
    expect(delta.oldValue).toBe('1001')
    expect(delta.newValue).toBe(1001)
  })

  it('金额字段不把科学计数法当成同一数字', () => {
    const { a, b } = makePair({ price: '1e2' }, { price: 100 })
    expect(computeDiff(a, b).responseBody.delta).toHaveLength(1)
  })
})

describe('分级与 Prompt 预算', () => {
  it('200 条 traceId 之后的 price 仍出现在送给模型的文本里', () => {
    const bodyA: Record<string, unknown> = { price: 10 }
    const bodyB: Record<string, unknown> = { price: 12 }
    for (let i = 0; i < 200; i++) {
      bodyA[`row${i}`] = { traceId: `a${i}` }
      bodyB[`row${i}`] = { traceId: `b${i}` }
    }
    const { a, b } = makePair(bodyA, bodyB)
    const text = serializeDiffForPrompt(computeDiff(a, b), 200)
    expect(text).toContain('[业务差异]')
    expect(text).toContain('price: 10 → 12')
    expect(text).toContain('[噪声] 200 处已省略')
    expect(text).not.toContain('traceId: "a0"')
  })

  it('traceId 是噪声，price 是业务，普通字段是可疑', () => {
    expect(classifyDelta({ path: 'data.traceId', type: 'modified', dimension: 'response-body' })).toBe('noise')
    expect(classifyDelta({ path: 'items[sku=A].price', type: 'modified', dimension: 'response-body' })).toBe('business')
    expect(classifyDelta({ path: 'data.currency', type: 'modified', dimension: 'response-body' })).toBe('suspect')
    expect(classifyDelta({ path: 'x-request-id', type: 'modified', dimension: 'response-header' })).toBe('noise')
    expect(classifyDelta({ path: 'items[sku=A]', type: 'added', dimension: 'response-body' })).toBe('business')
  })

  it('状态码差异写进分级文本，纯噪声不再把请求头算成不同', () => {
    const { a, b } = makePair({ traceId: 'a' }, { traceId: 'b' })
    a.statusCode = 200
    a.requestHeaders = { 'X-Request-Id': 'req-1' }
    b.statusCode = 400
    b.requestHeaders = { 'X-Request-Id': 'req-2' }
    const diff = computeDiff(a, b)
    expect(diff.overview.different).toContain('Status Code')
    expect(diff.overview.different).not.toContain('Request Headers')
    expect(diff.overview.same).toContain('Request Headers')
    expect(diff.requestHeaders.modified).toHaveLength(1)
    expect(diff.overview.stats.requestHeaders.modified).toBe(0)

    const text = serializeDiffForPrompt(diff, 200)
    expect(text).toContain('~ 状态码: 200 → 400')
    expect(text).toContain('[业务差异]')
    expect(text).toContain('有业务差异')
    expect(text).not.toContain('不同: Request Headers')
    expect(text).toContain('[噪声] 2 处已省略')
  })

  it('整行差异不能忽略成数组名', () => {
    expect(buildIgnoreRuleFromDiffEntry({ category: 'body', path: 'items[sku=A]' })).toBe('')
  })
})
