import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { createAccount } from '@/services/accountService'
import { createTransaction } from '@/services/transactionService'
import { getPeriodInsight } from '@/services/summaryService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('智能周期消费总结引擎（今日/本周/本月）', () => {
  it('准确汇总今日与本月消费总额、主力分类、主力账户及环比变化', async () => {
    const alipay = await createAccount({ name: '支付宝', type: 'ewallet', initialBalanceCents: 200000 })

    // 上月支出 200 元
    await createTransaction({
      type: 'expense',
      amountCents: 20000,
      categoryId: 'category-1',
      accountId: alipay.id,
      date: '2026-11-10',
      note: '上月午饭',
    })

    // 本月今日两笔支出（合计 300 元，较上月 +50%）
    await createTransaction({
      type: 'expense',
      amountCents: 18000,
      categoryId: 'category-1',
      accountId: alipay.id,
      date: '2026-12-13',
      note: '朋友火锅',
    })
    await createTransaction({
      type: 'expense',
      amountCents: 12000,
      categoryId: 'category-2',
      accountId: 'account-default',
      date: '2026-12-13',
      note: '打车',
    })

    const monthInsight = await getPeriodInsight('month', { today: '2026-12-13' })
    expect(monthInsight.expenseCents).toBe(30000)
    expect(monthInsight.expenseDeltaPercent).toBe(50)
    expect(monthInsight.topCategory?.name).toBe('餐饮')
    expect(monthInsight.topCategory?.sharePercent).toBe(60)
    expect(monthInsight.topAccount?.name).toBe('支付宝')
    expect(monthInsight.largestExpense?.title).toBe('朋友火锅')
    expect(monthInsight.headline).toContain('本月共消费 2 笔')

    const todayInsight = await getPeriodInsight('today', { today: '2026-12-13' })
    expect(todayInsight.expenseCents).toBe(30000)
    expect(todayInsight.txCount).toBe(2)
  })
})
