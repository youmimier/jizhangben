/**
 * Android 通知 / 银行短信 / 支付宝 / 微信支付 自动解析与规则学习引擎
 *
 * 特点：
 * - 纯本地确定性解析，零网络依赖，保护金融隐私
 * - 支持中国主流银行短信、支付宝付款/收款通知、微信支付通知及口语快记
 * - 自动匹配用户已有账户（如 招行储蓄卡 / 支付宝 / 微信零钱 / 信用卡）
 * - 支持「自定义商户规则库」，优先于内置词库生效，越用越准
 * - 内置 2 分钟防重复入账指纹，避免 Android 通知重复触发或短信+App 双重记账
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { createAccount, listAccountsWithBalances, type AccountWithBalance } from '@/services/accountService'
import { createTransaction } from '@/services/transactionService'
import { todayKey } from '@/utils/date'
import { matchCategoryByText } from '@/utils/smartInput'
import { toCents } from '@/utils/money'
import type { Category, DateKey, Transaction, TransactionType } from '@/types/models'

export interface AutoCategoryRule {
  id: string
  /** 商户或通知关键词（不区分大小写） */
  keyword: string
  /** 指定收支类型，不指定则跟随通知解析结果 */
  type?: 'expense' | 'income'
  categoryId: string
  /** 可选：自动归属到指定账户 */
  accountId?: string | null
  createdAt: string
}

export interface ParsedPaymentNotification {
  rawText: string
  source: 'alipay' | 'wechat' | 'bank' | 'generic'
  sourceLabel: string
  type: TransactionType
  amountCents: number
  merchant: string
  note: string
  date: DateKey
  time: string | null
  accountId: string
  accountName: string
  toAccountId: string | null
  toAccountName: string | null
  categoryId: string | null
  categoryName: string | null
  matchedRuleKeyword: string | null
  confidence: 'high' | 'medium'
}

export interface AutoCaptureLogItem {
  id: string
  transactionId: string
  rawText: string
  sourceLabel: string
  type: TransactionType
  amountCents: number
  merchant: string
  accountName: string
  categoryName: string
  capturedAt: string
}

export interface CaptureQueryParams {
  text?: string
  amount?: string
  merchant?: string
  note?: string
  account?: string
  toAccount?: string
  category?: string
  type?: string
  date?: string
  auto?: boolean
}

const RULES_KEY = 'moneyflow:auto-rules:v1'
const LOGS_KEY = 'moneyflow:auto-capture-logs:v1'
const DEDUP_KEY = 'moneyflow:auto-capture-dedup:v1'
const DEDUP_WINDOW_MS = 120_000

const BANK_ALIASES: Array<{ keywords: string[]; canonical: string }> = [
  { keywords: ['招商银行', '招行', 'cmb', '掌上生活'], canonical: '招行' },
  { keywords: ['工商银行', '工行', 'icbc'], canonical: '工行' },
  { keywords: ['建设银行', '建行', 'ccb'], canonical: '建行' },
  { keywords: ['农业银行', '农行', 'abc'], canonical: '农行' },
  { keywords: ['中国银行', '中行', 'boc'], canonical: '中行' },
  { keywords: ['交通银行', '交行'], canonical: '交行' },
  { keywords: ['浦发银行', '浦发'], canonical: '浦发' },
  { keywords: ['中信银行', '中信'], canonical: '中信' },
  { keywords: ['平安银行', '平安'], canonical: '平安' },
  { keywords: ['民生银行', '民生'], canonical: '民生' },
  { keywords: ['光大银行', '光大'], canonical: '光大' },
  { keywords: ['兴业银行', '兴业'], canonical: '兴业' },
  { keywords: ['广发银行', '广发'], canonical: '广发' },
  { keywords: ['邮储银行', '邮政储蓄', '邮储'], canonical: '邮储' },
  { keywords: ['支付宝', '花呗', '余额宝', 'alipay'], canonical: '支付宝' },
  { keywords: ['微信支付', '微信零钱', '财付通', '微信', 'wechat'], canonical: '微信' },
  { keywords: ['云闪付', '数字人民币', '小米钱包', 'QQ钱包', '抖音支付', '美团支付'], canonical: '银行卡' },
]

const EXPENSE_HINTS = [
  '支付',
  '付款',
  '消费',
  '支出',
  '扣款',
  '扣费',
  '已付',
  '买单',
  '交易金额',
  '快捷支付',
  '刷卡',
  '代扣',
  '花了',
]

