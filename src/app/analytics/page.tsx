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
import { ClipboardCheck, Copy, Sparkles, TrendingDown, TrendingUp } from 'lucide-react'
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
  const gridStroke = isDark ? 'rgba(237,241,238,0.1)' : 'rgba(23,26,24,0.08)'
  const axisColor = isDark ? '#8D9A93' : '#8B918D'
  const tooltipStyle = {
    borderRadius: 12,
    border: isDark ? '1px solid rgba(237,241,238,0.12)' : '1px solid rgba(23,26,24,0.08)',
    backgroundColor: isDark ? '#161E1B' : '#FFFFFF',
    color: isDark ? '#EDF1EE' : '#171A18',
    fontSize: 12,
    boxShadow: '0 10px 25px -5px rgba(0,0,0,0.14)',
  }

  // 确定性周期财务体检与真实数据消费复盘（PRD 1.1 第 11.1 & 11.6 节）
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
    const timePct = Math.round(
      (data.summary.elapsedDaysInCycle / Math.max(1, data.summary.totalDaysInCycle)) * 100,
    )
    const budgetUsedPct =
      data.summary.totalPlannedBudgetCents > 0
        ? Math.round((data.summary.actualExpenseCents / data.summary.totalPlannedBudgetCents) * 100)
        : 0
    const savingsPct =
      data.summary.plannedSavingsCents > 0
        ? Math.round((data.summary.actualSavingsCents / data.summary.plannedSavingsCents) * 100)
        : 0

    let paceLabel = '节奏健康'
    let paceTone = 'text-[#2F9B72]'
    if (budgetUsedPct > 100) {
      paceLabel = '预算已超支'
      paceTone = 'text-[#D96B70]'
    } else if (budgetUsedPct > timePct + 15) {
      paceLabel = '消耗略快于时间进度'
      paceTone = 'text-[#D8A64C]'
    } else if (budgetUsedPct < timePct - 15) {
      paceLabel = '控费非常稳健'
      paceTone = 'text-[#2F9B72]'
    }

    // 确定性消费复盘结论（严格基于真实数据，数据不足绝不编造）
    const reviewBullets: Array<{ text: string; tone: 'good' | 'warn' | 'neutral' }> = []
    const hasEnoughData = data.summary.actualExpenseCents > 0 || data.summary.actualSavingsCents > 0

    if (hasEnoughData) {
      for (const b of data.budgetUsage) {
        if (b.plannedCents <= 0) continue
        if (b.remainingCents < 0) {
          reviewBullets.push({
            text: `本周期「${b.name}」支出已超出预算 ${formatCNY(Math.abs(b.remainingCents), { compact: true })}（使用率 ${b.usagePercent}%）。`,
            tone: 'warn',
          })
        } else if (b.spentCents > 0 && b.remainingCents > 0 && reviewBullets.length < 3) {
          reviewBullets.push({
            text: `本周期「${b.name}」消费低于预算 ${formatCNY(b.remainingCents, { compact: true })}（已用 ${b.usagePercent}%）。`,
            tone: 'good',
          })
        }
      }

      if (topCat) {
        reviewBullets.push({
          text: `「${topCat.name}」是本周期最大支出项，实支 ${formatCNY(topCat.spentCents, { compact: true })}，占总有效支出 ${topCat.sharePercent}%。`,
          tone: topCat.sharePercent >= 45 ? 'warn' : 'neutral',
        })
      }

      if (data.summary.plannedSavingsCents > 0) {
        reviewBullets.push({
          text:
            savingsPct >= 100
              ? `本周期储蓄目标已完成（${savingsPct}%），实际存入 ${formatCNY(data.summary.actualSavingsCents, { compact: true })}。`
              : `当前储蓄目标完成率为 ${savingsPct}%，还需存入 ${formatCNY(data.summary.pendingSavingsCents, { compact: true })} 达成计划。`,
          tone: savingsPct >= 100 ? 'good' : 'neutral',
        })
      }
    }

    // 周一至周日消费节奏聚合（揭示工作日 vs 周末消费习惯）
    const weekdayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    const weekdayTotals = [0, 0, 0, 0, 0, 0, 0]
    for (const d of data.dailyTrend) {
      if (d.expenseCents <= 0) continue
      const idx = (dayjs(d.date).day() + 6) % 7
      weekdayTotals[idx] += d.expenseCents
    }
    const weekdayData = weekdayNames.map((label, idx) => ({
      label,
      isWeekend: idx >= 5,
      cents: weekdayTotals[idx],
      yuan: Number((weekdayTotals[idx] / 100).toFixed(2)),
    }))
    const weekendCents = weekdayTotals[5] + weekdayTotals[6]
    const weekendSharePct =
      data.summary.actualExpenseCents > 0
        ? Math.round((weekendCents / data.summary.actualExpenseCents) * 100)
        : 0

    // 资金流向汇总（固定支出 / 弹性与兴趣支出 / 实际储蓄 / 剩余现金）
    const fixedSpentCents = data.summary.categoryProgress
      .filter((c) => c.categoryGroup === 'FIXED')
      .reduce((s, c) => s + c.actualSpentCents, 0)
    const flexSpentCents = Math.max(0, data.summary.actualExpenseCents - fixedSpentCents)
    const actualSavedCents = data.summary.actualSavingsCents
    const inflowBase = Math.max(
      data.summary.actualIncomeCents,
      fixedSpentCents + flexSpentCents + actualSavedCents,
      1,
    )
    const remainingCashCents = Math.max(
      0,
      data.summary.actualIncomeCents - fixedSpentCents - flexSpentCents - actualSavedCents,
    )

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
      hasEnoughData,
      reviewBullets: reviewBullets.slice(0, 5),
      weekdayData,
      weekendSharePct,
      cashflow: {
        inflowBase,
        fixedSpentCents,
        flexSpentCents,
        actualSavedCents,
        remainingCashCents,
      },
    }
  }, [data])

  async function copyCycleReport() {
    if (!data || !insights) return
    const lines = [
      `【Pocket 1.1 工资周期财务复盘 · ${data.cycle.displayRange}】`,
      `• 预计收入：${formatCNY(data.summary.plannedIncomeCents)} ｜ 实际到账：${formatCNY(data.summary.actualIncomeCents)}`,
      `• 有效净支出：${formatCNY(data.summary.actualExpenseCents)}（预算使用率 ${insights.budgetUsedPct}%，时间进度 ${insights.timePct}%）`,
      `• 剩余预算：${formatCNY(data.summary.remainingBudgetCents)} ｜ 可自由支配：${formatCNY(data.summary.disposableBalanceCents)}`,
      `• 预计结余：保守 ${formatCNY(data.summary.conservativeSurplusCents)} ｜ 趋势 ${formatCNY(data.summary.trendSurplusCents)}`,
      `• 储蓄进度：实存 ${formatCNY(data.summary.actualSavingsCents)} / 计划 ${formatCNY(data.summary.plannedSavingsCents)}（${insights.savingsPct}%）`,
      ...insights.reviewBullets.map((b) => `• ${b.text}`),
    ]

    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      showToast('已复制本周期财务复盘报告到剪贴板')
    } catch {
      showToast('复制失败，请手动选中复制', 'error')
    }
  }

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--pocket-text)]">财务复盘与分析</h1>
            <p className="text-xs text-[var(--pocket-muted)]">基于真实流水与工资周期进行消费结构、预算执行与储蓄复盘</p>
          </div>

          <div className="flex items-center gap-2">
            {data && (
              <button
                type="button"
                onClick={() => void copyCycleReport()}
                className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-3.5 py-2 text-xs font-medium text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)]"
              >
                <Copy className="h-3.5 w-3.5" />
                复制复盘报告
              </button>
            )}
            {data?.cycles && data.cycles.length > 0 && (
              <select
                value={data.cycle.id}
                onChange={(e) => setActiveCycleId(e.target.value)}
                aria-label="选择分析周期"
                className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-4 py-2 text-xs font-medium text-[var(--pocket-text)]"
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
              <div key={i} className="h-72 animate-pulse rounded-[18px] bg-[var(--pocket-surface)]" />
            ))}
          </div>
        ) : (
          <>
            {/* 周期财务体检 + 确定性消费复盘结论 */}
            <section aria-label="周期财务体检" className="pocket-card-lg p-5 shadow-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#183B2D] text-white dark:bg-[#2F9B72]">
                    <Sparkles className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-sm font-semibold text-[var(--pocket-text)]">
                    本周期财务体检 · {data.cycle.displayRange}
                  </h2>
                </div>
                <span className={`text-xs font-semibold ${insights.paceTone}`}>
                  节奏诊断：{insights.paceLabel}
                </span>
              </div>

              <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3.5">
                  <p className="text-[var(--pocket-muted)]">最大开销分类</p>
                  {insights.topCat ? (
                    <>
                      <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-[var(--pocket-text)]">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: insights.topCat.color }}
                        />
                        {insights.topCat.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--pocket-muted)] tabular-nums">
                        {formatCNY(insights.topCat.spentCents)} · 占总支出 {insights.topCat.sharePercent}%
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-sm font-semibold text-[var(--pocket-muted)]">暂无消费</p>
                  )}
                </div>

                <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3.5">
                  <p className="text-[var(--pocket-muted)]">消费日均 / 峰值</p>
                  <p className="mt-1 text-sm font-bold text-[var(--pocket-text)] tabular-nums">
                    {formatCNY(insights.avgActiveSpendCents)} / 天
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--pocket-muted)] tabular-nums">
                    {insights.peakDay
                      ? `峰值 ${insights.peakDay.label}（${formatCNY(insights.peakDay.expenseCents, { compact: true })}）`
                      : `共 ${insights.activeDayCount} 天产生消费`}
                  </p>
                </div>

                <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3.5">
                  <p className="text-[var(--pocket-muted)]">预算消耗 vs 时间</p>
                  <p className="mt-1 text-sm font-bold text-[var(--pocket-text)] tabular-nums">
                    {insights.budgetUsedPct}% <span className="font-normal text-[var(--pocket-muted)]">/ {insights.timePct}%</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--pocket-muted)]">
                    {insights.overBudgetCats.length > 0
                      ? `${insights.overBudgetCats.length} 项超支（${insights.overBudgetCats.map((c) => c.name).join('、')}）`
                      : '所有分类均在预算红线内'}
                  </p>
                </div>

                <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3.5">
                  <p className="text-[var(--pocket-muted)]">储蓄目标执行</p>
                  <p className="mt-1 text-sm font-bold text-[#5D96D2] tabular-nums">
                    {formatCNY(data.summary.actualSavingsCents)} ({insights.savingsPct}%)
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--pocket-muted)] tabular-nums">
                    计划 {formatCNY(data.summary.plannedSavingsCents, { compact: true })} · 待存{' '}
                    {formatCNY(data.summary.pendingSavingsCents, { compact: true })}
                  </p>
                </div>
              </div>

              {/* 消费复盘确定性结论（PRD 1.1 第 11.6 节） */}
              <div className="mt-4 border-t border-[var(--pocket-border)] pt-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--pocket-text)]">
                  <ClipboardCheck className="h-3.5 w-3.5 text-[#183B2D] dark:text-[#45B88B]" />
                  消费复盘结论
                </div>
                {!insights.hasEnoughData ? (
                  <p className="text-xs text-[var(--pocket-muted)]">
                    数据不足：本周期尚未记录足够消费或储蓄流水，暂不生成复盘结论。
                  </p>
                ) : (
                  <ul className="grid gap-1.5 text-xs sm:grid-cols-2">
                    {insights.reviewBullets.map((item, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 rounded-[10px] bg-[var(--pocket-subtle)]/70 px-3 py-2 text-[var(--pocket-text)]"
                      >
                        <span
                          className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                            item.tone === 'good'
                              ? 'bg-[#2F9B72]'
                              : item.tone === 'warn'
                                ? 'bg-[#D96B70]'
                                : 'bg-[#5D96D2]'
                          }`}
                        />
                        <span>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* 核心 4 指标 */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="pocket-card p-4">
                <p className="text-xs text-[var(--pocket-muted)]">周期实际收入</p>
                <p className="mt-1 text-lg font-bold text-[#2F9B72] tabular-nums">
                  {formatCNY(data.summary.actualIncomeCents)}
                </p>
              </div>
              <div className="pocket-card p-4">
                <p className="text-xs text-[var(--pocket-muted)]">周期有效净支出</p>
                <p className="mt-1 text-lg font-bold text-[var(--pocket-text)] tabular-nums">
                  {formatCNY(data.summary.actualExpenseCents)}
                </p>
              </div>
              <div className="pocket-card p-4">
                <p className="text-xs text-[var(--pocket-muted)]">预算剩余</p>
                <p
                  className={`mt-1 text-lg font-bold tabular-nums ${
                    data.summary.remainingBudgetCents < 0 ? 'text-[#D96B70]' : 'text-[var(--pocket-text)]'
                  }`}
                >
                  {formatCNY(data.summary.remainingBudgetCents)}
                </p>
              </div>
              <div className="pocket-card p-4">
                <p className="text-xs text-[var(--pocket-muted)]">本周期实际储蓄</p>
                <p className="mt-1 text-lg font-bold text-[#5D96D2] tabular-nums">
                  {formatCNY(data.summary.actualSavingsCents)}
                </p>
              </div>
            </section>

            {/* 1. 每日消费趋势 + 累计消耗 vs 预算节奏曲线 */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="pocket-card-lg p-5 shadow-xs">
                <div className="mb-4">
                  <h2 className="text-base font-semibold text-[var(--pocket-text)]">每日消费趋势</h2>
                  <p className="text-xs text-[var(--pocket-muted)]">
                    {data.cycle.displayRange} 期间每日有效支出（CNY）
                    {insights.avgActiveSpendCents > 0
                      ? ` · 虚线为消费日均 ${formatCNY(insights.avgActiveSpendCents)}`
                      : ''}
                  </p>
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
                        cursor={{ fill: isDark ? 'rgba(237,241,238,0.05)' : 'rgba(24,59,45,0.05)' }}
                      />
                      {insights.avgActiveSpendYuan > 0 && (
                        <ReferenceLine
                          y={insights.avgActiveSpendYuan}
                          stroke="#D8A64C"
                          strokeDasharray="4 4"
                          strokeWidth={1.5}
                        />
                      )}
                      <Bar
                        dataKey="expenseYuan"
                        name="当日支出"
                        fill={isDark ? '#45B88B' : '#183B2D'}
                        radius={[5, 5, 0, 0]}
                        maxBarSize={24}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="pocket-card-lg p-5 shadow-xs">
                <div className="mb-4">
                  <h2 className="text-base font-semibold text-[var(--pocket-text)]">累计支出 vs 预算节奏</h2>
                  <p className="text-xs text-[var(--pocket-muted)]">
                    实际累计支出线位于预算参考线下方代表控费稳健（总预算{' '}
                    {formatCNY(data.summary.totalPlannedBudgetCents, { compact: true })}）
                  </p>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={data.dailyTrend} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} interval="preserveStartEnd" />
                      <YAxis tick={{ fontSize: 11, fill: axisColor }} />
                      <Tooltip
                        formatter={(val: number) => `¥${val.toFixed(2)}`}
                        contentStyle={tooltipStyle}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line
                        type="monotone"
                        dataKey="paceBudgetYuan"
                        name="匀速预算参考线"
                        stroke="#8B918D"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="cumulativeYuan"
                        name="实际累计支出"
                        stroke={data.summary.remainingBudgetCents < 0 ? '#D96B70' : '#2F9B72'}
                        strokeWidth={2.5}
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>

            {/* 较上周期分类同比变化（MoM） */}
            {data.categoryMoM && data.categoryMoM.length > 0 && (
              <section aria-label="较上周期分类同比" className="pocket-card-lg p-5 shadow-xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--pocket-text)]">较上周期分类消费变化</h2>
                    <p className="text-xs text-[var(--pocket-muted)]">
                      对比上一工资周期（{data.prevCycleLabel}），一眼看出哪些消费在上涨或收紧
                    </p>
                  </div>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {data.categoryMoM.map((item) => {
                    const up = item.deltaCents > 0
                    const same = item.deltaCents === 0
                    return (
                      <div
                        key={item.categoryId}
                        className="flex items-center justify-between rounded-[12px] bg-[var(--pocket-subtle)] px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-[var(--pocket-text)]">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                            <span className="truncate">{item.name}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[var(--pocket-muted)] tabular-nums">
                            本周期 {formatCNY(item.currentCents, { compact: true })} · 上周期{' '}
                            {formatCNY(item.prevCents, { compact: true })}
                          </p>
                        </div>
                        <div
                          className={`inline-flex shrink-0 items-center gap-0.5 rounded-[8px] px-2 py-1 text-[11px] font-semibold tabular-nums ${
                            same
                              ? 'bg-[var(--pocket-surface)] text-[var(--pocket-muted)]'
                              : up
                                ? 'bg-[#D96B70]/14 text-[#C15257] dark:text-[#E38186]'
                                : 'bg-[#2F9B72]/14 text-[#2F9B72]'
                          }`}
                        >
                          {!same &&
                            (up ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : (
                              <TrendingDown className="h-3 w-3" />
                            ))}
                          {up ? '+' : ''}
                          {formatCNY(item.deltaCents, { compact: true })}
                          {item.prevCents > 0 ? ` (${up ? '+' : ''}${item.deltaPercent}%)` : ''}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            <div className="grid gap-5 lg:grid-cols-2">
              {/* 2. 分类消费占比 */}
              <section className="pocket-card-lg p-5 shadow-xs">
                <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">分类消费占比</h2>
                <p className="mb-4 text-xs text-[var(--pocket-muted)]">本工资周期各分类实际净支出结构</p>
                {data.categoryBreakdown.length === 0 ? (
                  <p className="py-16 text-center text-xs text-[var(--pocket-muted)]">本周期暂无支出数据</p>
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
                        <span className="text-[10px] text-[var(--pocket-muted)]">周期净支出</span>
                        <span className="text-sm font-bold text-[var(--pocket-text)] tabular-nums">
                          {formatCNY(data.summary.actualExpenseCents, { compact: true })}
                        </span>
                      </div>
                    </div>
                    <ul className="space-y-2.5">
                      {data.categoryBreakdown.map((item) => (
                        <li key={item.categoryId} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-2 text-[var(--pocket-text)]">
                              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                              {item.name}
                            </span>
                            <span className="font-semibold text-[var(--pocket-text)] tabular-nums">
                              {formatCNY(item.spentCents)}{' '}
                              <span className="font-normal text-[var(--pocket-muted)]">({item.sharePercent}%)</span>
                            </span>
                          </div>
                          <div className="h-1 overflow-hidden rounded-full bg-[var(--pocket-subtle)]">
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
              <section className="pocket-card-lg p-5 shadow-xs">
                <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">分类预算使用率</h2>
                <p className="mb-4 text-xs text-[var(--pocket-muted)]">实时对照每类计划预算、实际支出与剩余金额</p>
                <div className="space-y-3">
                  {data.budgetUsage.map((item) => {
                    const pct = Math.min(100, item.usagePercent)
                    const over = item.usagePercent > 100
                    return (
                      <div key={item.categoryId} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-medium text-[var(--pocket-text)]">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                            {item.name}
                            {over && (
                              <span className="rounded-[6px] bg-[#D96B70]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#D96B70]">
                                超支
                              </span>
                            )}
                          </span>
                          <span className="tabular-nums text-[var(--pocket-muted)]">
                            <strong className={over ? 'text-[#D96B70]' : 'text-[var(--pocket-text)]'}>
                              {formatCNY(item.spentCents, { compact: true })}
                            </strong>{' '}
                            / {formatCNY(item.plannedCents, { compact: true })} ({item.usagePercent}%)
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-[var(--pocket-subtle)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: over ? '#D96B70' : item.color,
                            }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            </div>

            {/* 周期资金流向条 + 周一至周日消费节奏 */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section aria-label="周期资金流向" className="pocket-card-lg flex flex-col justify-between p-5 shadow-xs">
                <div>
                  <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">本周期资金流向</h2>
                  <p className="mb-4 text-xs text-[var(--pocket-muted)]">
                    基于实际到账收入与真实流水的去向拆解（固定开支 / 弹性消费 / 储蓄沉淀 / 留存现金）
                  </p>

                  <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-[var(--pocket-subtle)]">
                    {insights.cashflow.fixedSpentCents > 0 && (
                      <div
                        className="h-full bg-[#183B2D] dark:bg-[#2F9B72]"
                        style={{
                          width: `${(insights.cashflow.fixedSpentCents / insights.cashflow.inflowBase) * 100}%`,
                        }}
                      />
                    )}
                    {insights.cashflow.flexSpentCents > 0 && (
                      <div
                        className="h-full bg-[#D8A64C]"
                        style={{
                          width: `${(insights.cashflow.flexSpentCents / insights.cashflow.inflowBase) * 100}%`,
                        }}
                      />
                    )}
                    {insights.cashflow.actualSavedCents > 0 && (
                      <div
                        className="h-full bg-[#5D96D2]"
                        style={{
                          width: `${(insights.cashflow.actualSavedCents / insights.cashflow.inflowBase) * 100}%`,
                        }}
                      />
                    )}
                    {insights.cashflow.remainingCashCents > 0 && (
                      <div
                        className="h-full bg-[#2F9B72]/35"
                        style={{
                          width: `${(insights.cashflow.remainingCashCents / insights.cashflow.inflowBase) * 100}%`,
                        }}
                      />
                    )}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3">
                      <p className="flex items-center gap-1.5 text-[var(--pocket-muted)]">
                        <span className="h-2 w-2 rounded-full bg-[#183B2D] dark:bg-[#2F9B72]" />
                        固定开支
                      </p>
                      <p className="mt-1 text-sm font-bold text-[var(--pocket-text)]">
                        {formatCNY(insights.cashflow.fixedSpentCents)}
                      </p>
                    </div>
                    <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3">
                      <p className="flex items-center gap-1.5 text-[var(--pocket-muted)]">
                        <span className="h-2 w-2 rounded-full bg-[#D8A64C]" />
                        弹性与兴趣支出
                      </p>
                      <p className="mt-1 text-sm font-bold text-[var(--pocket-text)]">
                        {formatCNY(insights.cashflow.flexSpentCents)}
                      </p>
                    </div>
                    <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3">
                      <p className="flex items-center gap-1.5 text-[var(--pocket-muted)]">
                        <span className="h-2 w-2 rounded-full bg-[#5D96D2]" />
                        实际储蓄沉淀
                      </p>
                      <p className="mt-1 text-sm font-bold text-[#5D96D2]">
                        {formatCNY(insights.cashflow.actualSavedCents)}
                      </p>
                    </div>
                    <div className="rounded-[12px] bg-[var(--pocket-subtle)] p-3">
                      <p className="flex items-center gap-1.5 text-[var(--pocket-muted)]">
                        <span className="h-2 w-2 rounded-full bg-[#2F9B72]/50" />
                        当期留存现金
                      </p>
                      <p className="mt-1 text-sm font-bold text-[#2F9B72]">
                        {formatCNY(insights.cashflow.remainingCashCents)}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              <section aria-label="每周消费节奏" className="pocket-card-lg p-5 shadow-xs">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--pocket-text)]">周一至周日消费节奏</h2>
                    <p className="text-xs text-[var(--pocket-muted)]">
                      周末消费占比 <strong className="text-[var(--pocket-text)]">{insights.weekendSharePct}%</strong> · 橙色为周末消费柱
                    </p>
                  </div>
                </div>
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={insights.weekdayData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} />
                      <YAxis tick={{ fontSize: 11, fill: axisColor }} />
                      <Tooltip
                        formatter={(val: number) => [`¥${val.toFixed(2)}`, '累计支出']}
                        contentStyle={tooltipStyle}
                      />
                      <Bar dataKey="yuan" radius={[6, 6, 0, 0]} maxBarSize={32}>
                        {insights.weekdayData.map((entry) => (
                          <Cell
                            key={entry.label}
                            fill={entry.isWeekend ? '#D8A64C' : isDark ? '#45B88B' : '#183B2D'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>

            {/* 4 & 5. 工资周期对比（含收入/支出/储蓄/结余）& 储蓄变化趋势 */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="pocket-card-lg p-5 shadow-xs">
                <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">工资周期对比（近 6 周期）</h2>
                <p className="mb-4 text-xs text-[var(--pocket-muted)]">实际收入、实际支出、实际储蓄与周期结余</p>
                <div className="h-64 w-full">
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
                      <Bar dataKey="incomeYuan" name="实际收入" fill="#2F9B72" radius={[5, 5, 0, 0]} maxBarSize={28} />
                      <Bar
                        dataKey="expenseYuan"
                        name="实际支出"
                        fill={isDark ? '#8D9A93' : '#242824'}
                        radius={[5, 5, 0, 0]}
                        maxBarSize={28}
                      />
                      <Bar dataKey="savingsYuan" name="实际储蓄" fill="#5D96D2" radius={[5, 5, 0, 0]} maxBarSize={28} />
                      <Line
                        type="monotone"
                        dataKey="surplusYuan"
                        name="周期结余"
                        stroke="#D8A64C"
                        strokeWidth={2}
                        dot={{ r: 3.5, fill: '#D8A64C' }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="pocket-card-lg p-5 shadow-xs">
                <h2 className="mb-1 text-base font-semibold text-[var(--pocket-text)]">储蓄变化趋势</h2>
                <p className="mb-4 text-xs text-[var(--pocket-muted)]">各工资周期计划储蓄、当期实存与累计资产</p>
                <div className="h-64 w-full">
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
                        fill={isDark ? '#27342F' : '#E3E7E2'}
                        radius={[5, 5, 0, 0]}
                        maxBarSize={32}
                      />
                      <Bar
                        dataKey="savingsYuan"
                        name="当期实存"
                        fill="#2F9B72"
                        radius={[5, 5, 0, 0]}
                        maxBarSize={32}
                      />
                      <Line
                        type="monotone"
                        dataKey="cumulativeSavingsYuan"
                        name="累计储蓄"
                        stroke="#5D96D2"
                        strokeWidth={2.5}
                        dot={{ r: 4, fill: '#5D96D2' }}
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
