'use client'

import { useState } from 'react'
import dayjs from 'dayjs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeftRight,
  BookmarkCheck,
  Check,
  Copy,
  Flame,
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
  PENDING: { label: '待支付', cls: 'bg-[#D8A64C]/15 text-[#9E701C] dark:text-[#E5B763]' },
  OVERDUE: { label: '已逾期', cls: 'bg-[#D96B70]/15 text-[#C15257] dark:text-[#E38186]' },
  PAID: { label: '已支付', cls: 'bg-[#2F9B72]/15 text-[#2F9B72]' },
  SKIPPED: { label: '已跳过', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]' },
  CANCELLED: { label: '已取消', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]' },
}

const INCOME_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING: { label: '待到账', cls: 'bg-[#D8A64C]/15 text-[#9E701C] dark:text-[#E5B763]' },
  PARTIAL: { label: '部分到账', cls: 'bg-[#5D96D2]/15 text-[#5D96D2]' },
  RECEIVED: { label: '已到账', cls: 'bg-[#2F9B72]/15 text-[#2F9B72]' },
  CANCELLED: { label: '已取消', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]' },
}

const SAVINGS_STATUS_TEXT: Record<string, string> = {
  PENDING: '待储蓄',
  PARTIAL: '部分完成',
  COMPLETED: '已完成',
}

const GROUP_BADGE: Record<string, { label: string; cls: string }> = {
  FIXED: { label: '固定', cls: 'bg-[#183B2D]/10 text-[#183B2D] dark:bg-[#2F9B72]/20 dark:text-[#7FE2B8]' },
  FLEXIBLE: { label: '弹性', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]' },
  GENERAL: { label: '综合', cls: 'bg-[#5D96D2]/12 text-[#5D96D2]' },
  HOBBY: { label: '兴趣', cls: 'bg-[#D8A64C]/15 text-[#9E701C] dark:text-[#E5B763]' },
}

const PRIORITY_LABEL: Record<number, { label: string; cls: string }> = {
  1: { label: '高优先', cls: 'bg-[#D96B70]/14 text-[#C15257] dark:text-[#E38186]' },
  2: { label: '中优先', cls: 'bg-[#5D96D2]/14 text-[#5D96D2]' },
  3: { label: '低优先', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]' },
}

