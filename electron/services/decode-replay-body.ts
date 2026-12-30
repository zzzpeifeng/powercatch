/**
 * 重放响应体解码：按 Content-Encoding 解压，并在解压成功后去掉编码头。
 * 抓包路径已经解压；重放 IPC 需要同样处理，否则写回列表和 Agent 对比会看到压缩字节。
 */
import { brotliDecompressSync, gunzipSync, inflateSync } from 'zlib'

function headerText(headers: Record<string, unknown>, name: string): string {
  const value = headers[name] ?? headers[name.toLowerCase()]
  if (Array.isArray(value)) return value.join(',')
  if (value == null) return ''
  return String(value)
}

function isGzipBuffer(buffer: Buffer): boolean {
  return buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
}

export function decodeReplayResponseBody(
  buffer: Buffer,
  headers: Record<string, unknown>,
): { body: string; headers: Record<string, unknown> } {
  const encoding = headerText(headers, 'content-encoding').toLowerCase()
  let decoded = buffer
  let didDecode = false

  try {
    if (encoding.includes('gzip') || (!encoding && isGzipBuffer(buffer))) {
      decoded = gunzipSync(buffer)
      didDecode = true
    } else if (encoding.includes('deflate')) {
      decoded = inflateSync(buffer)
      didDecode = true
    } else if (encoding.includes('br')) {
      decoded = brotliDecompressSync(buffer)
      didDecode = true
    }
  } catch {
    decoded = buffer
    didDecode = false
  }

  const nextHeaders = { ...headers }
  if (didDecode) {
    delete nextHeaders['content-encoding']
    delete nextHeaders['Content-Encoding']
    delete nextHeaders['content-length']
    delete nextHeaders['Content-Length']
  }

  return {
    body: decoded.toString('utf-8'),
    headers: nextHeaders,
  }
}
