'use client'

import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import dayjs from 'dayjs'
import { useQueryClient } from '@tanstack/react-query'
import { Trash2, X } from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { centsToYuanString, yuanToCents } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO } from '@/types/pocket'

const formSchema = z.object({
  type: z.enum(['EXPENSE', 'INCOME', 'TRANSFER', 'REFUND']),
  amount: z
    .string()
    .min(1, '请输入金额')
    .refine((v) => yuanToCents(v) > 0, '金额必须大于 0'),
  categoryId: z.string().optional(),
  accountId: z.string().min(1, '请选择账户'),
  toAccountId: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择日期'),
  time: z.string().optional(),
  note: z.string().max(120).optional(),
})

type FormValues = z.infer<typeof formSchema>

interface Props {
  accounts: AccountDTO[]
  categories: CategoryDTO[]
}

export function QuickRecordModal({ accounts, categories }: Props) {
  const queryClient = useQueryClient()
  const open = usePocketStore((s) => s.quickRecordOpen)
  const editingTx = usePocketStore((s) => s.editingTx)
  const preset = usePocketStore((s) => s.quickRecordPreset)
  const close = usePocketStore((s) => s.closeQuickRecord)
  const lastAccountId = usePocketStore((s) => s.lastAccountId)
  const lastExpenseCategoryId = usePocketStore((s) => s.lastExpenseCategoryId)
  const lastIncomeCategoryId = usePocketStore((s) => s.lastIncomeCategoryId)
  const rememberLastUsed = usePocketStore((s) => s.rememberLastUsed)
  const showToast = usePocketStore((s) => s.showToast)

  const expenseCats = categories.filter((c) => c.type === 'EXPENSE' && c.isActive)
  const incomeCats = categories.filter((c) => c.type === 'INCOME' && c.isActive)
  const defaultAccId =
    lastAccountId && accounts.some((a) => a.id === lastAccountId)
      ? lastAccountId
      : (accounts.find((a) => a.isDefault)?.id ?? accounts[0]?.id ?? '')

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      type: 'EXPENSE',
      amount: '',
      categoryId: '',
      accountId: defaultAccId,
      toAccountId: '',
      date: dayjs().format('YYYY-MM-DD'),
      time: dayjs().format('HH:mm'),
      note: '',
    },
  })

  const txType = watch('type')
  const selectedCatId = watch('categoryId')
  const visibleCats = txType === 'INCOME' ? incomeCats : expenseCats

  useEffect(() => {
    if (!open) return
    if (editingTx) {
      reset({
        type: editingTx.type === 'SAVINGS_TRANSFER' ? 'TRANSFER' : editingTx.type,
        amount: centsToYuanString(editingTx.amountCents),
        categoryId: editingTx.categoryId ?? '',
        accountId: editingTx.accountId,
        toAccountId: editingTx.toAccountId ?? '',
        date: editingTx.date,
        time: dayjs(editingTx.occurredAt).format('HH:mm'),
        note: editingTx.note ?? '',
      })
      return
    }

    const initType = preset?.type ?? 'EXPENSE'
    const fallbackCat =
      initType === 'INCOME'
        ? (lastIncomeCategoryId && incomeCats.some((c) => c.id === lastIncomeCategoryId)
            ? lastIncomeCategoryId
            : incomeCats[0]?.id ?? '')
        : (lastExpenseCategoryId && expenseCats.some((c) => c.id === lastExpenseCategoryId)
            ? lastExpenseCategoryId
            : expenseCats[0]?.id ?? '')

    const secondAcc = accounts.find((a) => a.id !== defaultAccId)?.id ?? ''

    reset({
      type: initType,
      amount: preset?.amountCents ? centsToYuanString(preset.amountCents) : '',
      categoryId: preset?.categoryId ?? fallbackCat,
      accountId: preset?.accountId ?? defaultAccId,
      toAccountId: secondAcc,
      date: preset?.date ?? dayjs().format('YYYY-MM-DD'),
      time: dayjs().format('HH:mm'),
      note: preset?.note ?? '',
    })
  }, [open, editingTx, preset, reset, defaultAccId, lastExpenseCategoryId, lastIncomeCategoryId, accounts, expenseCats.length, incomeCats.length])

  // 切换支出/收入时自动匹配有效分类
  useEffect(() => {
    if (!open || txType === 'TRANSFER') return
    if (!visibleCats.some((c) => c.id === selectedCatId)) {
      const next = visibleCats[0]?.id ?? ''
      setValue('categoryId', next)
    }
  }, [txType, open, visibleCats, selectedCatId, setValue])

  if (!open) return null

  async function invalidateAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
      queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['analytics'] }),
    ])
  }

  async function onSubmit(values: FormValues) {
    try {
      const amountCents = yuanToCents(values.amount)
      const payload = {
        type: values.type,
        amountCents,
        categoryId: values.type === 'TRANSFER' ? null : (values.categoryId || null),
        accountId: values.accountId,
        toAccountId: values.type === 'TRANSFER' ? (values.toAccountId || null) : null,
        date: values.date,
        time: values.time || undefined,
        note: values.note?.trim() ?? '',
        refundOfId: values.type === 'REFUND' ? (preset?.refundOfId ?? null) : null,
      }

      if (editingTx) {
        await apiFetch(`/api/transactions/${editingTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
        showToast('账单已更新')
      } else {
        await apiFetch('/api/transactions', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        rememberLastUsed({
          type: values.type,
          accountId: values.accountId,
          categoryId: values.categoryId,
        })
        showToast(
          values.type === 'INCOME'
            ? '已记录收入'
            : values.type === 'TRANSFER'
              ? '已记录账户转账'
              : values.type === 'REFUND'
                ? '已记录退款冲正'
                : '已记一笔支出',
        )
      }

      await invalidateAll()
      close()
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存失败', 'error')
    }
  }

  async function handleDelete() {
    if (!editingTx) return
    try {
      await apiFetch(`/api/transactions/${editingTx.id}`, { method: 'DELETE' })
      await invalidateAll()
      showToast('账单已删除，关联统计已重算', 'info')
      close()
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '删除失败', 'error')
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingTx ? '编辑账单' : '快速记账'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-zinc-900"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
            {editingTx ? '编辑账单' : '快速记账'}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="关闭"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 hover:text-zinc-900 dark:bg-zinc-800 dark:text-zinc-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {/* 类型分段切换 */}
          <div className="grid grid-cols-4 gap-1 rounded-2xl bg-zinc-100 p-1 dark:bg-zinc-800">
            {(
              [
                { value: 'EXPENSE', label: '支出' },
                { value: 'INCOME', label: '收入' },
                { value: 'TRANSFER', label: '转账' },
                { value: 'REFUND', label: '退款' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setValue('type', opt.value)}
                className={`rounded-xl py-1.5 text-xs font-semibold transition ${
                  txType === opt.value
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-950 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 金额输入 */}
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-500">金额 (CNY)</label>
            <div className="flex items-center rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 focus-within:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:focus-within:border-white">
              <span className="mr-2 text-2xl font-semibold text-zinc-400">¥</span>
              <input
                {...register('amount')}
                type="number"
                step="0.01"
                inputMode="decimal"
                autoFocus
                placeholder="0.00"
                aria-label="金额"
                className="w-full bg-transparent text-3xl font-bold text-zinc-950 tabular-nums outline-none dark:text-white"
              />
            </div>
            {errors.amount && <p className="mt-1 text-xs text-rose-500">{errors.amount.message}</p>}
          </div>

          {/* 分类选择网格（转账除外） */}
          {txType !== 'TRANSFER' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                {txType === 'REFUND' ? '退款对应分类' : '分类'}
              </label>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {visibleCats.map((cat) => {
                  const active = selectedCatId === cat.id
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setValue('categoryId', cat.id)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-medium transition ${
                        active
                          ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300'
                      }`}
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: active ? 'currentColor' : cat.color }}
                      />
                      <span className="truncate">{cat.name}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* 账户与日期 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500">
                {txType === 'TRANSFER' ? '转出账户' : '账户'}
              </label>
              <select
                {...register('accountId')}
                aria-label={txType === 'TRANSFER' ? '转出账户' : '账户'}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>

            {txType === 'TRANSFER' ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">转入账户</label>
                <select
                  {...register('toAccountId')}
                  aria-label="转入账户"
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">记账日期</label>
                <input
                  {...register('date')}
                  type="date"
                  aria-label="记账日期"
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            )}
          </div>

          {txType === 'TRANSFER' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500">日期</label>
              <input
                {...register('date')}
                type="date"
                aria-label="记账日期"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          )}

          {/* 备注 */}
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-500">备注（选填）</label>
            <input
              {...register('note')}
              type="text"
              placeholder="例如：午饭、攀岩岩馆门票、地铁充值…"
              aria-label="备注"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-900 outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>

          {/* 操作按钮 */}
          <div className="flex items-center gap-2 pt-1">
            {editingTx && (
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex items-center justify-center gap-1 rounded-2xl border border-rose-200 px-4 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/50"
              >
                <Trash2 className="h-4 w-4" />
                删除
              </button>
            )}
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 rounded-2xl bg-zinc-950 py-3 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {isSubmitting ? '保存中…' : editingTx ? '保存修改' : '确认记账'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
