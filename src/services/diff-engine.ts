/**
 * Diff 对比引擎
 * 纯手写实现，不依赖外部 diff 库
 */
import type { CaptureRequest, DiffResult, HttpHeaders } from './types'

/**
 * 对比忽略规则（仅用户手动配置的规则有效）。
 * 原「内置确定性启发式忽略名单（BUILTIN_IGNORE_RULES）」已移除：
 * 改为对比完成后由 AI 分析并弹窗建议（见 IgnoreSuggestionsModal），不再自动应用静态名单。
 */

/** Headers 对比结果 */
export interface HeaderDiffResult {
  added: Record<string, string>
  removed: Record<string, string>
  modified: Array<{ key: string; old: string; new: string }>
}

/** Body 变更项 */
export interface BodyChange {
  value: string
  added?: boolean
  removed?: boolean
}

/** JSON 路径 delta 节点 */
export interface JsonDelta {
  path: string
  type: 'added' | 'removed' | 'modified'
  oldValue?: any
  newValue?: any
  /** 类型不同但两边都像数字时的说明 */
  note?: string
}

/** 差异分级：噪声不占 Prompt 预算，业务优先保留 */
export type DeltaSeverity = 'noise' | 'suspect' | 'business'

/** 分级所依据的对比维度 */
export type DeltaDimension =
  | 'status'
  | 'query'
  | 'request-header'
  | 'response-header'
  | 'request-body'
  | 'response-body'

/** 对象数组按此顺序尝试业务键；键值必须唯一才启用 */
const ARRAY_ALIGN_KEYS = ['sku', 'lineId', 'lineItemId', 'variantId', 'productId', 'code', 'id'] as const

const NOISE_HEADERS = new Set([
  'date', 'expires', 'etag', 'last-modified', 'x-request-id', 'x-trace-id',
  'x-b3-traceid', 'x-b3-spanid', 'traceparent', 'cf-ray', 'server-timing',
])

const NOISE_QUERY = new Set(['timestamp', 't', 'nonce', 'signature', 'sign', '_t'])

const NOISE_BODY = new Set(['traceid', 'requestid', 'spanid', 'createdat', 'updatedat', 'timestamp'])

const BUSINESS_LEAVES = new Set([
  'code', 'msg', 'message', 'errorcode', 'status', 'financialstatus', 'fulfillmentstatus', 'paystatus',
  'price', 'amount', 'payamount', 'refundamount', 'total', 'totaltax', 'totaldiscounts', 'finalprice',
  'quantity', 'count', 'fulfillablequantity',
])

/** 只有这些金额字段才把 "14.03" 与 14.030 视为相等 */
const MONEY_LEAVES = new Set([
  'price', 'amount', 'payamount', 'refundamount', 'total', 'totaltax', 'totaldiscounts', 'finalprice',
])

/**
 * 对比两个 headers 对象
 * 忽略大小写（HTTP headers 不区分大小写）
 */
export function diffHeaders(h1: HttpHeaders, h2: HttpHeaders): HeaderDiffResult {
  const added: Record<string, string> = {}
  const removed: Record<string, string> = {}
  const modified: Array<{ key: string; old: string; new: string }> = []

  // 规范化 key 为小写，保留原始 key 显示
  const normalize = (headers: HttpHeaders): Map<string, { originalKey: string; value: string }> => {
    const map = new Map<string, { originalKey: string; value: string }>()
    for (const [key, val] of Object.entries(headers)) {
      if (val !== undefined) {
        map.set(key.toLowerCase(), {
          originalKey: key,
          value: Array.isArray(val) ? val.join(', ') : String(val),
        })
      }
    }
    return map
  }

  const map1 = normalize(h1)
  const map2 = normalize(h2)

  // 找 removed 和 modified
  for (const [lowerKey, entry] of map1) {
    const match = map2.get(lowerKey)
    if (!match) {
      removed[entry.originalKey] = entry.value
    } else if (entry.value !== match.value) {
      modified.push({ key: entry.originalKey, old: entry.value, new: match.value })
    }
  }

  // 找 added
  for (const [lowerKey, entry] of map2) {
    if (!map1.has(lowerKey)) {
      added[entry.originalKey] = entry.value
    }
  }

  return { added, removed, modified }
}

/**
 * 检测内容是否为二进制（简单启发式：包含大量不可打印字符）
 */
function isBinaryContent(content: string): boolean {
  if (!content) return false
  // 检查前 512 字节
  const sample = content.slice(0, 512)
  let nonPrintable = 0
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i)
    // 允许常见空白字符 (0x09 \t, 0x0A \n, 0x0D \r) 和可打印 ASCII (0x20-0x7E)
    if (code !== 0x09 && code !== 0x0A && code !== 0x0D && (code < 0x20 || code > 0x7E)) {
      nonPrintable++
    }
  }
  return nonPrintable / sample.length > 0.3
}

