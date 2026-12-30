/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../markdown'

describe('renderMarkdown', () => {
  it('renders headings, lists, emphasis and fenced code', () => {
    const html = renderMarkdown('# 标题\n\n- **一项**\n\n```js\nconst a = 1\n```')
    expect(html).toContain('<h1>')
    expect(html).toContain('标题')
    expect(html).toContain('<ul>')
    expect(html).toContain('<strong>一项</strong>')
    expect(html).toContain('<pre>')
    expect(html).toContain('const a = 1')
  })

  it('strips raw html and unsafe links', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n[ok](https://example.com)')
    expect(html).not.toContain('<script>')
    expect(html).toContain('href="https://example.com"')
  })
})
