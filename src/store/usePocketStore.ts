'use client'

import { create } from 'zustand'
import dayjs from 'dayjs'
import type { TransactionDTO, TxType } from '@/types/pocket'

interface QuickRecordPreset {
  type?: Exclude<TxType, 'SAVINGS_TRANSFER'>
  date?: string
  categoryId?: string | null
  accountId?: string | null
  refundOfId?: string | null
  amountCents?: number
  note?: string
}

interface ToastState {
  id: number
  message: string
  tone: 'success' | 'error' | 'info'
}

interface PocketUIState {
  activeCycleId: string | null
  calendarMonth: string
  selectedDate: string
  dayDrawerOpen: boolean
  quickRecordOpen: boolean
  quickRecordPreset: QuickRecordPreset | null
  editingTx: TransactionDTO | null
  lastAccountId: string | null
  lastExpenseCategoryId: string | null
  lastIncomeCategoryId: string | null
  toast: ToastState | null
  theme: 'light' | 'dark'
  privacyMode: boolean
  commandPaletteOpen: boolean

  setActiveCycleId: (id: string | null) => void
  setCalendarMonth: (month: string) => void
  selectDate: (date: string, openDrawer?: boolean) => void
  setDayDrawerOpen: (open: boolean) => void
  openQuickRecord: (preset?: QuickRecordPreset) => void
  openEditTransaction: (tx: TransactionDTO) => void
  closeQuickRecord: () => void
  rememberLastUsed: (params: {
    type: TxType
    accountId?: string | null
    categoryId?: string | null
  }) => void
  showToast: (message: string, tone?: ToastState['tone']) => void
  dismissToast: () => void
  setTheme: (theme: 'light' | 'dark') => void
  togglePrivacyMode: () => void
  setCommandPaletteOpen: (open: boolean) => void
}

let toastSeed = 0
let toastTimer: ReturnType<typeof setTimeout> | null = null

export const usePocketStore = create<PocketUIState>((set) => ({
  activeCycleId: null,
  calendarMonth: dayjs().format('YYYY-MM'),
  selectedDate: dayjs().format('YYYY-MM-DD'),
  dayDrawerOpen: false,
  quickRecordOpen: false,
  quickRecordPreset: null,
  editingTx: null,
  lastAccountId: null,
  lastExpenseCategoryId: null,
  lastIncomeCategoryId: null,
  toast: null,
  theme: 'light',
  privacyMode: false,
  commandPaletteOpen: false,

  setActiveCycleId: (id) => set({ activeCycleId: id }),
  setCalendarMonth: (month) => set({ calendarMonth: month }),
  selectDate: (date, openDrawer = true) =>
    set({
      selectedDate: date,
      calendarMonth: date.slice(0, 7),
      dayDrawerOpen: openDrawer,
    }),
  setDayDrawerOpen: (open) => set({ dayDrawerOpen: open }),
  openQuickRecord: (preset) =>
    set({
      editingTx: null,
      quickRecordPreset: preset ?? null,
      quickRecordOpen: true,
    }),
  openEditTransaction: (tx) =>
    set({
      editingTx: tx,
      quickRecordPreset: null,
      quickRecordOpen: true,
    }),
  closeQuickRecord: () =>
    set({
      quickRecordOpen: false,
      editingTx: null,
      quickRecordPreset: null,
    }),
  rememberLastUsed: ({ type, accountId, categoryId }) =>
    set((state) => ({
      lastAccountId: accountId || state.lastAccountId,
      lastExpenseCategoryId:
        type === 'EXPENSE' && categoryId ? categoryId : state.lastExpenseCategoryId,
      lastIncomeCategoryId:
        type === 'INCOME' && categoryId ? categoryId : state.lastIncomeCategoryId,
    })),
  showToast: (message, tone = 'success') => {
    if (toastTimer) clearTimeout(toastTimer)
    const id = ++toastSeed
    set({ toast: { id, message, tone } })
    toastTimer = setTimeout(() => {
      set((s) => (s.toast?.id === id ? { toast: null } : s))
    }, 3200)
  },
  dismissToast: () => set({ toast: null }),
  setTheme: (theme) => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark')
    }
    set({ theme })
  },
  togglePrivacyMode: () =>
    set((s) => {
      const next = !s.privacyMode
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('pocket-privacy', next)
      }
      return { privacyMode: next }
    }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
}))