const INCOME_HINTS = [
  '收款',
  '收入',
  '入账',
  '到账',
  '转入',
  '退款',
  '退回',
  '返现',
  '工资',
  '奖金',
  '报销',
  '收益',
  '利息',
  '发薪',
  '红包',
]

const TRANSFER_HINTS = ['转账给', '内部转账', '还信用卡', '零钱提现', '提现到', '转至']

/* ------------------------------------------------------------------ */
/* 自定义规则库 & 日志持久化                                             */
/* ------------------------------------------------------------------ */

export function listAutoRules(): AutoCategoryRule[] {
  try {
    const raw = localStorage.getItem(RULES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AutoCategoryRule[]) : []
  } catch {
    return []
  }
}

export function saveAutoRule(input: {
  keyword: string
  categoryId: string
  type?: 'expense' | 'income'
  accountId?: string | null
}): AutoCategoryRule {
  const keyword = input.keyword.trim()
  if (!keyword) throw new Error('请输入商户或关键词')
  if (!input.categoryId) throw new Error('请选择目标分类')

  const rules = listAutoRules()
  const lower = keyword.toLowerCase()
  const existingIdx = rules.findIndex((r) => r.keyword.toLowerCase() === lower)
  const record: AutoCategoryRule = {
    id: existingIdx >= 0 ? rules[existingIdx].id : newId(),
    keyword,
    type: input.type,
    categoryId: input.categoryId,
    accountId: input.accountId || null,
    createdAt: new Date().toISOString(),
  }

  if (existingIdx >= 0) rules[existingIdx] = record
  else rules.unshift(record)

  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(rules.slice(0, 100)))
  } catch {
    // ignore storage quota errors
  }
  return record
}

export function deleteAutoRule(id: string): void {
  const next = listAutoRules().filter((r) => r.id !== id)
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(next))
  } catch {
    // ignore
  }
}

export function listAutoCaptureLogs(): AutoCaptureLogItem[] {
  try {
    const raw = localStorage.getItem(LOGS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AutoCaptureLogItem[]) : []
  } catch {
    return []
  }
}

function appendCaptureLog(item: AutoCaptureLogItem): void {
  const logs = [item, ...listAutoCaptureLogs()].slice(0, 30)
  try {
    localStorage.setItem(LOGS_KEY, JSON.stringify(logs))
  } catch {
    // ignore
  }
}

export function clearAutoCaptureLogs(): void {
  try {
    localStorage.removeItem(LOGS_KEY)
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------------ */
/* 解析辅助函数                                                         */
/* ------------------------------------------------------------------ */

function detectSource(text: string): { source: ParsedPaymentNotification['source']; label: string } {
  const lower = text.toLowerCase()
  if (lower.includes('支付宝') || lower.includes('花呗') || lower.includes('余额宝') || lower.includes('alipay')) {
    return { source: 'alipay', label: '支付宝' }
  }
  if (lower.includes('微信') || lower.includes('财付通') || lower.includes('wechat')) {
    return { source: 'wechat', label: '微信支付' }
  }
  for (const bank of BANK_ALIASES) {
    if (bank.canonical === '支付宝' || bank.canonical === '微信') continue
    if (bank.keywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      return { source: 'bank', label: `${bank.canonical}通知` }
    }
  }
  if (/银行|尾号\d{4}|储蓄卡|信用卡/.test(text)) {
    return { source: 'bank', label: '银行通知' }
  }
  return { source: 'generic', label: '快捷识别' }
}

/** 剥离“余额 11,000.00元”等尾随余额片段，防止误把账户余额当作消费金额 */
function stripBalanceTail(text: string): string {
  return text
    .replace(/(?:活期|可用|当前|账户)?余额[为是：:\s]*(?:人民币|RMB|CNY|[¥￥])?\s*[\d,]+(?:\.\d{1,2})?\s*元?/gi, ' ')
    .replace(/(?:尾号|卡号|账户)\s*\d{4,6}/g, ' ')
}

function extractAmountCents(text: string): number | null {
  const cleaned = stripBalanceTail(text)

  // 1. 优先匹配带明确支付/金额语义的数字
  const semanticPatterns = [
    /(?:消费|支出|支付了?|付款|扣款|扣费|已付|交易金额|收款|收入|入账|到账|转账|转出|转入|提现|金额|人民币|RMB|CNY|[¥￥])[为是：:\s]*[+＋-－]?\s*(?:人民币|RMB|CNY|[¥￥])?\s*([\d,]+(?:\.\d{1,2})?)\s*元?/i,
    /[¥￥]\s*([\d,]+(?:\.\d{1,2})?)/,
    /([\d,]+(?:\.\d{1,2})?)\s*(?:元|块|RMB|CNY)/i,
  ]

  for (const pattern of semanticPatterns) {
    const match = cleaned.match(pattern)
    if (match?.[1]) {
      const normalized = match[1].replace(/,/g, '')
      const cents = toCents(normalized)
      if (cents !== null && cents > 0) return cents
    }
  }

  // 2. 兜底取最后一个纯数字（避开日期与时间）
  const noDateTime = cleaned
    .replace(/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}[日号]?/g, ' ')
    .replace(/\d{1,2}月\d{1,2}[日号]?/g, ' ')
    .replace(/\d{1,2}[:时]\d{2}(?:[:分]\d{2})?/g, ' ')
  const nums = [...noDateTime.matchAll(/(?:^|\s)([\d,]+(?:\.\d{1,2})?)(?=\s|$)/g)]
  for (let i = nums.length - 1; i >= 0; i -= 1) {
    const cents = toCents(nums[i][1].replace(/,/g, ''))
    if (cents !== null && cents > 0) return cents
  }

  return null
}

function extractDateAndTime(text: string, fallbackDate: DateKey): { date: DateKey; time: string | null } {
  const [baseYear] = fallbackDate.split('-').map(Number)
  let date: DateKey = fallbackDate

  const fullMatch = text.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?/)
  if (fullMatch) {
    const m = Number(fullMatch[2])
    const d = Number(fullMatch[3])
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      date = `${fullMatch[1]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    }
  } else {
    const mdMatch = text.match(/(\d{1,2})月(\d{1,2})[日号]/)
    if (mdMatch) {
      const m = Number(mdMatch[1])
      const d = Number(mdMatch[2])
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        date = `${baseYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      }
    }
  }

  let time: string | null = null
  const timeMatch = text.match(/(\d{1,2})[:时](\d{2})/)
  if (timeMatch) {
    const hh = Number(timeMatch[1])
    const mm = Number(timeMatch[2])
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    }
  }

  return { date, time }
}