/**
 * 尝试解析 JSON，失败返回 null
 */
function tryParseJson(text: string): any | null {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 只接受普通十进制，不把 "1e2"、"0x10" 当成数字 */
function parsePlainDecimal(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string') return null
  const text = v.trim()
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null
  return Number(text)
}

function isMoneyPath(path: string): boolean {
  return MONEY_LEAVES.has(leafNameOfPath(path).toLowerCase())
}

/** 金额字段数值相等时不产生差异。订单号等其它字段保持原样比较 */
function moneyValuesEqual(path: string, a: unknown, b: unknown): boolean {
  if (!isMoneyPath(path)) return false
  const left = parsePlainDecimal(a)
  const right = parsePlainDecimal(b)
  if (left === null || right === null) return false
  return left === right
}

/** 金额字段类型不同，且两边都是普通十进制、数值不相等 */
function isMoneyTypeMismatch(path: string, a: unknown, b: unknown): boolean {
  if (!isMoneyPath(path) || typeof a === typeof b) return false
  const left = parsePlainDecimal(a)
  const right = parsePlainDecimal(b)
  return left !== null && right !== null && left !== right
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** 数组内每个元素都有该键，且键值为字符串或数字、彼此不重复 */
function canAlignByKey(arr: unknown[], key: string): boolean {
  if (arr.length === 0) return false
  const seen = new Set<string>()
  for (const item of arr) {
    if (!isPlainObject(item) || !Object.prototype.hasOwnProperty.call(item, key)) return false
    const value = item[key]
    if (typeof value !== 'string' && typeof value !== 'number') return false
    const token = String(value)
    if (seen.has(token)) return false
    seen.add(token)
  }
  return true
}

function pickAlignKey(left: unknown[], right: unknown[]): string | null {
  for (const key of ARRAY_ALIGN_KEYS) {
    if (canAlignByKey(left, key) && canAlignByKey(right, key)) return key
  }
  return null
}

function keyToken(key: string, value: string | number): string {
  return `${key}=${String(value).replace(/[\[\]]/g, '_')}`
}

function diffArraysByIndex(arr1: unknown[], arr2: unknown[], path: string): JsonDelta[] {
  const deltas: JsonDelta[] = []
  const maxLen = Math.max(arr1.length, arr2.length)
  for (let i = 0; i < maxLen; i++) {
    const itemPath = `${path}[${i}]`
    if (i >= arr1.length) deltas.push({ path: itemPath, type: 'added', newValue: arr2[i] })
    else if (i >= arr2.length) deltas.push({ path: itemPath, type: 'removed', oldValue: arr1[i] })
    else deltas.push(...diffJsonRecursive(arr1[i], arr2[i], itemPath))
  }
  return deltas
}

function diffArrays(arr1: unknown[], arr2: unknown[], path: string): JsonDelta[] {
  const alignKey = pickAlignKey(arr1, arr2)
  if (!alignKey) return diffArraysByIndex(arr1, arr2, path)

  const map1 = new Map<string, Record<string, unknown>>()
  const map2 = new Map<string, Record<string, unknown>>()
  for (const item of arr1) {
    const obj = item as Record<string, unknown>
    map1.set(String(obj[alignKey]), obj)
  }
  for (const item of arr2) {
    const obj = item as Record<string, unknown>
    map2.set(String(obj[alignKey]), obj)
  }

  const deltas: JsonDelta[] = []
  for (const [token, item] of map1) {
    const itemPath = `${path}[${keyToken(alignKey, item[alignKey] as string | number)}]`
    const other = map2.get(token)
    if (!other) deltas.push({ path: itemPath, type: 'removed', oldValue: item })
    else deltas.push(...diffJsonRecursive(item, other, itemPath))
  }
  for (const [token, item] of map2) {
    if (map1.has(token)) continue
    const itemPath = `${path}[${keyToken(alignKey, item[alignKey] as string | number)}]`
    deltas.push({ path: itemPath, type: 'added', newValue: item })
  }
  return deltas
}

/**
 * 递归对比两个 JSON 对象，输出 delta 列表
 */
function diffJsonRecursive(obj1: any, obj2: any, path: string = ''): JsonDelta[] {
  const deltas: JsonDelta[] = []

  // 类型不同。金额字段上 "14.03" 与 14.030 视为无差异。
  if (typeof obj1 !== typeof obj2 || Array.isArray(obj1) !== Array.isArray(obj2)) {
    if (moneyValuesEqual(path, obj1, obj2)) return deltas
    deltas.push({
      path: path || '(root)',
      type: 'modified',
      oldValue: obj1,
      newValue: obj2,
      note: isMoneyTypeMismatch(path, obj1, obj2) ? '精度或类型' : undefined,
    })
    return deltas
  }

  // 基本类型
  if (obj1 === null || obj2 === null || typeof obj1 !== 'object') {
    if (obj1 !== obj2 && !moneyValuesEqual(path, obj1, obj2)) {
      deltas.push({
        path: path || '(root)',
        type: 'modified',
        oldValue: obj1,
        newValue: obj2,
        note: isMoneyTypeMismatch(path, obj1, obj2) ? '精度或类型' : undefined,
      })
    }
    return deltas
  }

  // 数组：有唯一业务键时按键配对，否则按下标
  if (Array.isArray(obj1) && Array.isArray(obj2)) {
    return diffArrays(obj1, obj2, path)
  }

  // 对象
  const keys1 = new Set(Object.keys(obj1))
  const keys2 = new Set(Object.keys(obj2))

  // removed
  for (const key of keys1) {
    if (!keys2.has(key)) {
      const propPath = path ? `${path}.${key}` : key
      deltas.push({ path: propPath, type: 'removed', oldValue: obj1[key] })
    }
  }

  // added
  for (const key of keys2) {
    if (!keys1.has(key)) {
      const propPath = path ? `${path}.${key}` : key
      deltas.push({ path: propPath, type: 'added', newValue: obj2[key] })
    }
  }

  // modified / recursive
  for (const key of keys1) {
    if (keys2.has(key)) {
      const propPath = path ? `${path}.${key}` : key
      deltas.push(...diffJsonRecursive(obj1[key], obj2[key], propPath))
    }
  }

  return deltas
}

/**
 * 对比 body 内容
 * JSON 类型使用结构化 diff，其他使用逐行文本 diff
 */
export function diffBody(
  body1: string,
  body2: string,
  contentType?: string
): { type: 'json' | 'text' | 'binary' | 'empty'; delta?: JsonDelta[]; changes?: BodyChange[] } {
  // 空 body
  if (!body1 && !body2) {
    return { type: 'empty' }
  }

  // 二进制检测
  if (isBinaryContent(body1) || isBinaryContent(body2)) {
    return { type: 'binary' }
  }

  // 尝试 JSON 解析
  const json1 = tryParseJson(body1)
  const json2 = tryParseJson(body2)

  if (json1 !== null && json2 !== null) {
    const deltas = diffJsonRecursive(json1, json2)
    return { type: 'json', delta: deltas }
  }

  // 文本逐行 diff
  const lines1 = body1.split('\n')
  const lines2 = body2.split('\n')
  const changes = diffLines(lines1, lines2)
  return { type: 'text', changes }
}

/**
 * 简单的逐行 LCS diff
 * 输出带 added/removed 标记的变更列表
 */
function diffLines(lines1: string[], lines2: string[]): BodyChange[] {
  const m = lines1.length
  const n = lines2.length

  // 空的快速路径
  if (m === 0 && n === 0) return []
  if (m === 0) return lines2.map((l) => ({ value: l, added: true }))
  if (n === 0) return lines1.map((l) => ({ value: l, removed: true }))

  // 小数据用完整 LCS，大数据用 Myers 简化
  if (m * n > 1000000) {
    return diffLinesSimple(lines1, lines2)
  }

  // LCS DP 表
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (lines1[i - 1] === lines2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1])
      }
    }
  }

  // 回溯
  const result: BodyChange[] = []
  let i = m
  let j = n
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && lines1[i - 1] === lines2[j - 1]) {
      result.unshift({ value: lines1[i - 1] })
      i--
      j--
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      result.unshift({ value: lines2[j - 1], added: true })
      j--
    } else {
      result.unshift({ value: lines1[i - 1], removed: true })
      i--
    }
  }

  return result
}

