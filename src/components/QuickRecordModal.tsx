'use client'

import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import dayjs from 'dayjs'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, X } from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { evaluateMoneyExpression } from '@/lib/expression'
import { centsToYuanString, formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO } from '@/types/pocket'

const formSchema = z.object({
  type: z.enum(['EXPENSE', 'INCOME', 'TRANSFER', 'REFUND']),
  amount: z
    .string()
    .min(1, '请输入金额')
    .refine((v) => evaluateMoneyExpression(v).valid, '请输入大于 0 的有效金额或加减算式'),
  categoryId: z.string().optional(),
  accountId: z.string().min(1, '请选择账户'),
  toAccountId: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择日期'),
  time: z.string().optional(),
  note: z.string().max(120).optional(),
})

type FormValues = z.infer<typeof formSchema>

const QUICK_NOTES_BY_CAT: Record<string, string[]> = {
  生活费: ['午饭', '晚饭', '咖啡', '外卖', '水果'],
  娱乐支出: ['电影', '聚餐', '游戏', '奶茶', '演出'],
  购物生活: ['日用品', '超市', '网购', '衣物', '护肤'],
  '话费/GPT/车费': ['地铁', '打车', '话费', 'GPT订阅', '公交'],
  攀岩: ['室内抱石门票', '岩馆次卡', '镁粉', '攀岩鞋'],
  房租: ['本月房租', '水电物业'],
  固定账单: ['固定账单', '宽带', '会员订阅'],
  工资: ['工资到账', '绩效奖金'],
  其他收入: ['兼职收入', '报销', '红包'],
}

const STAGE_STYLE: Record<
  FormValues['type'],
  { bg: string; badge: string; sign: string; cta: string }
