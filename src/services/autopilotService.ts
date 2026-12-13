/**
 * 懒人自动驾驶引擎（Autopilot Lazy Finance Engine）
 *
 * 解决普通记账软件对懒人「不科学、不便捷、不智能」的三大根源：
 * 1. 科学「今日安心花」（Safe-to-Spend）：
 *    - 有预算时：扣除待付计划支出后，按剩余天数算出每天能安心花多少钱 + 红绿灯节奏提示。
 *    - 没设预算时：绝不制造 `-¥833.50` 恐吓负数！自动根据历史消费/收入推演温和参考线，一键采纳智能预算。
 * 2. 时段自适应「1 点即记」懒人胶囊：
 *    - 学习用户 90 天高频消费习惯，并按当前时段（早/午/下午/晚）自动排前 4 笔，0.3 秒一键直记无需进表单。
 * 3. 智能账户匹配：
 *    - 根据自然语言或口语中的账户词自动绑定对应资金账户。
 */

import { daysInMonth } from '@/utils/date'
import { formatCents } from '@/utils/money'
import type { Account, Category, MonthKey, Transaction } from '@/types/models'

export type PaceTone = 'calm' | 'watch' | 'alert'

export interface SafeToSpendInsight {
  hasBudget: boolean
  tone: PaceTone
  /** 今日安心花（有预算时为剩余日均可用，无预算时为自动推算的参考日均） */
  dailySafeCents: number
  /** 今日已花 */
  todaySpentCents: number
  /** 简短一句大白话状态提示（直接给懒人看，零术语） */
  headline: string
  /** 辅助短标签（如 "节奏很稳" / "今日安心花 ¥85"） */
  badge: string
  /** 没设预算时自动推算的合理月预算（分），供一键开启 */
  recommendedBudgetCents: number
}

export interface SafeToSpendInput {
  month: MonthKey
  monthBudgetCents: number
  actualExpenseCents: number
  plannedPendingCents: number
  availableToSpendCents: number
  monthIncomeCents: number
  todaySpentCents: number
  projectedExpenseCents: number
  symbol: string
  now?: Date
}

/** 向上取整到整百元，让自动预算建议自然整洁 */
function roundToHundredYuan(cents: number): number {
  const yuan = Math.max(1000, Math.ceil(cents / 100 / 100) * 100)
  return yuan * 100
}

/** 计算面向懒人的科学「今日安心花」与无焦虑状态提示 */
export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendInsight {
  const now = input.now ?? new Date()
  const totalDays = daysInMonth(input.month)
  const [y, m] = input.month.split('-').map(Number)
  const isCurrentMonth = now.getFullYear() === y && now.getMonth() + 1 === m
  const elapsedDays = isCurrentMonth ? Math.max(1, Math.min(totalDays, now.getDate())) : totalDays
  const remainingDays = isCurrentMonth ? Math.max(1, totalDays - elapsedDays + 1) : 1

  const sym = input.symbol
  const fmt = (c: number) => formatCompactYuan(c, sym)

  if (input.monthBudgetCents > 0) {
    const remainingPool = Math.max(0, input.availableToSpendCents)
    const dailySafeCents = Math.floor(remainingPool / remainingDays)
    const expectedSpent = Math.round((input.monthBudgetCents * elapsedDays) / totalDays)
    const diff = expectedSpent - input.actualExpenseCents

    if (input.availableToSpendCents <= 0) {
      return {
        hasBudget: true,
        tone: 'alert',
        dailySafeCents: 0,
        todaySpentCents: input.todaySpentCents,
        badge: '已超本月预算',
        headline: `已超出预算 ${fmt(Math.abs(input.availableToSpendCents))}，剩余 ${remainingDays} 天尽量减少非必要支出`,
        recommendedBudgetCents: input.monthBudgetCents,
      }
    }

    const paceRatio = input.actualExpenseCents / Math.max(1, expectedSpent)
    if (paceRatio <= 1.05) {
      const savedTip = diff >= 2000 ? `比计划省了 ${fmt(diff)}，` : ''
      return {
        hasBudget: true,
        tone: 'calm',
        dailySafeCents,
        todaySpentCents: input.todaySpentCents,
        badge: `今日安心花 ${fmt(dailySafeCents)}`,
        headline: `节奏很稳！${savedTip}剩余 ${remainingDays} 天每天可安心花 ${fmt(dailySafeCents)}`,
        recommendedBudgetCents: input.monthBudgetCents,
      }
    }

    if (paceRatio <= 1.28) {
      return {
        hasBudget: true,
        tone: 'watch',
        dailySafeCents,
        todaySpentCents: input.todaySpentCents,
        badge: `今日建议 ≤ ${fmt(dailySafeCents)}`,
        headline: `花得稍快了一点，接下来每天控制在 ${fmt(dailySafeCents)} 内月底就不超`,
        recommendedBudgetCents: input.monthBudgetCents,
      }
    }

    return {
      hasBudget: true,
      tone: 'alert',
      dailySafeCents,
      todaySpentCents: input.todaySpentCents,
      badge: `减速 · 日均 ≤ ${fmt(dailySafeCents)}`,
      headline: `节奏偏快，剩余 ${remainingDays} 天建议每天不超过 ${fmt(dailySafeCents)}`,
      recommendedBudgetCents: input.monthBudgetCents,
    }
  }

  // 无预算态（懒人常态）：科学推算温和参考预算，绝不出现负数恐吓
  const projected = Math.max(
    input.projectedExpenseCents,
    Math.round((input.actualExpenseCents / elapsedDays) * totalDays),
  )
  const incomeBased = input.monthIncomeCents > 0 ? Math.round(input.monthIncomeCents * 0.55) : 0
  const baseEstimate = Math.max(projected * 1.15, incomeBased, 300000)
  const recommendedBudgetCents = roundToHundredYuan(baseEstimate)
  const dailyAvgCents = Math.round(input.actualExpenseCents / elapsedDays)
  const dailySafeCents = Math.max(0, Math.floor((recommendedBudgetCents - input.actualExpenseCents) / remainingDays))

  if (input.actualExpenseCents === 0) {
    return {
      hasBudget: false,
      tone: 'calm',
      dailySafeCents: Math.floor(recommendedBudgetCents / totalDays),
      todaySpentCents: 0,
      badge: '轻松记账中',
      headline: '点下方胶囊或说一句话，0.5 秒就能记完一笔账',
      recommendedBudgetCents,
    }
  }

  return {
    hasBudget: false,
    tone: 'calm',
    dailySafeCents,
    todaySpentCents: input.todaySpentCents,
    badge: `日均 ${fmt(dailyAvgCents)}`,
    headline: `今日已花 ${fmt(input.todaySpentCents)} · 按当前节奏月底约花 ${fmt(projected)}`,
    recommendedBudgetCents,
  }
}