/**
 * 大文件简化 diff：基于最长公共前缀的启发式逐行对比
 * 性能 O(n*m) 在极端情况下仍然可能较慢，但比完整 LCS 更节省内存
 */
function diffLinesSimple(lines1: string[], lines2: string[]): BodyChange[] {
  const result: BodyChange[] = []
  let i = 0
  let j = 0

  while (i < lines1.length && j < lines2.length) {
    if (lines1[i] === lines2[j]) {
      result.push({ value: lines1[i] })
      i++
      j++
    } else {
      // 向前搜索看是否能在 lines2 中找到当前行
      let foundIn2 = -1
      for (let k = j + 1; k < Math.min(j + 50, lines2.length); k++) {
        if (lines2[k] === lines1[i]) {
          foundIn2 = k
          break
        }
      }

      // 向前搜索看是否能在 lines1 中找到当前行
      let foundIn1 = -1
      for (let k = i + 1; k < Math.min(i + 50, lines1.length); k++) {
        if (lines1[k] === lines2[j]) {
          foundIn1 = k
          break
        }
      }

      if (foundIn2 >= 0 && (foundIn1 < 0 || (foundIn2 - j) <= (foundIn1 - i))) {
        // lines2 中有匹配，说明 j..foundIn2 是新增的
        while (j < foundIn2) {
          result.push({ value: lines2[j], added: true })
          j++
        }
      } else if (foundIn1 >= 0) {
        // lines1 中有匹配，说明 i..foundIn1 是删除的
        while (i < foundIn1) {
          result.push({ value: lines1[i], removed: true })
          i++
        }
      } else {
        // 两边都不同，标记为替换
        result.push({ value: lines1[i], removed: true })
        result.push({ value: lines2[j], added: true })
        i++
        j++
      }
    }
  }

  // 剩余行
  while (i < lines1.length) {
    result.push({ value: lines1[i], removed: true })
    i++
  }
  while (j < lines2.length) {
    result.push({ value: lines2[j], added: true })
    j++
  }

  return result
}

