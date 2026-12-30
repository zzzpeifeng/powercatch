const CODE_REQUEST = /(看代码|读代码|读仓库|查看代码|查看源码|看源码|读源码|代码实现|实现代码|仓库代码|克隆仓库|看一下代码|看看代码|对照代码|定位实现)/gi

const NEGATION_BEFORE = /(不要|别再|别|勿|不用|无需|不必|先别|先不要|暂时不|禁止)\s*$/

/** 判断用户是否明确要求看代码 / 读仓库 */
export function userAskedToReadCode(text: string): boolean {
  if (!text) return false
  CODE_REQUEST.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CODE_REQUEST.exec(text))) {
    const prefix = text.slice(Math.max(0, match.index - 8), match.index)
    if (!NEGATION_BEFORE.test(prefix)) return true
  }
  return false
}

export function extractHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

export function hostsDiffer(originalUrl: string | undefined, nextUrl: string): boolean {
  if (!originalUrl) return false
  const a = extractHost(originalUrl)
  const b = extractHost(nextUrl)
  return Boolean(a && b && a !== b)
}