export interface LazyQuickChip {
  id: string
  label: string
  note: string
  amountCents: number
  categoryId: string
  accountId: string
  source: 'habit' | 'smart'
}

type DaySlot = 'morning' | 'lunch' | 'afternoon' | 'evening'

function getDaySlot(hour: number): DaySlot {
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 14) return 'lunch'
  if (hour >= 14 && hour < 18) return 'afternoon'
  return 'evening'
}

const SLOT_KEYWORDS: Record<DaySlot, string[]> = {
  morning: ['早', '咖啡', '瑞幸', '星巴克', '包子', '面包', '豆浆', '地铁', '公交', '通勤'],
  lunch: ['午', '外卖', '美团', '饿了么', '盒饭', '快餐', '食堂', '麦当劳', '肯德基', '拉面', '米线'],
  afternoon: ['奶茶', '咖啡', '瑞幸', '喜茶', '霸王茶姬', '蜜雪', '水果', '零食', '甜品', '下午茶'],
  evening: ['晚', '聚餐', '火锅', '烧烤', '打车', '滴滴', '超市', '盒马', '夜宵', '电影'],
}

const SLOT_DEFAULTS: Record<DaySlot, Array<{ note: string; amountCents: number; catName: string }>> = {
  morning: [
    { note: '早餐', amountCents: 1200, catName: '餐饮' },
    { note: '咖啡', amountCents: 1800, catName: '餐饮' },
    { note: '地铁', amountCents: 400, catName: '交通' },
    { note: '打车', amountCents: 2500, catName: '交通' },
  ],
  lunch: [
    { note: '午饭', amountCents: 2500, catName: '餐饮' },
    { note: '外卖', amountCents: 3200, catName: '餐饮' },
    { note: '咖啡', amountCents: 1800, catName: '餐饮' },
    { note: '打车', amountCents: 2200, catName: '交通' },
  ],
  afternoon: [
    { note: '咖啡', amountCents: 1990, catName: '餐饮' },
    { note: '奶茶', amountCents: 1600, catName: '餐饮' },
    { note: '零食水果', amountCents: 2000, catName: '餐饮' },
    { note: '打车', amountCents: 2200, catName: '交通' },
  ],
  evening: [
    { note: '晚饭', amountCents: 3500, catName: '餐饮' },
    { note: '打车', amountCents: 2500, catName: '交通' },
    { note: '超市', amountCents: 3000, catName: '日用品' },
    { note: '外卖', amountCents: 3200, catName: '餐饮' },
  ],
}

/**
 * 构建 4 个时段自适应「懒人 1 点即记」快捷胶囊：
 * 优先学习用户历史最常花且匹配当前时段的真实消费，不足 4 个时用当前时段高频生活场景智能补齐。
 */
