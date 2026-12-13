import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import {
  calibrateCashBalance,
  createAccount,
  deleteBalanceAdjustment,
  listAccountsWithBalances,
  listBalanceAdjustments,
  removeOrArchiveAccount,
  updateAccount,
  updateInitialBalance,
} from '@/services/accountService'
import { getCashBalance, getMonthExpenseCents } from '@/services/budgetService'
import { getYearlyOverview } from '@/services/analyticsService'
import { createTransaction } from '@/services/transactionService'

beforeEach(async () => {
  await resetDatabase()
  await ensureSeeded()
})

describe('账户余额校准与年度全景统计', () => {
  it('初始资金与余额校准精确更新可用资金，且不污染支出与预算口径', async () => {
    await updateInitialBalance(1000000) // 10,000 元
    await createTransaction({ type: 'expense', amountCents: 20000, categoryId: 'category-1', date: '2026-12-05' })
    expect(await getCashBalance()).toBe(980000)

    // 实际核对余额为 9500 元，自动生成 -300 元校准记录
    const adj = await calibrateCashBalance(950000, '对账差异')
    expect(adj?.amountCents).toBe(-30000)
    expect(await getCashBalance()).toBe(950000)
    // 本月消费支出依然是 200 元，不被校准污染
    expect(await getMonthExpenseCents('2026-12')).toBe(20000)

    const history = await listBalanceAdjustments()
    expect(history).toHaveLength(1)
    await deleteBalanceAdjustment(history[0].id)
    expect(await getCashBalance()).toBe(980000)
  })

  it('年度统计正确聚合 12 个月收支与年度结余率', async () => {
    await createTransaction({ type: 'income', amountCents: 1000000, categoryId: 'category-19', date: '2026-01-10' })
    await createTransaction({ type: 'expense', amountCents: 250000, categoryId: 'category-1', date: '2026-01-15' })
    await createTransaction({ type: 'expense', amountCents: 150000, categoryId: 'category-2', date: '2026-12-05' })

    const yearly = await getYearlyOverview(2026)
    expect(yearly.incomeCents).toBe(1000000)
    expect(yearly.expenseCents).toBe(400000)
    expect(yearly.netCashFlowCents).toBe(600000)
    expect(yearly.savingsRatePercent).toBe(60)
    expect(yearly.activeMonths).toBe(2)
    expect(yearly.months[0].incomeCents).toBe(1000000)
    expect(yearly.months[11].expenseCents).toBe(150000)
  })

  it('多账户余额独立精确核算，且账户间转账不改变总可用资金与月支出', async () => {
    await updateInitialBalance(100000) // 默认账户 1,000 元
    const bank = await createAccount({
      name: '招行储蓄卡',
      type: 'bank',
      initialBalanceCents: 500000, // 5,000 元
      color: '#2F80ED',
    })
    const alipay = await createAccount({
      name: '支付宝',
      type: 'ewallet',
      initialBalanceCents: 200000, // 2,000 元
    })

    // 银行卡收入 3,000 元、支付宝支出 350 元
    await createTransaction({
      type: 'income',
      amountCents: 300000,
      categoryId: 'category-19',
      accountId: bank.id,
      date: '2026-12-01',
    })
    await createTransaction({
      type: 'expense',
      amountCents: 35000,
      categoryId: 'category-1',
      accountId: alipay.id,
      date: '2026-12-02',
    })
    // 银行卡向支付宝转账 1,500 元
    await createTransaction({
      type: 'transfer',
      amountCents: 150000,
      accountId: bank.id,
      toAccountId: alipay.id,
      date: '2026-12-03',
      note: '转入零花钱',
    })

    const accounts = await listAccountsWithBalances()
    const byId = Object.fromEntries(accounts.map((a) => [a.id, a]))
    expect(byId['account-default'].balanceCents).toBe(100000)
    expect(byId[bank.id].balanceCents).toBe(500000 + 300000 - 150000) // 6,500 元
    expect(byId[alipay.id].balanceCents).toBe(200000 - 35000 + 150000) // 3,150 元

    // 所有账户之和必须严格等于全局可用资金
    const sumAccounts = accounts.reduce((s, a) => s + a.balanceCents, 0)
    expect(sumAccounts).toBe(await getCashBalance())
    // 转账绝对不污染本月消费支出
    expect(await getMonthExpenseCents('2026-12')).toBe(35000)
  })

  it('同账户转账被拒绝；有流水的账户删除时自动归档，无流水账户直接删除', async () => {
    const walletA = await createAccount({ name: '微信零钱', type: 'ewallet', initialBalanceCents: 50000 })
    const walletB = await createAccount({ name: '备用卡', type: 'bank', initialBalanceCents: 0 })

    await expect(
      createTransaction({
        type: 'transfer',
        amountCents: 10000,
        accountId: walletA.id,
        toAccountId: walletA.id,
        date: '2026-12-04',
      }),
    ).rejects.toThrow('转出和转入不能是同一个账户')

    await createTransaction({
      type: 'expense',
      amountCents: 5000,
      categoryId: 'category-1',
      accountId: walletA.id,
      date: '2026-12-04',
    })

    await updateAccount(walletA.id, { name: '微信钱包' })
    const resA = await removeOrArchiveAccount(walletA.id)
    expect(resA.archived).toBe(true)

    const resB = await removeOrArchiveAccount(walletB.id)
    expect(resB.archived).toBe(false)

    const visible = await listAccountsWithBalances()
    expect(visible.some((a) => a.id === walletA.id)).toBe(false)
    expect(visible.some((a) => a.id === walletB.id)).toBe(false)
  })
})
