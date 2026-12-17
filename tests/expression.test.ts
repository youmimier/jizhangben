import { describe, expect, it } from 'vitest'
import { evaluateMoneyExpression } from '@/lib/expression'

describe('evaluateMoneyExpression', () => {
  it('解析普通金额数字', () => {
    expect(evaluateMoneyExpression('38.5')).toEqual({ valid: true, cents: 3850, hasOperator: false })
    expect(evaluateMoneyExpression('120')).toEqual({ valid: true, cents: 12000, hasOperator: false })
  })

  it('安全求值加减表达式', () => {
    expect(evaluateMoneyExpression('38.5+12')).toEqual({ valid: true, cents: 5050, hasOperator: true })
    expect(evaluateMoneyExpression('100 - 15.5 + 4.5')).toEqual({
      valid: true,
      cents: 8900,
      hasOperator: true,
    })
  })

  it('拒绝非法或非正数输入', () => {
    expect(evaluateMoneyExpression('').valid).toBe(false)
    expect(evaluateMoneyExpression('0').valid).toBe(false)
    expect(evaluateMoneyExpression('10-20').valid).toBe(false)
    expect(evaluateMoneyExpression('12*3').valid).toBe(false)
    expect(evaluateMoneyExpression('abc').valid).toBe(false)
  })
})
