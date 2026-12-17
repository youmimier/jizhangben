'use client'

import { useMemo } from 'react'
import dayjs from 'dayjs'
import { useQuery } from '@tanstack/react-query'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Copy, Sparkles } from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import { apiFetch } from '@/lib/api'
import { formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AnalyticsPayload } from '@/types/pocket'

export default function AnalyticsPage() {
  const activeCycleId = usePocketStore((s) => s.activeCycleId)
  const setActiveCycleId = usePocketStore((s) => s.setActiveCycleId)
  const theme = usePocketStore((s) => s.theme)
  const showToast = usePocketStore((s) => s.showToast)

  const { data, isLoading } = useQuery({
    queryKey: ['analytics', activeCycleId],
    queryFn: () =>
      apiFetch<AnalyticsPayload>(
        activeCycleId ? `/api/analytics?cycleId=${encodeURIComponent(activeCycleId)}` : '/api/analytics',
      ),
  })

  const isDark = theme === 'dark'
  const gridStroke = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.22)'
  const axisColor = isDark ? '#a1a1aa' : '#64748b'
  const tooltipStyle = {
    borderRadius: 14,
    border: isDark ? '1px solid #27272a' : '1px solid #e4e4e7',
    backgroundColor: isDark ? '#18181b' : '#ffffff',
    color: isDark ? '#fafafa' : '#09090b',
    fontSize: 12,
    boxShadow: '0 10px 25px -5px rgba(0,0,0,0.12)',
  }

  // 计算周期消费体检洞察
  const insights = useMemo(() => {
    if (!data) return null
    const spendingDays = data.dailyTrend.filter((d) => d.expenseCents > 0)
    const activeDayCount = spendingDays.length
    const avgActiveSpendCents =
      activeDayCount > 0 ? Math.round(data.summary.actualExpenseCents / activeDayCount) : 0
    const avgActiveSpendYuan = Number((avgActiveSpendCents / 100).toFixed(2))
    const peakDay = spendingDays.reduce<{ label: string; expenseCents: number } | null>(
      (best, cur) => (!best || cur.expenseCents > best.expenseCents ? cur : best),
      null,
    )

    const topCat = data.categoryBreakdown[0] ?? null
    const overBudgetCats = data.budgetUsage.filter((b) => b.usagePercent > 100)

    const start = dayjs(data.cycle.startDate)
    const end = dayjs(data.cycle.endDate)
    const today = dayjs().startOf('day')
    const totalDays = Math.max(1, end.diff(start, 'day') + 1)
    const elapsedDays = Math.min(totalDays, Math.max(1, today.diff(start, 'day') + 1))
    const timePct = Math.round((elapsedDays / totalDays) * 100)
    const budgetUsedPct =
      data.summary.totalPlannedBudgetCents > 0
        ? Math.round((data.summary.actualExpenseCents / data.summary.totalPlannedBudgetCents) * 100)
        : 0
    const savingsPct =
      data.summary.plannedSavingsCents > 0
        ? Math.round((data.summary.actualSavingsCents / data.summary.plannedSavingsCents) * 100)
        : 0

    let paceLabel = '节奏健康'
    let paceTone = 'text-emerald-600 dark:text-emerald-400'
    if (budgetUsedPct > 100) {
      paceLabel = '预算已超支'
      paceTone = 'text-rose-600 dark:text-rose-400'
    } else if (budgetUsedPct > timePct + 15) {
      paceLabel = '消耗略快于时间进度'
      paceTone = 'text-amber-600 dark:text-amber-400'
    } else if (budgetUsedPct < timePct - 15) {
      paceLabel = '控费非常稳健'
      paceTone = 'text-emerald-600 dark:text-emerald-400'
    }

    return {
      activeDayCount,
      avgActiveSpendCents,
      avgActiveSpendYuan,
      peakDay,
      topCat,
      overBudgetCats,
      timePct,
      budgetUsedPct,
      savingsPct,
      paceLabel,
      paceTone,
    }
  }, [data])

  async function copyCycleReport() {
    if (!data || !insights) return
    const lines = [
      `【Pocket 工资周期财务报告 · ${data.cycle.displayRange}】`,
      `• 预计收入：${formatCNY(data.summary.plannedIncomeCents)} ｜ 实际到账：${formatCNY(data.summary.actualIncomeCents)}`,
      `• 有效支出：${formatCNY(data.summary.actualExpenseCents)}（预算使用率 ${insights.budgetUsedPct}%，时间进度 ${insights.timePct}%）`,
      `• 剩余预算：${formatCNY(data.summary.remainingBudgetCents)} ｜ 可自由支配：${formatCNY(data.summary.disposableBalanceCents)}`,
      `• 储蓄进度：已存 ${formatCNY(data.summary.actualSavingsCents)} / 计划 ${formatCNY(data.summary.plannedSavingsCents)}（${insights.savingsPct}%）`,
      insights.topCat
        ? `• 最大消费分类：${insights.topCat.name}（${formatCNY(insights.topCat.spentCents)}，占 ${insights.topCat.sharePercent}%）`
        : `• 本周期暂无消费记录`,
      insights.peakDay
        ? `• 消费峰值日：${insights.peakDay.label}（${formatCNY(insights.peakDay.expenseCents)}），消费日均 ${formatCNY(insights.avgActiveSpendCents)}`
        : '',
    ].filter(Boolean)

    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      showToast('已复制本周期财务报告到剪贴板')
    } catch {
      showToast('复制失败，请手动选中复制', 'error')
    }
  }

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-white">财务分析</h1>
            <p className="text-xs text-zinc-500">按工资周期透视每日消费趋势、分类占比、预算使用率与储蓄进展</p>
          </div>

          <div className="flex items-center gap-2">
            {data && (
              <button
                type="button"
                onClick={() => void copyCycleReport()}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                <Copy className="h-3.5 w-3.5" />
                复制周期报告
              </button>
            )}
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
        </div>

        {isLoading || !data || !insights ? (
          <div className="grid gap-4 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-72 animate-pulse rounded-3xl bg-white dark:bg-zinc-900" />
            ))}
          </div>
        ) : (
          <>
            {/* 周期消费体检卡片（第 4 轮新增） */}
            <section
              aria-label="周期财务体检"
              className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-zinc-950 text-white dark:bg-white dark:text-zinc-950">
                    <Sparkles className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
                      本周期财务体检 · {data.cycle.displayRange}
                    </h2>
                  </div>
                </div>
                <span className={`text-xs font-semibold ${insights.paceTone}`}>
                  节奏诊断：{insights.paceLabel}
                </span>
              </div>

              <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-950/60">
                  <p className="text-zinc-500">最大开销分类</p>
                  {insights.topCat ? (
                    <>
                      <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-zinc-950 dark:text-white">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: insights.topCat.color }}
                        />
                        {insights.topCat.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
                        {formatCNY(insights.topCat.spentCents)} · 占总支出 {insights.topCat.sharePercent}%
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-sm font-semibold text-zinc-400">暂无消费</p>
                  )}
                </div>

                <div className="rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-950/60">
                  <p className="text-zinc-500">消费日均 / 峰值</p>
                  <p className="mt-1 text-sm font-bold text-zinc-950 tabular-nums dark:text-white">
                    {formatCNY(insights.avgActiveSpendCents)} / 天
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
                    {insights.peakDay
                      ? `峰值 ${insights.peakDay.label}（${formatCNY(insights.peakDay.expenseCents, { compact: true })}）`
                      : `共 ${insights.activeDayCount} 天产生消费`}
                  </p>
                </div>

                <div className="rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-950/60">
                  <p className="text-zinc-500">预算消耗 vs 时间</p>
                  <p className="mt-1 text-sm font-bold text-zinc-950 tabular-nums dark:text-white">
                    {insights.budgetUsedPct}% <span className="font-normal text-zinc-400">/ {insights.timePct}%</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    {insights.overBudgetCats.length > 0
                      ? `${insights.overBudgetCats.length} 个分类已超支（${insights.overBudgetCats.map((c) => c.name).join('、')}）`
                      : '所有分类均在预算红线内'}
                  </p>
                </div>

                <div className="rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-950/60">
                  <p className="text-zinc-500">储蓄目标执行</p>
                  <p className="mt-1 text-sm font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {formatCNY(data.summary.actualSavingsCents)} ({insights.savingsPct}%)
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
                    计划 {formatCNY(data.summary.plannedSavingsCents, { compact: true })} · 待存{' '}
                    {formatCNY(data.summary.pendingSavingsCents, { compact: true })}
                  </p>
                </div>
              </div>
            </section>

            {/* 核心 4 指标 */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">周期实际收入</p>
                <p className="mt-1 text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCNY(data.summary.actualIncomeCents)}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">周期有效支出</p>
                <p className="mt-1 text-lg font-bold text-zinc-950 tabular-nums dark:text-white">
                  {formatCNY(data.summary.actualExpenseCents)}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">预算剩余</p>
                <p
                  className={`mt-1 text-lg font-bold tabular-nums ${
                    data.summary.remainingBudgetCents < 0 ? 'text-rose-600' : 'text-zinc-950 dark:text-white'
                  }`}
                >
                  {formatCNY(data.summary.remainingBudgetCents)}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-zinc-500">本周期实际储蓄</p>
                <p className="mt-1 text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatCNY(data.summary.actualSavingsCents)}
                </p>
              </div>
            </section>

            {/* 1. 每日消费趋势（柱状图 + 日均虚线参考线，单日/多日数据皆清晰美观） */}
            <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-zinc-950 dark:text-white">每日消费趋势</h2>
                  <p className="text-xs text-zinc-500">
                    {data.cycle.displayRange} 期间每日有效支出（CNY）
                    {insights.avgActiveSpendCents > 0
                      ? ` · 虚线为消费日均 ${formatCNY(insights.avgActiveSpendCents)}`
                      : ''}
                  </p>
                </div>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.dailyTrend} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} interval="preserveStartEnd" />
                    <YAxis tick={{ fontSize: 11, fill: axisColor }} />
                    <Tooltip
                      formatter={(val: number) => [`¥${val.toFixed(2)}`, '当日有效支出']}
                      contentStyle={tooltipStyle}
                      cursor={{ fill: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.05)' }}
                    />
                    {insights.avgActiveSpendYuan > 0 && (
                      <ReferenceLine
                        y={insights.avgActiveSpendYuan}
                        stroke="#f59e0b"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                      />
                    )}
                    <Bar
                      dataKey="expenseYuan"
                      name="当日支出"
                      fill={isDark ? '#e4e4e7' : '#18181b'}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <div className="grid gap-5 lg:grid-cols-2">
              {/* 2. 分类消费占比 */}
              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">分类消费占比</h2>
                <p className="mb-4 text-xs text-zinc-500">本工资周期各分类实际净支出结构</p>
                {data.categoryBreakdown.length === 0 ? (
                  <p className="py-16 text-center text-xs text-zinc-400">本周期暂无支出数据</p>
                ) : (
                  <div className="grid items-center gap-4 sm:grid-cols-2">
                    <div className="relative h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={data.categoryBreakdown}
                            dataKey="spentYuan"
                            nameKey="name"
                            innerRadius={56}
                            outerRadius={84}
                            paddingAngle={2.5}
                          >
                            {data.categoryBreakdown.map((entry) => (
                              <Cell key={entry.categoryId} fill={entry.color} stroke="none" />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(val: number) => [`¥${val.toFixed(2)}`, '支出']}
                            contentStyle={tooltipStyle}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-[10px] text-zinc-400">周期支出</span>
                        <span className="text-sm font-bold text-zinc-950 tabular-nums dark:text-white">
                          {formatCNY(data.summary.actualExpenseCents, { compact: true })}
                        </span>
                      </div>
                    </div>
                    <ul className="space-y-2.5">
                      {data.categoryBreakdown.map((item) => (
                        <li key={item.categoryId} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
                              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                              {item.name}
                            </span>
                            <span className="font-semibold text-zinc-950 tabular-nums dark:text-white">
                              {formatCNY(item.spentCents)}{' '}
                              <span className="font-normal text-zinc-400">({item.sharePercent}%)</span>
                            </span>
                          </div>
                          <div className="h-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${item.sharePercent}%`, backgroundColor: item.color }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* 3. 分类预算使用率 */}
              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">分类预算使用率</h2>
                <p className="mb-4 text-xs text-zinc-500">实时对照每类计划预算与实际消耗</p>
                <div className="space-y-3">
                  {data.budgetUsage.map((item) => {
                    const pct = Math.min(100, item.usagePercent)
                    const over = item.usagePercent > 100
                    return (
                      <div key={item.categoryId} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                            {item.name}
                            {over && (
                              <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
                                超支
                              </span>
                            )}
                          </span>
                          <span className="tabular-nums text-zinc-500">
                            <strong className={over ? 'text-rose-600' : 'text-zinc-900 dark:text-zinc-100'}>
                              {formatCNY(item.spentCents, { compact: true })}
                            </strong>{' '}
                            / {formatCNY(item.plannedCents, { compact: true })} ({item.usagePercent}%)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full transition-all duration-300"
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

            {/* 4 & 5. 工资周期收支对比 & 储蓄变化趋势 */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">工资周期收支对比</h2>
                <p className="mb-4 text-xs text-zinc-500">最近周期实际收入与实际支出对比</p>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.cycleComparison} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} />
                      <YAxis tick={{ fontSize: 11, fill: axisColor }} />
                      <Tooltip
                        formatter={(val: number) => `¥${val.toFixed(2)}`}
                        contentStyle={tooltipStyle}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="incomeYuan" name="实际收入" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={40} />
                      <Bar
                        dataKey="expenseYuan"
                        name="实际支出"
                        fill={isDark ? '#e4e4e7' : '#18181b'}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={40}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
                <h2 className="mb-1 text-base font-semibold text-zinc-950 dark:text-white">储蓄变化趋势</h2>
                <p className="mb-4 text-xs text-zinc-500">各工资周期计划储蓄、实际存入与累计资产</p>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={data.cycleComparison} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} />
                      <YAxis tick={{ fontSize: 11, fill: axisColor }} />
                      <Tooltip
                        formatter={(val: number) => `¥${val.toFixed(2)}`}
                        contentStyle={tooltipStyle}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar
                        dataKey="plannedSavingsYuan"
                        name="计划储蓄"
                        fill={isDark ? '#3f3f46' : '#e4e4e7'}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={32}
                      />
                      <Bar
                        dataKey="savingsYuan"
                        name="当期实存"
                        fill="#10b981"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={32}
                      />
                      <Line
                        type="monotone"
                        dataKey="cumulativeSavingsYuan"
                        name="累计储蓄"
                        stroke="#0ea5e9"
                        strokeWidth={2.5}
                        dot={{ r: 4, fill: '#0ea5e9' }}
                      />
                    </ComposedChart>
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