const RESERVATION_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: '预留中', cls: 'bg-[#183B2D]/12 text-[#183B2D] dark:bg-[#2F9B72]/20 dark:text-[#7FE2B8]' },
  RELEASED: { label: '已使用释放', cls: 'bg-[#2F9B72]/12 text-[#2F9B72]' },
  CANCELLED: { label: '已取消', cls: 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]' },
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

  // 动态预算调配弹窗（PRD 1.1 第 6.3 节）
  const [adjustModal, setAdjustModal] = useState(false)
  const [adjFromCatId, setAdjFromCatId] = useState('')
  const [adjToCatId, setAdjToCatId] = useState('')
  const [adjYuan, setAdjYuan] = useState('100')
  const [adjReason, setAdjReason] = useState('')

  // 资金预留弹窗（PRD 1.1 第 5.5 节）
  const [reserveModal, setReserveModal] = useState(false)
  const [resName, setResName] = useState('')
  const [resPurpose, setResPurpose] = useState('')
  const [resYuan, setResYuan] = useState('')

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

  // 新增储蓄目标弹窗（含截止日期与优先级）
  const [newGoalModal, setNewGoalModal] = useState(false)
  const [newGoalName, setNewGoalName] = useState('')
  const [newGoalCycleYuan, setNewGoalCycleYuan] = useState('300')
  const [newGoalTotalYuan, setNewGoalTotalYuan] = useState('5000')
  const [newGoalDeadline, setNewGoalDeadline] = useState('')
  const [newGoalPriority, setNewGoalPriority] = useState('2')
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

  function openAdjustModal() {
    if (!data) return
    const cats = data.summary.categoryProgress
    const surplusCat = cats.find((c) => c.remainingCents > 0) ?? cats[0]
    const deficitCat = cats.find((c) => c.remainingCents < 0) ?? cats.find((c) => c.categoryId !== surplusCat?.categoryId) ?? cats[0]
    setAdjFromCatId(surplusCat?.categoryId ?? '')
    setAdjToCatId(deficitCat?.categoryId ?? '')
    setAdjYuan('100')
    setAdjReason('')
    setAdjustModal(true)
  }

  async function submitBudgetAdjust(e: React.FormEvent) {
    e.preventDefault()
    if (!data?.cycle) return
    const cents = yuanToCents(adjYuan)
    if (cents <= 0) {
      showToast('请输入大于 0 的调配金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch('/api/budgets/adjust', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: data.cycle.id,
          fromCategoryId: adjFromCatId,
          toCategoryId: adjToCatId,
          amountCents: cents,
          reason: adjReason.trim(),
        }),
      })
      await invalidateAll()
      setAdjustModal(false)
      showToast('动态预算调配已完成，总额保持不变且已写入调配日志')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '调配失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function submitReservation(e: React.FormEvent) {
    e.preventDefault()
    if (!data?.cycle || !resName.trim()) return
    const cents = yuanToCents(resYuan)
    if (cents <= 0) {
      showToast('请输入大于 0 的预留金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({
          cycleId: data.cycle.id,
          name: resName.trim(),
          purpose: resPurpose.trim(),
          amountCents: cents,
        }),
      })
      await invalidateAll()
      setReserveModal(false)
      setResName('')
      setResPurpose('')
      setResYuan('')
      showToast('资金预留已创建，已同步扣减可自由支配金额（不计入消费）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '创建预留失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function updateReservationStatus(id: string, status: 'ACTIVE' | 'RELEASED' | 'CANCELLED') {
    setBusy(true)
    try {
      await apiFetch(`/api/reservations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      await invalidateAll()
      showToast(status === 'ACTIVE' ? '已恢复预留' : status === 'RELEASED' ? '预留资金已释放' : '已取消该资金预留', 'info')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '操作失败', 'error')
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

  async function copyPreviousCycleBudgets() {
    if (!data?.cycle) return
    setBusy(true)
    try {
      const res = await apiFetch<{ copiedCount: number; sourceLabel: string }>(
        '/api/budgets/copy-previous',
        {
          method: 'POST',
          body: JSON.stringify({ cycleId: data.cycle.id }),
        },
      )
      await invalidateAll()
      showToast(`已从 ${res.sourceLabel} 周期复制 ${res.copiedCount} 项分类预算与储蓄计划`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '复制失败', 'error')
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
      data?.accounts.find((a) => a.isDefault && !a.isLiability)?.id ||
        data?.accounts.find((a) => !a.isSavings && !a.isLiability)?.id ||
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
      data.accounts.find((a) => !a.isSavings && !a.isLiability && a.isDefault)?.id ||
        data.accounts.find((a) => !a.isSavings && !a.isLiability)?.id ||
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
          deadline: newGoalDeadline || null,
          priority: Number(newGoalPriority) || 2,
          savingsAccountId: newGoalAccountId || null,
        }),
      })
      await invalidateAll()
      setNewGoalModal(false)
      setNewGoalName('')
      setNewGoalDeadline('')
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
      showToast('已撤销该笔储蓄并冲正对应账户转账', 'info')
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
          <div className="h-28 animate-pulse rounded-[18px] bg-[var(--pocket-surface)]" />
          <div className="h-72 animate-pulse rounded-[18px] bg-[var(--pocket-surface)]" />
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-[var(--pocket-text)]">预算与资金规划</h1>
              <p className="text-xs text-[var(--pocket-muted)]">
                当前工资周期：{data.cycle.displayRange} · 预算分配率{' '}
                {(data.summary.budgetAllocationRate * 100).toFixed(1)}% · 计划储蓄率{' '}
                {(data.summary.plannedSavingsRate * 100).toFixed(1)}%
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void copyPreviousCycleBudgets()}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-3 py-2 text-xs font-medium text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
              >
                <Copy className="h-3.5 w-3.5" />
                复制上周期预算
              </button>
              <button
                type="button"
                onClick={openAdjustModal}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#183B2D] dark:text-[#45B88B]" />
                动态预算调配
              </button>
              <button
                type="button"
                onClick={() => setReserveModal(true)}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#183B2D] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#122E23] dark:bg-[#2F9B72]"
              >
                <BookmarkCheck className="h-3.5 w-3.5" />
                新增资金预留
              </button>
            </div>
          </div>

          {/* 资金分配全景条 */}
          {allocation && (
            <section aria-label="资金分配全景" className="pocket-card-lg p-5 shadow-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--pocket-text)]">本周期资金分配全景</h2>
                  <p className="text-xs text-[var(--pocket-muted)] tabular-nums">
                    预计收入 {formatCNY(data.summary.plannedIncomeCents)} · 已规划分配{' '}
                    <strong className="text-[var(--pocket-text)]">{formatCNY(allocation.totalAllocated)}</strong>
                    {allocation.overAllocated ? (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-[6px] bg-[#D96B70]/15 px-2 py-0.5 text-[11px] font-semibold text-[#C15257] dark:text-[#E38186]">
                        <AlertTriangle className="h-3 w-3" />
                        超出预计收入 {formatCNY(Math.abs(allocation.unallocatedCents))}
                      </span>
                    ) : allocation.unallocatedCents > 0 ? (
                      <span className="ml-2 text-[#2F9B72]">
                        未分配缓冲 {formatCNY(allocation.unallocatedCents)}
                      </span>
                    ) : (
                      <span className="ml-2 text-[#2F9B72]">100% 精准归零规划</span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--pocket-subtle)]">
                {allocation.fixedPct > 0 && (
                  <div
                    className="h-full bg-[#183B2D] transition-all duration-300 dark:bg-[#2F9B72]"
                    style={{ width: `${allocation.fixedPct}%` }}
                  />
                )}
                {allocation.flexPct > 0 && (
                  <div
                    className="h-full bg-[#D8A64C] transition-all duration-300"
                    style={{ width: `${allocation.flexPct}%` }}
                  />
                )}
                {allocation.savingsPct > 0 && (
                  <div
                    className="h-full bg-[#5D96D2] transition-all duration-300"
                    style={{ width: `${allocation.savingsPct}%` }}
                  />
                )}
                {allocation.unallocatedPct > 0 && (
                  <div
                    className="h-full bg-[#8B918D]/35 transition-all duration-300"
                    style={{ width: `${allocation.unallocatedPct}%` }}
                  />
                )}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <div className="flex items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#183B2D] dark:bg-[#2F9B72]" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-[var(--pocket-muted)]">固定开支</p>
                    <p className="font-semibold text-[var(--pocket-text)] tabular-nums">
                      {formatCNY(allocation.fixedCents, { compact: true })}{' '}
                      <span className="font-normal text-[var(--pocket-muted)]">{allocation.fixedRate.toFixed(1)}%</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#D8A64C]" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-[var(--pocket-muted)]">弹性与兴趣</p>
                    <p className="font-semibold text-[var(--pocket-text)] tabular-nums">
                      {formatCNY(allocation.flexCents, { compact: true })}{' '}
                      <span className="font-normal text-[var(--pocket-muted)]">{allocation.flexRate.toFixed(1)}%</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#5D96D2]" />
                  <div className="min-w-0">
                    <p className="text-[11px] text-[var(--pocket-muted)]">计划储蓄</p>
                    <p className="font-semibold text-[#5D96D2] tabular-nums">
                      {formatCNY(allocation.savingsCents, { compact: true })}{' '}
                      <span className="font-normal text-[var(--pocket-muted)]">{allocation.savingsRate.toFixed(1)}%</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      allocation.overAllocated ? 'bg-[#D96B70]' : 'bg-[#8B918D]/50'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] text-[var(--pocket-muted)]">
                      {allocation.overAllocated ? '超额分配' : '未分配缓冲'}
                    </p>
                    <p
                      className={`font-semibold tabular-nums ${
                        allocation.overAllocated ? 'text-[#D96B70]' : 'text-[var(--pocket-text)]'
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
            <section className="pocket-card-lg flex flex-wrap items-center justify-between gap-4 p-5 shadow-xs">
              <div className="flex items-center gap-3.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[#2F9B72]/12 text-[#2F9B72]">
                  <Wallet className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--pocket-text)]">本周期收入计划</h2>
                    <span
                      className={`rounded-[6px] px-2 py-0.5 text-[11px] font-medium ${
                        INCOME_STATUS_BADGE[data.incomePlan.status]?.cls
                      }`}
                    >
                      {INCOME_STATUS_BADGE[data.incomePlan.status]?.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--pocket-muted)] tabular-nums">
                    预计收入 {formatCNY(data.incomePlan.expectedAmountCents)}（预计 {data.incomePlan.expectedDate}） · 实际已到账{' '}
                    <strong className="text-[#2F9B72]">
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
                  setIncomeAccountId(
                    plan.accountId || data.accounts.find((a) => a.isDefault && !a.isLiability)?.id || '',
                  )
                  setIncomeDate(plan.receivedDate || dayjs().format('YYYY-MM-DD'))
                  setApplyDefaultIncome(false)
                  setIncomeModal(true)
                }}
                className="rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#122E23] dark:bg-[#2F9B72]"
              >
                {data.incomePlan.status === 'RECEIVED' ? '修改收入' : '编辑 / 确认到账'}
              </button>
            </section>
          )}

          {/* A. 分类预算 + 3级预警 + 动态预算调配历史 */}
          <section aria-label="分类预算" className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--pocket-text)]">A. 分类预算</h2>
                <p className="text-xs text-[var(--pocket-muted)] tabular-nums">
                  周期支出总预算 {formatCNY(data.summary.totalPlannedBudgetCents)} · 已支出{' '}
                  {formatCNY(data.summary.actualExpenseCents)} · 剩余{' '}
                  <strong className={data.summary.remainingBudgetCents < 0 ? 'text-[#D96B70]' : 'text-[var(--pocket-text)]'}>
                    {formatCNY(data.summary.remainingBudgetCents)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={openAdjustModal}
                className="inline-flex items-center gap-1 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--pocket-text)] transition hover:bg-[#183B2D] hover:text-white dark:hover:bg-[#2F9B72]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                分类间调配预算
              </button>
            </div>

            <div className="divide-y divide-[var(--pocket-border)]">
              {data.summary.categoryProgress.map((item) => {
                const pct = Math.round(item.usageRatio * 100)
                const over = item.remainingCents < 0
                const isEditing = editingBudgetCatId === item.categoryId
                const gBadge = GROUP_BADGE[item.categoryGroup]

                return (
                  <div key={item.categoryId} className="py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: item.categoryColor }}
                        />
                        <span className="text-sm font-semibold text-[var(--pocket-text)]">
                          {item.categoryName}
                        </span>
                        {gBadge && (
                          <span className={`rounded-[6px] px-1.5 py-0.5 text-[10px] font-medium ${gBadge.cls}`}>
                            {gBadge.label}
                          </span>
                        )}
                        <span className="text-xs text-[var(--pocket-muted)] tabular-nums">{pct}%</span>

                        {/* 3 级预算预警标签（70% 温和 / 90% 重点 / 100% 超支） */}
                        {item.warnLevel === 'over' && (
                          <span className="rounded-[6px] bg-[#D96B70]/15 px-2 py-0.5 text-[10px] font-semibold text-[#C15257] dark:text-[#E38186]">
                            {over
                              ? `超支 ${formatCNY(Math.abs(item.remainingCents), { compact: true })}`
                              : '预算已耗尽'}
                          </span>
                        )}
                        {item.warnLevel === 'high' && (
                          <span className="rounded-[6px] bg-[#D8A64C]/20 px-2 py-0.5 text-[10px] font-semibold text-[#9E701C] dark:text-[#E5B763]">
                            接近上限
                          </span>
                        )}
                        {item.warnLevel === 'mild' && (
                          <span className="rounded-[6px] bg-[#D8A64C]/12 px-2 py-0.5 text-[10px] font-medium text-[#9E701C] dark:text-[#E5B763]">
                            温和提醒
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                        <span className="text-[var(--pocket-muted)]">
                          实支 <strong className="text-[var(--pocket-text)]">{formatCNY(item.actualSpentCents)}</strong>
                        </span>
                        <span className={over ? 'font-semibold text-[#D96B70]' : 'text-[var(--pocket-muted)]'}>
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
                              className="w-24 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1 text-right text-xs font-semibold"
                            />
                            <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[var(--pocket-muted)]">
                              <input
                                type="checkbox"
                                checked={budgetApplyDefault}
                                onChange={(e) => setBudgetApplyDefault(e.target.checked)}
                              />
                              同步默认
                            </label>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void saveBudgetEdit(item.categoryId)}
                              className="rounded-[8px] bg-[#183B2D] p-1 text-white dark:bg-[#2F9B72]"
                              aria-label="保存预算"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingBudgetCatId(null)}
                              className="rounded-[8px] border border-[var(--pocket-border)] p-1 text-[var(--pocket-muted)]"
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
                            className="inline-flex items-center gap-1 rounded-[8px] bg-[var(--pocket-subtle)] px-2.5 py-1 font-medium text-[var(--pocket-text)] transition hover:bg-[#183B2D]/10"
                          >
                            计划 {formatCNY(item.plannedAmountCents, { compact: true })}
                            <Pencil className="h-2.5 w-2.5 opacity-60" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--pocket-subtle)]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, pct)}%`,
                          backgroundColor:
                            item.warnLevel === 'over'
                              ? '#D96B70'
                              : item.warnLevel === 'high'
                                ? '#D8A64C'
                                : item.categoryColor,
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            {/* 预算动态调配历史 */}
            {data.budgetAdjustments && data.budgetAdjustments.length > 0 && (
              <div className="mt-4 border-t border-[var(--pocket-border)] pt-3">
                <p className="mb-2 text-xs font-medium text-[var(--pocket-muted)]">本周期动态调配日志</p>
                <ul className="space-y-1.5 text-xs">
                  {data.budgetAdjustments.map((adj) => (
                    <li
                      key={adj.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2 text-[var(--pocket-text)]"
                    >
                      <span>
                        <strong>{adj.fromCategoryName}</strong> → <strong>{adj.toCategoryName}</strong>
                        {adj.reason ? `（${adj.reason}）` : ''}
                        <span className="ml-2 text-[11px] text-[var(--pocket-muted)]">
                          {dayjs(adj.createdAt).format('M/D HH:mm')}
                        </span>
                      </span>
                      <span className="font-semibold text-[#183B2D] tabular-nums dark:text-[#45B88B]">
                        调配 {formatCNY(adj.amountCents, { compact: true })}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* 资金预留机制区块（PRD 1.1 第 5.5 节） */}
          <section aria-label="资金预留" className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookmarkCheck className="h-4 w-4 text-[#183B2D] dark:text-[#45B88B]" />
                <h2 className="text-base font-semibold text-[var(--pocket-text)]">资金预留</h2>
                <span className="text-xs text-[var(--pocket-muted)] tabular-nums">
                  · 当前活跃预留 {formatCNY(data.summary.activeReservedCents)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReserveModal(true)}
                className="inline-flex items-center gap-1 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[#183B2D] hover:text-white dark:hover:bg-[#2F9B72]"
              >
                <Plus className="h-3.5 w-3.5" />
                创建预留
              </button>
            </div>
            <p className="mb-3 text-xs text-[var(--pocket-muted)]">
              为下月旅行、设备购买、年度会员或临时开支预先锁留资金。预留不计作实际消费，但会实时从可自由支配资金中扣除。
            </p>

            {(!data.reservations || data.reservations.length === 0) ? (
              <p className="rounded-[12px] border border-dashed border-[var(--pocket-border)] py-6 text-center text-xs text-[var(--pocket-muted)]">
                本周期暂无资金预留项目
              </p>
            ) : (
              <div className="divide-y divide-[var(--pocket-border)]">
                {data.reservations.map((r) => {
                  const st = RESERVATION_STATUS_BADGE[r.status] ?? RESERVATION_STATUS_BADGE.ACTIVE
                  return (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--pocket-text)]">{r.name}</span>
                          <span className={`rounded-[6px] px-2 py-0.5 text-[10px] font-medium ${st.cls}`}>
                            {st.label}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--pocket-muted)]">
                          {r.purpose || '专项资金预留'}
                          {r.cancelledAt ? ` · 取消于 ${dayjs(r.cancelledAt).format('M月D日 HH:mm')}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[var(--pocket-text)] tabular-nums">
                          {formatCNY(r.amountCents)}
                        </span>
                        {r.status === 'ACTIVE' ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void updateReservationStatus(r.id, 'RELEASED')}
                              className="rounded-[8px] bg-[#2F9B72]/12 px-2.5 py-1 text-xs font-medium text-[#2F9B72] hover:bg-[#2F9B72]/20"
                            >
                              释放已用
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void updateReservationStatus(r.id, 'CANCELLED')}
                              className="rounded-[8px] border border-[var(--pocket-border)] px-2.5 py-1 text-xs text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)]"
                            >
                              取消预留
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void updateReservationStatus(r.id, 'ACTIVE')}
                            className="rounded-[8px] border border-[var(--pocket-border)] px-2.5 py-1 text-xs text-[var(--pocket-muted)]"
                          >
                            重新启用
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* B. 固定账单 */}
          <section aria-label="固定账单" className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[var(--pocket-muted)]" />
                <h2 className="text-base font-semibold text-[var(--pocket-text)]">B. 固定账单</h2>
                <span className="text-xs text-[var(--pocket-muted)] tabular-nums">
                  · 待支付 {formatCNY(data.summary.unpaidBillsCents)}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void syncBillTemplatesToCycle()}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] px-3 py-1.5 text-xs font-medium text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
              >
                <RefreshCw className="h-3 w-3" />
                同步新模板
              </button>
            </div>

            {data.billInstances.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--pocket-muted)]">本周期暂无固定账单</p>
            ) : (
              <div className="divide-y divide-[var(--pocket-border)]">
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
                        isOverdue ? 'rounded-[12px] bg-[#D96B70]/8 px-3 -mx-3' : ''
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: bill.categoryColor }}
                          />
                          <span className="text-sm font-semibold text-[var(--pocket-text)]">
                            {bill.name}
                          </span>
                          <span className={`rounded-[6px] px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {diffCents !== 0 && (
                            <span
                              className={`text-[11px] tabular-nums ${
                                diffCents > 0 ? 'text-[#D96B70]' : 'text-[#2F9B72]'
                              }`}
                            >
                              {diffCents > 0
                                ? `较计划多付 ${formatCNY(diffCents, { compact: true })}`
                                : `较计划节省 ${formatCNY(Math.abs(diffCents), { compact: true })}`}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--pocket-muted)] tabular-nums">
                          分类：{bill.categoryName} · 到期日：{bill.dueDate}
                          {bill.paidDate ? ` · 实付日：${bill.paidDate}` : ''}
                          {bill.note ? ` · ${bill.note}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[var(--pocket-text)] tabular-nums">
                          {formatCNY(bill.actualAmountCents ?? bill.plannedAmountCents)}
                        </span>

                        {canPay ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openPayBill(bill)}
                              className="rounded-[10px] bg-[#183B2D] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#122E23] dark:bg-[#2F9B72]"
                            >
                              确认支付
                            </button>
                            <button
                              type="button"
                              onClick={() => void changeBillStatus(bill.id, 'SKIPPED')}
                              className="rounded-[10px] border border-[var(--pocket-border)] px-2.5 py-1.5 text-xs text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)]"
                            >
                              跳过
                            </button>
                          </>
                        ) : bill.status === 'SKIPPED' || bill.status === 'CANCELLED' ? (
                          <button
                            type="button"
                            onClick={() => void changeBillStatus(bill.id, 'PENDING')}
                            className="rounded-[10px] border border-[var(--pocket-border)] px-2.5 py-1 text-xs text-[var(--pocket-muted)]"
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

          {/* C. 储蓄目标（多目标 + 截止日 + 优先级 + 连续达成周期） */}
          <section aria-label="储蓄目标" className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <PiggyBank className="h-4 w-4 text-[#5D96D2]" />
                <h2 className="text-base font-semibold text-[var(--pocket-text)]">C. 储蓄目标</h2>
                <span className="rounded-[6px] bg-[#5D96D2]/12 px-2 py-0.5 text-[11px] font-medium text-[#5D96D2]">
                  {SAVINGS_STATUS_TEXT[data.savings.status]}
                </span>
                {data.savings.consecutiveCompletedCycles > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#2F9B72]/12 px-2 py-0.5 text-[11px] font-medium text-[#2F9B72]">
                    <Flame className="h-3 w-3" />
                    连续达标 {data.savings.consecutiveCompletedCycles} 周期
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-[var(--pocket-muted)] tabular-nums">
                  历史累计储蓄{' '}
                  <strong className="text-[#5D96D2]">{formatCNY(data.savings.cumulativeTotalCents)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNewGoalAccountId(
                      data.accounts.find((a) => a.isSavings)?.id || data.accounts[0]?.id || '',
                    )
                    setNewGoalModal(true)
                  }}
                  className="inline-flex items-center gap-1 rounded-[10px] bg-[#5D96D2]/14 px-3 py-1.5 text-xs font-semibold text-[#5D96D2] transition hover:bg-[#5D96D2]/22"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增目标
                </button>
              </div>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-3 rounded-[14px] bg-[var(--pocket-subtle)] p-4 sm:grid-cols-4">
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-xs text-[var(--pocket-muted)]">每周期计划储蓄</p>
                  {!editingCycleSavings && (
                    <button
                      type="button"
                      onClick={() => {
                        setCycleSavingsDraft(centsToYuanString(data.savings.plannedPerCycleCents))
                        setCycleSavingsApplyDefault(false)
                        setEditingCycleSavings(true)
                      }}
                      className="rounded p-0.5 text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]"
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
                        className="w-24 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-2 py-1 text-xs font-semibold"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveCycleSavingsEdit()}
                        className="rounded-[8px] bg-[#5D96D2] p-1 text-white"
                        aria-label="保存计划储蓄"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCycleSavings(false)}
                        className="rounded-[8px] border border-[var(--pocket-border)] p-1 text-[var(--pocket-muted)]"
                        aria-label="取消"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[var(--pocket-muted)]">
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
                <p className="text-xs text-[var(--pocket-muted)]">本周期实际存入</p>
                <p className="mt-1 text-base font-bold text-[#2F9B72] tabular-nums">
                  {formatCNY(data.savings.actualInCycleCents)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[var(--pocket-muted)]">待储蓄</p>
                <p className="mt-1 text-base font-bold tabular-nums">{formatCNY(data.savings.pendingInCycleCents)}</p>
              </div>
              <div>
                <p className="text-xs text-[var(--pocket-muted)]">储蓄完成率</p>
                <p className="mt-1 text-base font-bold text-[#5D96D2] tabular-nums">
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
                const pri = PRIORITY_LABEL[goal.priority] ?? PRIORITY_LABEL[2]

                return (
                  <div
                    key={goal.id}
                    className="rounded-[14px] border border-[var(--pocket-border)] p-4 transition hover:border-[#5D96D2]/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-[var(--pocket-text)]">{goal.name}</p>
                          {goal.isDefault && (
                            <span className="rounded-[6px] bg-[var(--pocket-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--pocket-muted)]">
                              主目标
                            </span>
                          )}
                          <span className={`rounded-[6px] px-1.5 py-0.5 text-[10px] font-medium ${pri.cls}`}>
                            {pri.label}
                          </span>
                          {goal.deadline && (
                            <span className="text-[11px] text-[var(--pocket-muted)] tabular-nums">
                              截止 {goal.deadline}
                            </span>
                          )}
                          <span className="text-xs font-medium text-[#5D96D2] tabular-nums">
                            本周期 {cyclePct}%
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--pocket-muted)] tabular-nums">
                          本周期已存 {formatCNY(goal.cycleSavedCents)} / 计划 {formatCNY(goal.targetPerCycleCents)} · 累计{' '}
                          <strong className="text-[var(--pocket-text)]">{formatCNY(goal.cumulativeCents)}</strong>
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
                            className="rounded-[10px] border border-[var(--pocket-border)] p-2 text-[var(--pocket-muted)] transition hover:border-[#D96B70]/40 hover:bg-[#D96B70]/10 hover:text-[#D96B70]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openDeposit(goal)}
                          className="rounded-[10px] bg-[#5D96D2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#4B82BD]"
                        >
                          确认存入一笔
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--pocket-subtle)]">
                      <div
                        className="h-full rounded-full bg-[#5D96D2] transition-all duration-300"
                        style={{ width: `${cyclePct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            {data.savings.records.length > 0 && (
              <div className="mt-4 border-t border-[var(--pocket-border)] pt-3">
                <p className="mb-2 text-xs font-medium text-[var(--pocket-muted)]">本周期储蓄流水</p>
                <ul className="space-y-1.5 text-xs">
                  {data.savings.records.map((r) => (
                    <li
                      key={r.id}
                      className="flex items-center justify-between gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2 text-[var(--pocket-text)]"
                    >
                      <span className="truncate">
                        {r.date} · {r.goalName} · {r.fromAccountName} → {r.toAccountName}
                        {r.note ? `（${r.note}）` : ''}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        <strong className="text-[#5D96D2] tabular-nums">+{formatCNY(r.amountCents)}</strong>
                        {confirmUndoRecordId === r.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void undoSavingsRecord(r.id)}
                              className="rounded-[6px] bg-[#D96B70] px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              确认撤销
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUndoRecordId(null)}
                              className="rounded-[6px] border border-[var(--pocket-border)] px-1.5 py-0.5 text-[10px] text-[var(--pocket-muted)]"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmUndoRecordId(r.id)}
                            className="rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--pocket-muted)] hover:bg-[#D96B70]/12 hover:text-[#D96B70]"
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

          {/* 动态预算调配弹窗 */}
          {adjustModal && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setAdjustModal(false)}
            >
              <div
                role="dialog"
                aria-label="动态预算调配"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">动态预算调配</h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  在分类间灵活划转本周期预算额度，周期总预算保持不变，不修改任何实际消费流水或历史周期。
                </p>
                <form onSubmit={submitBudgetAdjust} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">调出分类</label>
                    <select
                      aria-label="调出分类"
                      value={adjFromCatId}
                      onChange={(e) => setAdjFromCatId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    >
                      {data.summary.categoryProgress.map((c) => (
                        <option key={c.categoryId} value={c.categoryId}>
                          {c.categoryName}（预算 {formatCNY(c.plannedAmountCents, { compact: true })} · 剩余{' '}
                          {formatCNY(c.remainingCents, { compact: true })}）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">调入分类</label>
                    <select
                      aria-label="调入分类"
                      value={adjToCatId}
                      onChange={(e) => setAdjToCatId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    >
                      {data.summary.categoryProgress.map((c) => (
                        <option key={c.categoryId} value={c.categoryId}>
                          {c.categoryName}（预算 {formatCNY(c.plannedAmountCents, { compact: true })} · 剩余{' '}
                          {formatCNY(c.remainingCents, { compact: true })}）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">调配金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      aria-label="调配金额"
                      value={adjYuan}
                      onChange={(e) => setAdjYuan(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">调整原因（选填）</label>
                    <input
                      type="text"
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      placeholder="例如：本月聚餐较多，从攀岩调出补足娱乐"
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setAdjustModal(false)}
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#183B2D] py-2.5 text-sm font-semibold text-white dark:bg-[#2F9B72]"
                    >
                      {busy ? '调配中…' : '确认调配'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* 新增资金预留弹窗 */}
          {reserveModal && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setReserveModal(false)}
            >
              <div
                role="dialog"
                aria-label="创建资金预留"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">新增资金预留</h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  预留资金不计作消费支出，但会提前锁定对应额度，让可自由支配资金更真实。
                </p>
                <form onSubmit={submitReservation} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">预留名称</label>
                    <input
                      type="text"
                      required
                      value={resName}
                      onChange={(e) => setResName(e.target.value)}
                      placeholder="例如：下月旅行 / 年度会员 / 设备购买"
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">预留金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      aria-label="预留金额"
                      value={resYuan}
                      onChange={(e) => setResYuan(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">用途说明（选填）</label>
                    <input
                      type="text"
                      value={resPurpose}
                      onChange={(e) => setResPurpose(e.target.value)}
                      placeholder="例如：提前锁留机票预算"
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setReserveModal(false)}
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#183B2D] py-2.5 text-sm font-semibold text-white dark:bg-[#2F9B72]"
                    >
                      {busy ? '保存中…' : '确认预留'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* 确认支付固定账单弹窗 */}
          {payingBill && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setPayingBill(null)}
            >
              <div
                role="dialog"
                aria-label="确认支付固定账单"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">
                  确认支付 · {payingBill.name}
                </h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  计划金额 {formatCNY(payingBill.plannedAmountCents)}。确认后将在单个事务内生成正式支出并更新余额与预算。
                </p>
                <form onSubmit={submitPayBill} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">实际支付金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={billAmount}
                      onChange={(e) => setBillAmount(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">付款账户</label>
                    <select
                      value={billAccountId}
                      onChange={(e) => setBillAccountId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    >
                      {data.accounts
                        .filter((a) => !a.isSavings)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                            {a.isLiability ? '（负债/信用卡）' : ''}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">付款日期</label>
                    <input
                      type="date"
                      value={billPaidDate}
                      onChange={(e) => setBillPaidDate(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setPayingBill(null)}
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#183B2D] py-2.5 text-sm font-semibold text-white dark:bg-[#2F9B72]"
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
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setNewGoalModal(false)}
            >
              <div
                role="dialog"
                aria-label="新增储蓄目标"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">新增储蓄目标</h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  为应急储备、旅行基金、设备购买等建立独立储蓄目标。
                </p>
                <form onSubmit={submitNewGoal} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">目标名称</label>
                    <input
                      type="text"
                      required
                      value={newGoalName}
                      onChange={(e) => setNewGoalName(e.target.value)}
                      placeholder="例如：旅行基金 / 6个月应急储备"
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">每周期目标 (CNY)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={newGoalCycleYuan}
                        onChange={(e) => setNewGoalCycleYuan(e.target.value)}
                        className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">长期总目标 (选填)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={newGoalTotalYuan}
                        onChange={(e) => setNewGoalTotalYuan(e.target.value)}
                        placeholder="可留空"
                        className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">目标截止日期</label>
                      <input
                        type="date"
                        value={newGoalDeadline}
                        onChange={(e) => setNewGoalDeadline(e.target.value)}
                        className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">优先级</label>
                      <select
                        value={newGoalPriority}
                        onChange={(e) => setNewGoalPriority(e.target.value)}
                        className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs"
                      >
                        <option value="1">高优先</option>
                        <option value="2">中优先</option>
                        <option value="3">低优先</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">关联储蓄账户</label>
                    <select
                      value={newGoalAccountId}
                      onChange={(e) => setNewGoalAccountId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    >
                      {data.accounts
                        .filter((a) => !a.isLiability)
                        .map((a) => (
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
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#5D96D2] py-2.5 text-sm font-semibold text-white hover:bg-[#4B82BD]"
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
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setDepositGoal(null)}
            >
              <div
                role="dialog"
                aria-label="存入储蓄目标"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">
                  储蓄存入 · {depositGoal.name}
                </h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  资金将从日常账户真实转入储蓄账户，绝不重复计作消费支出。
                </p>
                <form onSubmit={submitDeposit} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">实际存入金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={depositAmount}
                      onChange={(e) => setDepositAmount(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">转出账户</label>
                      <select
                        value={depositFromAcc}
                        onChange={(e) => setDepositFromAcc(e.target.value)}
                        className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs"
                      >
                        {data.accounts
                          .filter((a) => !a.isLiability)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">储蓄账户</label>
                      <select
                        value={depositToAcc}
                        onChange={(e) => setDepositToAcc(e.target.value)}
                        className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs"
                      >
                        {data.accounts
                          .filter((a) => !a.isLiability)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">存入日期</label>
                    <input
                      type="date"
                      value={depositDate}
                      onChange={(e) => setDepositDate(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">备注（选填）</label>
                    <input
                      type="text"
                      value={depositNote}
                      onChange={(e) => setDepositNote(e.target.value)}
                      placeholder="例如：本月定期存款"
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setDepositGoal(null)}
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#5D96D2] py-2.5 text-sm font-semibold text-white hover:bg-[#4B82BD]"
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
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setIncomeModal(false)}
            >
              <div
                role="dialog"
                aria-label="确认实际到账"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">编辑本周期收入</h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  可随时修改预计收入与实际到账金额（填 0 则恢复为待到账）。
                </p>
                <form onSubmit={submitConfirmIncome} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">本周期预计收入 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={expectedIncomeInput}
                      onChange={(e) => setExpectedIncomeInput(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">实际到账收入 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={incomeAmount}
                      onChange={(e) => setIncomeAmount(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">入账账户</label>
                    <select
                      value={incomeAccountId}
                      onChange={(e) => setIncomeAccountId(e.target.value)}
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
                      value={incomeDate}
                      onChange={(e) => setIncomeDate(e.target.value)}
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
                      onClick={() => setIncomeModal(false)}
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#183B2D] py-2.5 text-sm font-semibold text-white dark:bg-[#2F9B72]"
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
