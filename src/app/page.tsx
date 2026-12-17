'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import dayjs from 'dayjs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Pencil,
  Plus,
  Receipt,
  Sparkles,
  Wallet,
} from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { CalendarBoard } from '@/components/CalendarBoard'
import { DayDrawer } from '@/components/DayDrawer'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, formatCNY, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { DashboardPayload } from '@/types/pocket'

const INCOME_STATUS_TEXT: Record<string, string> = {
  PENDING: '待到账',
  PARTIAL: '部分到账',
  RECEIVED: '已到账',
  CANCELLED: '已取消',
}

export default function DashboardPage() {
  const queryClient = useQueryClient()
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const calendarMonth = usePocketStore((s) => s.calendarMonth)
  const selectedDate = usePocketStore((s) => s.selectedDate)
  const dayDrawerOpen = usePocketStore((s) => s.dayDrawerOpen)
  const setCalendarMonth = usePocketStore((s) => s.setCalendarMonth)
  const selectDate = usePocketStore((s) => s.selectDate)
  const setDayDrawerOpen = usePocketStore((s) => s.setDayDrawerOpen)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)
  const showToast = usePocketStore((s) => s.showToast)

  const [incomeModalOpen, setIncomeModalOpen] = useState(false)
  const [expectedIncomeInput, setExpectedIncomeInput] = useState('5000.00')
  const [incomeAmount, setIncomeAmount] = useState('5000.00')
  const [incomeAccountId, setIncomeAccountId] = useState('')
  const [incomeDate, setIncomeDate] = useState(dayjs().format('YYYY-MM-DD'))
  const [applyDefaultIncome, setApplyDefaultIncome] = useState(false)
  const [incomeBusy, setIncomeBusy] = useState(false)

  const queryUrl = `/api/dashboard?month=${encodeURIComponent(calendarMonth)}${
    activeCycleId ? `&cycleId=${encodeURIComponent(activeCycleId)}` : ''
  }`

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', activeCycleId, calendarMonth],
    queryFn: () => apiFetch<DashboardPayload>(queryUrl),
  })

  const selectedDayTransactions = (data?.calendarTransactions ?? []).filter(
    (t) => t.date === selectedDate,
  )

  // 计算工资周期剩余天数与日均安全可用额度
  const cyclePace = useMemo(() => {
    if (!data?.cycle) return { totalDays: 30, remainingDays: 1, elapsedPct: 0, dailySafeCents: 0, budgetUsagePct: 0 }
    const start = dayjs(data.cycle.startDate)
    const end = dayjs(data.cycle.endDate)
    const today = dayjs().startOf('day')
    const totalDays = Math.max(1, end.diff(start, 'day') + 1)
    const elapsedDays = today.isBefore(start)
      ? 0
      : today.isAfter(end)
        ? totalDays
        : today.diff(start, 'day') + 1
    const remainingDays = Math.max(1, totalDays - elapsedDays + 1)
    const elapsedPct = Math.min(100, Math.round((elapsedDays / totalDays) * 100))
    const pool = Math.max(0, data.summary.remainingBudgetCents)
    const dailySafeCents = Math.floor(pool / remainingDays)
    const budgetUsagePct =
      data.summary.totalPlannedBudgetCents > 0
        ? Math.round((data.summary.actualExpenseCents / data.summary.totalPlannedBudgetCents) * 100)
        : 0
    return { totalDays, remainingDays, elapsedPct, dailySafeCents, budgetUsagePct }
  }, [data])

  const pendingBills = useMemo(
    () => (data?.billInstances ?? []).filter((b) => b.status === 'PENDING' || b.status === 'OVERDUE'),
    [data?.billInstances],
  )

  function openEditIncome(mode: 'confirm' | 'edit-expected' | 'edit-actual' = 'confirm') {
    if (!data?.incomePlan) return
    setExpectedIncomeInput(centsToYuanString(data.incomePlan.expectedAmountCents))
    if (mode === 'confirm' && data.incomePlan.actualAmountCents === 0) {
      setIncomeAmount(centsToYuanString(data.incomePlan.expectedAmountCents))
    } else {
      setIncomeAmount(centsToYuanString(data.incomePlan.actualAmountCents))
    }
    setIncomeAccountId(
      data.incomePlan.accountId ||
        data.accounts.find((a) => a.isDefault)?.id ||
        data.accounts[0]?.id ||
        '',
    )
    setIncomeDate(data.incomePlan.receivedDate || dayjs().format('YYYY-MM-DD'))
    setApplyDefaultIncome(false)
    setIncomeModalOpen(true)
  }

  async function submitConfirmIncome(e: React.FormEvent) {
    e.preventDefault()
    if (!data?.cycle) return
    const expectedCents = yuanToCents(expectedIncomeInput)
    const actualCents = yuanToCents(incomeAmount)
    if (expectedCents < 0 || actualCents < 0) {
      showToast('金额不能为负数', 'error')
      return
    }
    setIncomeBusy(true)
    try {
      await apiFetch('/api/income-plans/confirm', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: data.cycle.id,
          expectedAmountCents: expectedCents,
          actualAmountCents: actualCents,
          receivedDate: incomeDate,
          accountId: incomeAccountId || undefined,
          applyAsDefault: applyDefaultIncome,
        }),
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
      ])
      setIncomeModalOpen(false)
      showToast('本周期收入已更新，预算与余额已重新计算')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存收入失败', 'error')
    } finally {
      setIncomeBusy(false)
    }
  }

  return (
    <AppShell>
      {isLoading || !data ? (
        <div className="space-y-4">
          <div className="grid gap-3 lg:grid-cols-12">
            <div className="h-44 animate-pulse rounded-3xl bg-zinc-200/70 lg:col-span-5 dark:bg-zinc-800/70" />
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:col-span-7">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-20 animate-pulse rounded-2xl bg-white dark:bg-zinc-900" />
              ))}
            </div>
          </div>
          <div className="h-[500px] animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
        </div>
      ) : (
        <div className="space-y-5">
          {/* 第二层：主次分明的旗舰财务驾驶舱（左侧黑曜石焦点卡 + 右侧 5 项精准指标） */}
          <section aria-label="财务总览" className="grid gap-3 lg:grid-cols-12">
            {/* Hero 焦点卡：可自由支配 + 周期进度 + 日均安全花 */}
            <div className="relative overflow-hidden rounded-3xl bg-zinc-950 p-5 text-white shadow-sm lg:col-span-5 dark:border dark:border-zinc-800 dark:bg-zinc-900">
              <div className="pointer-events-none absolute -top-12 -right-12 h-36 w-36 rounded-full bg-emerald-500/15 blur-2xl" />
              <div className="relative flex h-full flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-zinc-400">可自由支配金额</p>
                    <p
                      className={`mt-1 text-3xl font-bold tracking-tight tabular-nums sm:text-[34px] ${
                        data.summary.disposableBalanceCents < 0 ? 'text-amber-300' : 'text-white'
                      }`}
                    >
                      {formatCNY(data.summary.disposableBalanceCents)}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-zinc-200 tabular-nums">
                    <Sparkles className="h-3 w-3 text-emerald-400" />
                    剩 {cyclePace.remainingDays} 天 · 日均 {formatCNY(cyclePace.dailySafeCents, { compact: true })}
                  </span>
                </div>

                {/* 周期进度与快捷动作 */}
                <div className="space-y-2.5">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                      <span>周期时间进度 {cyclePace.elapsedPct}%</span>
                      <span>
                        预算消耗{' '}
                        <strong className={cyclePace.budgetUsagePct > 100 ? 'text-rose-400' : 'text-zinc-200'}>
                          {cyclePace.budgetUsagePct}%
                        </strong>
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all ${
                          cyclePace.budgetUsagePct > 100
                            ? 'bg-rose-400'
                            : cyclePace.budgetUsagePct > cyclePace.elapsedPct + 15
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                        }`}
                        style={{ width: `${Math.min(100, cyclePace.budgetUsagePct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-zinc-400 tabular-nums">
                    <span>
                      日常余额 {formatCNY(data.summary.liquidCashBalanceCents, { compact: true })} · 累计储蓄{' '}
                      <strong className="text-emerald-400">{formatCNY(data.savings.cumulativeTotalCents, { compact: true })}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => openQuickRecord({ type: 'EXPENSE', date: selectedDate })}
                      className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 active:scale-95"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      记一笔
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 右侧 5 项精炼指标网格 */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:col-span-7">
              {/* 预计收入 */}
              <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs text-zinc-500">预计收入</span>
                  <button
                    type="button"
                    onClick={() => openEditIncome('edit-expected')}
                    className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                    修改
                  </button>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-1">
                  <p className="text-lg font-bold text-zinc-950 tabular-nums dark:text-white">
                    {formatCNY(data.summary.plannedIncomeCents)}
                  </p>
                  {data.incomePlan && (
                    <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {INCOME_STATUS_TEXT[data.incomePlan.status]}
                    </span>
                  )}
                </div>
              </div>

              {/* 实际收入 */}
              <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-500">实际收入</span>
                  {data.incomePlan && (
                    <button
                      type="button"
                      onClick={() =>
                        openEditIncome(data.incomePlan?.status === 'RECEIVED' ? 'edit-actual' : 'confirm')
                      }
                      className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {data.incomePlan.status === 'RECEIVED' ? '修改' : '确认到账'}
                    </button>
                  )}
                </div>
                <p className="mt-2 text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCNY(data.summary.actualIncomeCents)}
                </p>
              </div>

              {/* 实际支出 */}
              <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-500">实际支出</span>
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    / {formatCNY(data.summary.totalPlannedBudgetCents, { compact: true })}
                  </span>
                </div>
                <p className="mt-2 text-lg font-bold text-zinc-950 tabular-nums dark:text-white">
                  {formatCNY(data.summary.actualExpenseCents)}
                </p>
              </div>

              {/* 剩余预算 */}
              <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
                <span className="text-xs text-zinc-500">剩余预算</span>
                <p
                  className={`mt-2 text-lg font-bold tabular-nums ${
                    data.summary.remainingBudgetCents < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-zinc-950 dark:text-white'
                  }`}
                >
                  {formatCNY(data.summary.remainingBudgetCents)}
                </p>
              </div>

              {/* 预计周期结余（占 2 格宽于移动端，1 格于桌面并排） */}
              <div className="col-span-2 flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 sm:col-span-2 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-zinc-500">预计周期结余</span>
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    待付账单 {formatCNY(data.summary.unpaidBillsCents, { compact: true })} · 待储蓄{' '}
                    {formatCNY(data.summary.pendingSavingsCents, { compact: true })}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <p
                    className={`text-lg font-bold tabular-nums ${
                      data.summary.projectedCycleSurplusCents < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatCNY(data.summary.projectedCycleSurplusCents)}
                  </p>
                  <Link
                    href="/budgets"
                    className="text-[11px] font-medium text-zinc-500 hover:text-zinc-950 dark:hover:text-white"
                  >
                    预算与储蓄明细 ›
                  </Link>
                </div>
              </div>
            </div>
          </section>

          {/* 第三层：旗舰热力大日历（占据首页绝对主视觉面积） */}
          <CalendarBoard
            monthKey={calendarMonth}
            selectedDate={selectedDate}
            cycle={data.cycle}
            dailyExpenses={data.calendarDailyExpenses}
            transactions={data.calendarTransactions}
            billInstances={data.billInstances}
            onChangeMonth={(m) => setCalendarMonth(m)}
            onSelectDate={(d) => selectDate(d, true)}
            onQuickAddDate={(d) => {
              selectDate(d, false)
              openQuickRecord({ type: 'EXPENSE', date: d })
            }}
          />

          {/* 第四层 & 第五层：当日账单 + 快捷记账与待付固定账单提醒 */}
          <div className="grid gap-4 lg:grid-cols-3">
            <section
              aria-label="当日账单"
              className="rounded-3xl border border-zinc-200/80 bg-white p-5 lg:col-span-2 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-zinc-950 dark:text-white">
                    {dayjs(selectedDate).format('M月D日')} 账单
                  </h3>
                  <p className="text-xs text-zinc-500">
                    共 {selectedDayTransactions.length} 笔 · 当日有效支出{' '}
                    <span className="font-semibold text-zinc-900 tabular-nums dark:text-zinc-200">
                      {formatCNY(data.calendarDailyExpenses[selectedDate] ?? 0)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openQuickRecord({ type: 'EXPENSE', date: selectedDate })}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-900 transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  记当天
                </button>
              </div>

              {selectedDayTransactions.length === 0 ? (
                <p className="rounded-2xl bg-zinc-50 py-9 text-center text-xs text-zinc-500 dark:bg-zinc-950/60">
                  这一天暂无消费记录，点击日历任意日期查看历史账单，或按键盘 N 键极速记一笔
                </p>
              ) : (
                <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {selectedDayTransactions.map((tx) => (
                    <li key={tx.id}>
                      <button
                        type="button"
                        onClick={() => openEditTransaction(tx)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl px-1 py-3 text-left transition hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: tx.categoryColor || '#71717a' }}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
                              {tx.note || tx.categoryName || tx.type}
                            </p>
                            <p className="text-xs text-zinc-500">
                              {tx.categoryName || (tx.type === 'SAVINGS_TRANSFER' ? '储蓄存入' : '账户转账')} ·{' '}
                              {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-sm font-semibold tabular-nums ${
                            tx.type === 'INCOME' || tx.type === 'REFUND'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : tx.type === 'TRANSFER' || tx.type === 'SAVINGS_TRANSFER'
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-zinc-950 dark:text-zinc-100'
                          }`}
                        >
                          {tx.type === 'INCOME' || tx.type === 'REFUND' ? '+' : tx.type === 'EXPENSE' ? '-' : ''}
                          {formatCNY(tx.amountCents)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 第五层：快捷操作 + 本周期即将到期固定账单 */}
            <section className="flex flex-col justify-between gap-4 rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <div>
                <h3 className="text-base font-semibold text-zinc-950 dark:text-white">快捷记账</h3>
                <div className="mt-3 grid gap-2">
                  <button
                    type="button"
                    onClick={() => openQuickRecord({ type: 'EXPENSE', date: selectedDate })}
                    className="flex items-center justify-center gap-2 rounded-2xl bg-zinc-950 px-4 py-3 text-sm font-semibold text-white transition hover:bg-zinc-800 active:scale-[0.98] dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <ArrowUpRight className="h-4 w-4" />
                    新增支出
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openQuickRecord({ type: 'INCOME', date: selectedDate })}
                      className="flex items-center justify-center gap-1.5 rounded-2xl border border-zinc-200 bg-white px-3 py-2.5 text-xs font-semibold text-zinc-900 transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600" />
                      新增收入
                    </button>
                    <Link
                      href="/budgets"
                      className="flex items-center justify-center gap-1.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      预算规划
                    </Link>
                  </div>
                </div>

                {/* 待支付固定账单直达提醒 */}
                {pendingBills.length > 0 && (
                  <div className="mt-4 rounded-2xl border border-amber-200/70 bg-amber-50/50 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300">
                        <Receipt className="h-3.5 w-3.5" />
                        待支付固定账单 ({pendingBills.length})
                      </span>
                      <Link href="/budgets" className="font-semibold text-amber-700 hover:underline dark:text-amber-400">
                        去支付 ›
                      </Link>
                    </div>
                    <ul className="space-y-1 text-xs text-amber-900/80 dark:text-amber-200/80">
                      {pendingBills.slice(0, 3).map((b) => (
                        <li key={b.id} className="flex items-center justify-between">
                          <span className="truncate">{b.name}（{b.dueDate.slice(5)}）</span>
                          <strong className="tabular-nums">{formatCNY(b.plannedAmountCents, { compact: true })}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-500 dark:bg-zinc-950/60">
                预算分配率 <strong className="text-zinc-800 dark:text-zinc-200">{(data.summary.budgetAllocationRate * 100).toFixed(1)}%</strong> · 计划储蓄率{' '}
                <strong className="text-zinc-800 dark:text-zinc-200">{(data.summary.plannedSavingsRate * 100).toFixed(1)}%</strong>
              </div>
            </section>
          </div>

          {/* 日历点击右侧滑出抽屉 */}
          <DayDrawer
            open={dayDrawerOpen}
            dateKey={selectedDate}
            transactions={selectedDayTransactions}
            onClose={() => setDayDrawerOpen(false)}
          />

          {/* 改写预计收入 / 确认实际到账弹窗 */}
          {incomeModalOpen && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
              onClick={() => setIncomeModalOpen(false)}
            >
              <div
                role="dialog"
                aria-label="确认工资到账"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl dark:bg-zinc-900"
              >
                <h3 className="text-lg font-semibold text-zinc-950 dark:text-white">编辑本周期收入</h3>
                <p className="mt-1 text-xs text-zinc-500">
                  可随时修改本周期预计收入与实际到账金额（填 0 表示待到账），确认后实时重算预算与账户余额。
                </p>
                <form onSubmit={submitConfirmIncome} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">本周期预计收入 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      aria-label="预计收入金额"
                      value={expectedIncomeInput}
                      onChange={(e) => setExpectedIncomeInput(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">实际到账收入 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      aria-label="实际到账金额"
                      value={incomeAmount}
                      onChange={(e) => setIncomeAmount(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">入账账户</label>
                    <select
                      value={incomeAccountId}
                      onChange={(e) => setIncomeAccountId(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    >
                      {data.accounts.filter((a) => !a.isSavings).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">到账日期</label>
                    <input
                      type="date"
                      value={incomeDate}
                      onChange={(e) => setIncomeDate(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <label className="flex items-center gap-2 pt-1 text-xs text-zinc-600 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={applyDefaultIncome}
                      onChange={(e) => setApplyDefaultIncome(e.target.checked)}
                      className="h-4 w-4 rounded border-zinc-300 accent-zinc-950"
                    />
                    同时将此预计收入设为以后周期的默认值
                  </label>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIncomeModalOpen(false)}
                      className="flex-1 rounded-xl border border-zinc-200 py-2.5 text-sm font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={incomeBusy}
                      className="flex-1 rounded-xl bg-zinc-950 py-2.5 text-sm font-semibold text-white dark:bg-white dark:text-zinc-950"
                    >
                      {incomeBusy ? '保存中…' : '确认到账'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </AppShell>
  )
}