> = {
  EXPENSE: {
    bg: 'bg-zinc-950 text-white dark:bg-zinc-950',
    badge: '支出',
    sign: '-¥',
    cta: 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200',
  },
  INCOME: {
    bg: 'bg-emerald-600 text-white',
    badge: '收入',
    sign: '+¥',
    cta: 'bg-emerald-600 text-white hover:bg-emerald-700',
  },
  TRANSFER: {
    bg: 'bg-sky-600 text-white',
    badge: '转账',
    sign: '¥',
    cta: 'bg-sky-600 text-white hover:bg-sky-700',
  },
  REFUND: {
    bg: 'bg-amber-600 text-white',
    badge: '退款',
    sign: '+¥',
    cta: 'bg-amber-600 text-white hover:bg-amber-700',
  },
}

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

  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false)
  const [keepOpenAfterSave, setKeepOpenAfterSave] = useState(false)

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
  const rawAmount = watch('amount')
  const visibleCats = txType === 'INCOME' ? incomeCats : expenseCats

  const exprEval = useMemo(() => evaluateMoneyExpression(rawAmount || ''), [rawAmount])
  const selectedCatName = useMemo(
    () => visibleCats.find((c) => c.id === selectedCatId)?.name ?? '',
    [visibleCats, selectedCatId],
  )
  const quickNotes = QUICK_NOTES_BY_CAT[selectedCatName] ?? ['日常消费', '午饭', '咖啡', '打车']

  useEffect(() => {
    if (!open) return
    setConfirmDeleteStep(false)
    setKeepOpenAfterSave(false)

    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [open, close])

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

  useEffect(() => {
    if (!open || txType === 'TRANSFER') return
    if (!visibleCats.some((c) => c.id === selectedCatId)) {
      const next = visibleCats[0]?.id ?? ''
      setValue('categoryId', next)
    }
  }, [txType, open, visibleCats, selectedCatId, setValue])

  if (!open) return null

  const stage = STAGE_STYLE[txType]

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
      const evaluated = evaluateMoneyExpression(values.amount)
      if (!evaluated.valid || !evaluated.cents) {
        showToast('请输入有效金额', 'error')
        return
      }
      const payload = {
        type: values.type,
        amountCents: evaluated.cents,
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
        await invalidateAll()
        close()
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
            ? `已记录收入 +${formatCNY(evaluated.cents)}`
            : values.type === 'TRANSFER'
              ? `已记录账户转账 ${formatCNY(evaluated.cents)}`
              : values.type === 'REFUND'
                ? `已记录退款冲正 +${formatCNY(evaluated.cents)}`
                : `已记支出 -${formatCNY(evaluated.cents)}`,
        )
        await invalidateAll()
        if (keepOpenAfterSave) {
          setValue('amount', '')
          setValue('note', '')
          setKeepOpenAfterSave(false)
        } else {
          close()
        }
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存失败', 'error')
    }
  }

  async function handleDelete() {
    if (!editingTx) return
    if (!confirmDeleteStep) {
      setConfirmDeleteStep(true)
      return
    }
    try {
      await apiFetch(`/api/transactions/${editingTx.id}`, { method: 'DELETE' })
      await invalidateAll()
      showToast('账单已删除，日历与预算统计已重算', 'info')
      close()
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '删除失败', 'error')
    }
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingTx ? '编辑账单' : '快速记账'}
        onClick={(e) => e.stopPropagation()}
        className="animate-slide-up max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6 dark:bg-zinc-900"
      >
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
              {editingTx ? '编辑账单' : '快速记账'}
            </h2>
            <span className="hidden rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-400 sm:inline dark:bg-zinc-800">
              支持 38.5+12 算式
            </span>
          </div>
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
          {/* 语义染色顶部金额舞台（支出/收入/转账/退款） */}
          <div className={`rounded-2xl p-3.5 transition-colors duration-200 ${stage.bg}`}>
            <div className="mb-3 grid grid-cols-4 gap-1 rounded-xl bg-black/15 p-1">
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
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    txType === opt.value
                      ? 'bg-white text-zinc-950 shadow-xs'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-baseline justify-between gap-2 px-1">
              <span className="text-2xl font-bold tracking-wider opacity-90">{stage.sign}</span>
              <input
                {...register('amount')}
                type="text"
                inputMode="decimal"
                autoFocus
                placeholder="0.00"
                aria-label="金额"
                className="w-full bg-transparent text-right text-3xl font-bold text-white tabular-nums placeholder:text-white/40 outline-none"
              />
            </div>

            {exprEval.hasOperator && exprEval.valid && exprEval.cents && (
              <div className="mt-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setValue('amount', centsToYuanString(exprEval.cents!))}
                  className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums"
                >
                  = {formatCNY(exprEval.cents)}
                </button>
              </div>
            )}
          </div>
          {errors.amount && <p className="-mt-2 text-xs text-rose-500">{errors.amount.message}</p>}

          {/* 快捷常用金额（非编辑且未输金额时辅助秒选） */}
          {!editingTx && txType === 'EXPENSE' && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {[15, 25, 38, 68, 120, 200].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setValue('amount', String(v), { shouldValidate: true })}
                  className="shrink-0 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 tabular-nums transition hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                >
                  ¥{v}
                </button>
              ))}
            </div>
          )}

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
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-medium transition active:scale-95 ${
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

          {/* 备注 + 智能联想快捷胶囊 */}
          <div className="space-y-2">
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
            {txType !== 'TRANSFER' && (
              <div className="flex flex-wrap gap-1.5">
                {quickNotes.map((tip) => (
                  <button
                    key={tip}
                    type="button"
                    onClick={() => setValue('note', tip)}
                    className="rounded-full border border-zinc-200/80 bg-white px-2.5 py-0.5 text-[11px] text-zinc-500 transition hover:border-zinc-400 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    {tip}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 底部操作按钮 */}
          <div className="flex items-center gap-2 pt-1">
            {editingTx ? (
              <button
                type="button"
                onClick={handleDelete}
                className={`inline-flex items-center justify-center gap-1 rounded-2xl border px-3.5 py-2.5 text-sm font-semibold transition ${
                  confirmDeleteStep
                    ? 'border-rose-600 bg-rose-600 text-white'
                    : 'border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/50'
                }`}
              >
                <Trash2 className="h-4 w-4" />
                {confirmDeleteStep ? '确认删除？' : '删除'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={isSubmitting}
                onClick={() => setKeepOpenAfterSave(true)}
                className="inline-flex items-center justify-center gap-1 rounded-2xl border border-zinc-200 px-3.5 py-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Plus className="h-3.5 w-3.5" />
                再记一笔
              </button>
            )}
            <button
              type="submit"
              disabled={isSubmitting}
              onClick={() => setKeepOpenAfterSave(false)}
              className={`flex-1 rounded-2xl py-3 text-sm font-semibold transition active:scale-[0.98] disabled:opacity-50 ${stage.cta}`}
            >
              {isSubmitting ? '保存中…' : editingTx ? '保存修改' : '确认记账'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