/**
 * 检测请求体 Content-Type
 */
function detectContentType(headers: HttpHeaders): string | undefined {
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === 'content-type' && val) {
      return Array.isArray(val) ? val[0] : String(val)
    }
  }
  return undefined
}

/**
 * 主入口：对比两个 CaptureRequest，返回 DiffResult
 */
export function computeDiff(req1: CaptureRequest, req2: CaptureRequest): DiffResult {
  // 对比请求头
  const reqHeaders = diffHeaders(req1.requestHeaders, req2.requestHeaders)

  // 对比响应头
  const resHeaders = diffHeaders(req1.responseHeaders, req2.responseHeaders)

  // 对比请求体
  const reqContentType = detectContentType(req1.requestHeaders)
  const reqBody = diffBody(req1.requestBody, req2.requestBody, reqContentType)

  // 对比响应体
  const resContentType = detectContentType(req1.responseHeaders)
  const resBody = diffBody(req1.responseBody, req2.responseBody, resContentType)

  // 计算概览
  const same: string[] = []
  const different: string[] = []

  // URL
  if (req1.url === req2.url) same.push('URL')
  else different.push('URL')

  // Method
  if (req1.method === req2.method) same.push('Method')
  else different.push('Method')

  // 状态码
  if (req1.statusCode === req2.statusCode) same.push('Status Code')
  else different.push('Status Code')

  // 纯噪声（trace、request-id）不把该维度算成「不同」，原始 delta 仍保留供查看和忽略
  const reqHeaderStats = meaningfulHeaderStats(reqHeaders, 'request-header')
  if (reqHeaderStats.added + reqHeaderStats.removed + reqHeaderStats.modified === 0) same.push('Request Headers')
  else different.push('Request Headers')

  const reqBodyChanges = meaningfulBodyChanges(reqBody, 'request-body')
  if (reqBodyChanges === 0) same.push('Request Body')
  else different.push('Request Body')

  const resHeaderStats = meaningfulHeaderStats(resHeaders, 'response-header')
  if (resHeaderStats.added + resHeaderStats.removed + resHeaderStats.modified === 0) same.push('Response Headers')
  else different.push('Response Headers')

  const resBodyChanges = meaningfulBodyChanges(resBody, 'response-body')
  if (resBodyChanges === 0) same.push('Response Body')
  else different.push('Response Body')

  return {
    overview: {
      same,
      different,
      stats: {
        requestHeaders: reqHeaderStats,
        requestBody: { changes: reqBodyChanges },
        responseHeaders: resHeaderStats,
        responseBody: { changes: resBodyChanges },
      },
    },
    statusCode: { left: req1.statusCode, right: req2.statusCode },
    requestHeaders: reqHeaders,
    requestBody: reqBody as DiffResult['requestBody'],
    responseHeaders: resHeaders,
    responseBody: resBody as DiffResult['responseBody'],
  }
}

function meaningfulHeaderStats(
  headers: HeaderDiffResult,
  dimension: DeltaDimension,
): { added: number; removed: number; modified: number } {
  const keep = (key: string, type: 'added' | 'removed' | 'modified') =>
    classifyDelta({ path: key, type, dimension }) !== 'noise'
  return {
    added: Object.keys(headers.added).filter((key) => keep(key, 'added')).length,
    removed: Object.keys(headers.removed).filter((key) => keep(key, 'removed')).length,
    modified: headers.modified.filter((item) => keep(item.key, 'modified')).length,
  }
}

