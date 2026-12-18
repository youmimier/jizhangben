import { describe, expect, it } from 'vitest'
import { parseBankOrWalletCsv } from '@/lib/csvImport'
import type { NlCategoryOption } from '@/lib/nlParser'

const CATS: NlCategoryOption[] = [
  { id: 'c-life', name: '生活费', type: 'EXPENSE' },
  { id: 'c-climb', name: '攀岩', type: 'EXPENSE' },
  { id: 'c-comm', name: '话费/GPT/车费', type: 'EXPENSE' },
  { id: 'c-other-in', name: '其他收入', type: 'INCOME' },
]

describe('parseBankOrWalletCsv (微信/支付宝/Pocket CSV 智能导入)', () => {
  it('解析微信支付账单 CSV 并过滤不计收支行', () => {
    const sample = [
      '微信支付账单明细',
      '----------------------',
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号',
      '2026-12-15 12:10:00,商户消费,瑞幸咖啡,生椰拿铁,支出,¥18.50,零钱,支付成功,1001',
      '2026-12-16 19:30:00,商户消费,岩时攀岩馆,室内抱石单次票,支出,¥120.00,招商银行,支付成功,1002',
      '2026-12-16 20:00:00,零钱提现,招商银行,/,不计收支,¥500.00,零钱,已到账,1003',
      '2026-12-17 09:00:00,转账,公司财务,差旅报销,收入,¥200.00,零钱,已收钱,1004',
    ].join('\n')

    const parsed = parseBankOrWalletCsv(sample, CATS)
    expect(parsed.source).toBe('wechat')
    expect(parsed.rows).toHaveLength(3)
    expect(parsed.rows[0].amountCents).toBe(1850)
    expect(parsed.rows[0].suggestedCategoryId).toBe('c-life')
    expect(parsed.rows[1].suggestedCategoryId).toBe('c-climb')
    expect(parsed.rows[2].type).toBe('INCOME')
    expect(parsed.rows[2].amountCents).toBe(20000)
  })
})
