/**
 * Android 原生 App（MoneyFlow.apk）JS 桥接层。
 *
 * 当运行在原生 Android APK 的 WebView 内时，window.MoneyFlowNative 会由 MainActivity 注入：
 * - 实时监听支付宝 / 微信 / 银行 App / 银行短信通知（即使 App 处于后台/锁屏也能持久化缓存）
 * - 回到 App 或实时收到通知时自动拉取待入账队列 → 解析金额/商户/账户/分类 → 自动写入 IndexedDB
 * - 在纯浏览器环境下所有函数安全降级为无操作（isNativeAndroidApp() === false）
 */

import { db } from '@/db/db'
import { listAccountsWithBalances } from '@/services/accountService'
import {
  commitCapturedPayment,
  parseBatchNotifications,
  parsePaymentNotification,
  setupQuickAccountKit,
  type ParsedPaymentNotification,
} from '@/services/autoCaptureService'
import type { Transaction } from '@/types/models'

export interface NativeCapturedNotification {
  id: string
  pkg: string
  title: string
  text: string
  timestamp: number
}

export interface MoneyFlowNativeBridge {
  isNativeApp(): boolean
  isSmsPermissionGranted?(): boolean
  requestSmsPermission?(): void
  isAccessibilityEnabled?(): boolean
  openAccessibilitySettings?(): void
  openAppDetailsSettings?(): void
  openAutoStartSettings?(): void
  requestPostNotifications?(): void
  isIgnoringBatteryOptimizations?(): boolean
  requestIgnoreBatteryOptimizations?(): void
  isNotificationAccessEnabled(): boolean
  openNotificationAccessSettings(): void
  drainPendingPayments(): string
  scanRecentBankSms?(days: number): string
  readClipboardText?(): string
  saveFileToDownloads?(filename: string, content: string, mimeType: string): boolean
  setSystemBarsTheme?(isDark: boolean): void
  getPendingCount(): number
  getAppVersion(): string
}

export interface NativeCaptureStatus {
  isNative: boolean
  smsGranted: boolean
  accessibilityOn: boolean
  notificationOn: boolean
  batteryExempt: boolean
}

declare global {
  interface Window {
    MoneyFlowNative?: MoneyFlowNativeBridge
    __onAndroidPaymentCaptured?: () => void
    __onAndroidShortcut?: (action: string) => void
  }
}

export function isNativeAndroidApp(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.MoneyFlowNative?.isNativeApp?.())
  } catch {
    return false
  }
}

export function isAndroidListenerEnabled(): boolean {
  try {
    return Boolean(window.MoneyFlowNative?.isNotificationAccessEnabled?.())
  } catch {
    return false
  }
}

export function openAndroidListenerSettings(): void {
  try {
    window.MoneyFlowNative?.openNotificationAccessSettings?.()
  } catch {
    // ignore outside native app
  }
}

export function getNativeCaptureStatus(): NativeCaptureStatus {
  const b = typeof window !== 'undefined' ? window.MoneyFlowNative : undefined
  if (!b?.isNativeApp?.()) {
    return { isNative: false, smsGranted: false, accessibilityOn: false, notificationOn: false, batteryExempt: true }
  }
  return {
    isNative: true,
    smsGranted: Boolean(b.isSmsPermissionGranted?.()),
    accessibilityOn: Boolean(b.isAccessibilityEnabled?.()),
    notificationOn: Boolean(b.isNotificationAccessEnabled?.()),
    batteryExempt: b.isIgnoringBatteryOptimizations ? Boolean(b.isIgnoringBatteryOptimizations()) : true,
  }
}

export function requestAndroidBatteryExemption(): void {
  try {
    window.MoneyFlowNative?.requestIgnoreBatteryOptimizations?.()
  } catch {
    // ignore
  }
}

export function syncAndroidSystemBars(isDark: boolean): void {
  try {
    window.MoneyFlowNative?.setSystemBarsTheme?.(isDark)
  } catch {
    // ignore
  }
}

/** 跨端读取剪贴板文本：Android APK 内走原生 ClipboardManager（零权限弹窗），浏览器走标准 Clipboard API */
export async function readClipboardSmart(): Promise<string> {
  try {
    const native = window.MoneyFlowNative?.readClipboardText?.()
    if (typeof native === 'string' && native.trim()) return native.trim()
  } catch {
    // fallback to web API
  }
  try {
    if (navigator.clipboard?.readText) {
      return (await navigator.clipboard.readText()).trim()
    }
  } catch {
    // ignore
  }
  return ''
}

/** 在 Android APK 内将备份文件直接保存到手机 Download/MoneyFlow 目录 */
export function saveNativeDownload(filename: string, content: string, mimeType: string): boolean {
  try {
    return Boolean(window.MoneyFlowNative?.saveFileToDownloads?.(filename, content, mimeType))
  } catch {
    return false
  }
}

export function requestAndroidSmsPermission(): void {
  try {
    window.MoneyFlowNative?.requestSmsPermission?.()
  } catch {
    // ignore
  }
}