function meaningfulBodyChanges(body: DiffResult['requestBody'], dimension: DeltaDimension): number {
  if (body.type === 'empty') return 0
  if (body.type === 'binary') return 1
  if (body.type === 'json' && body.delta) {
    return (body.delta as JsonDelta[]).filter((delta) =>
      classifyDelta({ path: delta.path, type: delta.type, dimension }) !== 'noise',
    ).length
  }
  if (body.type === 'text' && body.changes) {
    return body.changes.filter((change) => change.added || change.removed).length
  }
  return 0
}

/** 从路径取出叶子名。`items[sku=A].price` → `price`；`items[sku=A]` → `items` */
export function leafNameOfPath(path: string): string {
  const stripped = path.replace(/\[[^\]]*\]/g, '')
  const parts = stripped.split('.').filter(Boolean)
  return parts[parts.length - 1] || ''
}

/**
 * 给一条差异分级。业务优先于噪声；数组整行新增/删除算业务。
 */
export function classifyDelta(input: {
  path: string
  type: 'added' | 'removed' | 'modified'
  dimension: DeltaDimension
}): DeltaSeverity {
  if (input.dimension === 'status') return 'business'

  const leaf = input.dimension === 'request-header' || input.dimension === 'response-header' || input.dimension === 'query'
    ? input.path
    : leafNameOfPath(input.path)
  const leafLower = leaf.toLowerCase()

  if (BUSINESS_LEAVES.has(leafLower)) return 'business'

  const isBody = input.dimension === 'request-body' || input.dimension === 'response-body'
  if (isBody && (input.type === 'added' || input.type === 'removed') && /\[[^\]]+\]$/.test(input.path)) {
    return 'business'
  }

  if (input.dimension === 'request-header' || input.dimension === 'response-header') {
    return NOISE_HEADERS.has(leafLower) ? 'noise' : 'suspect'
  }
  if (input.dimension === 'query') {
    return NOISE_QUERY.has(leafLower) ? 'noise' : 'suspect'
  }
  if (NOISE_BODY.has(leafLower) || /At$/.test(leaf) || /Time$/.test(leaf) || /Url$/.test(leaf)) {
    return 'noise'
  }
  return 'suspect'
}

interface PromptEntry {
  severity: DeltaSeverity
  line: string
  sample: string
}

function truncValue(v: unknown): string {
  const s = JSON.stringify(v)
  return s.length > 500 ? s.slice(0, 500) + '…(已截断)' : s
}

function formatValueLine(label: string, d: JsonDelta): string {
  const note = d.note ? `（${d.note}）` : ''
  if (d.type === 'added') return `+ ${label} ${d.path}: ${truncValue(d.newValue)}${note}`
  if (d.type === 'removed') return `- ${label} ${d.path}: ${truncValue(d.oldValue)}${note}`
  return `~ ${label} ${d.path}: ${truncValue(d.oldValue)} → ${truncValue(d.newValue)}${note}`
}

function statusEntries(diff: DiffResult): PromptEntry[] {
  const status = diff.statusCode
  if (!status || status.left === status.right) return []
  return [{
    severity: 'business',
    line: `~ 状态码: ${status.left ?? ''} → ${status.right ?? ''}`,
    sample: 'statusCode',
  }]
}

function headerEntries(label: string, dimension: DeltaDimension, h: HeaderDiffResult): PromptEntry[] {
  const entries: PromptEntry[] = []
  for (const [key, value] of Object.entries(h.added)) {
    entries.push({
      severity: classifyDelta({ path: key, type: 'added', dimension }),
      line: `+ ${label} ${key}: ${JSON.stringify(value)}`,
      sample: key,
    })
  }
  for (const [key, value] of Object.entries(h.removed)) {
    entries.push({
      severity: classifyDelta({ path: key, type: 'removed', dimension }),
      line: `- ${label} ${key}: ${JSON.stringify(value)}`,
      sample: key,
    })
  }
  for (const item of h.modified) {
    entries.push({
      severity: classifyDelta({ path: item.key, type: 'modified', dimension }),
      line: `~ ${label} ${item.key}: ${JSON.stringify(item.old)} → ${JSON.stringify(item.new)}`,
      sample: item.key,
    })
  }
  return entries
}

