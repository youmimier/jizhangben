import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { DateKey, Transaction } from '@/types/models'

export type QuickRecordType = 'expense' | 'income' | 'transfer'

export interface ToastItem {
  id: number
  message: string
  tone: 'info' | 'success' | 'warning' | 'danger'
  actionLabel?: string
  onAction?: () => void | Promise<void>
  secondaryActionLabel?: string
  onSecondaryAction?: () => void | Promise<void>
}

const PRIVACY_KEY = 'money-flow-privacy-hidden'

function readPrivacyFlag(): boolean {
  try {
    return window.localStorage.getItem(PRIVACY_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * 全局 UI 状态：极速记账弹层、隐私遮罩、全局 Toast、PWA 更新提示。
 */
export const useUiStore = defineStore('ui', () => {
  /* ----------------------------- 极速记账弹层 ----------------------------- */
  const quickRecordOpen = ref(false)
  const quickRecordType = ref<QuickRecordType>('expense')
  const quickRecordDate = ref<DateKey | null>(null)
  const quickRecordCategoryId = ref<string | null>(null)
  const quickRecordAccountId = ref<string | null>(null)
  const quickRecordAmount = ref<string>('')
  const quickRecordNote = ref<string>('')
  const editingTransaction = ref<Transaction | null>(null)
  const duplicateSource = ref<Transaction | null>(null)
  /** 每次保存/删除账单递增，供任意页面监听刷新 */
  const dataVersion = ref(0)

  function openQuickRecord(options?: {
    type?: QuickRecordType
    date?: DateKey | null
    categoryId?: string | null
    accountId?: string | null
    amount?: string
    note?: string
  }): void {
    editingTransaction.value = null
    duplicateSource.value = null
    quickRecordType.value = options?.type ?? 'expense'
    quickRecordDate.value = options?.date ?? null
    quickRecordCategoryId.value = options?.categoryId ?? null
    quickRecordAccountId.value = options?.accountId ?? null
    quickRecordAmount.value = options?.amount ?? ''
    quickRecordNote.value = options?.note ?? ''
    quickRecordOpen.value = true
  }

  function openEditTransaction(tx: Transaction): void {
    duplicateSource.value = null
    editingTransaction.value = tx
    quickRecordType.value = tx.type
    quickRecordDate.value = tx.date
    quickRecordCategoryId.value = tx.categoryId
    quickRecordAccountId.value = tx.accountId
    quickRecordOpen.value = true
  }

  function openDuplicateTransaction(tx: Transaction): void {
    editingTransaction.value = null
    duplicateSource.value = tx
    quickRecordType.value = tx.type
    quickRecordDate.value = null
    quickRecordCategoryId.value = tx.categoryId
    quickRecordAccountId.value = tx.accountId
    quickRecordOpen.value = true
  }

  function closeQuickRecord(): void {
    quickRecordOpen.value = false
  }

  function bumpDataVersion(): void {
    dataVersion.value += 1
  }

  /* ----------------------------- Android 自动记账中心 ----------------------------- */
  const autoCaptureOpen = ref(false)
  const autoCaptureTab = ref<'parse' | 'android' | 'rules'>('parse')

  function openAutoCapture(tab: 'parse' | 'android' | 'rules' = 'parse'): void {
    autoCaptureTab.value = tab
    autoCaptureOpen.value = true
  }

  function closeAutoCapture(): void {
    autoCaptureOpen.value = false
  }

  /* ----------------------------- 隐私模式（隐藏金额） ----------------------------- */
  const privacyHidden = ref(readPrivacyFlag())

  function togglePrivacy(): void {
    privacyHidden.value = !privacyHidden.value
    try {
      window.localStorage.setItem(PRIVACY_KEY, privacyHidden.value ? '1' : '0')
    } catch {
      // 忽略无痕模式存储异常
    }
  }

  function maskText(text: string): string {
    return privacyHidden.value ? '••••' : text
  }

  /* ----------------------------- 全局 Toast ----------------------------- */
  const toast = ref<ToastItem | null>(null)
  let toastSeed = 0
  let toastTimer: number | null = null

  function showToast(
    message: string,
    options?: {
      tone?: ToastItem['tone']
      duration?: number
      actionLabel?: string
      onAction?: () => void | Promise<void>
      secondaryActionLabel?: string
      onSecondaryAction?: () => void | Promise<void>
    },
  ): void {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer)
      toastTimer = null
    }
    const id = ++toastSeed
    toast.value = {
      id,
      message,
      tone: options?.tone ?? 'success',
      actionLabel: options?.actionLabel,
      onAction: options?.onAction,
      secondaryActionLabel: options?.secondaryActionLabel,
      onSecondaryAction: options?.onSecondaryAction,
    }
    const duration =
      options?.duration ?? (options?.actionLabel || options?.secondaryActionLabel ? 5000 : 2800)
    toastTimer = window.setTimeout(() => {
      if (toast.value?.id === id) toast.value = null
      toastTimer = null
    }, duration)
  }

  function dismissToast(): void {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer)
      toastTimer = null
    }
    toast.value = null
  }

  /* ----------------------------- PWA 新版本提示 ----------------------------- */
  const updateAvailable = ref(false)
  let waitingWorker: ServiceWorker | null = null

  function markUpdateAvailable(worker: ServiceWorker | null): void {
    waitingWorker = worker
    updateAvailable.value = true
  }

  function applyAppUpdate(): void {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' })
    } else {
      window.location.reload()
    }
  }

  return {
    quickRecordOpen,
    quickRecordType,
    quickRecordDate,
    quickRecordCategoryId,
    quickRecordAccountId,
    quickRecordAmount,
    quickRecordNote,
    editingTransaction,
    duplicateSource,
    dataVersion,
    openQuickRecord,
    openEditTransaction,
    openDuplicateTransaction,
    closeQuickRecord,
    bumpDataVersion,
    autoCaptureOpen,
    autoCaptureTab,
    openAutoCapture,
    closeAutoCapture,
    privacyHidden,
    togglePrivacy,
    maskText,
    toast,
    showToast,
    dismissToast,
    updateAvailable,
    markUpdateAvailable,
    applyAppUpdate,
  }
})