export function openAndroidAccessibilitySettings(): void {
  try {
    window.MoneyFlowNative?.openAccessibilitySettings?.()
  } catch {
    // ignore
  }
}

export function openAndroidAppDetails(): void {
  try {
    window.MoneyFlowNative?.openAppDetailsSettings?.()
  } catch {
    // ignore
  }
}

export function openAndroidAutoStartSettings(): void {
  try {
    window.MoneyFlowNative?.openAutoStartSettings?.()
  } catch {
    // ignore
  }
}

export function requestAndroidPostNotifications(): void {
  try {
    window.MoneyFlowNative?.requestPostNotifications?.()
  } catch {
    // ignore
  }
}

function channelHintFromPackage(pkg: string): string {
  const lower = pkg.toLowerCase()
  if (lower.includes('alipay')) return '支付宝'
  if (lower.includes('tencent.mm')) return '微信支付'
  if (lower.includes('mobileqq')) return 'QQ钱包'
  if (lower.includes('unionpay')) return '云闪付'
  if (lower.includes('dcep')) return '数字人民币'
  if (lower.includes('mipay')) return '小米钱包'
  if (lower.includes('pinduoduo')) return '拼多多'
  if (lower.includes('aweme')) return '抖音'
  if (lower.includes('meituan')) return '美团'
  if (lower.includes('jingdong')) return '京东'
  if (lower.includes('taobao')) return '淘宝'
  if (lower === 'me.ele') return '饿了么'
  if (lower.includes('didi')) return '滴滴出行'
  if (lower.includes('xingin.xhs')) return '小红书'
  if (lower.includes('cmb')) return '招商银行'
  if (lower.includes('icbc')) return '工商银行'
  if (lower.includes('chinamworld.main')) return '建设银行'
  if (lower.includes('bankabc')) return '农业银行'
  if (lower.includes('bocmbci')) return '中国银行'
  if (lower.includes('bankcomm')) return '交通银行'
  if (lower.includes('spdb')) return '浦发银行'
  if (lower.includes('pingan')) return '平安银行'
  if (lower.includes('ecitic')) return '中信银行'
  if (lower.includes('cib')) return '兴业银行'
  if (lower.includes('cmbc')) return '民生银行'
  if (lower.includes('cebbank')) return '光大银行'
  if (lower.includes('cgbchina')) return '广发银行'
  if (lower.includes('psbc')) return '邮储银行'
  return ''
}

function localDateKeyFromMs(ts: number): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface DrainNativeResult {
  saved: ParsedPaymentNotification[]
  transactions: Transaction[]
  duplicates: number
  ignored: number
}

/**
 * 拉取 Android 原生后台捕获的支付通知队列，自动匹配账户与分类并写入 IndexedDB。
 */
export async function drainNativeCapturedPayments(): Promise<DrainNativeResult> {
  const bridge = typeof window !== 'undefined' ? window.MoneyFlowNative : undefined
  if (!bridge?.drainPendingPayments) {
    return { saved: [], transactions: [], duplicates: 0, ignored: 0 }
  }

  let rawItems: NativeCapturedNotification[] = []
  try {
    const json = bridge.drainPendingPayments()
    const parsed = JSON.parse(json)
    if (Array.isArray(parsed)) rawItems = parsed as NativeCapturedNotification[]
  } catch {
    return { saved: [], transactions: [], duplicates: 0, ignored: 0 }
  }

  if (rawItems.length === 0) {
    return { saved: [], transactions: [], duplicates: 0, ignored: 0 }
  }

  // 如果用户还没建多账户，首次自动监听入账时自动配齐「支付宝 / 微信零钱 / 银行卡」
  let accounts = await listAccountsWithBalances()
  if (accounts.length <= 1) {
    await setupQuickAccountKit()
    accounts = await listAccountsWithBalances()
  }
  const categories = await db.categories.toArray()

  const saved: ParsedPaymentNotification[] = []
  const transactions: Transaction[] = []
  let duplicates = 0
  let ignored = 0

  for (const item of rawItems) {
    const channelHint = channelHintFromPackage(item.pkg || '')
    const combined = [channelHint, item.title, item.text].filter(Boolean).join(' ').trim()
    const parsed = parsePaymentNotification(combined, categories, accounts, {
      baseToday: localDateKeyFromMs(item.timestamp),
      explicitAccount: channelHint || undefined,
    })

    if (!parsed) {
      ignored += 1
      continue
    }

    const res = await commitCapturedPayment(parsed)
    if (res.status === 'saved') {
      saved.push(parsed)
      if (res.transaction) transactions.push(res.transaction)
    } else {
      duplicates += 1
    }
  }

  return { saved, transactions, duplicates, ignored }
}

const LAST_CLIPBOARD_KEY = 'moneyflow:silent-clip-last:v1'

/**
 * Android 原生前台静默剪贴板自动收账：
 * 用户从支付宝/微信/银行短信复制了支付文案，只要切回 App 立即自动识别去重入账，无需任何手动点击。
 */