function bodyEntries(label: string, dimension: DeltaDimension, b: DiffResult['requestBody']): PromptEntry[] {
  if (b.type === 'empty') return []
  if (b.type === 'binary') {
    return [{ severity: 'suspect', line: `[${label}] 二进制内容，无法结构化对比`, sample: label }]
  }
  if (b.type === 'json' && b.delta) {
    return (b.delta as JsonDelta[]).map((d) => ({
      severity: classifyDelta({ path: d.path, type: d.type, dimension }),
      line: formatValueLine(label, d),
      sample: leafNameOfPath(d.path) || d.path,
    }))
  }
  if (b.type === 'text' && b.changes) {
    const relevant = b.changes.filter((c) => c.added || c.removed)
    const entries: PromptEntry[] = []
    for (let i = 0; i < relevant.length; i++) {
      const current = relevant[i]
      const next = relevant[i + 1]
      if (current.removed && next?.added) {
        entries.push({
          severity: 'suspect',
          line: `~ ${label} 文本: ${JSON.stringify(current.value)} → ${JSON.stringify(next.value)}`,
          sample: label,
        })
        i++
      } else if (current.removed) {
        entries.push({ severity: 'suspect', line: `- ${label} 文本: ${JSON.stringify(current.value)}`, sample: label })
      } else {
        entries.push({ severity: 'suspect', line: `+ ${label} 文本: ${JSON.stringify(current.value)}`, sample: label })
      }
    }
    return entries
  }
  return []
}

/**
 * 将 DiffResult 序列化为紧凑文本，用于注入 AI Prompt。
 * 业务差异全部优先保留，可疑差异填满剩余预算，噪声只报数量和最多 8 个字段名。
 * @param diff computeDiff() 的产出
 * @param maxDeltas 业务 + 可疑合计最多保留的条数
 */
export function serializeDiffForPrompt(diff: DiffResult, maxDeltas = 200): string {
  const lines: string[] = []
  const { overview } = diff
  lines.push(`[概览] 相同: ${overview.same.join(', ') || '无'} | 不同: ${overview.different.join(', ') || '无'}`)
  lines.push(`[统计] 请求头(+${overview.stats.requestHeaders.added}/-${overview.stats.requestHeaders.removed}/~${overview.stats.requestHeaders.modified}) ` +
             `响应头(+${overview.stats.responseHeaders.added}/-${overview.stats.responseHeaders.removed}/~${overview.stats.responseHeaders.modified}) ` +
             `请求体变更${overview.stats.requestBody.changes} 响应体变更${overview.stats.responseBody.changes}`)

  const entries = [
    ...statusEntries(diff),
    ...headerEntries('请求头', 'request-header', diff.requestHeaders),
    ...headerEntries('响应头', 'response-header', diff.responseHeaders),
    ...bodyEntries('请求体', 'request-body', diff.requestBody),
    ...bodyEntries('响应体', 'response-body', diff.responseBody),
  ]
  const business = entries.filter((e) => e.severity === 'business')
  const suspect = entries.filter((e) => e.severity === 'suspect')
  const noise = entries.filter((e) => e.severity === 'noise')

  const kept: PromptEntry[] = []
  for (const entry of [...business, ...suspect]) {
    if (kept.length >= maxDeltas) break
    kept.push(entry)
  }
  const omitted = business.length + suspect.length - kept.length
  const verdict = business.length > 0 ? '有业务差异' : suspect.length > 0 ? '仅可疑差异' : noise.length > 0 ? '仅噪声' : '一致'
  const noiseNote = noise.length > 0 ? '（已省略）' : ''
  lines.push(`[结论草稿] ${verdict} | 业务 ${business.length} | 可疑 ${suspect.length} | 噪声 ${noise.length}${noiseNote}`)

  const keptBusiness = kept.filter((e) => e.severity === 'business')
  const keptSuspect = kept.filter((e) => e.severity === 'suspect')
  if (keptBusiness.length > 0) {
    lines.push('[业务差异]')
    lines.push(...keptBusiness.map((e) => e.line))
  }
  if (keptSuspect.length > 0) {
    lines.push('[可疑差异]')
    lines.push(...keptSuspect.map((e) => e.line))
  }
  if (omitted > 0) lines.push(`... 其余 ${omitted} 处业务或可疑差异已省略`)
  if (noise.length > 0) {
    const samples: string[] = []
    for (const entry of noise) {
      if (!samples.includes(entry.sample)) samples.push(entry.sample)
      if (samples.length >= 8) break
    }
    lines.push(`[噪声] ${noise.length} 处已省略（${samples.join('、')}）`)
  }

  return lines.join('\n')
}

