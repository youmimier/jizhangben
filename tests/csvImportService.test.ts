import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { commitCsvImport, parseBillCsv } from '@/services/csvImportService'
import { createTransaction } from '@/services/transactionService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('微信 / 支付宝 / Money Flow CSV 导入', () => {
  it('正确解析微信账单（跳过头部说明、过滤中性交易与退款、自动去重与分类）', async () => {
    const categories = await db.categories.toArray()
    await createTransaction({
      type: 'expense',
      amountCents: 2800,
      categoryId: categories.find((c) => c.name === '餐饮')!.id,
      date: '2026-12-10',
      note: '瑞幸咖啡 · 生椰拿铁',
    })
    const existing = await db.transactions.toArray()

    const wechatCsv = [
      '微信支付账单明细,,,,,,,,',
      '昵称：[测试],,,,,,,,',
      '----------------------微信支付账单明细列表--------------------,,,,,,,,',
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号',
      '2026-12-10 09:15:00,商户消费,瑞幸咖啡,生椰拿铁,支出,¥28.00,零钱,支付成功,1001',
      '2026-12-11 18:30:00,商户消费,滴滴出行,快车车费,支出,¥35.50,零钱,支付成功,1002',
      '2026-12-11 20:00:00,零钱提现,银行卡,/,/,¥500.00,零钱,已到账,1003',
      '2026-12-12 10:00:00,转账,公司财务,工资补贴,收入,¥1200.00,零钱,已收钱,1004',
      '2026-12-12 11:00:00,商户消费,测试商家,退货商品,支出,¥99.00,零钱,已全额退款,1005',
    ].join('\n')

    const preview = parseBillCsv(wechatCsv, categories, existing)
    expect(preview.source).toBe('wechat')
    expect(preview.rows).toHaveLength(3)
    expect(preview.duplicateCount).toBe(1)
    expect(preview.skippedCount).toBe(2)

    const dupRow = preview.rows.find((r) => r.amountCents === 2800)!
    expect(dupRow.duplicate).toBe(true)
    expect(dupRow.selected).toBe(false)

    const taxiRow = preview.rows.find((r) => r.amountCents === 3550)!
    expect(taxiRow.type).toBe('expense')
    expect(taxiRow.selected).toBe(true)
    expect(categories.find((c) => c.id === taxiRow.categoryId)?.name).toBe('交通')

    const result = await commitCsvImport(preview.rows)
    expect(result.imported).toBe(2)
    expect(await db.transactions.count()).toBe(3)
    expect(await db.backups.count()).toBe(1)
  })

  it('正确解析 Money Flow 自身导出的 CSV', async () => {
    const categories = await db.categories.toArray()
    const mfCsv = [
      '日期,类型,金额,分类,备注,计入预算',
      '2026-12-01,支出,42.50,餐饮,加班晚饭,是',
      '2026-12-02,收入,5000.00,工资,月薪,否',
    ].join('\n')

    const preview = parseBillCsv(mfCsv, categories, [])
    expect(preview.source).toBe('money-flow')
    expect(preview.rows).toHaveLength(2)
    expect(preview.rows[0].amountCents).toBe(4250)
    expect(preview.rows[1].type).toBe('income')
  })
})