export async function silentAutoCaptureNativeClipboard(): Promise<{
  saved: ParsedPaymentNotification[]
  transactions: Transaction[]
}> {
  const bridge = typeof window !== 'undefined' ? window.MoneyFlowNative : undefined
  if (!bridge?.isNativeApp?.() || !bridge.readClipboardText) {
    return { saved: [], transactions: [] }
  }

  let text = ''
  try {
    text = (bridge.readClipboardText() || '').trim()
  } catch {
    return { saved: [], transactions: [] }
  }
  if (text.length < 6 || text.length > 2000) return { saved: [], transactions: [] }

  // 避免重复扫描同一段剪贴板
  try {
    if (localStorage.getItem(LAST_CLIPBOARD_KEY) === text) {
      return { saved: [], transactions: [] }
    }
  } catch {
    // ignore storage errors
  }

  // 仅当文本包含明显支付/银行语义关键词时才自动入账，防止误识普通聊天数字
  const looksLikePayment =
    /(?:支付宝|微信支付|微信零钱|花呗|余额宝|美团|银行|尾号\d{4}|储蓄卡|信用卡|付款|支付|消费|支出|收款|入账|扣款|退款|转账)/.test(
      text,
    )
  if (!looksLikePayment) {
    try {
      localStorage.setItem(LAST_CLIPBOARD_KEY, text)
    } catch {
      // ignore
    }
    return { saved: [], transactions: [] }
  }

  let accounts = await listAccountsWithBalances()
  if (accounts.length <= 1) {
    await setupQuickAccountKit()
    accounts = await listAccountsWithBalances()
  }
  const categories = await db.categories.toArray()
  const items = parseBatchNotifications(text, categories, accounts)

  try {
    localStorage.setItem(LAST_CLIPBOARD_KEY, text)
  } catch {
    // ignore
  }

  if (items.length === 0) return { saved: [], transactions: [] }

  const saved: ParsedPaymentNotification[] = []
  const transactions: Transaction[] = []
  for (const item of items) {
    const res = await commitCapturedPayment(item)
    if (res.status === 'saved') {
      saved.push(item)
      if (res.transaction) transactions.push(res.transaction)
    }
  }
  return { saved, transactions }
}

export interface SyncSmsResult {
  imported: number
  skipped: number
}

/**
 * 一键扫描手机最近 N 天银行消费/入账短信，自动匹配账户分类并基于数据库已有记录去重导入。
 */
export async function syncRecentBankSms(days = 30): Promise<SyncSmsResult> {
  const bridge = typeof window !== 'undefined' ? window.MoneyFlowNative : undefined
  if (!bridge?.scanRecentBankSms) return { imported: 0, skipped: 0 }

  let rawItems: NativeCapturedNotification[] = []
  try {
    const parsed = JSON.parse(bridge.scanRecentBankSms(days))
    if (Array.isArray(parsed)) rawItems = parsed as NativeCapturedNotification[]
  } catch {
    return { imported: 0, skipped: 0 }
  }

  if (rawItems.length === 0) return { imported: 0, skipped: 0 }

  let accounts = await listAccountsWithBalances()
  if (accounts.length <= 1) {
    await setupQuickAccountKit()
    accounts = await listAccountsWithBalances()
  }
  const categories = await db.categories.toArray()

  const cutoffDate = localDateKeyFromMs(Date.now() - (days + 2) * 86_400_000)
  const existingTx = await db.transactions.where('date').aboveOrEqual(cutoffDate).toArray()
  // 同时按「日期+类型+金额」去重，避免微信/支付宝识屏已记录的消费在短信补录时重复入账
  const existingExactKeys = new Set(
    existingTx.map((tx) => `${tx.date}|${tx.type}|${tx.amountCents}|${tx.note.trim().toLowerCase().slice(0, 10)}`),
  )
  const existingAmountKeys = new Set(
    existingTx.map((tx) => `${tx.date}|${tx.type}|${tx.amountCents}`),
  )

  let imported = 0
  let skipped = 0

  for (const item of rawItems) {
    const combined = [item.title, item.text].filter(Boolean).join(' ').trim()
    const parsed = parsePaymentNotification(combined, categories, accounts, {
      baseToday: localDateKeyFromMs(item.timestamp),
    })
    if (!parsed) {
      skipped += 1
      continue
    }
    const exactKey = `${parsed.date}|${parsed.type}|${parsed.amountCents}|${parsed.note.trim().toLowerCase().slice(0, 10)}`
    const amountKey = `${parsed.date}|${parsed.type}|${parsed.amountCents}`
    if (existingExactKeys.has(exactKey) || existingAmountKeys.has(amountKey)) {
      skipped += 1
      continue
    }
    const res = await commitCapturedPayment(parsed, { skipDedup: true })
    if (res.status === 'saved') {
      existingExactKeys.add(exactKey)
      existingAmountKeys.add(amountKey)
      imported += 1
    } else {
      skipped += 1
    }
  }

  return { imported, skipped }
}