// ===== 对比忽略规则（Compare Ignore Rules）=====
//
// 规则格式约定（简单可文档化，不做复杂通配）：
//   - 含小数点 '.' → 视为 JSON body 路径（点号表示法），如 'data.timestamp'、'user.token'
//   - 不含 '.'   → 视为 Header 名 或 Query 参数名（大小写不敏感匹配），如 'X-Request-Id'、'Authorization'、'signature'
//
// 命中的字段将从「请求头 / 响应头 / URL 查询参数 / JSON body 路径」中剔除后再参与 diff。

/**
 * 规整「用户手动规则」：去空、去重，保留原有顺序。
 *
 * 说明：原「内置启发式名单（BUILTIN_IGNORE_RULES）」已移除，改为对比后由 AI 弹窗建议
 * （见 IgnoreSuggestionsModal），故此处仅处理用户手动配置的规则。
 *
 * @param userRules 用户手动规则
 * @returns 去空、去重后的规则数组（无副作用）
 */
export function mergeIgnoreRules(userRules: string[]): string[] {
  const user = Array.isArray(userRules) ? userRules : []
  const seen = new Set<string>()
  const merged: string[] = []
  for (const r of user) {
    if (!r) continue
    if (seen.has(r)) continue
    seen.add(r)
    merged.push(r)
  }
  return merged
}

/**
 * 对单个 CaptureRequest 应用忽略规则，返回剔除命中字段后的新请求（不修改入参）。
 *
 * 命中范围：
 *   1) Header 名（请求头 + 响应头，大小写不敏感）
 *   2) URL 查询参数名（大小写不敏感）
 *   3) JSON body 路径：
 *      - 精确路径（含 '.' 且非 '*.` 前缀）→ 点号表示法，仅剔除该全路径叶子；
 *      - 通配路径（以 '*.` 开头）→ 路径末段等于 '*.` 之后部分，任意父路径下均剔除。
 *
 * @param request 原始请求（不会被修改）
 * @param rules 忽略规则列表
 * @returns 应用规则后的新请求；rules 为空时直接返回原对象（零开销）
 */
export function applyIgnoreRules(request: CaptureRequest, rules: string[]): CaptureRequest {
  if (!rules || rules.length === 0) return request

  // 规则分类：
  //   - 不含 '.' → Header / Query 名（大小写不敏感）
  //   - 含 '.' 且以 '*.` 开头 → JSON body 通配路径（末段命中）
  //   - 含 '.' 且非 '*.` 前缀 → JSON body 精确路径
  const headerRules = rules.filter((r) => !r.includes('.')).map((r) => r.toLowerCase())
  const exactPathRules = rules.filter((r) => r.includes('.') && !r.startsWith('*.'))
  const wildcardPathRules = rules.filter((r) => r.startsWith('*.')).map((r) => r.slice(2))

  // 深拷贝，避免污染原始请求（原始请求仍需用于持久化/原始报文展示）
  const clone: CaptureRequest = JSON.parse(JSON.stringify(request)) as CaptureRequest

  // 1) Header 剔除（请求头 + 响应头，大小写不敏感）
  if (headerRules.length > 0) {
    clone.requestHeaders = stripHeaders(clone.requestHeaders, headerRules)
    clone.responseHeaders = stripHeaders(clone.responseHeaders, headerRules)
  }

  // 2) Query 参数剔除（URL query string，大小写不敏感）
  if (headerRules.length > 0) {
    clone.url = stripQueryParams(clone.url, headerRules)
  }

  // 3) JSON body 路径剔除（请求体 + 响应体）：精确路径 + 通配路径
  if (exactPathRules.length > 0) {
    clone.requestBody = stripJsonPath(clone.requestBody, exactPathRules)
    clone.responseBody = stripJsonPath(clone.responseBody, exactPathRules)
  }
  if (wildcardPathRules.length > 0) {
    clone.requestBody = stripJsonPathWildcard(clone.requestBody, wildcardPathRules)
    clone.responseBody = stripJsonPathWildcard(clone.responseBody, wildcardPathRules)
  }

  return clone
}

/**
 * 由结构化差异条目推导「忽略规则」字符串（供 UI「一键加忽略」使用）。
 *
 * 规则命名空间约定（与 applyIgnoreRules 一致）：
 *   - category 为 'header' 或 'query' → 返回 name（大小写保持原样；
 *     applyIgnoreRules 内部按小写匹配，故任意写法均可正确命中）
 *   - category 为 'body' → 返回 path（JSON body 点号路径，如 data.timestamp / user.token）
 *
 * @param entry 差异条目：header/query 用 name，body 用 path
 * @returns 忽略规则字符串；无法推导时返回空串（调用方应过滤）
 */
