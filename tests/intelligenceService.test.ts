import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { createAccount, updateInitialBalance } from '@/services/accountService'
import { createTransaction } from '@/services/transactionService'
import { getFinancialDiagnostics } from '@/services/intelligenceService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('智能财务诊断引擎（健康评分 / 异常雷达 / 订阅发现 / 消费节奏）', () => {
  it('正确计算健康分、现金安全垫、异常大额支出、疑似月度订阅与多账户占比', async () => {
    await updateInitialBalance(1000000) // 10,000 元
    const alipay = await createAccount({ name: '支付宝', type: 'ewallet', initialBalanceCents: 300000 })

    // 收入 12,000 元
    await createTransaction({
      type: 'income',
      amountCents: 1200000,
      categoryId: 'category-19',
      accountId: 'account-default',
      date: '2026-12-01',
      note: '工资',
    })

    // 跨 2 个月的近似固定订阅：iCloud 21 元（11 月和 12 月均有）
    await createTransaction({
      type: 'expense',
      amountCents: 2100,
      categoryId: 'category-7',
      accountId: alipay.id,
      date: '2026-11-10',
      note: 'iCloud存储',
    })
    await createTransaction({
      type: 'expense',
      amountCents: 2100,
      categoryId: 'category-7',
      accountId: alipay.id,
      date: '2026-12-10',
      note: 'iCloud存储',
    })

    // 常规餐饮 3 笔（均值约 30 元）+ 1 笔异常大额餐饮 360 元（> 2.2x 且 >= 100 元）
    await createTransaction({ type: 'expense', amountCents: 2800, categoryId: 'category-1', accountId: alipay.id, date: '2026-12-02', note: '午饭' })
    await createTransaction({ type: 'expense', amountCents: 3200, categoryId: 'category-1', accountId: alipay.id, date: '2026-12-03', note: '晚饭' })
    await createTransaction({ type: 'expense', amountCents: 3000, categoryId: 'category-1', accountId: 'account-default', date: '2026-12-04', note: '快餐' })
    await createTransaction({ type: 'expense', amountCents: 36000, categoryId: 'category-1', accountId: 'account-default', date: '2026-12-12', note: '高档聚餐' })

    const diag = await getFinancialDiagnostics('2026-12', '2026-12-13')
    expect(diag.health.score).toBeGreaterThanOrEqual(70)
    expect(diag.health.runwayDays).not.toBeNull()

    // 异常大额雷达命中「高档聚餐」
    expect(diag.anomalies.some((a) => a.title === '高档聚餐')).toBe(true)

    // 疑似月度订阅命中「iCloud存储」
    expect(diag.subscriptions.some((s) => s.name === 'iCloud存储' && s.monthsCount === 2)).toBe(true)

    // 多账户支出分布含支付宝和默认账户
    expect(diag.accountShares.length).toBeGreaterThanOrEqual(2)
  })
})
