import { describe, expect, it } from 'vitest'
import { applyKeypadKey, evaluateAmountExpression } from '@/utils/expression'

describe('内置计算器表达式引擎', () => {
  it('纯数字解析与两位小数校验', () => {
    expect(evaluateAmountExpression('32.5')).toEqual({ cents: 3250, hasOperator: false, valid: true })
    expect(evaluateAmountExpression('0')).toEqual({ cents: 0, hasOperator: false, valid: false })
    expect(evaluateAmountExpression('')).toEqual({ cents: null, hasOperator: false, valid: false })
    expect(evaluateAmountExpression('12.345')).toEqual({ cents: null, hasOperator: false, valid: false })
  })

  it('精确整数分加减运算，无浮点误差', () => {
    expect(evaluateAmountExpression('0.1+0.2')).toEqual({ cents: 30, hasOperator: true, valid: true })
    expect(evaluateAmountExpression('18.5+12-3.25')).toEqual({ cents: 2725, hasOperator: true, valid: true })
    expect(evaluateAmountExpression('100-100')).toEqual({ cents: 0, hasOperator: true, valid: false })
    expect(evaluateAmountExpression('10-25')).toEqual({ cents: -1500, hasOperator: true, valid: false })
  })

  it('尾部暂留运算符安全容错', () => {
    expect(evaluateAmountExpression('18.5+')).toEqual({ cents: 1850, hasOperator: true, valid: true })
    expect(evaluateAmountExpression('18.5+12-')).toEqual({ cents: 3050, hasOperator: true, valid: true })
  })

  it('按键输入交互正确处理小数、运算符与求值', () => {
    let expr = ''
    for (const k of ['1', '8', '.', '5', '+', '1', '2', '.', '5']) {
      expr = applyKeypadKey(expr, k)
    }
    expect(expr).toBe('18.5+12.5')
    // 禁止同一操作数重复小数点
    expect(applyKeypadKey(expr, '.')).toBe('18.5+12.5')
    // 连续运算符替换为最新运算符
    expect(applyKeypadKey('18+', '-')).toBe('18-')
    // 等号求值化简
    expect(applyKeypadKey(expr, 'eval')).toBe('31')
    expect(applyKeypadKey('12.5+0.25', 'eval')).toBe('12.75')
    expect(applyKeypadKey('12.5', 'backspace')).toBe('12.')
    expect(applyKeypadKey('12.5', 'clear')).toBe('')
  })
})
