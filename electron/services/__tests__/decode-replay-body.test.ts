import { gzipSync } from 'zlib'
import { describe, expect, it } from 'vitest'
import { decodeReplayResponseBody } from '../decode-replay-body'

describe('decodeReplayResponseBody', () => {
  it('decompresses gzip bodies and drops encoding headers', () => {
    const raw = gzipSync(Buffer.from('<html>ok</html>', 'utf-8'))
    const result = decodeReplayResponseBody(raw, {
      'content-encoding': 'gzip',
      'content-length': String(raw.length),
      'content-type': 'text/html',
    })

    expect(result.body).toBe('<html>ok</html>')
    expect(result.headers['content-encoding']).toBeUndefined()
    expect(result.headers['content-length']).toBeUndefined()
    expect(result.headers['content-type']).toBe('text/html')
  })

  it('keeps uncompressed text unchanged', () => {
    const raw = Buffer.from('{"ok":true}', 'utf-8')
    const result = decodeReplayResponseBody(raw, { 'content-type': 'application/json' })
    expect(result.body).toBe('{"ok":true}')
    expect(result.headers['content-type']).toBe('application/json')
  })
})
