import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { createAccount, listAccountsWithBalances } from '@/services/accountService'
import {
  clearAutoCaptureLogs,
  commitCapturedPayment,
  deleteAutoRule,
  listAutoCaptureLogs,
  listAutoRules,
  parseBatchNotifications,
  parsePaymentNotification,
  saveAutoRule,
} from '@/services/autoCaptureService'

function resetLocalStorage(): void {
  if (typeof localStorage === 'undefined') {
    const store = new Map<string, string>()
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
      clear: () => store.clear(),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size
      },
    }
  } else {
    localStorage.clear()
  }
}

beforeEach(async () => {
  resetLocalStorage()
  await resetDatabase()
  await ensureSeeded()
})

describe('Android 通知与银行短信自动识别引擎', () => {
  it('精准解析招商银行消费短信并排除尾随余额干扰，匹配对应银行卡账户与餐饮分类', async () => {
    const bank = await createAccount({ name: '招行储蓄卡', type: 'bank', initialBalanceCents: 1000000 })
    const categories = await db.categories.toArray()
    const accounts = await listAccountsWithBalances()

    const parsed = parsePaymentNotification(
      '【招商银行】您账户1234于12月13日12:30在星巴克快捷支付消费人民币38.50元，余额11,000.00元。',
      categories,
      accounts,
      { baseToday: '2026-12-13' },
    )

    expect(parsed).not.toBeNull()
    expect(parsed?.type).toBe('expense')
    expect(parsed?.amountCents).toBe(3850)
    expect(parsed?.accountId).toBe(bank.id)
    expect(parsed?.merchant).toBe('星巴克')
    expect(parsed?.categoryName).toBe('餐饮')
    expect(parsed?.date).toBe('2026-12-13')
    expect(parsed?.time).toBe('12:30')
  })

  it('精准解析支付宝付款、微信支付与银行工资入账通知', async () => {
    const alipay = await createAccount({ name: '支付宝', type: 'ewallet', initialBalanceCents: 50000 })
    const wechat = await createAccount({ name: '微信零钱', type: 'ewallet', initialBalanceCents: 30000 })
    const categories = await db.categories.toArray()
    const accounts = await listAccountsWithBalances()

    const batch = parseBatchNotifications(
      [
        '支付宝：向瑞幸咖啡付款19.90元，付款方式：余额宝',
        '微信支付凭证：已支付¥42.00，收款方：美团外卖',
        '【工商银行】您尾号8888储蓄卡收入(工资)8,500.00元',
      ].join('\n'),
      categories,
      accounts,
      '2026-12-13',
    )

    expect(batch).toHaveLength(3)
    expect(batch[0].amountCents).toBe(1990)
    expect(batch[0].accountId).toBe(alipay.id)
    expect(batch[0].categoryName).toBe('餐饮')

    expect(batch[1].amountCents).toBe(4200)
    expect(batch[1].accountId).toBe(wechat.id)
    expect(batch[1].merchant).toBe('美团外卖')
    expect(batch[1].type).toBe('expense')

    expect(batch[2].type).toBe('income')
    expect(batch[2].amountCents).toBe(850000)
    expect(batch[2].categoryName).toBe('工资')
  })

  it('自定义商户分类规则优先命中，且自动入账内置防重复保护与日志记录', async () => {
    const bank = await createAccount({ name: '招行信用卡', type: 'credit', initialBalanceCents: 0 })
    const categories = await db.categories.toArray()
    const accounts = await listAccountsWithBalances()
    const transportCat = categories.find((c) => c.name === '交通')!

    const rule = saveAutoRule({
      keyword: '小鹏超充',
      type: 'expense',
      categoryId: transportCat.id,
      accountId: bank.id,
    })
    expect(listAutoRules()).toHaveLength(1)

    const parsed = parsePaymentNotification(
      '支付宝：向小鹏超充付款66.80元',
      categories,
      accounts,
      { baseToday: '2026-12-13' },
    )
    expect(parsed?.categoryId).toBe(transportCat.id)
    expect(parsed?.accountId).toBe(bank.id)
    expect(parsed?.matchedRuleKeyword).toBe('小鹏超充')

    // 首次提交成功，短时间内重复通知被防重跳过
    const first = await commitCapturedPayment(parsed!)
    expect(first.status).toBe('saved')
    const second = await commitCapturedPayment(parsed!)
    expect(second.status).toBe('duplicate')
    expect(listAutoCaptureLogs()).toHaveLength(1)

    clearAutoCaptureLogs()
    expect(listAutoCaptureLogs()).toHaveLength(0)

    deleteAutoRule(rule.id)
    expect(listAutoRules()).toHaveLength(0)
  })

  it('存在多张同银行卡片时按 4 位尾号精准匹配对应账户', async () => {
    const cardA = await createAccount({ name: '招行1234', type: 'bank', initialBalanceCents: 500000 })
    const cardB = await createAccount({ name: '招行5678', type: 'credit', initialBalanceCents: 0 })
    const categories = await db.categories.toArray()
    const accounts = await listAccountsWithBalances()

    const parsed = parsePaymentNotification(
      '【招商银行】您尾号5678信用卡于12月13日消费人民币128.00元（山姆会员店）',
      categories,
      accounts,
      { baseToday: '2026-12-13' },
    )
    expect(parsed?.accountId).toBe(cardB.id)
    expect(parsed?.accountId).not.toBe(cardA.id)
  })

  it('跨通道智能防重：支付宝识屏与银行扣款短信在 90 秒内命中同一金额自动去重不双记', async () => {
    await createAccount({ name: '支付宝', type: 'ewallet', initialBalanceCents: 100000 })
    await createAccount({ name: '招行储蓄卡', type: 'bank', initialBalanceCents: 500000 })
    const categories = await db.categories.toArray()
    const accounts = await listAccountsWithBalances()

    const fromAlipay = parsePaymentNotification(
      '支付宝：向星巴克付款38.50元',
      categories,
      accounts,
      { baseToday: '2026-12-13' },
    )!
    const fromBankSms = parsePaymentNotification(
      '【招商银行】您储蓄卡消费人民币38.50元（星巴克），余额4,961.50元',
      categories,
      accounts,
      { baseToday: '2026-12-13' },
    )!

    const r1 = await commitCapturedPayment(fromAlipay)
    const r2 = await commitCapturedPayment(fromBankSms)
    expect(r1.status).toBe('saved')
    expect(r2.status).toBe('duplicate')
    expect(await db.transactions.count()).toBe(1)
  })

  it('「消费退款 / 支付退款」优先判定为收入而非支出', async () => {
    const categories = await db.categories.toArray()
    const accounts = await listAccountsWithBalances()
    const parsed = parsePaymentNotification(
      '【招商银行】您尾号1234信用卡消费退款人民币88.00元（淘宝）',
      categories,
      accounts,
      { baseToday: '2026-12-13' },
    )
    expect(parsed?.type).toBe('income')
    expect(parsed?.amountCents).toBe(8800)
  })
})
