'use client'

import Link from 'next/link'
import { useState } from 'react'
import dayjs from 'dayjs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Pencil,
  Plus,
  Receipt,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { CalendarBoard } from '@/components/CalendarBoard'
import { DayDrawer } from '@/components/DayDrawer'
import { SmartQuickBar } from '@/components/SmartQuickBar'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, formatCNY, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { DashboardPayload } from '@/types/pocket'

export default function DashboardPage() {
  const queryClient = useQueryClient()
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const calendarMonth = usePocketStore((s) => s.calendarMonth)
  const setCalendarMonth = usePocketStore((s) => s.setCalendarMonth)
  const selectedDate = usePocketStore((s) => s.selectedDate)
  const selectDate = usePocketStore((s) => s.selectDate)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)
  const openEditTransaction = usePocketStore((s) => s.openEditTransaction)
  const showToast = usePocketStore((s) => s.showToast)

  const [drawerOpen, setDrawerOpen] = useState(false)

  // 工资到账确认与预计/实际改写弹窗
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [expectedIncomeYuan, setExpectedIncomeYuan] = useState('5000.00')
  const [confirmYuan, setConfirmYuan] = useState('5000.00')
  const [confirmDate, setConfirmDate] = useState(dayjs().format('YYYY-MM-DD'))
  const [confirmAccountId, setConfirmAccountId] = useState('')
  const [applyDefaultIncome, setApplyDefaultIncome] = useState(false)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const queryUrl = `/api/dashboard?month=${encodeURIComponent(calendarMonth)}${
    activeCycleId ? `&cycleId=${encodeURIComponent(activeCycleId)}` : ''
  }`

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', activeCycleId, calendarMonth],
    queryFn: () => apiFetch<DashboardPayload>(queryUrl),
  })

  const selectedDayTransactions = (data?.calendarTransactions ?? []).filter(
    (t) => t.date === selectedDate,
  )
  const selectedDayExpense = data?.calendarDailyExpenses[selectedDate] ?? 0

  function openConfirmIncomeModal() {
    if (!data?.incomePlan) return
    setExpectedIncomeYuan(centsToYuanString(data.incomePlan.expectedAmountCents))
    setConfirmYuan(
      centsToYuanString(
        data.incomePlan.actualAmountCents > 0
          ? data.incomePlan.actualAmountCents
          : data.incomePlan.expectedAmountCents,
      ),
    )
    setConfirmDate(data.incomePlan.receivedDate || dayjs().format('YYYY-MM-DD'))
    const defaultAcc =
      data.incomePlan.accountId ||
      data.accounts.find((a) => a.isDefault && !a.isLiability)?.id ||
      data.accounts.find((a) => !a.isSavings && !a.isLiability)?.id ||
      ''
    setConfirmAccountId(defaultAcc)
    setApplyDefaultIncome(false)
    setConfirmOpen(true)
  }

  async function submitConfirmIncome(e: React.FormEvent) {
    e.preventDefault()
    if (!data?.cycle) return
    const expectedCents = yuanToCents(expectedIncomeYuan)
    const cents = yuanToCents(confirmYuan)
    if (expectedCents < 0 || cents < 0) {
      showToast('请输入有效收入金额', 'error')
      return
    }
    setConfirmBusy(true)
    try {
      await apiFetch('/api/income-plans/confirm', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: data.cycle.id,
          expectedAmountCents: expectedCents,
          actualAmountCents: cents,
          receivedDate: confirmDate,
          accountId: confirmAccountId || undefined,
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
      setConfirmOpen(false)
      showToast(cents > 0 ? '本周期收入与实际到账已更新' : '已更新预计收入（当前为待到账）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存收入失败', 'error')
    } finally {
      setConfirmBusy(false)
    }
  }

  const incomeStatusLabel: Record<string, string> = {
    PENDING: '待到账',
    PARTIAL: '部分到账',
    RECEIVED: '已到账',
    CANCELLED: '已取消',
  }

  const timeProgressPct = data
    ? Math.round((data.summary.elapsedDaysInCycle / Math.max(1, data.summary.totalDaysInCycle)) * 100)
    : 0
  const budgetUsedPct =
    data && data.summary.totalPlannedBudgetCents > 0
      ? Math.round((data.summary.actualExpenseCents / data.summary.totalPlannedBudgetCents) * 100)
      : 0

  const pendingBills = (data?.billInstances ?? []).filter(
    (b) => b.status === 'PENDING' || b.status === 'OVERDUE',
  )

  // 到期前 3 天内或已逾期的固定账单温和提醒
  const todayStr = dayjs().format('YYYY-MM-DD')
  const urgentBills = pendingBills.filter((b) => {
    if (b.remindEnabled === false) return false
    if (b.status === 'OVERDUE') return true
    const diff = dayjs(b.dueDate).diff(dayjs(todayStr), 'day')
    return diff >= 0 && diff <= (b.remindDaysBefore ?? 3)
  })

  // 预算 70% / 90% / 100% 预警提示（仅温和展示前 2 项，不弹窗打扰）
  const warningBudgets = (data?.summary.categoryProgress ?? [])
    .filter((c) => c.warnLevel !== 'none')
    .sort((a, b) => b.usageRatio - a.usageRatio)

  return (
    <AppShell>
      {isError ? (
        <div className="pocket-card-lg p-8 text-center">
          <p className="text-base font-semibold text-[var(--pocket-text)]">首页数据加载失败</p>
          <p className="mt-1.5 text-xs text-[var(--pocket-muted)]">
            {error instanceof Error ? error.message : '请检查本地 PostgreSQL 是否正常启动'}
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-4 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
          >
            点击重试
          </button>
        </div>
      ) : isLoading || !data ? (
        <div className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="h-48 animate-pulse rounded-[18px] bg-[var(--pocket-surface)] lg:col-span-5" />
            <div className="h-48 animate-pulse rounded-[18px] bg-[var(--pocket-surface)] lg:col-span-7" />
          </div>
          <div className="h-[460px] animate-pulse rounded-[18px] bg-[var(--pocket-surface)]" />
        </div>
      ) : (
        <div className="space-y-5">
          {/* 第一层 & 第二层：资金决策中心 + 财务概览（PRD 1.1 第 4.1 & 4.2 节） */}
          <section aria-label="财务总览" className="space-y-3.5">
            <div className="grid gap-4 lg:grid-cols-12">
              {/* 第一层：资金决策中心（品牌深绿 #183B2D 主卡） */}
              <div className="relative overflow-hidden rounded-[18px] bg-[#183B2D] p-5 text-white shadow-sm lg:col-span-5 dark:border dark:border-[var(--pocket-border)] dark:bg-[#132C22]">
                <div className="pointer-events-none absolute -top-14 -right-14 h-44 w-44 rounded-full bg-[#2F9B72]/20 blur-2xl" />

                <div className="relative flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-white/70">当前实际可自由支配资金</p>
                    <p
                      className={`mt-1 text-3xl font-bold tracking-tight tabular-nums sm:text-[34px] ${
                        data.summary.disposableBalanceCents < 0 ? 'text-[#F6A5A9]' : 'text-white'
                      }`}
                    >
                      {formatCNY(data.summary.disposableBalanceCents)}
                    </p>
                    {data.summary.disposableBalanceCents < 0 && (
                      <p className="mt-0.5 text-[11px] text-[#F6A5A9]">
                        实际日常资金不足以覆盖待付账单与储蓄预留
                      </p>
                    )}
                  </div>

                  <div className="rounded-[10px] bg-white/10 px-2.5 py-1.5 text-right text-[11px] text-white/90 tabular-nums backdrop-blur-xs">
                    <div className="flex items-center justify-end gap-1 font-medium text-[#7FE2B8]">
                      <Sparkles className="h-3 w-3" />
                      距下次工资 {data.summary.remainingDaysInCycle} 天
                    </div>
                    <div className="mt-0.5 text-white/80">
                      参考日均 {formatCNY(data.summary.dailySafeSpendCents, { compact: true })}
                    </div>
                  </div>
                </div>

                {/* 真实资金拆解明细：日常资金 - 待付账单 - 待储蓄 - 预留 */}
                <div className="relative mt-4 grid grid-cols-2 gap-2 rounded-[12px] bg-black/15 p-2.5 text-[11px] tabular-nums sm:grid-cols-4">
                  <div>
                    <p className="text-white/55">日常实际资金</p>
                    <p className="mt-0.5 font-semibold text-white">
                      {formatCNY(data.summary.liquidCashBalanceCents, { compact: true })}
                    </p>
                  </div>
                  <div>
                    <p className="text-white/55">待支付账单</p>
                    <p className="mt-0.5 font-semibold text-[#F1CA7E]">
                      -{formatCNY(data.summary.unpaidBillsCents, { compact: true })}
                    </p>
                  </div>
                  <div>
                    <p className="text-white/55">待储蓄</p>
                    <p className="mt-0.5 font-semibold text-[#8EC2F0]">
                      -{formatCNY(data.summary.pendingSavingsCents, { compact: true })}
                    </p>
                  </div>
                  <div>
                    <p className="text-white/55">资金预留</p>
                    <p className="mt-0.5 font-semibold text-white/90">
                      -{formatCNY(data.summary.activeReservedCents, { compact: true })}
                    </p>
                  </div>
                </div>

                {/* 周期时间进度 vs 预算消耗进度 */}
                <div className="relative mt-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-white/70 tabular-nums">
                    <span>周期时间进度 {timeProgressPct}%</span>
                    <span className={budgetUsedPct > 100 ? 'font-semibold text-[#F6A5A9]' : 'text-white/90'}>
                      预算消耗 {budgetUsedPct}%
                    </span>
                  </div>
                  <div className="relative h-1.5 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-white/30"
                      style={{ width: `${Math.min(100, timeProgressPct)}%` }}
                    />
                    <div
                      className={`relative h-full rounded-full transition-all duration-300 ${
                        budgetUsedPct > 100
                          ? 'bg-[#D96B70]'
                          : budgetUsedPct > timeProgressPct + 15
                            ? 'bg-[#D8A64C]'
                            : 'bg-[#45B88B]'
                      }`}
                      style={{ width: `${Math.min(100, budgetUsedPct)}%` }}
                    />
                  </div>
                </div>

                {/* 资金安全线状态提示 */}
                {data.settings && data.settings.safetyLineCents > 0 && (() => {
                  const diff = data.summary.disposableBalanceCents - data.settings.safetyLineCents
                  const safe = diff >= 0
                  return (
                    <div
                      className={`relative mt-3 flex items-center justify-between rounded-[10px] px-2.5 py-1.5 text-[11px] tabular-nums ${
                        safe ? 'bg-[#2F9B72]/22 text-[#A7F0D0]' : 'bg-[#D96B70]/25 text-[#FAD0D2]'
                      }`}
                    >
                      <span>
                        资金安全线 {formatCNY(data.settings.safetyLineCents, { compact: true })}
                      </span>
                      <strong className="font-semibold">
                        {safe
                          ? `高于安全线 +${formatCNY(diff, { compact: true })}`
                          : `低于安全线 ${formatCNY(Math.abs(diff), { compact: true })}`}
                      </strong>
                    </div>
                  )
                })()}

                {/* 底部资产速览 + 快捷记账 */}
                <div className="relative mt-4 flex items-center justify-between border-t border-white/12 pt-3 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-white/75 tabular-nums">
                    <span>
                      累计储蓄{' '}
                      <strong className="text-[#8EC2F0]">
                        {formatCNY(data.savings.cumulativeTotalCents, { compact: true })}
                      </strong>
                    </span>
                    {data.summary.totalLiabilityCents > 0 && (
                      <span>
                        待还负债{' '}
                        <strong className="text-[#F6A5A9]">
                          {formatCNY(data.summary.totalLiabilityCents, { compact: true })}
                        </strong>
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openQuickRecord({ type: 'EXPENSE' })}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[10px] bg-white px-3 py-1.5 text-xs font-semibold text-[#183B2D] transition hover:bg-[#F6F7F5] active:scale-[0.98]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    记一笔
                  </button>
                </div>
              </div>

              {/* 第二层：财务概览（4 项核心指标 + 双口径预测结余与储蓄完成率） */}
              <div className="grid grid-cols-2 gap-3 lg:col-span-7 sm:grid-cols-2">
                {/* 1. 预计收入 */}
                <div className="pocket-card flex flex-col justify-between p-4">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-[var(--pocket-muted)]">预计收入</span>
                    <button
                      type="button"
                      onClick={openConfirmIncomeModal}
                      className="inline-flex items-center gap-0.5 rounded-[8px] px-1.5 py-0.5 text-[11px] font-medium text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
                    >
                      <Pencil className="h-3 w-3" />
                      修改
                    </button>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-1">
                    <p className="text-xl font-bold tracking-tight text-[var(--pocket-text)] tabular-nums">
                      {formatCNY(data.summary.plannedIncomeCents)}
                    </p>
                    {data.incomePlan && (
                      <span className="rounded-[6px] bg-[var(--pocket-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--pocket-muted)]">
                        {incomeStatusLabel[data.incomePlan.status] ?? '待到账'}
                      </span>
                    )}
                  </div>
                </div>

                {/* 2. 实际收入 */}
                <div className="pocket-card flex flex-col justify-between p-4">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-[var(--pocket-muted)]">实际收入</span>
                    {data.incomePlan && (
                      <button
                        type="button"
                        onClick={openConfirmIncomeModal}
                        className={`inline-flex items-center gap-0.5 rounded-[8px] px-2 py-0.5 text-[11px] font-medium transition ${
                          data.incomePlan.status === 'RECEIVED'
                            ? 'bg-[#2F9B72]/12 text-[#2F9B72] hover:bg-[#2F9B72]/20'
                            : 'bg-[#183B2D] text-white hover:bg-[#122E23] dark:bg-[#2F9B72]'
                        }`}
                      >
                        {data.incomePlan.status === 'RECEIVED' ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            修改
                          </>
                        ) : (
                          '确认到账'
                        )}
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-xl font-bold tracking-tight text-[#2F9B72] tabular-nums">
                    {formatCNY(data.summary.actualIncomeCents)}
                  </p>
                </div>

                {/* 3. 实际净支出 */}
                <div className="pocket-card flex flex-col justify-between p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--pocket-muted)]">实际净支出</span>
                    <span className="text-[11px] text-[var(--pocket-muted)] tabular-nums">
                      预算 {formatCNY(data.summary.totalPlannedBudgetCents, { compact: true })}
                    </span>
                  </div>
                  <p className="mt-2 text-xl font-bold tracking-tight text-[var(--pocket-text)] tabular-nums">
                    {formatCNY(data.summary.actualExpenseCents)}
                  </p>
                </div>

                {/* 4. 剩余预算（点击直达预算页，负数如实展示） */}
                <Link
                  href="/budgets"
                  className="pocket-card flex flex-col justify-between p-4 transition hover:border-[#183B2D]/35"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--pocket-muted)]">剩余预算</span>
                    <span className="text-[11px] text-[var(--pocket-muted)]">调整 ›</span>
                  </div>
                  <p
                    className={`mt-2 text-xl font-bold tracking-tight tabular-nums ${
                      data.summary.remainingBudgetCents < 0 ? 'text-[#D96B70]' : 'text-[var(--pocket-text)]'
                    }`}
                  >
                    {formatCNY(data.summary.remainingBudgetCents)}
                  </p>
                </Link>

                {/* 双口径预计周期结余 + 储蓄完成率条 */}
                <div className="pocket-card col-span-2 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tabular-nums">
                    <div>
                      <p className="text-[11px] text-[var(--pocket-muted)]">保守预计结余</p>
                      <p
                        className={`text-sm font-bold ${
                          data.summary.conservativeSurplusCents < 0 ? 'text-[#D96B70]' : 'text-[#2F9B72]'
                        }`}
                      >
                        {formatCNY(data.summary.conservativeSurplusCents)}
                      </p>
                    </div>
                    <div className="border-l border-[var(--pocket-border)] pl-4">
                      <p className="text-[11px] text-[var(--pocket-muted)]">当前趋势结余</p>
                      <p
                        className={`text-sm font-bold ${
                          data.summary.trendSurplusCents < 0
                            ? 'text-[#D96B70]'
                            : 'text-[var(--pocket-text)]'
                        }`}
                      >
                        {formatCNY(data.summary.trendSurplusCents)}
                      </p>
                    </div>
                  </div>

                  <Link
                    href="/budgets"
                    className="flex items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-1.5 text-xs tabular-nums transition hover:bg-[#5D96D2]/12"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#5D96D2]" />
                    <span className="text-[var(--pocket-muted)]">储蓄完成率</span>
                    <strong className="font-semibold text-[#5D96D2]">
                      {Math.round(data.savings.completionRate * 100)}%
                    </strong>
                    {data.savings.consecutiveCompletedCycles > 0 && (
                      <span className="text-[10px] text-[var(--pocket-muted)]">
                        · 连续 {data.savings.consecutiveCompletedCycles} 周期
                      </span>
                    )}
                  </Link>
                </div>
              </div>
            </div>

            {/* 温和提示条：固定账单临期/逾期提醒 + 预算 70%/90%/100% 预警（不弹窗打扰） */}
            {(urgentBills.length > 0 || warningBudgets.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {urgentBills.slice(0, 2).map((b) => (
                  <Link
                    key={b.id}
                    href="/budgets"
                    className={`inline-flex items-center gap-1.5 rounded-[10px] border px-3 py-1.5 font-medium transition ${
                      b.status === 'OVERDUE'
                        ? 'border-[#D96B70]/35 bg-[#D96B70]/10 text-[#C15257] dark:text-[#E38186]'
                        : 'border-[#D8A64C]/35 bg-[#D8A64C]/12 text-[#9E701C] dark:text-[#E5B763]'
                    }`}
                  >
                    <Bell className="h-3.5 w-3.5" />
                    {b.status === 'OVERDUE' ? '账单已逾期' : `将于 ${b.dueDate.slice(5)} 到期`}：{b.name}{' '}
                    {formatCNY(b.plannedAmountCents, { compact: true })}
                  </Link>
                ))}
                {warningBudgets.slice(0, 2).map((wb) => (
                  <Link
                    key={wb.categoryId}
                    href="/budgets"
                    className={`inline-flex items-center gap-1.5 rounded-[10px] border px-3 py-1.5 font-medium transition ${
                      wb.warnLevel === 'over'
                        ? 'border-[#D96B70]/35 bg-[#D96B70]/10 text-[#C15257] dark:text-[#E38186]'
                        : 'border-[#D8A64C]/35 bg-[#D8A64C]/12 text-[#9E701C] dark:text-[#E5B763]'
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {wb.categoryName}预算已用 {Math.round(wb.usageRatio * 100)}%
                    {wb.remainingCents < 0
                      ? `（超支 ${formatCNY(Math.abs(wb.remainingCents), { compact: true })}）`
                      : ''}
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* 一句话智能解析 + 语音速记栏（Pocket 1.2） */}
          <SmartQuickBar
            accounts={data.accounts}
            categories={data.categories}
            selectedDate={selectedDate}
          />

          {/* 第三层：消费大日历 1.1 */}
          <CalendarBoard
            month={calendarMonth}
            selectedDate={selectedDate}
            cycle={data.cycle}
            dailyExpenses={data.calendarDailyExpenses}
            transactions={data.calendarTransactions}
            cycleTransactions={data.cycleTransactions}
            billInstances={data.billInstances}
            heatMidRatio={data.settings?.heatMidRatio ?? 1.2}
            heatHighRatio={data.settings?.heatHighRatio ?? 2.0}
            onChangeMonth={setCalendarMonth}
            onSelectDate={(dateKey) => {
              selectDate(dateKey, true)
              setDrawerOpen(true)
            }}
            onQuickAddForDate={(dateKey) => {
              selectDate(dateKey, false)
              openQuickRecord({ type: 'EXPENSE', date: dateKey })
            }}
          />

          {/* 第四层：当日账单 + 快捷记账与待支付账单提醒 */}
          <div className="grid gap-5 lg:grid-cols-3">
            <section className="pocket-card-lg p-5 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-[var(--pocket-text)]">
                    {dayjs(selectedDate).format('M月D日')} 账单
                  </h3>
                  <p className="text-xs text-[var(--pocket-muted)] tabular-nums">
                    共 {selectedDayTransactions.length} 笔 · 当日有效支出 {formatCNY(selectedDayExpense)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openQuickRecord({ type: 'EXPENSE', date: selectedDate })}
                  className="inline-flex items-center gap-1 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[#183B2D] hover:text-white dark:hover:bg-[#2F9B72]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  记当天
                </button>
              </div>

              {selectedDayTransactions.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-[var(--pocket-border)] py-10 text-center">
                  <p className="text-sm text-[var(--pocket-muted)]">当天暂无消费记录</p>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--pocket-border)]">
                  {selectedDayTransactions.map((tx) => (
                    <li key={tx.id}>
                      <button
                        type="button"
                        onClick={() => openEditTransaction(tx)}
                        className="flex w-full items-center justify-between rounded-[10px] px-2 py-3 text-left transition hover:bg-[var(--pocket-subtle)]/70"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: tx.categoryColor || '#8B918D' }}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[var(--pocket-text)]">
                              {tx.note || tx.categoryName || (tx.toAccountIsLiability ? '信用卡还款' : tx.type)}
                            </p>
                            <p className="text-xs text-[var(--pocket-muted)]">
                              {tx.toAccountIsLiability
                                ? '信用卡还款'
                                : tx.categoryName || (tx.type === 'SAVINGS_TRANSFER' ? '储蓄存入' : '账户转账')}{' '}
                              · {dayjs(tx.occurredAt).format('HH:mm')} · {tx.accountName}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-sm font-semibold tabular-nums ${
                            tx.type === 'INCOME' || tx.type === 'REFUND'
                              ? 'text-[#2F9B72]'
                              : tx.type === 'TRANSFER' || tx.type === 'SAVINGS_TRANSFER'
                                ? 'text-[#5D96D2]'
                                : 'text-[var(--pocket-text)]'
                          }`}
                        >
                          {tx.type === 'INCOME' || tx.type === 'REFUND'
                            ? '+'
                            : tx.type === 'EXPENSE'
                              ? '-'
                              : ''}
                          {formatCNY(tx.amountCents)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 首页快捷操作（严格克制：3 快捷操作 + 待支付固定账单提醒） */}
            <section className="pocket-card-lg flex flex-col justify-between p-5">
              <div>
                <h3 className="text-base font-semibold text-[var(--pocket-text)]">快捷操作</h3>
                <div className="mt-3 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => openQuickRecord({ type: 'EXPENSE', date: selectedDate })}
                    className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-[#183B2D] py-3 text-sm font-semibold text-white transition hover:bg-[#122E23] active:scale-[0.98] dark:bg-[#2F9B72] dark:hover:bg-[#278360]"
                  >
                    <ArrowUpRight className="h-4 w-4" />
                    新增支出
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openQuickRecord({ type: 'INCOME', date: selectedDate })}
                      className="flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
                    >
                      <ArrowDownLeft className="h-3.5 w-3.5 text-[#2F9B72]" />
                      新增收入
                    </button>
                    <Link
                      href="/budgets"
                      className="flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
                    >
                      <Wallet className="h-3.5 w-3.5 text-[var(--pocket-muted)]" />
                      预算规划
                    </Link>
                  </div>
                </div>

                {/* 待支付固定账单提醒 */}
                {pendingBills.length > 0 && (
                  <div className="mt-4 rounded-[14px] border border-[#D8A64C]/35 bg-[#D8A64C]/10 p-3">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#9E701C] dark:text-[#E5B763]">
                        <Receipt className="h-3.5 w-3.5" />
                        待支付固定账单 ({pendingBills.length})
                      </span>
                      <Link href="/budgets" className="text-[11px] font-medium text-[#9E701C] hover:underline dark:text-[#E5B763]">
                        去支付 ›
                      </Link>
                    </div>
                    <ul className="space-y-1 text-xs">
                      {pendingBills.slice(0, 3).map((b) => (
                        <li
                          key={b.id}
                          className="flex items-center justify-between text-[var(--pocket-text)]/85 tabular-nums"
                        >
                          <span className="truncate">
                            {b.name}（{b.dueDate.slice(5)}）
                          </span>
                          <span className="font-semibold">{formatCNY(b.plannedAmountCents, { compact: true })}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="mt-4 rounded-[10px] bg-[var(--pocket-subtle)] px-3.5 py-2.5 text-xs text-[var(--pocket-muted)] tabular-nums">
                预算分配率{' '}
                <strong className="text-[var(--pocket-text)]">
                  {(data.summary.budgetAllocationRate * 100).toFixed(1)}%
                </strong>{' '}
                · 计划储蓄率{' '}
                <strong className="text-[#5D96D2]">
                  {(data.summary.plannedSavingsRate * 100).toFixed(1)}%
                </strong>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* 当日账单详情（桌面右侧 Drawer / 移动底部 Sheet） */}
      <DayDrawer
        open={drawerOpen}
        dateKey={selectedDate}
        transactions={selectedDayTransactions}
        onClose={() => setDrawerOpen(false)}
      />

      {/* 工资收入编辑与确认到账弹窗 */}
      {confirmOpen && data?.incomePlan && (
        <div
          className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          onClick={() => setConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-label="确认工资到账"
            onClick={(e) => e.stopPropagation()}
            className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
          >
            <h3 className="text-lg font-semibold text-[var(--pocket-text)]">编辑本周期收入</h3>
            <p className="mt-1 text-xs text-[var(--pocket-muted)]">
              预计收入与实际到账分开记录；实际填 0 则恢复为待到账，绝不提前计入账户实际资金。
            </p>

            <form onSubmit={submitConfirmIncome} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">
                  本周期预计收入 (CNY)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  aria-label="预计收入金额"
                  value={expectedIncomeYuan}
                  onChange={(e) => setExpectedIncomeYuan(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">
                  实际到账金额 (CNY)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  aria-label="实际到账金额"
                  value={confirmYuan}
                  onChange={(e) => setConfirmYuan(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">入账账户</label>
                <select
                  value={confirmAccountId}
                  onChange={(e) => setConfirmAccountId(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                >
                  {data.accounts
                    .filter((a) => !a.isSavings && !a.isLiability)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">到账日期</label>
                <input
                  type="date"
                  value={confirmDate}
                  onChange={(e) => setConfirmDate(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2 text-xs text-[var(--pocket-muted)]">
                <input
                  type="checkbox"
                  checked={applyDefaultIncome}
                  onChange={(e) => setApplyDefaultIncome(e.target.checked)}
                  className="h-3.5 w-3.5 rounded"
                />
                同时将预计收入设为未来周期默认月收入
              </label>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={confirmBusy}
                  className="flex-1 rounded-[10px] bg-[#183B2D] py-2.5 text-sm font-semibold text-white hover:bg-[#122E23] dark:bg-[#2F9B72]"
                >
                  {confirmBusy ? '保存中…' : '确认到账'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  )
}
