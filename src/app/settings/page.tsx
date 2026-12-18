'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import dayjs from 'dayjs'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  Check,
  CreditCard,
  Database,
  Download,
  LogOut,
  Moon,
  Pencil,
  Plus,
  Repeat,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, formatCNY, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type {
  AccountDTO,
  CategoryDTO,
  PocketSettings,
  PocketUser,
  RecurringTemplateDTO,
} from '@/types/pocket'

const COLOR_SWATCHES = [
  '#183B2D',
  '#2F9B72',
  '#5D96D2',
  '#D8A64C',
  '#D96B70',
  '#6366f1',
  '#ec4899',
  '#f97316',
  '#8b5cf6',
  '#475569',
]

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  BANK: '银行卡',
  EWALLET: '电子钱包',
  CASH: '现金',
  CREDIT: '信用卡（负债）',
  LOAN: '借款账户（负债）',
  SAVINGS: '储蓄专户',
}

interface SettingsPayload {
  user: PocketUser
  stats?: {
    transactionCount: number
    cycleCount: number
    savingsRecordCount: number
    demoCount: number
  }
  netWorth?: {
    totalAssetCents: number
    totalLiabilityCents: number
    netWorthCents: number
  }
  settings: PocketSettings | null
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  recurringBills: Array<{
    id: string
    name: string
    categoryId: string
    categoryName: string
    amountCents: number
    dueDay: number
    remindDaysBefore: number
    remindEnabled: boolean
    note: string
    isActive: boolean
  }>
  recurringTemplates?: RecurringTemplateDTO[]
}