function extractMerchant(text: string): string {
  const cleaned = stripBalanceTail(text)
    .replace(/【[^】]+】/g, ' ')
    .replace(/\[[^\]]+\]/g, ' ')

  // 常见支付/银行商户结构模式
  const merchantPatterns = [
    /(?:收款方|商户|商家|对方|交易对方)[：:\s]*([^\s,，。；;()（）]{2,24})/,
    /向([^\s,，。；;]{2,20}?)(?:付款|支付|转账)/,
    /在([^\s,，。；;]{2,20}?)(?:快捷支付|扫码|刷卡|消费|支付|支出)/,
    /(?:消费|支出|支付|付款)[^()（）\n]{0,16}[(（]([^()（）]{2,24})[)）]/,
    /(?:收入|入账)[(（]([^()（）]{2,20})[)）]/,
  ]

  for (const pattern of merchantPatterns) {
    const m = cleaned.match(pattern)
    if (m?.[1]) {
      const candidate = m[1].replace(/[人民币RMB元¥￥\d.,]+$/gi, '').trim()
      if (candidate.length >= 2) return candidate
    }
  }

  // 清理噪声词后保留简洁描述
  const stripped = cleaned
    .replace(/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}[日号]?/g, ' ')
    .replace(/\d{1,2}月\d{1,2}[日号]?/g, ' ')
    .replace(/\d{1,2}[:时]\d{2}(?:[:分]\d{2})?/g, ' ')
    .replace(/(?:人民币|RMB|CNY|[¥￥])?\s*[+＋-－]?\s*[\d,]+(?:\.\d{1,2})?\s*(?:元|块)?/gi, ' ')
    .replace(
      /(?:支付宝|微信支付凭证|微信支付|微信零钱|成功支付|已支付|使用花呗支付了?|储蓄卡|信用卡|账户|您|你|于|的|了|快捷支付|扫码支付|消费支出|消费|支出|支付|付款|收款|收入|入账|到账|银行|银行卡)/g,
      ' ',
    )
    .replace(/[,，。；;：:！!（）()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return stripped.slice(0, 24)
}

function matchAccount(
  text: string,
  accounts: AccountWithBalance[],
  explicitHint?: string,
): AccountWithBalance | null {
  if (accounts.length === 0) return null
  const defaultAcc = accounts.find((a) => a.isDefault) ?? accounts[0]
  const targetText = `${explicitHint ?? ''} ${text}`.toLowerCase()

  // 0. 银行卡 4 位尾号精准匹配（如短信含「尾号5678」且用户建了「招行5678」）
  const tailMatch = targetText.match(/(?:尾号|卡号|账户|[(（])\s*(\d{4})/)
  if (tailMatch?.[1]) {
    const byTail = accounts.find((acc) => acc.name.includes(tailMatch[1]))
    if (byTail) return byTail
  }

  // 1. 直接精确命中用户账户名称（长名称优先）
  const sorted = [...accounts].sort((a, b) => b.name.length - a.name.length)
  for (const acc of sorted) {
    if (acc.name && targetText.includes(acc.name.toLowerCase())) {
      return acc
    }
  }

  // 2. 通过银行/支付渠道别名匹配用户账户名（明确命中某渠道但用户未建对应账户时，直接归默认账户，避免把微信错配到支付宝）
  let detectedChannel = false
  for (const alias of BANK_ALIASES) {
    if (alias.keywords.some((kw) => targetText.includes(kw.toLowerCase()))) {
      detectedChannel = true
      const found = accounts.find((acc) => {
        const nameLower = acc.name.toLowerCase()
        return (
          nameLower.includes(alias.canonical.toLowerCase()) ||
          alias.keywords.some((kw) => nameLower.includes(kw.toLowerCase()))
        )
      })
      if (found) return found
    }
  }

  // 3. 未识别到具体品牌时，按卡种类型兜底匹配
  if (!detectedChannel) {
    if (/信用卡|白条/.test(targetText)) {
      const credit = accounts.find((a) => a.type === 'credit')
      if (credit) return credit
    }
    if (/储蓄卡|银行|借记卡/.test(targetText)) {
      const bank = accounts.find((a) => a.type === 'bank')
      if (bank) return bank
    }
  }

  return defaultAcc
}

function detectType(text: string, explicitType?: string): TransactionType {
  if (explicitType === 'expense' || explicitType === 'income' || explicitType === 'transfer') {
    return explicitType
  }
  const hasTransfer = TRANSFER_HINTS.some((kw) => text.includes(kw))
  if (hasTransfer) return 'transfer'

  // 退款/退回/返现优先级高于「消费/支付」（防止「消费退款 38.5元」被误判为支出）
  if (/退款|退回|退还|返现|退税/.test(text)) return 'income'

  // 优先检查明确收支词（注意：收款方属于支出通知里的字段，需排除“收款方”）
  const textWithoutPayee = text.replace(/收款方/g, '')
  const hasIncome = INCOME_HINTS.some((kw) => textWithoutPayee.includes(kw))
  const hasExpense = EXPENSE_HINTS.some((kw) => textWithoutPayee.includes(kw))

  if (hasIncome && !hasExpense) return 'income'
  if (hasExpense) return 'expense'
  if (/[+＋]\s*[\d,.]+/.test(textWithoutPayee)) return 'income'
  return 'expense'
}

/* ------------------------------------------------------------------ */
/* 核心解析入口：单条 & 批量                                             */
/* ------------------------------------------------------------------ */

export function parsePaymentNotification(
  rawText: string,
  categories: Category[],
  accounts: AccountWithBalance[],
  options: {
    baseToday?: DateKey
    rules?: AutoCategoryRule[]
    explicitAccount?: string
    explicitToAccount?: string
    explicitType?: string
    explicitMerchant?: string
    explicitAmount?: string
    explicitDate?: DateKey
  } = {},
): ParsedPaymentNotification | null {
  const trimmed = rawText.trim()
  const baseToday = options.baseToday ?? todayKey()
  const amountCents = options.explicitAmount
    ? toCents(options.explicitAmount.replace(/,/g, ''))
    : extractAmountCents(trimmed)
  if (!amountCents || amountCents <= 0) return null

  const { source, label: sourceLabel } = detectSource(trimmed || options.explicitAccount || '')
  const { date: parsedDate, time } = extractDateAndTime(trimmed, baseToday)
  const date = options.explicitDate || parsedDate
  const merchant = (options.explicitMerchant?.trim() || extractMerchant(trimmed)).trim()
  let type = detectType(trimmed, options.explicitType)

  // 匹配自定义规则（商户/通知关键词优先）
  const rules = options.rules ?? listAutoRules()
  const matchHaystack = `${merchant} ${trimmed}`.toLowerCase()
  const matchedRule = rules.find((r) => r.keyword && matchHaystack.includes(r.keyword.toLowerCase()))

  if (matchedRule?.type && !options.explicitType) {
    type = matchedRule.type
  }

  // 匹配账户
  let account =
    (matchedRule?.accountId ? accounts.find((a) => a.id === matchedRule.accountId) : null) ??
    matchAccount(trimmed, accounts, options.explicitAccount)
  if (!account) {
    account = accounts[0] ?? {
      id: 'account-default',
      name: '默认账户',
      type: 'cash',
      color: '#00A86B',
      currency: 'CNY',
      initialBalanceCents: 0,
      balanceCents: 0,
      isDefault: true,
      createdAt: '',
    }
  }

  // 转账目标账户检测（如果只有 1 个账户或识别不到第二个账户，自动降级为支出，避免报错阻断自动记账）
  let toAccount: AccountWithBalance | null = null
  if (type === 'transfer') {
    if (options.explicitToAccount) {
      toAccount = matchAccount(options.explicitToAccount, accounts)
    } else {
      const toPart = trimmed.match(/(?:向|转至|提现到|转账给)([^\s,，。；;]{2,12})/)?.[1]
      if (toPart) {
        const candidate = matchAccount(toPart, accounts)
        if (candidate && candidate.id !== account.id) toAccount = candidate
      }
    }
    if (!toAccount || toAccount.id === account.id) {
      type = 'expense'
      toAccount = null
    }
  }

  // 匹配分类
  let category: Category | null = null
  if (type !== 'transfer') {
    if (matchedRule) {
      const ruleCat = categories.find((c) => c.id === matchedRule.categoryId && c.type === type && c.isActive)
      if (ruleCat) category = ruleCat
    }
    if (!category) {
      category = matchCategoryByText(`${merchant} ${trimmed}`, type, categories)
    }
  }

  const note = merchant || (type === 'transfer' ? `${account.name} → ${toAccount?.name ?? ''}` : sourceLabel)

  return {
    rawText: trimmed || note,
    source,
    sourceLabel,
    type,
    amountCents,
    merchant: merchant || sourceLabel,
    note,
    date,
    time,
    accountId: account.id,
    accountName: account.name,
    toAccountId: toAccount?.id ?? null,
    toAccountName: toAccount?.name ?? null,
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    matchedRuleKeyword: matchedRule?.keyword ?? null,
    confidence: source !== 'generic' || Boolean(matchedRule) ? 'high' : 'medium',
  }
}

/** 批量解析多行短信/通知文本（空行或每行一条） */
export function parseBatchNotifications(
  multilineText: string,
  categories: Category[],
  accounts: AccountWithBalance[],
  baseToday: DateKey = todayKey(),
): ParsedPaymentNotification[] {
  const lines = multilineText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const rules = listAutoRules()
  const results: ParsedPaymentNotification[] = []
  for (const line of lines) {
    const parsed = parsePaymentNotification(line, categories, accounts, { baseToday, rules })
    if (parsed) results.push(parsed)
  }
  return results
}

/* ------------------------------------------------------------------ */
/* 防重复指纹 & 自动入账执行                                             */
/* ------------------------------------------------------------------ */

function buildDedupKey(parsed: ParsedPaymentNotification): string {
  return [
    parsed.date,
    parsed.type,
    parsed.amountCents,
    parsed.accountId,
    parsed.merchant.toLowerCase().slice(0, 16),
  ].join('|')
}

/** 跨通道防重指纹（防止“支付宝/微信识屏”与“银行扣款短信”在 90 秒内对同一笔付款记两次） */
function buildCrossChannelKey(parsed: ParsedPaymentNotification): string {
  return `xc|${parsed.date}|${parsed.type}|${parsed.amountCents}`
}

const CROSS_CHANNEL_WINDOW_MS = 90_000

function isDuplicateRecent(fingerprint: string, crossKey: string, nowMs = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(DEDUP_KEY)
    const map: Record<string, number> = raw ? JSON.parse(raw) : {}
    const prevExact = map[fingerprint]
    if (typeof prevExact === 'number' && nowMs - prevExact < DEDUP_WINDOW_MS) return true
    const prevCross = map[crossKey]
    if (typeof prevCross === 'number' && nowMs - prevCross < CROSS_CHANNEL_WINDOW_MS) return true
    return false
  } catch {
    return false
  }
}

function recordDedup(fingerprint: string, crossKey: string, nowMs = Date.now()): void {
  try {
    const raw = localStorage.getItem(DEDUP_KEY)
    const map: Record<string, number> = raw ? JSON.parse(raw) : {}
    for (const [k, ts] of Object.entries(map)) {
      if (nowMs - ts > DEDUP_WINDOW_MS * 2) delete map[k]
    }
    map[fingerprint] = nowMs
    map[crossKey] = nowMs
    localStorage.setItem(DEDUP_KEY, JSON.stringify(map))
  } catch {
    // ignore
  }
}

export interface CommitCaptureResult {
  status: 'saved' | 'duplicate'
  transaction?: Transaction
  parsed: ParsedPaymentNotification
}

export async function commitCapturedPayment(
  parsed: ParsedPaymentNotification,
  options: { skipDedup?: boolean } = {},
): Promise<CommitCaptureResult> {
  const fp = buildDedupKey(parsed)
  const crossKey = buildCrossChannelKey(parsed)
  if (!options.skipDedup && isDuplicateRecent(fp, crossKey)) {
    return { status: 'duplicate', parsed }
  }

  const tx = await createTransaction({
    type: parsed.type,
    amountCents: parsed.amountCents,
    categoryId: parsed.type === 'transfer' ? null : parsed.categoryId,
    accountId: parsed.accountId,
    toAccountId: parsed.type === 'transfer' ? parsed.toAccountId : null,
    date: parsed.date,
    time: parsed.time,
    note: parsed.note,
    budgetImpact: parsed.type === 'expense',
  })

  recordDedup(fp, crossKey)
  appendCaptureLog({
    id: newId(),
    transactionId: tx.id,
    rawText: parsed.rawText,
    sourceLabel: parsed.sourceLabel,
    type: parsed.type,
    amountCents: parsed.amountCents,
    merchant: parsed.merchant,
    accountName: parsed.accountName,
    categoryName: parsed.categoryName ?? (parsed.type === 'transfer' ? '转账' : '未分类'),
    capturedAt: new Date().toISOString(),
  })

  return { status: 'saved', transaction: tx, parsed }
}

/**
 * 解析并处理来自 Android MacroDroid / Tasker / 快捷指令 的 URL 自动记账参数。
 * 示例：
 *   /?capture=1&auto=1&text=【招商银行】您账户1234消费人民币38.50元（星巴克）
 *   /?capture=1&auto=1&amount=38.5&merchant=星巴克&account=支付宝
 */
export async function parseCaptureFromQuery(
  query: CaptureQueryParams,
): Promise<ParsedPaymentNotification | null> {
  const [categories, accounts] = await Promise.all([
    db.categories.toArray(),
    listAccountsWithBalances(),
  ])

  const combinedText = [query.text, query.merchant, query.note].filter(Boolean).join(' ').trim()
  return parsePaymentNotification(combinedText, categories, accounts, {
    explicitAmount: query.amount,
    explicitMerchant: query.merchant || query.note,
    explicitAccount: query.account,
    explicitToAccount: query.toAccount,
    explicitType: query.type,
    explicitDate: query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : undefined,
  })
}

export const SAMPLE_NOTIFICATIONS: Array<{ label: string; text: string }> = [
  {
    label: '支付宝付款',
    text: '支付宝：向瑞幸咖啡付款19.90元，付款方式：余额宝',
  },
  {
    label: '招行消费短信',
    text: '【招商银行】您账户1234于12月13日12:30在星巴克快捷支付消费人民币38.50元，余额11,000.00元。',
  },
  {
    label: '微信支付',
    text: '微信支付凭证：已支付¥42.00，收款方：美团外卖',
  },
  {
    label: '工资入账',
    text: '【工商银行】您尾号8888储蓄卡收入(工资)8,500.00元',
  },
]

/** 一键配齐常用多账户（支付宝 / 微信零钱 / 银行卡），幂等跳过已存在的账户 */
export async function setupQuickAccountKit(): Promise<number> {
  const existing = await listAccountsWithBalances()
  const existingNames = new Set(existing.map((a) => a.name.trim().toLowerCase()))
  const presets: Array<{ name: string; type: 'bank' | 'ewallet'; color: string }> = [
    { name: '支付宝', type: 'ewallet', color: '#00A3C4' },
    { name: '微信零钱', type: 'ewallet', color: '#00A86B' },
    { name: '银行卡', type: 'bank', color: '#2F80ED' },
  ]
  let created = 0
  for (const item of presets) {
    if (existingNames.has(item.name.toLowerCase())) continue
    await createAccount({
      name: item.name,
      type: item.type,
      color: item.color,
      initialBalanceCents: 0,
    })
    created += 1
  }
  return created
}
