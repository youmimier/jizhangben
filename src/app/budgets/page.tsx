'use client'

import { useState } from 'react'
import dayjs from 'dayjs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Check,
  Pencil,
  PiggyBank,
  Plus,
  Receipt,
  RefreshCw,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, formatCNY, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { BillInstanceDTO, DashboardPayload, SavingsGoalDTO } from '@/types/pocket'

const BILL_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING: { label: '待支付', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  OVERDUE: { label: '已逾期', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  PAID: { label: '已支付', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  SKIPPED: { label: '已跳过', cls: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400' },
  CANCELLED: { label: '已取消', cls: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400' },
}

const INCOME_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING: { label: '待到账', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  PARTIAL: { label: '部分到账', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  RECEIVED: { label: '已到账', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  CANCELLED: { label: '已取消', cls: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400' },
}

const SAVINGS_STATUS_TEXT: Record<string, string> = {
  PENDING: '待储蓄',
  PARTIAL: '部分完成',
  COMPLETED: '已完成',
}

const GROUP_BADGE: Record<string, { label: string; cls: string }> = {
  FIXED: { label: '固定', cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300' },
  FLEXIBLE: { label: '弹性', cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  GENERAL: { label: '综合', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  HOBBY: { label: '兴趣', cls: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300' },
}

export default function BudgetsPage() {
  const queryClient = useQueryClient()
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const showToast = usePocketStore((s) => s.showToast)

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', activeCycleId, 'budgets-view'],
    queryFn: () =>
      apiFetch<DashboardPayload>(
        activeCycleId ? `/api/dashboard?cycleId=${encodeURIComponent(activeCycleId)}` : '/api/dashboard',
      ),
  })

  // 分类预算行内编辑
  const [editingBudgetCatId, setEditingBudgetCatId] = useState<string | null>(null)
  const [budgetDraft, setBudgetDraft] = useState('')
  const [budgetApplyDefault, setBudgetApplyDefault] = useState(false)

  // 周期计划储蓄行内编辑
  const [editingCycleSavings, setEditingCycleSavings] = useState(false)
  const [cycleSavingsDraft, setCycleSavingsDraft] = useState('')
  const [cycleSavingsApplyDefault, setCycleSavingsApplyDefault] = useState(false)

  // 固定账单确认支付弹窗
  const [payingBill, setPayingBill] = useState<BillInstanceDTO | null>(null)
  const [billAmount, setBillAmount] = useState('')
  const [billAccountId, setBillAccountId] = useState('')
  const [billPaidDate, setBillPaidDate] = useState(dayjs().format('YYYY-MM-DD'))

  // 储蓄存入弹窗
  const [depositGoal, setDepositGoal] = useState<SavingsGoalDTO | null>(null)
  const [depositAmount, setDepositAmount] = useState('880.00')
  const [depositFromAcc, setDepositFromAcc] = useState('')
  const [depositToAcc, setDepositToAcc] = useState('')
  const [depositDate, setDepositDate] = useState(dayjs().format('YYYY-MM-DD'))
  const [depositNote, setDepositNote] = useState('')

  // 新增储蓄目标弹窗
  const [newGoalModal, setNewGoalModal] = useState(false)
  const [newGoalName, setNewGoalName] = useState('')
  const [newGoalCycleYuan, setNewGoalCycleYuan] = useState('300')
  const [newGoalTotalYuan, setNewGoalTotalYuan] = useState('5000')
  const [newGoalAccountId, setNewGoalAccountId] = useState('')

  // 储蓄记录二次确认撤销
  const [confirmUndoRecordId, setConfirmUndoRecordId] = useState<string | null>(null)

  // 工资到账确认与改写弹窗
  const [incomeModal, setIncomeModal] = useState(false)
  const [expectedIncomeInput, setExpectedIncomeInput] = useState('5000.00')
  const [incomeAmount, setIncomeAmount] = useState('5000.00')
  const [incomeAccountId, setIncomeAccountId] = useState('')
  const [incomeDate, setIncomeDate] = useState(dayjs().format('YYYY-MM-DD'))
  const [applyDefaultIncome, setApplyDefaultIncome] = useState(false)

  const [busy, setBusy] = useState(false)

  async function invalidateAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
      queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['analytics'] }),
      queryClient.invalidateQueries({ queryKey: ['settings'] }),
    ])
  }

  async function saveBudgetEdit(categoryId: string) {
    if (!data?.cycle) return
    const cents = yuanToCents(budgetDraft)
    if (cents < 0) return
    setBusy(true)
    try {
      await apiFetch('/api/budgets/items', {
        method: 'PUT',
        body: JSON.stringify({
          cycleId: data.cycle.id,
          categoryId,
          plannedAmountCents: cents,
          applyAsDefault: budgetApplyDefault,
        }),
      })
      await invalidateAll()
      setEditingBudgetCatId(null)
      setBudgetApplyDefault(false)
      showToast(
        budgetApplyDefault
          ? '已更新本周期预算，并同步为未来周期默认模板'
          : '本周期分类预算已更新（历史周期不受影响）',
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '更新预算失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function saveCycleSavingsEdit() {
    if (!data?.cycle) return
    const cents = yuanToCents(cycleSavingsDraft)
    if (cents < 0) return
    setBusy(true)
    try {
      await apiFetch(`/api/cycles/${data.cycle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          plannedSavingsCents: cents,
          applyAsDefault: cycleSavingsApplyDefault,
        }),
      })
      await invalidateAll()
      setEditingCycleSavings(false)
      setCycleSavingsApplyDefault(false)
      showToast(
        cycleSavingsApplyDefault
          ? '本周期计划储蓄已更新，并同步为默认储蓄计划'
          : '本周期计划储蓄已更新',
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '更新计划储蓄失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function syncBillTemplatesToCycle() {
    if (!data?.cycle) return
    setBusy(true)
    try {
      const res = await apiFetch<{ syncedBillsCount: number }>(`/api/cycles/${data.cycle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'sync-bills' }),
      })
      await invalidateAll()
      showToast(
        res.syncedBillsCount > 0
          ? `已同步 ${res.syncedBillsCount} 条新固定账单模板到本周期`
          : '所有启用的固定账单模板均已在本周期内',
        'info',
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '同步失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  function openPayBill(bill: BillInstanceDTO) {
    setPayingBill(bill)
    setBillAmount(centsToYuanString(bill.plannedAmountCents))
    setBillAccountId(
      data?.accounts.find((a) => a.isDefault)?.id ||
        data?.accounts.find((a) => !a.isSavings)?.id ||
        '',
    )
    setBillPaidDate(dayjs().format('YYYY-MM-DD'))
  }

  async function submitPayBill(e: React.FormEvent) {
    e.preventDefault()
    if (!payingBill) return
    const cents = yuanToCents(billAmount)
    if (cents <= 0) {
      showToast('请输入有效付款金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch(`/api/bills/instances/${payingBill.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          actualAmountCents: cents,
          accountId: billAccountId,
          paidDate: billPaidDate,
        }),
      })
      await invalidateAll()
      setPayingBill(null)
      showToast(`「${payingBill.name}」已确认支付并生成正式支出记录`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '支付失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function changeBillStatus(billId: string, status: 'PENDING' | 'SKIPPED' | 'CANCELLED') {
    try {
      await apiFetch(`/api/bills/instances/${billId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      await invalidateAll()
      showToast('账单状态已更新', 'info')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '更新状态失败', 'error')
    }
  }

  function openDeposit(goal: SavingsGoalDTO) {
    if (!data) return
    setDepositGoal(goal)
    const remaining = Math.max(0, goal.targetPerCycleCents - goal.cycleSavedCents)
    setDepositAmount(centsToYuanString(remaining > 0 ? remaining : goal.targetPerCycleCents))
    setDepositFromAcc(
      data.accounts.find((a) => !a.isSavings && a.isDefault)?.id ||
        data.accounts.find((a) => !a.isSavings)?.id ||
        '',
    )
    setDepositToAcc(
      goal.savingsAccountId ||
        data.accounts.find((a) => a.isSavings)?.id ||
        data.accounts[data.accounts.length - 1]?.id ||
        '',
    )
    setDepositDate(dayjs().format('YYYY-MM-DD'))
    setDepositNote('')
  }

  async function submitDeposit(e: React.FormEvent) {
    e.preventDefault()
    if (!depositGoal || !data?.cycle) return
    const cents = yuanToCents(depositAmount)
    if (cents <= 0) {
      showToast('请输入存入金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch('/api/savings/deposit', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: data.cycle.id,
          goalId: depositGoal.id,
          fromAccountId: depositFromAcc,
          toAccountId: depositToAcc,
          amountCents: cents,
          date: depositDate,
          note: depositNote,
        }),
      })
      await invalidateAll()
      setDepositGoal(null)
      showToast(`已实际存入 ${formatCNY(cents)} 至储蓄账户`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '存入失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function submitNewGoal(e: React.FormEvent) {
    e.preventDefault()
    if (!newGoalName.trim()) {
      showToast('请输入储蓄目标名称', 'error')
      return
    }
    const perCycleCents = yuanToCents(newGoalCycleYuan || '0')
    const totalCents = newGoalTotalYuan.trim() ? yuanToCents(newGoalTotalYuan) : null
    setBusy(true)
    try {
      await apiFetch('/api/savings/goals', {
        method: 'POST',
        body: JSON.stringify({
          name: newGoalName.trim(),
          targetPerCycleCents: perCycleCents,
          targetTotalCents: totalCents && totalCents > 0 ? totalCents : null,
          savingsAccountId: newGoalAccountId || null,
        }),
      })
      await invalidateAll()
      setNewGoalModal(false)
      setNewGoalName('')
      showToast('新储蓄目标已创建')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '创建目标失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeGoal(goal: SavingsGoalDTO) {
    setBusy(true)
    try {
      await apiFetch(`/api/savings/goals/${goal.id}`, { method: 'DELETE' })
      await invalidateAll()
      showToast(`已移除储蓄目标「${goal.name}」`, 'info')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '移除目标失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function undoSavingsRecord(recordId: string) {
    setBusy(true)
    try {
      await apiFetch(`/api/savings/records/${recordId}`, { method: 'DELETE' })
      await invalidateAll()
      setConfirmUndoRecordId(null)
      showToast('已撤销该笔储蓄并回滚对应账户转账', 'info')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '撤销失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function submitConfirmIncome(e: React.FormEvent) {
    e.preventDefault()
    if (!data?.cycle) return
    const expectedCents = yuanToCents(expectedIncomeInput)
    const actualCents = yuanToCents(incomeAmount)
    if (expectedCents < 0 || actualCents < 0) return
    setBusy(true)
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
      await invalidateAll()
      setIncomeModal(false)
      showToast('本周期收入已保存')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  // 计算资金分配全景条数据
  const allocation = (() => {
    if (!data) return null
    const baseIncome = Math.max(data.summary.plannedIncomeCents, 1)
    const fixedCents = data.summary.categoryProgress
      .filter((c) => c.categoryGroup === 'FIXED')
      .reduce((s, c) => s + c.plannedAmountCents, 0)
    const flexCents = data.summary.categoryProgress
      .filter((c) => c.categoryGroup !== 'FIXED')
      .reduce((s, c) => s + c.plannedAmountCents, 0)
    const savingsCents = data.summary.plannedSavingsCents
    const totalAllocated = fixedCents + flexCents + savingsCents
    const unallocatedCents = data.summary.plannedIncomeCents - totalAllocated
    const overAllocated = unallocatedCents < 0
    const denom = Math.max(baseIncome, totalAllocated)

    return {
      fixedCents,
      flexCents,
      savingsCents,
      unallocatedCents,
      overAllocated,
      totalAllocated,
      fixedPct: (fixedCents / denom) * 100,
      flexPct: (flexCents / denom) * 100,
      savingsPct: (savingsCents / denom) * 100,
      unallocatedPct: unallocatedCents > 0 ? (unallocatedCents / denom) * 100 : 0,
      fixedRate: (fixedCents / baseIncome) * 100,
      flexRate: (flexCents / baseIncome) * 100,
      savingsRate: (savingsCents / baseIncome) * 100,
    }
  })()

  return (
    <AppShell>
      {isLoading || !data ? (
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
          <div className="h-72 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">
                预算与规划
              </h1>
              <p className="text-xs text-zinc-500">
                当前工资周期：{data.cycle.displayRange} · 预算分配率{' '}
                {(data.summary.budgetAllocationRate * 100).toFixed(1)}% · 计划储蓄率{' '}
                {(data.summary.plannedSavingsRate * 100).toFixed(1)}%
              </p>
            </div>
          </div>

          {/* 资金分配全景条（第 3 轮核心升级） */}
          {allocation && (
            <section
              aria-label="资金分配全景"
              className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
                    本周期资金分配全景
                  </h2>
                  <p className="text-xs text-zinc-500 tabular-nums">
                    预计收入 {formatCNY(data.summary.plannedIncomeCents)} · 已规划分配{' '}
                    <strong className="text-zinc-900 dark:text-zinc-100">
                      {formatCNY(allocation.totalAllocated)}
                    </strong>
                    {allocation.overAllocated ? (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
                        <AlertTriangle className="h-3 w-3" />
                        超出预计收入 {formatCNY(Math.abs(allocation.unallocatedCents))}
                      </span>
                    ) : allocation.unallocatedCents > 0 ? (
                      <span className="ml-2 text-emerald-600 dark:text-emerald-400">
                        未分配缓冲 {formatCNY(allocation.unallocatedCents)}
                      </span>
                    ) : (
                      <span className="ml-2 text-emerald-600 dark:text-emerald-400">100% 精准归零规划</span>
                    )}
                  </p>
                </div>
              </div>

              {/* 分段比例条 */}
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                {allocation.fixedPct > 0 && (
                  <div
                    className="h-full bg-indigo-500 transition-all duration-300"
                    style={{ width: `${allocation.fixedPct}%` }}
                    title={`固定开支 ${formatCNY(allocation.fixedCents)}`}
                  />
                )}
                {allocation.flexPct > 0 && (
                  <div
                    className="h-full bg-amber-400 transition-all duration-300"
                    style={{ width: `${allocation.flexPct}%` }}
                    title={`弹性与兴趣 ${formatCNY(allocation.flexCents)}`}
                  />
                )}
                {allocation.savingsPct > 0 && (
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${allocation.savingsPct}%` }}
                    title={`计划储蓄 ${formatCNY(allocation.savingsCents)}`}
                  />
                )}
                {allocation.unallocatedPct > 0 && (
                  <div
                    className="h-full bg-zinc-300 transition-all duration-300 dark:bg-zinc-600"
                    style={{ width: `${allocation.unallocatedPct}%` }}
                    title={`未分配结余 ${formatCNY(allocation.unallocatedCents)}`}
                  />
                )}
              </div>

              {/* 图例 */}
              <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <div className="flex items-center gap-2 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-zinc-950/60">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-indigo-500" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-zinc-500">固定开支</p>
                    <p className="font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                      {formatCNY(allocation.fixedCents, { compact: true })}{' '}
                      <span className="font-normal text-zinc-400">{allocation.fixedRate.toFixed(1)}%</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-zinc-950/60">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-zinc-500">弹性与兴趣</p>
                    <p className="font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                      {formatCNY(allocation.flexCents, { compact: true })}{' '}
                      <span className="font-normal text-zinc-400">{allocation.flexRate.toFixed(1)}%</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-zinc-950/60">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-zinc-500">计划储蓄</p>
                    <p className="font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                      {formatCNY(allocation.savingsCents, { compact: true })}{' '}
                      <span className="font-normal text-zinc-400">{allocation.savingsRate.toFixed(1)}%</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-zinc-950/60">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      allocation.overAllocated ? 'bg-rose-500' : 'bg-zinc-300 dark:bg-zinc-600'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] text-zinc-500">
                      {allocation.overAllocated ? '超额分配' : '未分配缓冲'}
                    </p>
                    <p
                      className={`font-semibold tabular-nums ${
                        allocation.overAllocated
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-zinc-900 dark:text-zinc-100'
                      }`}
                    >
                      {formatCNY(Math.abs(allocation.unallocatedCents), { compact: true })}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 工资收入计划卡 */}
          {data.incomePlan && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex items-center gap-3.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                  <Wallet className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">本周期收入计划</h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        INCOME_STATUS_BADGE[data.incomePlan.status]?.cls
                      }`}
                    >
                      {INCOME_STATUS_BADGE[data.incomePlan.status]?.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
                    预计收入 {formatCNY(data.incomePlan.expectedAmountCents)}（预计 {data.incomePlan.expectedDate}） · 实际已到账{' '}
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {formatCNY(data.incomePlan.actualAmountCents)}
                    </strong>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const plan = data.incomePlan!
                  setExpectedIncomeInput(centsToYuanString(plan.expectedAmountCents))
                  setIncomeAmount(
                    centsToYuanString(
                      plan.actualAmountCents > 0 ? plan.actualAmountCents : plan.expectedAmountCents,
                    ),
                  )
                  setIncomeAccountId(plan.accountId || data.accounts.find((a) => a.isDefault)?.id || '')
                  setIncomeDate(plan.receivedDate || dayjs().format('YYYY-MM-DD'))
                  setApplyDefaultIncome(false)
                  setIncomeModal(true)
                }}
                className="rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-950"
              >
                {data.incomePlan.status === 'RECEIVED' ? '修改收入' : '编辑 / 确认到账'}
              </button>
            </section>
          )}

          {/* A. 分类预算（PRD 5.4 A） */}
          <section
            aria-label="分类预算"
            className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-white">A. 分类预算</h2>
                <p className="text-xs text-zinc-500 tabular-nums">
                  周期支出总预算 {formatCNY(data.summary.totalPlannedBudgetCents)} · 已支出{' '}
                  {formatCNY(data.summary.actualExpenseCents)} · 剩余{' '}
                  <strong
                    className={
                      data.summary.remainingBudgetCents < 0 ? 'text-rose-600' : 'text-zinc-950 dark:text-white'
                    }
                  >
                    {formatCNY(data.summary.remainingBudgetCents)}
                  </strong>
                </p>
              </div>
              <span className="text-[11px] text-zinc-400">点击右侧计划金额可直接修改预算</span>
            </div>

            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {data.summary.categoryProgress.map((item) => {
                const pct = Math.round(item.usageRatio * 100)
                const over = item.remainingCents < 0
                const isEditing = editingBudgetCatId === item.categoryId
                const gBadge = GROUP_BADGE[item.categoryGroup]

                return (
                  <div key={item.categoryId} className="py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: item.categoryColor }}
                        />
                        <span className="text-sm font-semibold text-zinc-950 dark:text-white">
                          {item.categoryName}
                        </span>
                        {gBadge && (
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${gBadge.cls}`}>
                            {gBadge.label}
                          </span>
                        )}
                        <span className="text-xs text-zinc-400 tabular-nums">{pct}%</span>
                        {over && (
                          <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
                            超支 {formatCNY(Math.abs(item.remainingCents), { compact: true })}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                        <span className="text-zinc-500">
                          实支 <strong className="text-zinc-900 dark:text-zinc-100">{formatCNY(item.actualSpentCents)}</strong>
                        </span>
                        <span className={over ? 'font-semibold text-rose-600' : 'text-zinc-500'}>
                          剩余 <strong>{formatCNY(item.remainingCents)}</strong>
                        </span>

                        {isEditing ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              autoFocus
                              value={budgetDraft}
                              onChange={(e) => setBudgetDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void saveBudgetEdit(item.categoryId)
                                if (e.key === 'Escape') setEditingBudgetCatId(null)
                              }}
                              aria-label={`${item.categoryName} 计划预算`}
                              className="w-24 rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1 text-right text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
                            />
                            <label className="flex cursor-pointer items-center gap-1 text-[11px] text-zinc-500">
                              <input
                                type="checkbox"
                                checked={budgetApplyDefault}
                                onChange={(e) => setBudgetApplyDefault(e.target.checked)}
                                className="rounded"
                              />
                              同步默认
                            </label>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void saveBudgetEdit(item.categoryId)}
                              className="rounded-lg bg-zinc-950 p-1 text-white dark:bg-white dark:text-zinc-950"
                              aria-label="保存预算"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingBudgetCatId(null)}
                              className="rounded-lg border border-zinc-200 p-1 text-zinc-500 dark:border-zinc-700"
                              aria-label="取消编辑预算"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBudgetCatId(item.categoryId)
                              setBudgetDraft(centsToYuanString(item.plannedAmountCents))
                              setBudgetApplyDefault(false)
                            }}
                            className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 font-medium text-zinc-800 transition hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                          >
                            计划 {formatCNY(item.plannedAmountCents, { compact: true })}
                            <Pencil className="h-2.5 w-2.5 opacity-60" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, pct)}%`,
                          backgroundColor: over ? '#e11d48' : item.categoryColor,
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          {/* B. 固定账单（PRD 5.4 B & 3.4 & 6.4） */}
          <section
            aria-label="固定账单"
            className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-zinc-500" />
                <h2 className="text-base font-semibold text-zinc-950 dark:text-white">B. 固定账单</h2>
                <span className="text-xs text-zinc-500 tabular-nums">
                  · 待支付 {formatCNY(data.summary.unpaidBillsCents)}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void syncBillTemplatesToCycle()}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <RefreshCw className="h-3 w-3" />
                同步新模板
              </button>
            </div>

            {data.billInstances.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-400">本周期暂无固定账单</p>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.billInstances.map((bill) => {
                  const badge = BILL_STATUS_BADGE[bill.status] ?? BILL_STATUS_BADGE.PENDING
                  const canPay = bill.status === 'PENDING' || bill.status === 'OVERDUE'
                  const isOverdue = bill.status === 'OVERDUE'
                  const diffCents =
                    bill.status === 'PAID' && bill.actualAmountCents !== null
                      ? bill.actualAmountCents - bill.plannedAmountCents
                      : 0

                  return (
                    <div
                      key={bill.id}
                      className={`flex flex-wrap items-center justify-between gap-3 py-3.5 ${
                        isOverdue ? 'rounded-2xl bg-rose-50/40 px-3 -mx-3 dark:bg-rose-950/20' : ''
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: bill.categoryColor }}
                          />
                          <span className="text-sm font-semibold text-zinc-950 dark:text-white">
                            {bill.name}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {diffCents !== 0 && (
                            <span
                              className={`text-[11px] tabular-nums ${
                                diffCents > 0 ? 'text-rose-600' : 'text-emerald-600'
                              }`}
                            >
                              {diffCents > 0
                                ? `较计划多付 ${formatCNY(diffCents, { compact: true })}`
                                : `较计划节省 ${formatCNY(Math.abs(diffCents), { compact: true })}`}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
                          分类：{bill.categoryName} · 到期日：{bill.dueDate}
                          {bill.paidDate ? ` · 实付日：${bill.paidDate}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-zinc-950 tabular-nums dark:text-white">
                          {formatCNY(bill.actualAmountCents ?? bill.plannedAmountCents)}
                        </span>

                        {canPay ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openPayBill(bill)}
                              className="rounded-full bg-zinc-950 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-950"
                            >
                              确认支付
                            </button>
                            <button
                              type="button"
                              onClick={() => void changeBillStatus(bill.id, 'SKIPPED')}
                              className="rounded-full border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400"
                            >
                              跳过
                            </button>
                          </>
                        ) : bill.status === 'SKIPPED' || bill.status === 'CANCELLED' ? (
                          <button
                            type="button"
                            onClick={() => void changeBillStatus(bill.id, 'PENDING')}
                            className="rounded-full border border-zinc-200 px-2.5 py-1 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                          >
                            恢复待付
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* C. 储蓄目标（PRD 5.4 C & 3.5 & 6.5） */}
          <section
            aria-label="储蓄目标"
            className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PiggyBank className="h-4 w-4 text-emerald-600" />
                <h2 className="text-base font-semibold text-zinc-950 dark:text-white">C. 储蓄目标</h2>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {SAVINGS_STATUS_TEXT[data.savings.status]}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-zinc-500 tabular-nums">
                  历史累计储蓄{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">
                    {formatCNY(data.savings.cumulativeTotalCents)}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNewGoalAccountId(
                      data.accounts.find((a) => a.isSavings)?.id || data.accounts[0]?.id || '',
                    )
                    setNewGoalModal(true)
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增目标
                </button>
              </div>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-3 rounded-2xl bg-zinc-50 p-4 sm:grid-cols-4 dark:bg-zinc-950/60">
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-xs text-zinc-500">每周期计划储蓄</p>
                  {!editingCycleSavings && (
                    <button
                      type="button"
                      onClick={() => {
                        setCycleSavingsDraft(centsToYuanString(data.savings.plannedPerCycleCents))
                        setCycleSavingsApplyDefault(false)
                        setEditingCycleSavings(true)
                      }}
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800"
                      aria-label="修改本周期计划储蓄"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {editingCycleSavings ? (
                  <div className="mt-1 space-y-1.5">
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={cycleSavingsDraft}
                        onChange={(e) => setCycleSavingsDraft(e.target.value)}
                        aria-label="周期计划储蓄金额"
                        className="w-24 rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveCycleSavingsEdit()}
                        className="rounded-lg bg-emerald-600 p-1 text-white"
                        aria-label="保存计划储蓄"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCycleSavings(false)}
                        className="rounded-lg border border-zinc-200 p-1 text-zinc-500 dark:border-zinc-700"
                        aria-label="取消"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-zinc-500">
                      <input
                        type="checkbox"
                        checked={cycleSavingsApplyDefault}
                        onChange={(e) => setCycleSavingsApplyDefault(e.target.checked)}
                      />
                      同步为默认
                    </label>
                  </div>
                ) : (
                  <p className="mt-1 text-base font-bold tabular-nums">
                    {formatCNY(data.savings.plannedPerCycleCents)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-zinc-500">本周期实际存入</p>
                <p className="mt-1 text-base font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCNY(data.savings.actualInCycleCents)}
                </p>
              </div>
              <div>
                <p className="text-xs text-zinc-500">待储蓄</p>
                <p className="mt-1 text-base font-bold tabular-nums">{formatCNY(data.savings.pendingInCycleCents)}</p>
              </div>
              <div>
                <p className="text-xs text-zinc-500">储蓄完成率</p>
                <p className="mt-1 text-base font-bold tabular-nums">
                  {Math.round(data.savings.completionRate * 100)}%
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {data.savings.goals.map((goal) => {
                const cyclePct =
                  goal.targetPerCycleCents > 0
                    ? Math.min(100, Math.round((goal.cycleSavedCents / goal.targetPerCycleCents) * 100))
                    : 0
                const totalPct =
                  goal.targetTotalCents && goal.targetTotalCents > 0
                    ? Math.min(100, Math.round((goal.cumulativeCents / goal.targetTotalCents) * 100))
                    : null

                return (
                  <div
                    key={goal.id}
                    className="rounded-2xl border border-zinc-200/80 p-4 transition hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-zinc-950 dark:text-white">{goal.name}</p>
                          {goal.isDefault && (
                            <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                              主目标
                            </span>
                          )}
                          <span className="text-xs font-medium text-emerald-600 tabular-nums dark:text-emerald-400">
                            本周期 {cyclePct}%
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
                          本周期已存 {formatCNY(goal.cycleSavedCents)} / 目标 {formatCNY(goal.targetPerCycleCents)} · 累计{' '}
                          <strong className="text-zinc-800 dark:text-zinc-200">{formatCNY(goal.cumulativeCents)}</strong>
                          {goal.targetTotalCents
                            ? ` / 总目标 ${formatCNY(goal.targetTotalCents, { compact: true })} (${totalPct}%)`
                            : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {!goal.isDefault && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void removeGoal(goal)}
                            aria-label={`移除目标 ${goal.name}`}
                            className="rounded-full border border-zinc-200 p-2 text-zinc-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-700 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openDeposit(goal)}
                          className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
                        >
                          确认存入一笔
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${cyclePct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            {data.savings.records.length > 0 && (
              <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <p className="mb-2 text-xs font-medium text-zinc-500">本周期储蓄流水</p>
                <ul className="space-y-1.5 text-xs">
                  {data.savings.records.map((r) => (
                    <li
                      key={r.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-zinc-50/70 px-3 py-2 text-zinc-600 dark:bg-zinc-950/50 dark:text-zinc-300"
                    >
                      <span className="truncate">
                        {r.date} · {r.goalName} · {r.fromAccountName} → {r.toAccountName}
                        {r.note ? `（${r.note}）` : ''}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        <strong className="text-emerald-600 tabular-nums dark:text-emerald-400">
                          +{formatCNY(r.amountCents)}
                        </strong>
                        {confirmUndoRecordId === r.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void undoSavingsRecord(r.id)}
                              className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              确认撤销
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUndoRecordId(null)}
                              className="rounded-full border border-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:border-zinc-700"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmUndoRecordId(r.id)}
                            className="rounded-full px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                          >
                            撤销
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* 确认支付固定账单弹窗 */}
          {payingBill && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs animate-fade-in"
              onClick={() => setPayingBill(null)}
            >
              <div
                role="dialog"
                aria-label="确认支付固定账单"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl animate-slide-up dark:bg-zinc-900"
              >
                <h3 className="text-lg font-semibold text-zinc-950 dark:text-white">
                  确认支付 · {payingBill.name}
                </h3>
                <p className="mt-1 text-xs text-zinc-500">
                  计划金额 {formatCNY(payingBill.plannedAmountCents)}。确认后将生成一笔正式支出，并避免重复扣减预算。
                </p>
                <form onSubmit={submitPayBill} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">实际支付金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={billAmount}
                      onChange={(e) => setBillAmount(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">付款账户</label>
                    <select
                      value={billAccountId}
                      onChange={(e) => setBillAccountId(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    >
                      {data.accounts
                        .filter((a) => !a.isSavings)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">付款日期</label>
                    <input
                      type="date"
                      value={billPaidDate}
                      onChange={(e) => setBillPaidDate(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setPayingBill(null)}
                      className="flex-1 rounded-xl border border-zinc-200 py-2.5 text-sm font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-xl bg-zinc-950 py-2.5 text-sm font-semibold text-white dark:bg-white dark:text-zinc-950"
                    >
                      {busy ? '处理中…' : '确认支付'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* 新增储蓄目标弹窗 */}
          {newGoalModal && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs animate-fade-in"
              onClick={() => setNewGoalModal(false)}
            >
              <div
                role="dialog"
                aria-label="新增储蓄目标"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl animate-slide-up dark:bg-zinc-900"
              >
                <h3 className="text-lg font-semibold text-zinc-950 dark:text-white">新增储蓄目标</h3>
                <p className="mt-1 text-xs text-zinc-500">
                  为应急金、旅行基金、换机计划等建立专属储蓄池。
                </p>
                <form onSubmit={submitNewGoal} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">目标名称</label>
                    <input
                      type="text"
                      required
                      value={newGoalName}
                      onChange={(e) => setNewGoalName(e.target.value)}
                      placeholder="例如：旅行基金 / 6个月应急金"
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-500">每周期目标 (CNY)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={newGoalCycleYuan}
                        onChange={(e) => setNewGoalCycleYuan(e.target.value)}
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-500">长期总目标 (选填)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={newGoalTotalYuan}
                        onChange={(e) => setNewGoalTotalYuan(e.target.value)}
                        placeholder="可留空"
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">关联储蓄账户</label>
                    <select
                      value={newGoalAccountId}
                      onChange={(e) => setNewGoalAccountId(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    >
                      {data.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setNewGoalModal(false)}
                      className="flex-1 rounded-xl border border-zinc-200 py-2.5 text-sm font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
                    >
                      {busy ? '创建中…' : '创建目标'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* 储蓄存入弹窗 */}
          {depositGoal && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs animate-fade-in"
              onClick={() => setDepositGoal(null)}
            >
              <div
                role="dialog"
                aria-label="存入储蓄目标"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl animate-slide-up dark:bg-zinc-900"
              >
                <h3 className="text-lg font-semibold text-zinc-950 dark:text-white">
                  储蓄存入 · {depositGoal.name}
                </h3>
                <p className="mt-1 text-xs text-zinc-500">
                  资金将从日常账户真实转入储蓄账户，绝不重复计作消费支出。
                </p>
                <form onSubmit={submitDeposit} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">实际存入金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={depositAmount}
                      onChange={(e) => setDepositAmount(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-500">转出账户</label>
                      <select
                        value={depositFromAcc}
                        onChange={(e) => setDepositFromAcc(e.target.value)}
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                      >
                        {data.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-500">储蓄账户</label>
                      <select
                        value={depositToAcc}
                        onChange={(e) => setDepositToAcc(e.target.value)}
                        className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                      >
                        {data.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">存入日期</label>
                    <input
                      type="date"
                      value={depositDate}
                      onChange={(e) => setDepositDate(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">备注（选填）</label>
                    <input
                      type="text"
                      value={depositNote}
                      onChange={(e) => setDepositNote(e.target.value)}
                      placeholder="例如：本月定期存款"
                      className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setDepositGoal(null)}
                      className="flex-1 rounded-xl border border-zinc-200 py-2.5 text-sm font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
                    >
                      {busy ? '存入中…' : '确认存入'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* 收入编辑 / 确认弹窗 */}
          {incomeModal && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs animate-fade-in"
              onClick={() => setIncomeModal(false)}
            >
              <div
                role="dialog"
                aria-label="确认实际到账"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl animate-slide-up dark:bg-zinc-900"
              >
                <h3 className="text-lg font-semibold text-zinc-950 dark:text-white">编辑本周期收入</h3>
                <p className="mt-1 text-xs text-zinc-500">
                  可随时修改预计收入与实际到账金额（填 0 则恢复为待到账）。
                </p>
                <form onSubmit={submitConfirmIncome} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-500">本周期预计收入 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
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
                      {data.accounts
                        .filter((a) => !a.isSavings)
                        .map((a) => (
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
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-950 dark:text-zinc-300">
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
                      onClick={() => setIncomeModal(false)}
                      className="flex-1 rounded-xl border border-zinc-200 py-2.5 text-sm font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-xl bg-zinc-950 py-2.5 text-sm font-semibold text-white dark:bg-white dark:text-zinc-950"
                    >
                      {busy ? '保存中…' : '保存收入'}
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