export default function SettingsPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const setTheme = usePocketStore((s) => s.setTheme)
  const showToast = usePocketStore((s) => s.showToast)

  const { data, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsPayload>('/api/settings'),
  })

  // 基础参数 + 1.1 预警/预测/热力规则表单
  const [salaryDay, setSalaryDay] = useState('5')
  const [expectedIncome, setExpectedIncome] = useState('5000.00')
  const [plannedSavings, setPlannedSavings] = useState('880.00')
  const [themeVal, setThemeVal] = useState<'light' | 'dark'>('light')
  const [budgetWarnPct, setBudgetWarnPct] = useState('70')
  const [budgetAlertPct, setBudgetAlertPct] = useState('90')
  const [forecastMode, setForecastMode] = useState<'conservative' | 'trend'>('conservative')
  const [heatMidRatio, setHeatMidRatio] = useState('1.2')
  const [heatHighRatio, setHeatHighRatio] = useState('2.0')
  const [safetyLineYuan, setSafetyLineYuan] = useState('500.00')

  // 新增分类
  const [newCatName, setNewCatName] = useState('')
  const [newCatType, setNewCatType] = useState<'EXPENSE' | 'INCOME'>('EXPENSE')
  const [newCatBudget, setNewCatBudget] = useState('0')
  const [newCatColor, setNewCatColor] = useState(COLOR_SWATCHES[1])

  // 编辑分类
  const [editingCatId, setEditingCatId] = useState<string | null>(null)
  const [editCatName, setEditCatName] = useState('')
  const [editCatBudget, setEditCatBudget] = useState('')
  const [editCatColor, setEditCatColor] = useState('#183B2D')

  // 新增账户（支持信用卡/借款负债）
  const [newAccName, setNewAccName] = useState('')
  const [newAccType, setNewAccType] = useState<'BANK' | 'EWALLET' | 'CASH' | 'CREDIT' | 'LOAN' | 'SAVINGS'>('BANK')
  const [newAccInit, setNewAccInit] = useState('0')

  // 编辑账户
  const [editingAccId, setEditingAccId] = useState<string | null>(null)
  const [editAccName, setEditAccName] = useState('')
  const [editAccType, setEditAccType] = useState<'BANK' | 'EWALLET' | 'CASH' | 'CREDIT' | 'LOAN' | 'SAVINGS'>('BANK')
  const [editAccInit, setEditAccInit] = useState('0')

  // 信用卡还款弹窗
  const [repayCard, setRepayCard] = useState<AccountDTO | null>(null)
  const [repayFromId, setRepayFromId] = useState('')
  const [repayYuan, setRepayYuan] = useState('')
  const [repayDate, setRepayDate] = useState(dayjs().format('YYYY-MM-DD'))

  // 新增固定账单模板
  const [newBillName, setNewBillName] = useState('')
  const [newBillCatId, setNewBillCatId] = useState('')
  const [newBillAmt, setNewBillAmt] = useState('')
  const [newBillDay, setNewBillDay] = useState('10')
  const [newBillRemindDays, setNewBillRemindDays] = useState('3')

  // 编辑固定账单模板
  const [editingBillId, setEditingBillId] = useState<string | null>(null)
  const [editBillName, setEditBillName] = useState('')
  const [editBillCatId, setEditBillCatId] = useState('')
  const [editBillAmt, setEditBillAmt] = useState('')
  const [editBillDay, setEditBillDay] = useState('10')
  const [editBillRemindDays, setEditBillRemindDays] = useState('3')

  // 重复记账模板（PRD 1.1 第 12 节）
  const [tplName, setTplName] = useState('')
  const [tplCatId, setTplCatId] = useState('')
  const [tplAccId, setTplAccId] = useState('')
  const [tplAmt, setTplAmt] = useState('')
  const [tplDay, setTplDay] = useState('1')

  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!data?.settings) return
    setSalaryDay(String(data.settings.salaryDay))
    setExpectedIncome(centsToYuanString(data.settings.expectedMonthlyIncomeCents))
    setPlannedSavings(centsToYuanString(data.settings.plannedSavingsCents))
    setThemeVal(data.settings.theme === 'dark' ? 'dark' : 'light')
    setBudgetWarnPct(String(data.settings.budgetWarnPct ?? 70))
    setBudgetAlertPct(String(data.settings.budgetAlertPct ?? 90))
    setForecastMode(data.settings.forecastMode === 'trend' ? 'trend' : 'conservative')
    setHeatMidRatio(String(data.settings.heatMidRatio ?? 1.2))
    setHeatHighRatio(String(data.settings.heatHighRatio ?? 2.0))
    setSafetyLineYuan(centsToYuanString(data.settings.safetyLineCents ?? 50000))
    if (!newBillCatId && data.categories.length) {
      const firstExp = data.categories.find((c) => c.type === 'EXPENSE')
      if (firstExp) {
        setNewBillCatId(firstExp.id)
        setTplCatId(firstExp.id)
      }
    }
    if (!tplAccId && data.accounts.length) {
      const firstAcc = data.accounts.find((a) => a.isDefault) ?? data.accounts[0]
      if (firstAcc) setTplAccId(firstAcc.id)
    }
  }, [data, newBillCatId, tplAccId])

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['settings'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
      queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['analytics'] }),
    ])
  }

  async function saveBaseSettings(e: React.FormEvent) {
    e.preventDefault()
    try {
      const warn = Math.max(30, Math.min(95, Number(budgetWarnPct) || 70))
      const alert = Math.max(warn, Math.min(100, Number(budgetAlertPct) || 90))
      const mid = Math.max(0.5, Math.min(3, Number(heatMidRatio) || 1.2))
      const high = Math.max(mid + 0.1, Math.min(5, Number(heatHighRatio) || 2.0))

      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          salaryDay: Math.max(1, Math.min(28, Number(salaryDay) || 5)),
          expectedMonthlyIncomeCents: yuanToCents(expectedIncome),
          plannedSavingsCents: yuanToCents(plannedSavings),
          theme: themeVal,
          budgetWarnPct: warn,
          budgetAlertPct: alert,
          forecastMode,
          heatMidRatio: mid,
          heatHighRatio: high,
          safetyLineCents: yuanToCents(safetyLineYuan || '0'),
        }),
      })
      setTheme(themeVal)
      await refreshAll()
      showToast('财务参数、预警阈值与预测口径已保存')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存失败', 'error')
    }
  }

  async function switchTheme(next: 'light' | 'dark') {
    setThemeVal(next)
    setTheme(next)
    await apiFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ theme: next }),
    }).catch(() => {})
  }

  async function addAccount(e: React.FormEvent) {
    e.preventDefault()
    if (!newAccName.trim()) return
    const isLiab = newAccType === 'CREDIT' || newAccType === 'LOAN'
    // 负债账户初始欠款输入正数时自动存为负余额，方便用户直观录入
    const rawCents = yuanToCents(newAccInit || '0')
    const initialBalanceCents = isLiab && rawCents > 0 ? -rawCents : rawCents
    try {
      await apiFetch('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: newAccName.trim(),
          type: newAccType,
          initialBalanceCents,
          isSavings: newAccType === 'SAVINGS',
          isLiability: isLiab,
        }),
      })
      setNewAccName('')
      setNewAccInit('0')
      await refreshAll()
      showToast(isLiab ? '负债账户已添加（不计入可用资产）' : '资产账户已添加')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '新增失败', 'error')
    }
  }

  async function saveAccountEdit(id: string) {
    if (!editAccName.trim()) return
    setBusy(true)
    const isLiab = editAccType === 'CREDIT' || editAccType === 'LOAN'
    try {
      await apiFetch(`/api/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editAccName.trim(),
          type: editAccType,
          initialBalanceCents: yuanToCents(editAccInit),
          isSavings: editAccType === 'SAVINGS',
          isLiability: isLiab,
        }),
      })
      setEditingAccId(null)
      await refreshAll()
      showToast('账户信息已更新')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '更新账户失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function setDefaultAccount(id: string) {
    setBusy(true)
    try {
      await apiFetch(`/api/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      })
      await refreshAll()
      showToast('已切换默认记账账户')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '设置失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  function openRepayModal(card: AccountDTO) {
    const debt = Math.max(0, -(card.balanceCents ?? 0))
    setRepayCard(card)
    setRepayYuan(debt > 0 ? centsToYuanString(debt) : '')
    setRepayFromId(
      data?.accounts.find((a) => !a.isLiability && !a.isSavings && a.isDefault)?.id ||
        data?.accounts.find((a) => !a.isLiability && !a.isSavings)?.id ||
        '',
    )
    setRepayDate(dayjs().format('YYYY-MM-DD'))
  }

  async function submitCardRepay(e: React.FormEvent) {
    e.preventDefault()
    if (!repayCard || !repayFromId) return
    const cents = yuanToCents(repayYuan)
    if (cents <= 0) {
      showToast('请输入还款金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          type: 'TRANSFER',
          amountCents: cents,
          accountId: repayFromId,
          toAccountId: repayCard.id,
          date: repayDate,
          note: `${repayCard.name} 还款`,
        }),
      })
      await refreshAll()
      setRepayCard(null)
      showToast(`已完成 ${repayCard.name} 还款 ${formatCNY(cents)}（负债减少，不重复计消费）`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '还款失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault()
    if (!newCatName.trim()) return
    try {
      await apiFetch('/api/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: newCatName.trim(),
          type: newCatType,
          group: newCatType === 'INCOME' ? 'INCOME' : 'FLEXIBLE',
          color: newCatColor,
          defaultBudgetCents: newCatType === 'INCOME' ? 0 : yuanToCents(newCatBudget),
        }),
      })
      setNewCatName('')
      setNewCatBudget('0')
      await refreshAll()
      showToast('分类已新增')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '新增失败', 'error')
    }
  }

  async function saveCategoryEdit(cat: CategoryDTO) {
    if (!editCatName.trim()) return
    setBusy(true)
    try {
      await apiFetch(`/api/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editCatName.trim(),
          color: editCatColor,
          defaultBudgetCents: cat.type === 'EXPENSE' ? yuanToCents(editCatBudget) : 0,
        }),
      })
      setEditingCatId(null)
      await refreshAll()
      showToast('分类已更新（默认预算将自动应用于未来新周期）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '更新分类失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeCategory(cat: CategoryDTO) {
    setBusy(true)
    try {
      const res = await apiFetch<{ deleted?: boolean; deactivated?: boolean }>(
        `/api/categories/${cat.id}`,
        { method: 'DELETE' },
      )
      await refreshAll()
      showToast(
        res.deactivated
          ? `分类「${cat.name}」已有历史账单，已安全停用`
          : `分类「${cat.name}」已删除`,
        'info',
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function addRecurringTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (!newBillName.trim() || !newBillCatId) return
    const cents = yuanToCents(newBillAmt)
    if (cents <= 0) {
      showToast('请输入固定账单金额', 'error')
      return
    }
    try {
      await apiFetch('/api/bills/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: newBillName.trim(),
          categoryId: newBillCatId,
          amountCents: cents,
          dueDay: Math.max(1, Math.min(28, Number(newBillDay) || 10)),
          remindDaysBefore: Math.max(0, Math.min(14, Number(newBillRemindDays) || 3)),
          remindEnabled: true,
        }),
      })
      setNewBillName('')
      setNewBillAmt('')
      await refreshAll()
      showToast('固定账单模板已添加（可在预算页点击「同步新模板」立即加入本周期）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '添加失败', 'error')
    }
  }

  async function saveBillTemplateEdit(id: string) {
    const cents = yuanToCents(editBillAmt)
    if (!editBillName.trim() || cents <= 0) {
      showToast('请填写有效名称与金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch(`/api/bills/templates/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editBillName.trim(),
          categoryId: editBillCatId,
          amountCents: cents,
          dueDay: Math.max(1, Math.min(28, Number(editBillDay) || 10)),
          remindDaysBefore: Math.max(0, Math.min(14, Number(editBillRemindDays) || 3)),
        }),
      })
      setEditingBillId(null)
      await refreshAll()
      showToast('固定账单模板已更新（历史账单不受影响）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '更新模板失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function toggleTemplateActive(id: string, isActive: boolean) {
    await apiFetch(`/api/bills/templates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !isActive }),
    })
    await refreshAll()
    showToast(!isActive ? '模板已启用' : '模板已停用（历史账单不受影响）', 'info')
  }

  async function toggleBillRemind(id: string, remindEnabled: boolean) {
    await apiFetch(`/api/bills/templates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ remindEnabled: !remindEnabled }),
    })
    await refreshAll()
    showToast(!remindEnabled ? '已开启到期提醒' : '已关闭该账单提醒', 'info')
  }

  async function addQuickRecurringTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (!tplName.trim() || !tplAccId) return
    const cents = yuanToCents(tplAmt)
    if (cents <= 0) {
      showToast('请输入模板金额', 'error')
      return
    }
    setBusy(true)
    try {
      await apiFetch('/api/recurring-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: tplName.trim(),
          type: 'EXPENSE',
          amountCents: cents,
          categoryId: tplCatId || null,
          accountId: tplAccId,
          dayOfMonth: Math.max(1, Math.min(28, Number(tplDay) || 1)),
          note: tplName.trim(),
        }),
      })
      setTplName('')
      setTplAmt('')
      await refreshAll()
      showToast('重复记账模板已创建（记账弹窗与此处均可一键确认入账）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '创建模板失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function confirmRecurringTemplate(tpl: RecurringTemplateDTO) {
    setBusy(true)
    try {
      await apiFetch(`/api/recurring-templates/${tpl.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ date: dayjs().format('YYYY-MM-DD') }),
      })
      await refreshAll()
      showToast(`已确认入账「${tpl.name}」${formatCNY(tpl.amountCents)}`)
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '入账失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function deleteRecurringTemplate(id: string) {
    setBusy(true)
    try {
      await apiFetch(`/api/recurring-templates/${id}`, { method: 'DELETE' })
      await refreshAll()
      showToast('已删除重复记账模板', 'info')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '删除失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function loadDemoData() {
    setBusy(true)
    try {
      const res = await apiFetch<{ createdCount: number; alreadyLoaded?: boolean }>('/api/demo', {
        method: 'POST',
      })
      await refreshAll()
      showToast(
        res.alreadyLoaded
          ? '演示数据已在库中，可前往首页日历与分析页查看'
          : `已加载 ${res.createdCount} 条双周期演示数据，快去首页大日历与分析页看看！`,
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '加载演示数据失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function clearDemoData() {
    setBusy(true)
    try {
      const res = await apiFetch<{ deletedTransactions: number; deletedSavings: number }>('/api/demo', {
        method: 'DELETE',
      })
      await refreshAll()
      showToast(`已清除 ${res.deletedTransactions} 条演示账单，真实数据完好保留`, 'info')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '清除失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleJsonRestore(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const res = await apiFetch<{
        createdAccounts: number
        createdCategories: number
        importedTransactions: number
        skippedDuplicates: number
      }>('/api/import/json', {
        method: 'POST',
        body: JSON.stringify(parsed),
      })
      await refreshAll()
      showToast(
        `备份恢复完成：导入 ${res.importedTransactions} 笔账单、补建 ${res.createdAccounts} 个账户与 ${res.createdCategories} 个分类${
          res.skippedDuplicates > 0 ? `（跳过 ${res.skippedDuplicates} 笔重复）` : ''
        }`,
      )
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'JSON 备份格式无效或恢复失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' })
    queryClient.clear()
    router.replace('/login')
  }

  const assetAccounts = (data?.accounts ?? []).filter((a) => !a.isLiability)
  const liabilityAccounts = (data?.accounts ?? []).filter((a) => a.isLiability)

  return (
    <AppShell>
      {isLoading || !data ? (
        <div className="h-96 animate-pulse rounded-[18px] bg-[var(--pocket-surface)]" />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-[var(--pocket-text)]">设置与底层规则</h1>
              <p className="text-xs text-[var(--pocket-muted)]">
                当前登录：{data.user.name}（{data.user.email}） · CNY · PostgreSQL 持久化
              </p>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-4 py-2 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </button>
          </div>

          {/* 数据概览 + 演示数据一键体验 */}
          <section
            aria-label="数据概览与演示体验"
            className="pocket-card-lg flex flex-wrap items-center justify-between gap-4 p-5 shadow-xs"
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[var(--pocket-subtle)] text-[var(--pocket-text)]">
                <Database className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[var(--pocket-text)]">账本数据概览</h2>
                <p className="mt-0.5 text-xs text-[var(--pocket-muted)] tabular-nums">
                  累计 <strong className="text-[var(--pocket-text)]">{data.stats?.transactionCount ?? 0}</strong> 笔流水 ·{' '}
                  <strong className="text-[var(--pocket-text)]">{data.stats?.cycleCount ?? 1}</strong> 个工资周期 ·{' '}
                  <strong className="text-[var(--pocket-text)]">{data.stats?.savingsRecordCount ?? 0}</strong> 笔储蓄记录
                  {(data.stats?.demoCount ?? 0) > 0 && (
                    <span className="ml-2 rounded-[6px] bg-[#D8A64C]/18 px-2 py-0.5 text-[10px] font-semibold text-[#9E701C] dark:text-[#E5B763]">
                      含 {data.stats?.demoCount} 条演示数据
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadDemoData()}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#122E23] disabled:opacity-50 dark:bg-[#2F9B72]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                一键加载演示数据
              </button>
              {(data.stats?.demoCount ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void clearDemoData()}
                  className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#D96B70]/40 bg-[#D96B70]/10 px-4 py-2 text-xs font-semibold text-[#C15257] transition hover:bg-[#D96B70]/18 disabled:opacity-50 dark:text-[#E38186]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清除演示数据
                </button>
              )}
            </div>
          </section>

          {/* 1. 账户与资产负债中心（PRD 1.1 第 09 节） */}
          <section aria-label="资产与负债账户" className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--pocket-text)]">资产、负债与账户管理</h2>
                <p className="text-xs text-[var(--pocket-muted)]">
                  资产账户与信用卡/借款负债严格隔离；信用卡还款属于负债偿还，不重复计消费。
                </p>
              </div>
            </div>

            {/* 净资产 3 指标条 */}
            {data.netWorth && (
              <div className="mb-4 grid grid-cols-3 gap-3 rounded-[14px] bg-[var(--pocket-subtle)] p-4 tabular-nums">
                <div>
                  <p className="text-xs text-[var(--pocket-muted)]">资产总额</p>
                  <p className="mt-1 text-base font-bold text-[#2F9B72]">
                    {formatCNY(data.netWorth.totalAssetCents)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[var(--pocket-muted)]">负债总额</p>
                  <p className="mt-1 text-base font-bold text-[#D96B70]">
                    {formatCNY(data.netWorth.totalLiabilityCents)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[var(--pocket-muted)]">净资产</p>
                  <p className="mt-1 text-base font-bold text-[var(--pocket-text)]">
                    {formatCNY(data.netWorth.netWorthCents)}
                  </p>
                </div>
              </div>
            )}

            {/* 资产账户列表 */}
            <p className="mb-2 text-xs font-semibold text-[var(--pocket-muted)]">资产账户（日常资金 & 储蓄专户）</p>
            <div className="mb-4 grid gap-2.5 sm:grid-cols-2">
              {assetAccounts.map((acc) => {
                const isEditing = editingAccId === acc.id
                return (
                  <div
                    key={acc.id}
                    className="rounded-[12px] border border-[var(--pocket-border)] px-4 py-3"
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={editAccName}
                            onChange={(e) => setEditAccName(e.target.value)}
                            className="min-w-0 flex-1 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-1.5 text-xs font-semibold"
                          />
                          <select
                            value={editAccType}
                            onChange={(e) =>
                              setEditAccType(
                                e.target.value as 'BANK' | 'EWALLET' | 'CASH' | 'CREDIT' | 'LOAN' | 'SAVINGS',
                              )
                            }
                            className="rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1.5 text-xs"
                          >
                            <option value="BANK">银行卡</option>
                            <option value="EWALLET">电子钱包</option>
                            <option value="CASH">现金</option>
                            <option value="SAVINGS">储蓄专户</option>
                            <option value="CREDIT">信用卡（负债）</option>
                            <option value="LOAN">借款账户（负债）</option>
                          </select>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <input
                            type="number"
                            step="0.01"
                            value={editAccInit}
                            onChange={(e) => setEditAccInit(e.target.value)}
                            placeholder="初始余额"
                            className="w-28 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-1 text-xs tabular-nums"
                          />
                          <div className="flex gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void saveAccountEdit(acc.id)}
                              className="rounded-[8px] bg-[#183B2D] px-2.5 py-1 text-xs font-semibold text-white dark:bg-[#2F9B72]"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAccId(null)}
                              className="rounded-[8px] border border-[var(--pocket-border)] px-2 py-1 text-xs text-[var(--pocket-muted)]"
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[var(--pocket-text)]">
                            {acc.name}
                            {acc.isDefault && (
                              <span className="ml-2 rounded-[6px] bg-[var(--pocket-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--pocket-muted)]">
                                默认
                              </span>
                            )}
                            {acc.isSavings && (
                              <span className="ml-1 rounded-[6px] bg-[#5D96D2]/12 px-1.5 py-0.5 text-[10px] text-[#5D96D2]">
                                储蓄专户
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-[var(--pocket-muted)] tabular-nums">
                            {ACCOUNT_TYPE_LABELS[acc.type] || acc.type} · 当前余额{' '}
                            <strong className="text-[var(--pocket-text)]">
                              {formatCNY(acc.balanceCents ?? acc.initialBalanceCents)}
                            </strong>
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          {!acc.isDefault && !acc.isSavings && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void setDefaultAccount(acc.id)}
                              className="rounded-[8px] border border-[var(--pocket-border)] px-2 py-1 text-[11px] text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)]"
                            >
                              设为默认
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAccId(acc.id)
                              setEditAccName(acc.name)
                              setEditAccType(acc.type)
                              setEditAccInit(centsToYuanString(acc.initialBalanceCents))
                            }}
                            aria-label={`编辑账户 ${acc.name}`}
                            className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* 负债账户列表（信用卡 / 借款） */}
            {liabilityAccounts.length > 0 && (
              <>
                <p className="mb-2 text-xs font-semibold text-[#D96B70]">负债账户（信用卡 / 借款，按待还口径显示）</p>
                <div className="mb-4 grid gap-2.5 sm:grid-cols-2">
                  {liabilityAccounts.map((card) => {
                    const debtCents = Math.max(0, -(card.balanceCents ?? 0))
                    return (
                      <div
                        key={card.id}
                        className="flex items-center justify-between gap-2 rounded-[12px] border border-[#D96B70]/30 bg-[#D96B70]/6 px-4 py-3"
                      >
                        <div>
                          <p className="flex items-center gap-1.5 text-sm font-semibold text-[var(--pocket-text)]">
                            <CreditCard className="h-3.5 w-3.5 text-[#D96B70]" />
                            {card.name}
                          </p>
                          <p className="text-xs text-[var(--pocket-muted)] tabular-nums">
                            当前待还负债 <strong className="text-[#D96B70]">{formatCNY(debtCents)}</strong>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openRepayModal(card)}
                          className="rounded-[8px] bg-[#183B2D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#122E23] dark:bg-[#2F9B72]"
                        >
                          还款
                        </button>
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            <form onSubmit={addAccount} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                placeholder="新账户名（如：招行卡、支付宝、招行信用卡）"
                className="min-w-[160px] flex-1 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              />
              <select
                value={newAccType}
                onChange={(e) =>
                  setNewAccType(
                    e.target.value as 'BANK' | 'EWALLET' | 'CASH' | 'CREDIT' | 'LOAN' | 'SAVINGS',
                  )
                }
                aria-label="新账户类型"
                className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              >
                <option value="BANK">银行卡（资产）</option>
                <option value="EWALLET">电子钱包（资产）</option>
                <option value="CASH">现金（资产）</option>
                <option value="SAVINGS">储蓄专户（资产）</option>
                <option value="CREDIT">信用卡（负债）</option>
                <option value="LOAN">借款账户（负债）</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={newAccInit}
                onChange={(e) => setNewAccInit(e.target.value)}
                placeholder={newAccType === 'CREDIT' || newAccType === 'LOAN' ? '初始欠款' : '初始余额'}
                className="w-28 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs tabular-nums"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
              >
                <Plus className="h-3.5 w-3.5" />
                添加账户
              </button>
            </form>
          </section>

          {/* 2. 工资周期、预警阈值、热力阈值与预测口径 */}
          <section className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--pocket-text)]">工资周期、预警与预测规则</h2>
              <div className="inline-flex rounded-[10px] border border-[var(--pocket-border)] p-0.5">
                <button
                  type="button"
                  onClick={() => void switchTheme('light')}
                  className={`inline-flex items-center gap-1 rounded-[8px] px-3 py-1 text-xs font-medium ${
                    themeVal === 'light' ? 'bg-[#183B2D] text-white' : 'text-[var(--pocket-muted)]'
                  }`}
                >
                  <Sun className="h-3.5 w-3.5" />
                  浅色
                </button>
                <button
                  type="button"
                  onClick={() => void switchTheme('dark')}
                  className={`inline-flex items-center gap-1 rounded-[8px] px-3 py-1 text-xs font-medium ${
                    themeVal === 'dark' ? 'bg-[#2F9B72] text-white' : 'text-[var(--pocket-muted)]'
                  }`}
                >
                  <Moon className="h-3.5 w-3.5" />
                  深色
                </button>
              </div>
            </div>

            <form onSubmit={saveBaseSettings} className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">工资到账日（每月 1-28 日）</label>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={salaryDay}
                  onChange={(e) => setSalaryDay(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">每周期预计收入 (CNY)</label>
                <input
                  type="number"
                  step="0.01"
                  value={expectedIncome}
                  onChange={(e) => setExpectedIncome(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">每周期储蓄计划 (CNY)</label>
                <input
                  type="number"
                  step="0.01"
                  value={plannedSavings}
                  onChange={(e) => setPlannedSavings(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>

              {/* 预算预警 & 预测方式 & 热力阈值 */}
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">预算温和 / 重点提醒 (%)</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={30}
                    max={95}
                    value={budgetWarnPct}
                    onChange={(e) => setBudgetWarnPct(e.target.value)}
                    aria-label="预算温和提醒百分比"
                    className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                  />
                  <input
                    type="number"
                    min={50}
                    max={100}
                    value={budgetAlertPct}
                    onChange={(e) => setBudgetAlertPct(e.target.value)}
                    aria-label="预算重点提醒百分比"
                    className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">周期结余默认预测口径</label>
                <select
                  value={forecastMode}
                  onChange={(e) => setForecastMode(e.target.value as 'conservative' | 'trend')}
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                >
                  <option value="conservative">保守预测（假设剩余预算全用完）</option>
                  <option value="trend">当前趋势预测（按实际日均速度）</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">日历热力中高 / 高消费倍率</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.1"
                    min={0.5}
                    max={3}
                    value={heatMidRatio}
                    onChange={(e) => setHeatMidRatio(e.target.value)}
                    aria-label="热力中高倍率"
                    className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                  />
                  <input
                    type="number"
                    step="0.1"
                    min={1}
                    max={5}
                    value={heatHighRatio}
                    onChange={(e) => setHeatHighRatio(e.target.value)}
                    aria-label="热力高消费倍率"
                    className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">资金安全线 (CNY)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={safetyLineYuan}
                  onChange={(e) => setSafetyLineYuan(e.target.value)}
                  aria-label="资金安全线金额"
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm tabular-nums"
                />
              </div>

              <div className="sm:col-span-2 flex flex-wrap items-end justify-between gap-2">
                <p className="text-xs text-[var(--pocket-muted)]">
                  低于安全线时首页资金决策中心将自动提醒；基础参数修改仅作用于未来新周期
                </p>
                <button
                  type="submit"
                  className="rounded-[10px] bg-[#183B2D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#122E23] dark:bg-[#2F9B72]"
                >
                  保存规则设置
                </button>
              </div>
            </form>
          </section>

          {/* 3. 重复记账模板（PRD 1.1 第 12 节：仅生成待确认项，不自动产生虚假支出） */}
          <section aria-label="重复记账模板" className="pocket-card-lg p-5 shadow-xs">
            <div className="mb-1 flex items-center gap-2">
              <Repeat className="h-4 w-4 text-[#183B2D] dark:text-[#45B88B]" />
              <h2 className="text-base font-semibold text-[var(--pocket-text)]">重复记账模板</h2>
            </div>
            <p className="mb-3 text-xs text-[var(--pocket-muted)]">
              为高频周期消费（如地铁充卡、GPT 订阅、周常咖啡）建立模板，仅在你手动点击「确认入账」后才会生成真实支出。
            </p>

            {(data.recurringTemplates?.length ?? 0) > 0 && (
              <div className="mb-4 divide-y divide-[var(--pocket-border)]">
                {data.recurringTemplates!.map((tpl) => (
                  <div key={tpl.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div>
                      <span className="font-semibold text-[var(--pocket-text)]">{tpl.name}</span>
                      <span className="ml-2 text-xs text-[var(--pocket-muted)] tabular-nums">
                        {tpl.categoryName || tpl.type} · {tpl.accountName} · 每月 {tpl.dayOfMonth} 日 ·{' '}
                        {formatCNY(tpl.amountCents)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void confirmRecurringTemplate(tpl)}
                        className="rounded-[8px] bg-[#2F9B72]/14 px-2.5 py-1 text-xs font-semibold text-[#2F9B72] hover:bg-[#2F9B72]/22"
                      >
                        确认入账
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void deleteRecurringTemplate(tpl.id)}
                        aria-label={`删除重复模板 ${tpl.name}`}
                        className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] hover:bg-[#D96B70]/12 hover:text-[#D96B70]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={addQuickRecurringTemplate} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="模板名（如：ChatGPT Plus / 地铁充值）"
                className="min-w-[160px] flex-1 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              />
              <select
                value={tplCatId}
                onChange={(e) => setTplCatId(e.target.value)}
                className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              >
                {data.categories
                  .filter((c) => c.type === 'EXPENSE' && c.isActive)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
              <select
                value={tplAccId}
                onChange={(e) => setTplAccId(e.target.value)}
                className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              >
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                value={tplAmt}
                onChange={(e) => setTplAmt(e.target.value)}
                placeholder="金额"
                className="w-24 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs tabular-nums"
              />
              <input
                type="number"
                min={1}
                max={28}
                value={tplDay}
                onChange={(e) => setTplDay(e.target.value)}
                placeholder="每月日"
                className="w-16 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs tabular-nums"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增模板
              </button>
            </form>
          </section>

          {/* 4. 固定账单模板（含提醒提前天数与提醒开关） */}
          <section className="pocket-card-lg p-5 shadow-xs">
            <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">固定账单模板</h2>
            <p className="mb-3 text-xs text-[var(--pocket-muted)]">
              每个新工资周期自动生成待支付实例，默认提前 3 天提醒，绝不自动真实扣款，修改模板不影响历史账单。
            </p>

            <div className="mb-4 divide-y divide-[var(--pocket-border)]">
              {data.recurringBills.map((b) => {
                const isEditing = editingBillId === b.id
                return (
                  <div key={b.id} className="py-2.5 text-sm">
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editBillName}
                          onChange={(e) => setEditBillName(e.target.value)}
                          className="min-w-[120px] flex-1 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-1.5 text-xs font-semibold"
                        />
                        <select
                          value={editBillCatId}
                          onChange={(e) => setEditBillCatId(e.target.value)}
                          className="rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1.5 text-xs"
                        >
                          {data.categories
                            .filter((c) => c.type === 'EXPENSE' && c.isActive)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          value={editBillAmt}
                          onChange={(e) => setEditBillAmt(e.target.value)}
                          className="w-24 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1.5 text-xs tabular-nums"
                        />
                        <input
                          type="number"
                          min={1}
                          max={28}
                          value={editBillDay}
                          onChange={(e) => setEditBillDay(e.target.value)}
                          className="w-16 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1.5 text-xs tabular-nums"
                        />
                        <input
                          type="number"
                          min={0}
                          max={14}
                          value={editBillRemindDays}
                          onChange={(e) => setEditBillRemindDays(e.target.value)}
                          title="提前提醒天数"
                          className="w-16 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1.5 text-xs tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void saveBillTemplateEdit(b.id)}
                          className="rounded-[8px] bg-[#183B2D] p-1.5 text-white dark:bg-[#2F9B72]"
                          aria-label="保存模板"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingBillId(null)}
                          className="rounded-[8px] border border-[var(--pocket-border)] p-1.5 text-[var(--pocket-muted)]"
                          aria-label="取消"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-[var(--pocket-text)]">{b.name}</span>
                          <span className="ml-2 text-xs text-[var(--pocket-muted)] tabular-nums">
                            {b.categoryName} · 每月 {b.dueDay} 日 · {formatCNY(b.amountCents)} · 提前 {b.remindDaysBefore ?? 3} 天提醒
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleBillRemind(b.id, b.remindEnabled ?? true)}
                            title={b.remindEnabled ? '点击关闭提醒' : '点击开启提醒'}
                            className={`inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-[11px] font-medium ${
                              b.remindEnabled !== false
                                ? 'bg-[#D8A64C]/15 text-[#9E701C] dark:text-[#E5B763]'
                                : 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]'
                            }`}
                          >
                            <Bell className="h-3 w-3" />
                            {b.remindEnabled !== false ? '提醒开' : '提醒关'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBillId(b.id)
                              setEditBillName(b.name)
                              setEditBillCatId(b.categoryId)
                              setEditBillAmt(centsToYuanString(b.amountCents))
                              setEditBillDay(String(b.dueDay))
                              setEditBillRemindDays(String(b.remindDaysBefore ?? 3))
                            }}
                            aria-label={`编辑模板 ${b.name}`}
                            className="rounded-[8px] p-1.5 text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleTemplateActive(b.id, b.isActive)}
                            className={`rounded-[8px] px-2.5 py-1 text-xs font-medium ${
                              b.isActive
                                ? 'bg-[#2F9B72]/12 text-[#2F9B72]'
                                : 'bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]'
                            }`}
                          >
                            {b.isActive ? '启用中' : '已停用'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <form onSubmit={addRecurringTemplate} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newBillName}
                onChange={(e) => setNewBillName(e.target.value)}
                placeholder="固定账单名称（如：宽带费）"
                className="min-w-[140px] flex-1 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              />
              <select
                value={newBillCatId}
                onChange={(e) => setNewBillCatId(e.target.value)}
                className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              >
                {data.categories
                  .filter((c) => c.type === 'EXPENSE' && c.isActive)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
              <input
                type="number"
                step="0.01"
                value={newBillAmt}
                onChange={(e) => setNewBillAmt(e.target.value)}
                placeholder="金额"
                className="w-24 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs tabular-nums"
              />
              <input
                type="number"
                min={1}
                max={28}
                value={newBillDay}
                onChange={(e) => setNewBillDay(e.target.value)}
                placeholder="到期日"
                className="w-16 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs tabular-nums"
              />
              <input
                type="number"
                min={0}
                max={14}
                value={newBillRemindDays}
                onChange={(e) => setNewBillRemindDays(e.target.value)}
                placeholder="提前天"
                title="提前提醒天数"
                className="w-16 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2.5 py-2 text-xs tabular-nums"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增固定账单
              </button>
            </form>
          </section>

          {/* 5. 收支分类管理 */}
          <section className="pocket-card-lg p-5 shadow-xs">
            <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">收支分类管理</h2>
            <p className="mb-3 text-xs text-[var(--pocket-muted)]">编辑分类名称、色标与默认周期预算。</p>

            <div className="mb-4 grid gap-2 sm:grid-cols-2">
              {data.categories
                .filter((c) => c.isActive)
                .map((cat) => {
                  const isEditing = editingCatId === cat.id
                  return (
                    <div
                      key={cat.id}
                      className="rounded-[12px] border border-[var(--pocket-border)] px-3.5 py-2.5"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editCatName}
                              onChange={(e) => setEditCatName(e.target.value)}
                              className="min-w-0 flex-1 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1 text-xs font-semibold"
                            />
                            {cat.type === 'EXPENSE' && (
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editCatBudget}
                                onChange={(e) => setEditCatBudget(e.target.value)}
                                placeholder="默认预算"
                                className="w-24 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1 text-xs tabular-nums"
                              />
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1">
                              {COLOR_SWATCHES.map((sw) => (
                                <button
                                  key={sw}
                                  type="button"
                                  onClick={() => setEditCatColor(sw)}
                                  className={`h-4 w-4 rounded-full transition ${
                                    editCatColor === sw ? 'ring-2 ring-[#183B2D] ring-offset-1 dark:ring-white' : ''
                                  }`}
                                  style={{ backgroundColor: sw }}
                                  aria-label={`颜色 ${sw}`}
                                />
                              ))}
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void saveCategoryEdit(cat)}
                                className="rounded-[8px] bg-[#183B2D] px-2 py-1 text-[11px] font-semibold text-white dark:bg-[#2F9B72]"
                              >
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="rounded-[8px] border border-[var(--pocket-border)] px-2 py-1 text-[11px] text-[var(--pocket-muted)]"
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: cat.color }}
                            />
                            <span className="font-semibold text-[var(--pocket-text)]">{cat.name}</span>
                            <span className="text-[10px] text-[var(--pocket-muted)]">
                              {cat.type === 'INCOME' ? '收入' : '支出'}
                            </span>
                            {cat.type === 'EXPENSE' && cat.defaultBudgetCents > 0 && (
                              <span className="text-[var(--pocket-muted)] tabular-nums">
                                · 默认 {formatCNY(cat.defaultBudgetCents, { compact: true })}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatId(cat.id)
                                setEditCatName(cat.name)
                                setEditCatColor(cat.color)
                                setEditCatBudget(centsToYuanString(cat.defaultBudgetCents))
                              }}
                              aria-label={`编辑分类 ${cat.name}`}
                              className="rounded-[8px] p-1 text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void removeCategory(cat)}
                              aria-label={`删除分类 ${cat.name}`}
                              className="rounded-[8px] p-1 text-[var(--pocket-muted)] hover:bg-[#D96B70]/12 hover:text-[#D96B70]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
            </div>

            <form onSubmit={addCategory} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="新分类名"
                className="min-w-[140px] flex-1 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              />
              <select
                value={newCatType}
                onChange={(e) => setNewCatType(e.target.value as 'EXPENSE' | 'INCOME')}
                className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs"
              >
                <option value="EXPENSE">支出分类</option>
                <option value="INCOME">收入分类</option>
              </select>
              {newCatType === 'EXPENSE' && (
                <input
                  type="number"
                  step="0.01"
                  value={newCatBudget}
                  onChange={(e) => setNewCatBudget(e.target.value)}
                  placeholder="默认周期预算"
                  className="w-28 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-xs tabular-nums"
                />
              )}
              <div className="flex items-center gap-1 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1.5">
                {COLOR_SWATCHES.slice(0, 6).map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    onClick={() => setNewCatColor(sw)}
                    className={`h-4 w-4 rounded-full ${
                      newCatColor === sw ? 'ring-2 ring-[#183B2D] ring-offset-1 dark:ring-white' : ''
                    }`}
                    style={{ backgroundColor: sw }}
                    aria-label={`选择颜色 ${sw}`}
                  />
                ))}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white dark:bg-[#2F9B72]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增分类
              </button>
            </form>
          </section>

          {/* 6. 数据导出与云端备份 */}
          <section className="pocket-card-lg p-5 shadow-xs">
            <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">数据导出与备份</h2>
            <p className="mb-4 text-xs text-[var(--pocket-muted)]">
              支持随时导出账单 CSV、预算报表 CSV 或完整 Pocket 1.1 JSON 备份（含预算调配日志与资金预留）。
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href="/api/export?format=transactions-csv"
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#183B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122E23] dark:bg-[#2F9B72]"
              >
                <Download className="h-3.5 w-3.5" />
                导出账单 CSV
              </a>
              <a
                href="/api/export?format=budgets-csv"
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-4 py-2 text-xs font-semibold text-[var(--pocket-text)] hover:bg-[var(--pocket-subtle)]"
              >
                <Download className="h-3.5 w-3.5" />
                导出预算 CSV
              </a>
              <a
                href="/api/export?format=json"
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-4 py-2 text-xs font-semibold text-[var(--pocket-text)] hover:bg-[var(--pocket-subtle)]"
              >
                <Download className="h-3.5 w-3.5" />
                导出完整 JSON 备份
              </a>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-[#183B2D]/30 bg-[#183B2D]/8 px-4 py-2 text-xs font-semibold text-[#183B2D] transition hover:bg-[#183B2D]/14 dark:border-[#2F9B72]/40 dark:bg-[#2F9B72]/15 dark:text-[#7FE2B8]">
                <Upload className="h-3.5 w-3.5" />
                从 JSON 备份恢复导入
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  onChange={(e) => void handleJsonRestore(e)}
                  className="hidden"
                />
              </label>
            </div>
          </section>

          {/* 信用卡/负债还款弹窗 */}
          {repayCard && (
            <div
              className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
              onClick={() => setRepayCard(null)}
            >
              <div
                role="dialog"
                aria-label="信用卡还款"
                onClick={(e) => e.stopPropagation()}
                className="animate-slide-up w-full max-w-sm rounded-[18px] bg-[var(--pocket-surface)] p-6 shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-[var(--pocket-text)]">
                  还款 · {repayCard.name}
                </h3>
                <p className="mt-1 text-xs text-[var(--pocket-muted)]">
                  信用卡还款属于负债偿还（资金从资产账户转入信用卡），减少待还负债，绝不重复计入消费。
                </p>
                <form onSubmit={submitCardRepay} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">还款金额 (CNY)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={repayYuan}
                      onChange={(e) => setRepayYuan(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">付款资产账户</label>
                    <select
                      value={repayFromId}
                      onChange={(e) => setRepayFromId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    >
                      {assetAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}（余额 {formatCNY(a.balanceCents ?? 0, { compact: true })}）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">还款日期</label>
                    <input
                      type="date"
                      value={repayDate}
                      onChange={(e) => setRepayDate(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setRepayCard(null)}
                      className="flex-1 rounded-[10px] border border-[var(--pocket-border)] py-2.5 text-sm font-medium text-[var(--pocket-muted)]"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 rounded-[10px] bg-[#183B2D] py-2.5 text-sm font-semibold text-white dark:bg-[#2F9B72]"
                    >
                      {busy ? '处理中…' : '确认还款'}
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
