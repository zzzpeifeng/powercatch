/**
 * Agent 打码：发给模型和界面默认展示时隐藏密钥，本地保存与重放仍用原文。
 */

const MASK = '***'

const SENSITIVE_NAME = /authorization|cookie|set-cookie|proxy-authorization|token|secret|password|api-key|apikey|session/i

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name)
}

export function maskValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  return MASK
}

export function redactHeaders(
  headers: Record<string, string | string[] | undefined> | undefined,
): Record<string, string | string[] | undefined> {
  if (!headers) return {}
  const next: Record<string, string | string[] | undefined> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (isSensitiveName(key)) {
      next[key] = Array.isArray(value) ? value.map(() => MASK) : MASK
    } else {
      next[key] = value
    }
  }
  return next
}

export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const keys = [...parsed.searchParams.keys()]
    for (const key of keys) {
      if (isSensitiveName(key)) {
        parsed.searchParams.set(key, MASK)
      }
    }
    return parsed.toString()
  } catch {
    return url.replace(/([?&][^=]*?(?:token|secret|password|api-key|apikey|session)[^=]*=)[^&]*/gi, `$1${MASK}`)
  }
}

function redactJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactJsonValue(item))
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      next[key] = isSensitiveName(key) ? MASK : redactJsonValue(child)
    }
    return next
  }
  return value
}

export function redactBody(body: string | undefined): string {
  if (!body) return ''
  const trimmed = body.trim()
  if (!trimmed) return body

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(redactJsonValue(JSON.parse(trimmed)))
    } catch {
      // fall through
    }
  }

  if (trimmed.includes('=') && !trimmed.includes('\n')) {
    return trimmed.replace(/(^|&)([^=&]+)=([^&]*)/g, (full, sep: string, key: string, value: string) => {
      let decoded = key
      try {
        decoded = decodeURIComponent(key)
      } catch {
        decoded = key
      }
      if (isSensitiveName(decoded)) {
        return `${sep}${key}=${MASK}`
      }
      return full
    })
  }

  return body
}

export function redactText(text: string): string {
  if (!text) return ''
  let next = text
  next = next.replace(
    /((?:authorization|cookie|set-cookie|proxy-authorization)\s*[:=]\s*)([^\n]+)/gi,
    `$1${MASK}`,
  )
  next = next.replace(
    /((?:token|secret|password|api-key|apikey|session)[A-Za-z0-9_-]*\s*[:=]\s*)([^\s,;&]+)/gi,
    `$1${MASK}`,
  )
  return next
}

export function truncateForModel(text: string, limit = 4000): { text: string; truncated: boolean } {
  if (!text) return { text: '', truncated: false }
  if (text.length <= limit) return { text, truncated: false }
  return { text: `${text.slice(0, limit)}\n…[已截断，原文 ${text.length} 字符]`, truncated: true }
}

function headerText(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ')
  if (value == null) return ''
  return String(value)
}

function isMaskedValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0 && value.every((item) => String(item) === MASK)
  return String(value ?? '') === MASK
}

function restoreJsonSecrets(original: unknown, edited: unknown): unknown {
  if (edited === MASK) return original
  if (Array.isArray(edited)) {
    const source = Array.isArray(original) ? original : []
    return edited.map((item, index) => restoreJsonSecrets(source[index], item))
  }
  if (edited && typeof edited === 'object') {
    const source = original && typeof original === 'object' ? original as Record<string, unknown> : {}
    const next: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(edited as Record<string, unknown>)) {
      if (isSensitiveName(key) && isMaskedValue(value)) next[key] = source[key]
      else next[key] = restoreJsonSecrets(source[key], value)
    }
    return next
  }
  return edited
}

function restoreFormSecrets(original: string, edited: string): string {
  const originalPairs = new Map<string, string>()
  for (const part of original.split('&')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    originalPairs.set(part.slice(0, idx), part.slice(idx + 1))
  }
  return edited.replace(/(^|&)([^=&]+)=([^&]*)/g, (full, sep: string, key: string, value: string) => {
    let decoded = key
    try {
      decoded = decodeURIComponent(key)
    } catch {
      decoded = key
    }
    if (isSensitiveName(decoded) && value === MASK) {
      return `${sep}${key}=${originalPairs.get(key) ?? value}`
    }
    return full
  })
}

/** 确认卡片未展开时，把仍为打码占位的敏感字段还原成原文，保留用户对非敏感字段的修改。 */
export function restoreCollapsedReplayFields(
  original: { url: string; requestHeaders: Record<string, unknown>; requestBody: string },
  edited: { url: string; requestHeaders: Record<string, unknown>; requestBody: string },
): { url: string; requestHeaders: Record<string, string>; requestBody: string } {
  const url = (
    edited.url === original.url
    || edited.url === redactUrl(original.url)
    || edited.url.includes(MASK)
  ) ? original.url : edited.url

  let requestBody = edited.requestBody
  if (edited.requestBody === original.requestBody || edited.requestBody === redactBody(original.requestBody)) {
    requestBody = original.requestBody
  } else {
    const trimmed = edited.requestBody.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        requestBody = JSON.stringify(restoreJsonSecrets(JSON.parse(original.requestBody || 'null'), JSON.parse(edited.requestBody)))
      } catch {
        if (edited.requestBody.includes(MASK)) requestBody = original.requestBody
      }
    } else if (trimmed.includes('=')) {
      requestBody = restoreFormSecrets(original.requestBody, edited.requestBody)
    } else if (edited.requestBody.includes(MASK)) {
      requestBody = original.requestBody
    }
  }

  const requestHeaders: Record<string, string> = {}
  for (const [key, value] of Object.entries(edited.requestHeaders || {})) {
    if (isSensitiveName(key) && isMaskedValue(value) && original.requestHeaders[key] !== undefined) {
      requestHeaders[key] = headerText(original.requestHeaders[key])
    } else {
      requestHeaders[key] = headerText(value)
    }
  }
  for (const [key, value] of Object.entries(original.requestHeaders || {})) {
    if (isSensitiveName(key) && requestHeaders[key] === undefined) {
      requestHeaders[key] = headerText(value)
    }
  }

  return { url, requestHeaders, requestBody }
}
