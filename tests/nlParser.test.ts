import { describe, expect, it } from 'vitest'
import { parseNaturalTransaction, type NlAccountOption, type NlCategoryOption } from '@/lib/nlParser'

const CATS: NlCategoryOption[] = [
  { id: 'c-life', name: '生活费', type: 'EXPENSE' },
  { id: 'c-climb', name: '攀岩', type: 'EXPENSE' },
  { id: 'c-ent', name: '娱乐支出', type: 'EXPENSE' },
  { id: 'c-comm', name: '话费/GPT/车费', type: 'EXPENSE' },
  { id: 'c-shop', name: '购物生活', type: 'EXPENSE' },
  { id: 'c-salary', name: '工资', type: 'INCOME' },
  { id: 'c-other-in', name: '其他收入', type: 'INCOME' },
]

const ACCS: NlAccountOption[] = [
  { id: 'a-main', name: '日常账户', isDefault: true },
  { id: 'a-wx', name: '微信钱包' },
  { id: 'a-cc', name: '招行信用卡', isLiability: true },
]

describe('parseNaturalTransaction (Pocket 1.2 一句话速记)', () => {
  it('解析相对日期、关键词分类与算式金额', () => {
    const res = parseNaturalTransaction('昨天 星巴克拿铁 28+10 微信钱包', CATS, ACCS, '2026-12-18')
    expect(res.type).toBe('EXPENSE')
    expect(res.date).toBe('2026-12-17')
    expect(res.amountCents).toBe(3800)
    expect(res.categoryId).toBe('c-life')
    expect(res.accountId).toBe('a-wx')
    expect(res.confidence).toBe('high')
  })

  it('解析信用卡还款为负债转账而非消费', () => {
    const res = parseNaturalTransaction('还招行信用卡 500', CATS, ACCS, '2026-12-18')
    expect(res.type).toBe('TRANSFER')
    expect(res.amountCents).toBe(50000)
    expect(res.accountId).toBe('a-main')
    expect(res.toAccountId).toBe('a-cc')
  })

  it('解析退款与收入', () => {
    const ref = parseNaturalTransaction('12月15日 淘宝衣服退款 45.5', CATS, ACCS, '2026-12-18')
    expect(ref.type).toBe('REFUND')
    expect(ref.date).toBe('2026-12-15')
    expect(ref.amountCents).toBe(4550)
    expect(ref.categoryId).toBe('c-shop')

    const inc = parseNaturalTransaction('收到报销 260', CATS, ACCS, '2026-12-18')
    expect(inc.type).toBe('INCOME')
    expect(inc.amountCents).toBe(26000)
    expect(inc.categoryId).toBe('c-other-in')
  })
})