export function buildIgnoreRuleFromDiffEntry(entry: {
  category: 'header' | 'query' | 'body'
  name?: string
  path?: string
}): string {
  if (entry.category === 'body') {
    const path = entry.path?.trim() ?? ''
    if (!path) return ''
    // 数组下标或业务键路径不稳定，忽略叶子名在任意父路径下的出现
    if (path.includes('[')) {
      // items[sku=A] 是整行，叶子名会变成数组名 items，不能写成 *.items
      if (/\[[^\]]+\]$/.test(path)) return ''
      const leaf = leafNameOfPath(path)
      return leaf ? `*.${leaf}` : ''
    }
    return path
  }
  // header / query：名称原样返回（匹配大小写不敏感）
  return entry.name?.trim() ?? ''
}

/**
 * 剔除命中的 Header（大小写不敏感）
 */
function stripHeaders(headers: HttpHeaders, lowerRules: string[]): HttpHeaders {
  const out: HttpHeaders = {}
  for (const [key, val] of Object.entries(headers)) {
    if (val === undefined) continue
    if (lowerRules.includes(key.toLowerCase())) continue // 命中忽略规则，剔除
    out[key] = val
  }
  return out
}

/**
 * 从 URL 查询参数中剔除命中的参数（大小写不敏感），保留其余部分与 '?' 结构
 */
function stripQueryParams(url: string, lowerRules: string[]): string {
  if (!url.includes('?')) return url
  const [base, query] = url.split('?')
  const params = new URLSearchParams(query)
  for (const key of Array.from(params.keys())) {
    if (lowerRules.includes(key.toLowerCase())) {
      params.delete(key)
    }
  }
  const newQuery = params.toString()
  return newQuery ? `${base}?${newQuery}` : base
}

/**
 * 从 JSON body 中按点号路径剔除命中叶子字段，并重新序列化。
 * 非 JSON body / 路径不存在时原样返回。
 */
function stripJsonPath(body: string, pathRules: string[]): string {
  if (!body) return body
  let parsed: any
  try {
    parsed = JSON.parse(body)
  } catch {
    return body // 非 JSON，跳过路径剔除
  }
  if (parsed === null || typeof parsed !== 'object') return body

  for (const rule of pathRules) {
    const segments = rule.split('.')
    let cur: any = parsed
    let ok = true
    // 逐段导航到父级
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i]
      if (cur && typeof cur === 'object' && !Array.isArray(cur) && seg in cur) {
        cur = cur[seg]
      } else {
        ok = false
        break
      }
    }
    if (!ok || !cur || typeof cur !== 'object' || Array.isArray(cur)) continue
    const leaf = segments[segments.length - 1]
    if (leaf in cur) {
      delete cur[leaf]
    }
  }

  return JSON.stringify(parsed)
}

/**
 * 从 JSON body 中按「通配末段」剔除命中叶子字段（任意父路径均可），并重新序列化。
 * 规则形如 '*.timestamp' → 匹配任意层级下 key 为 'timestamp' 的字段并删除。
 * 非 JSON body / 无有效末段时原样返回。
 *
 * @param body JSON body 字符串
 * @param leafKeys 通配末段 key 列表（已去掉 '*.` 前缀）
 */
function stripJsonPathWildcard(body: string, leafKeys: string[]): string {
  if (!body) return body
  const targets = leafKeys.filter((k) => k.length > 0)
  if (targets.length === 0) return body
  let parsed: any
  try {
    parsed = JSON.parse(body)
  } catch {
    return body // 非 JSON，跳过路径剔除
  }
  if (parsed === null || typeof parsed !== 'object') return body

  for (const key of targets) {
    deleteByLeafKey(parsed, key)
  }
  return JSON.stringify(parsed)
}

/**
 * 递归删除对象（含数组）中所有 key 等于 target 的属性（任意层级、任意父路径）。
 * JSON key 大小写敏感，按原样匹配。
 *
 * @param obj 待处理对象
 * @param target 目标叶子 key
 */
function deleteByLeafKey(obj: any, target: string): void {
  if (obj === null || typeof obj !== 'object') return
  if (Array.isArray(obj)) {
    for (const item of obj) deleteByLeafKey(item, target)
    return
  }
  // 先删除当前层匹配键
  if (Object.prototype.hasOwnProperty.call(obj, target)) {
    delete obj[target]
  }
  // 再递归子对象（已删除的键不会出现在剩余遍历中）
  for (const key of Object.keys(obj)) {
    const value = obj[key]
    if (value && typeof value === 'object') {
      deleteByLeafKey(value, target)
    }
  }
}