export function buildLazyQuickChips(
  recentTransactions: Transaction[],
  categories: Category[],
  accounts: Account[],
  now: Date = new Date(),
): LazyQuickChip[] {
  const expenseCats = categories.filter((c) => c.type === 'expense' && c.isActive)
  const catMap = new Map(expenseCats.map((c) => [c.id, c]))
  const fallbackCat = expenseCats[0]
  const fallbackAcc = accounts.find((a) => a.isDefault) ?? accounts[0]
  if (!fallbackCat || !fallbackAcc) return []

  const slot = getDaySlot(now.getHours())
  const slotWords = SLOT_KEYWORDS[slot]

  // 1. 聚合用户真实高频支出（跳过演示数据）
  interface HabitStat {
    key: string
    note: string
    categoryId: string
    accountId: string
    count: number
    slotBoost: number
    lastAmountCents: number
    lastDate: string
  }
  const habitMap = new Map<string, HabitStat>()

  for (const tx of recentTransactions) {
    if (tx.type !== 'expense') continue
    if (tx.note.startsWith('演示')) continue
    if (!tx.categoryId || !catMap.has(tx.categoryId)) continue
    const cleanNote = tx.note.trim()
    if (!cleanNote || cleanNote.length > 10) continue

    const key = `${tx.categoryId}|${cleanNote.toLowerCase()}`
    const prev = habitMap.get(key)
    const matchesSlot = slotWords.some((w) => cleanNote.includes(w)) ? 2 : 0
    if (prev) {
      prev.count += 1
      if (tx.date >= prev.lastDate) {
        prev.lastDate = tx.date
        prev.lastAmountCents = tx.amountCents
        prev.accountId = tx.accountId || prev.accountId
      }
    } else {
      habitMap.set(key, {
        key,
        note: cleanNote,
        categoryId: tx.categoryId,
        accountId: tx.accountId || fallbackAcc.id,
        count: 1,
        slotBoost: matchesSlot,
        lastAmountCents: tx.amountCents,
        lastDate: tx.date,
      })
    }
  }

  const learned = [...habitMap.values()]
    .sort((a, b) => (b.count * 2 + b.slotBoost) - (a.count * 2 + a.slotBoost) || b.lastDate.localeCompare(a.lastDate))
    .slice(0, 4)

  const chips: LazyQuickChip[] = []
  const usedNotes = new Set<string>()

  for (const h of learned) {
    const validAcc = accounts.some((a) => a.id === h.accountId) ? h.accountId : fallbackAcc.id
    chips.push({
      id: `habit-${h.key}`,
      label: h.note,
      note: h.note,
      amountCents: h.lastAmountCents,
      categoryId: h.categoryId,
      accountId: validAcc,
      source: 'habit',
    })
    usedNotes.add(h.note)
  }

  // 2. 不足 4 个时，用当前时段精选生活胶囊补全
  for (const item of SLOT_DEFAULTS[slot]) {
    if (chips.length >= 4) break
    if (usedNotes.has(item.note)) continue
    const matchedCat =
      expenseCats.find((c) => c.name === item.catName || c.name.includes(item.catName)) ?? fallbackCat
    chips.push({
      id: `smart-${slot}-${item.note}`,
      label: item.note,
      note: item.note,
      amountCents: item.amountCents,
      categoryId: matchedCat.id,
      accountId: fallbackAcc.id,
      source: 'smart',
    })
    usedNotes.add(item.note)
  }

  return chips
}

/** 按账户关键词匹配最佳资金账户 */
export function matchAccountByHint(
  hint: string | null | undefined,
  accounts: Account[],
  fallbackId?: string | null,
): string | undefined {
  if (hint) {
    const h = hint.toLowerCase()
    const exact = accounts.find((a) => a.name.toLowerCase().includes(h))
    if (exact) return exact.id
    if (h.includes('花呗') || h.includes('余额宝') || h.includes('支付宝')) {
      const alipay = accounts.find((a) => a.name.includes('支付宝'))
      if (alipay) return alipay.id
    }
    if (h.includes('微信')) {
      const wx = accounts.find((a) => a.name.includes('微信'))
      if (wx) return wx.id
    }
    if (h.includes('银行') || h.includes('储蓄') || h.includes('招') || h.includes('工') || h.includes('建') || h.includes('农')) {
      const bank = accounts.find((a) => a.type === 'bank' || a.name.includes('银行'))
      if (bank) return bank.id
    }
    if (h.includes('信用')) {
      const credit = accounts.find((a) => a.type === 'credit')
      if (credit) return credit.id
    }
  }
  if (fallbackId && accounts.some((a) => a.id === fallbackId)) return fallbackId
  return accounts.find((a) => a.isDefault)?.id ?? accounts[0]?.id
}

/** 紧凑金额格式：整元不带 .00，角分保留简洁展示（如 ¥19.9 / ¥25） */
export function formatCompactYuan(cents: number, symbol = '¥'): string {
  const full = formatCents(cents, { symbol })
  return full.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
}
