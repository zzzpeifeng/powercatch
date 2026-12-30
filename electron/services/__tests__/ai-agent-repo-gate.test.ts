import { describe, expect, it } from 'vitest'
import { userAskedToReadCode } from '../../../src/services/agent-intent'

describe('repo tool gate intent', () => {
  it('does not treat ordinary replay questions as repo requests', () => {
    expect(userAskedToReadCode('把这个 500 重放一次')).toBe(false)
    expect(userAskedToReadCode('不要看代码')).toBe(false)
    expect(userAskedToReadCode('请看代码')).toBe(true)
  })
})
