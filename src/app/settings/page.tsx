'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, LogOut, Moon, Plus, Sun } from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, formatCNY, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO, PocketSettings, PocketUser } from '@/types/pocket'

interface SettingsPayload {
  user: PocketUser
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

  // 新增账户
  const [newAccName, setNewAccName] = useState('')
  const [newAccType, setNewAccType] = useState<'BANK' | 'EWALLET' | 'CASH' | 'SAVINGS'>('BANK')
  const [newAccInit, setNewAccInit] = useState('0')

  // 新增固定账单模板
  const [newBillName, setNewBillName] = useState('')
  const [newBillCatId, setNewBillCatId] = useState('')
  const [newBillAmt, setNewBillAmt] = useState('')
  const [newBillDay, setNewBillDay] = useState('10')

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
      showToast('固定账单模板已添加（将在未来周期自动生成，不影响历史）')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '添加失败', 'error')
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
                当前登录：{data.user.name}（{data.user.email}） · 货币 CNY · 云端 PostgreSQL 存储
              </p>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </button>
          </div>

          {/* 1. 工资周期、收入计划与主题 */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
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
              <div className="sm:col-span-3 flex items-center justify-between">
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

          {/* 2. 账户管理 */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-3 text-base font-semibold text-zinc-950 dark:text-white">账户管理</h2>
            <div className="mb-4 grid gap-2 sm:grid-cols-2">
              {data.accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between rounded-2xl border border-zinc-200/80 px-4 py-3 dark:border-zinc-800"
                >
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
                    <p className="text-xs text-zinc-400">初始余额 {formatCNY(acc.initialBalanceCents)}</p>
                  </div>
                </div>
              ))}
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

          {/* 3. 固定账单模板 */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">固定账单模板</h2>
            <p className="mb-3 text-xs text-zinc-500">每个新工资周期自动生成待支付实例；修改未来模板不会影响历史账单。</p>

            <div className="mb-4 divide-y divide-zinc-100 dark:divide-zinc-800">
              {data.recurringBills.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">{b.name}</span>
                    <span className="ml-2 text-xs text-zinc-500">
                      {b.categoryName} · 每月 {b.dueDay} 日 · {formatCNY(b.amountCents)}
                    </span>
                  </div>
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
              ))}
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

          {/* 4. 分类管理 */}
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-3 text-base font-semibold text-zinc-950 dark:text-white">收支分类管理</h2>
            <div className="mb-4 flex flex-wrap gap-2">
              {data.categories.map((cat) => (
                <span
                  key={cat.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: cat.color }} />
                  {cat.name}
                  {cat.type === 'EXPENSE' && cat.defaultBudgetCents > 0 && (
                    <span className="text-zinc-400">· {formatCNY(cat.defaultBudgetCents, { compact: true })}</span>
                  )}
                </span>
              ))}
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
          <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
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
