'use client'

import { useQuery } from '@tanstack/react-query'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { AppShell } from '@/components/AppShell'
import { apiFetch } from '@/lib/api'
import { formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AnalyticsPayload } from '@/types/pocket'

export default function AnalyticsPage() {
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const setActiveCycleId = usePocketStore((s) => s.setActiveCycleId)

  const { data, isLoading } = useQuery({
    queryKey: ['analytics', activeCycleId],
    queryFn: () =>
      apiFetch<AnalyticsPayload>(
        activeCycleId ? `/api/analytics?cycleId=${encodeURIComponent(activeCycleId)}` : '/api/analytics',
      ),
  })

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">财务分析</h1>
            <p className="text-xs text-zinc-500">按工资周期透视每日消费趋势、分类占比、预算使用率与储蓄进展</p>
          </div>

          {data?.cycles && data.cycles.length > 0 && (
            <select
              value={data.cycle.id}
              onChange={(e) => setActiveCycleId(e.target.value)}
              aria-label="选择分析周期"
              className="rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
            >
              {data.cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} 周期（{c.displayRange}）
                </option>
              ))}
            </select>
          )}
        </div>

        {isLoading || !data ? (
          <div className="grid gap-4 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-72 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
            ))}
          </div>
        ) : (
          <>
            {/* 周期消费报告摘要 */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">周期实际收入</p>
                <p className="mt-1 text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCNY(data.summary.actualIncomeCents)}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">周期有效支出</p>
                <p className="mt-1 text-lg font-bold text-zinc-950 tabular-nums dark:text-white">
                  {formatCNY(data.summary.actualExpenseCents)}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">预算剩余</p>
                <p
                  className={`mt-1 text-lg font-bold tabular-nums ${
                    data.summary.remainingBudgetCents < 0 ? 'text-rose-600' : 'text-zinc-950 dark:text-white'
                  }`}
                >
                  {formatCNY(data.summary.remainingBudgetCents)}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">本周期实际储蓄</p>
                <p className="mt-1 text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCNY(data.summary.actualSavingsCents)}
                </p>
              </div>
            </section>

            {/* 1. 每日消费趋势 */}
            <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-zinc-950 dark:text-white">每日消费趋势</h2>
                  <p className="text-xs text-zinc-500">{data.cycle.displayRange} 期间每日有效支出（CNY）</p>
                </div>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.dailyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="pocketTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#18181b" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#18181b" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} interval="preserveStartEnd" />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      formatter={(val: number) => [`¥${val.toFixed(2)}`, '当日支出']}
                      contentStyle={{ borderRadius: 12, border: '1px solid #e4e4e7', fontSize: 12 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="expenseYuan"
                      stroke="#18181b"
                      strokeWidth={2}
                      fill="url(#pocketTrendFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <div className="grid gap-5 lg:grid-cols-2">
              {/* 2. 分类消费占比 */}
              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">分类消费占比</h2>
                <p className="mb-4 text-xs text-zinc-500">本工资周期各分类实际净支出结构</p>
                {data.categoryBreakdown.length === 0 ? (
                  <p className="py-16 text-center text-xs text-zinc-400">本周期暂无支出数据</p>
                ) : (
                  <div className="grid items-center gap-4 sm:grid-cols-2">
                    <div className="h-52 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={data.categoryBreakdown}
                            dataKey="spentYuan"
                            nameKey="name"
                            innerRadius={52}
                            outerRadius={80}
                            paddingAngle={2}
                          >
                            {data.categoryBreakdown.map((entry) => (
                              <Cell key={entry.categoryId} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(val: number) => [`¥${val.toFixed(2)}`, '支出']} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <ul className="space-y-2.5">
                      {data.categoryBreakdown.map((item) => (
                        <li key={item.categoryId} className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
                            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                            {item.name}
                          </span>
                          <span className="font-semibold text-zinc-950 tabular-nums dark:text-white">
                            {formatCNY(item.spentCents)} <span className="font-normal text-zinc-400">({item.sharePercent}%)</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* 3. 分类预算使用率 */}
              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">分类预算使用率</h2>
                <p className="mb-4 text-xs text-zinc-500">实时对照每类计划预算与实际消耗</p>
                <div className="space-y-3">
                  {data.budgetUsage.map((item) => {
                    const pct = Math.min(100, item.usagePercent)
                    const over = item.usagePercent > 100
                    return (
                      <div key={item.categoryId} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-800 dark:text-zinc-200">{item.name}</span>
                          <span className="tabular-nums text-zinc-500">
                            <strong className={over ? 'text-rose-600' : 'text-zinc-900 dark:text-zinc-100'}>
                              {formatCNY(item.spentCents, { compact: true })}
                            </strong>{' '}
                            / {formatCNY(item.plannedCents, { compact: true })} ({item.usagePercent}%)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: over ? '#e11d48' : item.color,
                            }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            </div>

            {/* 4 & 5. 工资周期消费对比 & 储蓄变化趋势 */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">工资周期收支对比</h2>
                <p className="mb-4 text-xs text-zinc-500">最近周期实际收入与实际支出对比</p>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.cycleComparison} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip formatter={(val: number) => `¥${val.toFixed(2)}`} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="incomeYuan" name="实际收入" fill="#10b981" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="expenseYuan" name="实际支出" fill="#18181b" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">储蓄变化趋势</h2>
                <p className="mb-4 text-xs text-zinc-500">各工资周期实际存入与累计储蓄资产</p>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.cycleComparison} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip formatter={(val: number) => `¥${val.toFixed(2)}`} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Area
                        type="monotone"
                        dataKey="cumulativeSavingsYuan"
                        name="累计储蓄"
                        stroke="#10b981"
                        fill="#10b981"
                        fillOpacity={0.18}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="savingsYuan"
                        name="当期实存"
                        stroke="#0ea5e9"
                        fill="#0ea5e9"
                        fillOpacity={0.1}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>
          </>
        )}
      </div>
    </AppShell>
  )
}
