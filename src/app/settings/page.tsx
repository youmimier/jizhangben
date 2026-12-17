'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Database,
  Download,
  LogOut,
  Moon,
  Pencil,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, formatCNY, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO, PocketSettings, PocketUser } from '@/types/pocket'

const COLOR_SWATCHES = [
  '#475569',
  '#6366f1',
  '#ec4899',
  '#f59e0b',
  '#0ea5e9',
  '#10b981',
  '#f97316',
  '#8b5cf6',
  '#e11d48',
  '#14b8a6',
]

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  BANK: '银行卡',
  EWALLET: '电子钱包',
  CASH: '现金',
  CREDIT: '信用卡',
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
    isActive: boolean
  }>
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

  // 基础参数表单
  const [salaryDay, setSalaryDay] = useState('5')
  const [expectedIncome, setExpectedIncome] = useState('5000.00')
  const [plannedSavings, setPlannedSavings] = useState('880.00')
  const [themeVal, setThemeVal] = useState<'light' | 'dark'>('light')

  // 新增分类
  const [newCatName, setNewCatName] = useState('')
  const [newCatType, setNewCatType] = useState<'EXPENSE' | 'INCOME'>('EXPENSE')
  const [newCatBudget, setNewCatBudget] = useState('0')
  const [newCatColor, setNewCatColor] = useState(COLOR_SWATCHES[4])

  // 编辑分类
  const [editingCatId, setEditingCatId] = useState<string | null>(null)
  const [editCatName, setEditCatName] = useState('')
  const [editCatBudget, setEditCatBudget] = useState('')
  const [editCatColor, setEditCatColor] = useState('#52525b')

  // 新增账户
  const [newAccName, setNewAccName] = useState('')
  const [newAccType, setNewAccType] = useState<'BANK' | 'EWALLET' | 'CASH' | 'SAVINGS'>('BANK')
  const [newAccInit, setNewAccInit] = useState('0')

  // 编辑账户
  const [editingAccId, setEditingAccId] = useState<string | null>(null)
  const [editAccName, setEditAccName] = useState('')
  const [editAccType, setEditAccType] = useState<'BANK' | 'EWALLET' | 'CASH' | 'CREDIT' | 'SAVINGS'>('BANK')
  const [editAccInit, setEditAccInit] = useState('0')

  // 新增固定账单模板
  const [newBillName, setNewBillName] = useState('')
  const [newBillCatId, setNewBillCatId] = useState('')
  const [newBillAmt, setNewBillAmt] = useState('')
  const [newBillDay, setNewBillDay] = useState('10')

  // 编辑固定账单模板
  const [editingBillId, setEditingBillId] = useState<string | null>(null)
  const [editBillName, setEditBillName] = useState('')
  const [editBillCatId, setEditBillCatId] = useState('')
  const [editBillAmt, setEditBillAmt] = useState('')
  const [editBillDay, setEditBillDay] = useState('10')

  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!data?.settings) return
    setSalaryDay(String(data.settings.salaryDay))
    setExpectedIncome(centsToYuanString(data.settings.expectedMonthlyIncomeCents))
    setPlannedSavings(centsToYuanString(data.settings.plannedSavingsCents))
    setThemeVal(data.settings.theme === 'dark' ? 'dark' : 'light')
    if (!newBillCatId && data.categories.length) {
      const firstExp = data.categories.find((c) => c.type === 'EXPENSE')
      if (firstExp) setNewBillCatId(firstExp.id)
    }
  }, [data, newBillCatId])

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
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          salaryDay: Math.max(1, Math.min(28, Number(salaryDay) || 5)),
          expectedMonthlyIncomeCents: yuanToCents(expectedIncome),
          plannedSavingsCents: yuanToCents(plannedSavings),
          theme: themeVal,
        }),
      })
      setTheme(themeVal)
      await refreshAll()
      showToast('基础财务参数已保存（新周期将自动套用，历史周期不受影响）')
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
    try {
      await apiFetch('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: newAccName.trim(),
          type: newAccType,
          initialBalanceCents: yuanToCents(newAccInit),
          isSavings: newAccType === 'SAVINGS',
        }),
      })
      setNewAccName('')
      setNewAccInit('0')
      await refreshAll()
      showToast('账户已新增')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '新增失败', 'error')
    }
  }

  async function saveAccountEdit(id: string) {
    if (!editAccName.trim()) return
    setBusy(true)
    try {
      await apiFetch(`/api/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editAccName.trim(),
          type: editAccType,
          initialBalanceCents: yuanToCents(editAccInit),
          isSavings: editAccType === 'SAVINGS',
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

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' })
    queryClient.clear()
    router.replace('/login')
  }

  return (
    <AppShell>
      {isLoading || !data ? (
        <div className="h-96 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">设置</h1>
              <p className="text-xs text-zinc-500">
                当前登录：{data.user.name}（{data.user.email}） · 货币 CNY · PostgreSQL 持久化存储
              </p>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </button>
          </div>

          {/* 数据概览 + 演示数据一键体验 */}
          <section
            aria-label="数据概览与演示体验"
            className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                <Database className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">账本数据概览</h2>
                <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
                  累计 <strong className="text-zinc-900 dark:text-zinc-100">{data.stats?.transactionCount ?? 0}</strong> 笔流水 ·{' '}
                  <strong className="text-zinc-900 dark:text-zinc-100">{data.stats?.cycleCount ?? 1}</strong> 个工资周期 ·{' '}
                  <strong className="text-zinc-900 dark:text-zinc-100">{data.stats?.savingsRecordCount ?? 0}</strong> 笔储蓄记录
                  {(data.stats?.demoCount ?? 0) > 0 && (
                    <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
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
                className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950"
              >
                <Sparkles className="h-3.5 w-3.5" />
                一键加载演示数据
              </button>
              {(data.stats?.demoCount ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void clearDemoData()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清除演示数据
                </button>
              )}
            </div>
          </section>

          {/* 1. 工资周期、收入计划与主题 */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-950 dark:text-white">工资周期与核心参数</h2>
              <div className="inline-flex rounded-full border border-zinc-200 p-0.5 dark:border-zinc-700">
                <button
                  type="button"
                  onClick={() => void switchTheme('light')}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                    themeVal === 'light' ? 'bg-zinc-950 text-white' : 'text-zinc-500'
                  }`}
                >
                  <Sun className="h-3.5 w-3.5" />
                  浅色
                </button>
                <button
                  type="button"
                  onClick={() => void switchTheme('dark')}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                    themeVal === 'dark' ? 'bg-white text-zinc-950' : 'text-zinc-500'
                  }`}
                >
                  <Moon className="h-3.5 w-3.5" />
                  深色
                </button>
              </div>
            </div>

            <form onSubmit={saveBaseSettings} className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">工资到账日（每月 1-28 日）</label>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={salaryDay}
                  onChange={(e) => setSalaryDay(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">每周期预计收入 (CNY)</label>
                <input
                  type="number"
                  step="0.01"
                  value={expectedIncome}
                  onChange={(e) => setExpectedIncome(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">每周期储蓄计划 (CNY)</label>
                <input
                  type="number"
                  step="0.01"
                  value={plannedSavings}
                  onChange={(e) => setPlannedSavings(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-zinc-400">修改基础参数仅作用于未来新建工资周期，历史周期独立保存</p>
                <button
                  type="submit"
                  className="rounded-full bg-zinc-950 px-5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950"
                >
                  保存基础设置
                </button>
              </div>
            </form>
          </section>

          {/* 2. 账户管理（支持行内编辑 & 设默认） */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-3 text-base font-semibold text-zinc-950 dark:text-white">账户管理</h2>
            <div className="mb-4 grid gap-2.5 sm:grid-cols-2">
              {data.accounts.map((acc) => {
                const isEditing = editingAccId === acc.id
                return (
                  <div
                    key={acc.id}
                    className="rounded-2xl border border-zinc-200/80 px-4 py-3 dark:border-zinc-800"
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={editAccName}
                            onChange={(e) => setEditAccName(e.target.value)}
                            className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
                          />
                          <select
                            value={editAccType}
                            onChange={(e) =>
                              setEditAccType(
                                e.target.value as 'BANK' | 'EWALLET' | 'CASH' | 'CREDIT' | 'SAVINGS',
                              )
                            }
                            className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                          >
                            <option value="BANK">银行卡</option>
                            <option value="EWALLET">电子钱包</option>
                            <option value="CASH">现金</option>
                            <option value="CREDIT">信用卡</option>
                            <option value="SAVINGS">储蓄专户</option>
                          </select>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <input
                            type="number"
                            step="0.01"
                            value={editAccInit}
                            onChange={(e) => setEditAccInit(e.target.value)}
                            placeholder="初始余额"
                            className="w-28 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                          />
                          <div className="flex gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void saveAccountEdit(acc.id)}
                              className="rounded-lg bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAccId(null)}
                              className="rounded-lg border border-zinc-200 px-2 py-1 text-xs text-zinc-500 dark:border-zinc-700"
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {acc.name}
                            {acc.isDefault && (
                              <span className="ml-2 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                                默认
                              </span>
                            )}
                            {acc.isSavings && (
                              <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                储蓄专户
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-zinc-400">
                            {ACCOUNT_TYPE_LABELS[acc.type] || acc.type} · 初始余额 {formatCNY(acc.initialBalanceCents)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          {!acc.isDefault && !acc.isSavings && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void setDefaultAccount(acc.id)}
                              className="rounded-full border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300"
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
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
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

            <form onSubmit={addAccount} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                placeholder="新账户名（如：招行卡、支付宝）"
                className="min-w-[160px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <select
                value={newAccType}
                onChange={(e) => setNewAccType(e.target.value as 'BANK' | 'EWALLET' | 'CASH' | 'SAVINGS')}
                className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              >
                <option value="BANK">银行卡</option>
                <option value="EWALLET">电子钱包</option>
                <option value="CASH">现金</option>
                <option value="SAVINGS">储蓄专户</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={newAccInit}
                onChange={(e) => setNewAccInit(e.target.value)}
                placeholder="初始余额"
                className="w-28 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" />
                添加账户
              </button>
            </form>
          </section>

          {/* 3. 固定账单模板（支持行内编辑） */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">固定账单模板</h2>
            <p className="mb-3 text-xs text-zinc-500">每个新工资周期自动生成待支付实例；修改未来模板不会影响历史账单。</p>

            <div className="mb-4 divide-y divide-zinc-100 dark:divide-zinc-800">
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
                          className="min-w-[120px] flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
                        />
                        <select
                          value={editBillCatId}
                          onChange={(e) => setEditBillCatId(e.target.value)}
                          className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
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
                          className="w-24 rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                        />
                        <input
                          type="number"
                          min={1}
                          max={28}
                          value={editBillDay}
                          onChange={(e) => setEditBillDay(e.target.value)}
                          className="w-16 rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void saveBillTemplateEdit(b.id)}
                          className="rounded-lg bg-zinc-950 p-1.5 text-white dark:bg-white dark:text-zinc-950"
                          aria-label="保存模板"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingBillId(null)}
                          className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 dark:border-zinc-700"
                          aria-label="取消"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{b.name}</span>
                          <span className="ml-2 text-xs text-zinc-500 tabular-nums">
                            {b.categoryName} · 每月 {b.dueDay} 日 · {formatCNY(b.amountCents)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBillId(b.id)
                              setEditBillName(b.name)
                              setEditBillCatId(b.categoryId)
                              setEditBillAmt(centsToYuanString(b.amountCents))
                              setEditBillDay(String(b.dueDay))
                            }}
                            aria-label={`编辑模板 ${b.name}`}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleTemplateActive(b.id, b.isActive)}
                            className={`rounded-full px-3 py-1 text-xs font-medium ${
                              b.isActive
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-zinc-100 text-zinc-400 dark:bg-zinc-800'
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
                placeholder="模板名称（如：宽带费）"
                className="min-w-[140px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <select
                value={newBillCatId}
                onChange={(e) => setNewBillCatId(e.target.value)}
                className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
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
                className="w-24 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
              />
              <input
                type="number"
                min={1}
                max={28}
                value={newBillDay}
                onChange={(e) => setNewBillDay(e.target.value)}
                placeholder="到期日"
                className="w-20 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" />
                新增模板
              </button>
            </form>
          </section>

          {/* 4. 分类管理（支持行内编辑颜色、名称、默认预算与删除/停用） */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">收支分类管理</h2>
            <p className="mb-3 text-xs text-zinc-500">点击分类可编辑名称、色标与默认周期预算。</p>

            <div className="mb-4 grid gap-2 sm:grid-cols-2">
              {data.categories
                .filter((c) => c.isActive)
                .map((cat) => {
                  const isEditing = editingCatId === cat.id
                  return (
                    <div
                      key={cat.id}
                      className="rounded-2xl border border-zinc-200/80 px-3.5 py-2.5 dark:border-zinc-800"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editCatName}
                              onChange={(e) => setEditCatName(e.target.value)}
                              className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-950"
                            />
                            {cat.type === 'EXPENSE' && (
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editCatBudget}
                                onChange={(e) => setEditCatBudget(e.target.value)}
                                placeholder="默认预算"
                                className="w-24 rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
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
                                    editCatColor === sw ? 'ring-2 ring-zinc-950 ring-offset-1 dark:ring-white' : ''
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
                                className="rounded-lg bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-white dark:bg-white dark:text-zinc-950"
                              >
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="rounded-lg border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500 dark:border-zinc-700"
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
                            <span className="font-semibold text-zinc-900 dark:text-zinc-100">{cat.name}</span>
                            <span className="text-[10px] text-zinc-400">
                              {cat.type === 'INCOME' ? '收入' : '支出'}
                            </span>
                            {cat.type === 'EXPENSE' && cat.defaultBudgetCents > 0 && (
                              <span className="text-zinc-400 tabular-nums">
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
                              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void removeCategory(cat)}
                              aria-label={`删除分类 ${cat.name}`}
                              className="rounded-lg p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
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
                className="min-w-[140px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <select
                value={newCatType}
                onChange={(e) => setNewCatType(e.target.value as 'EXPENSE' | 'INCOME')}
                className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-700 dark:bg-zinc-950"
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
                  className="w-28 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                />
              )}
              <div className="flex items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-950">
                {COLOR_SWATCHES.slice(0, 6).map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    onClick={() => setNewCatColor(sw)}
                    className={`h-4 w-4 rounded-full ${
                      newCatColor === sw ? 'ring-2 ring-zinc-950 ring-offset-1 dark:ring-white' : ''
                    }`}
                    style={{ backgroundColor: sw }}
                    aria-label={`选择颜色 ${sw}`}
                  />
                ))}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" />
                新增分类
              </button>
            </form>
          </section>

          {/* 5. 数据导出与云端备份 */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">数据导出与云端备份</h2>
            <p className="mb-4 text-xs text-zinc-500">支持随时导出全部账单 CSV、预算报表 CSV 或完整 JSON 备份文件。</p>
            <div className="flex flex-wrap gap-2">
              <a
                href="/api/export?format=transactions-csv"
                className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950"
              >
                <Download className="h-3.5 w-3.5" />
                导出账单 CSV
              </a>
              <a
                href="/api/export?format=budgets-csv"
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
              >
                <Download className="h-3.5 w-3.5" />
                导出预算 CSV
              </a>
              <a
                href="/api/export?format=json"
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
              >
                <Download className="h-3.5 w-3.5" />
                导出完整 JSON 备份
              </a>
            </div>
          </section>
        </div>
      )}
    </AppShell>
  )
}
