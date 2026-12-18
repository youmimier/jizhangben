'use client'

import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import dayjs from 'dayjs'
import { useQueryClient } from '@tanstack/react-query'
import { Copy, Plus, Repeat, Trash2, X } from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { evaluateMoneyExpression } from '@/lib/expression'
import { centsToYuanString, formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO, RecurringTemplateDTO, TransactionDTO } from '@/types/pocket'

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
    bg: 'bg-[#183B2D] text-white',
    badge: '支出',
    sign: '-¥',
    cta: 'bg-[#183B2D] text-white hover:bg-[#122E23] dark:bg-[#2F9B72] dark:hover:bg-[#278360]',
  },
  INCOME: {
    bg: 'bg-[#2F9B72] text-white',
    badge: '收入',
    sign: '+¥',
    cta: 'bg-[#2F9B72] text-white hover:bg-[#26805E]',
  },
  TRANSFER: {
    bg: 'bg-[#5D96D2] text-white',
    badge: '转账',
    sign: '¥',
    cta: 'bg-[#5D96D2] text-white hover:bg-[#4B82BD]',
  },
  REFUND: {
    bg: 'bg-[#D8A64C] text-white',
    badge: '退款',
    sign: '+¥',
    cta: 'bg-[#C49238] text-white hover:bg-[#AC7E2D]',
  },
}

interface Props {
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  lastTransaction?: TransactionDTO | null
  recurringTemplates?: RecurringTemplateDTO[]
}

export function QuickRecordModal({
  accounts,
  categories,
  lastTransaction = null,
  recurringTemplates = [],
}: Props) {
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
  const selectedToAccountId = watch('toAccountId')
  const visibleCats = txType === 'INCOME' ? incomeCats : expenseCats

  const exprEval = useMemo(() => evaluateMoneyExpression(rawAmount || ''), [rawAmount])
  const selectedCatName = useMemo(
    () => visibleCats.find((c) => c.id === selectedCatId)?.name ?? '',
    [visibleCats, selectedCatId],
  )
  const quickNotes = QUICK_NOTES_BY_CAT[selectedCatName] ?? ['日常消费', '午饭', '咖啡', '打车']
  const isRepayingCard =
    txType === 'TRANSFER' &&
    Boolean(accounts.find((a) => a.id === selectedToAccountId)?.isLiability)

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

  function applyLastTransaction() {
    if (!lastTransaction) return
    const t =
      lastTransaction.type === 'SAVINGS_TRANSFER' || lastTransaction.type === 'REFUND'
        ? 'EXPENSE'
        : lastTransaction.type
    setValue('type', t)
    setValue('amount', centsToYuanString(lastTransaction.amountCents), { shouldValidate: true })
    if (lastTransaction.categoryId) setValue('categoryId', lastTransaction.categoryId)
    setValue('accountId', lastTransaction.accountId)
    if (lastTransaction.toAccountId) setValue('toAccountId', lastTransaction.toAccountId)
    setValue('note', lastTransaction.note || '')
    showToast('已预填上一笔账单，确认后即可保存', 'info')
  }

  function applyTemplate(tpl: RecurringTemplateDTO) {
    const t = tpl.type === 'INCOME' || tpl.type === 'TRANSFER' ? tpl.type : 'EXPENSE'
    setValue('type', t)
    setValue('amount', centsToYuanString(tpl.amountCents), { shouldValidate: true })
    if (tpl.categoryId) setValue('categoryId', tpl.categoryId)
    setValue('accountId', tpl.accountId)
    if (tpl.toAccountId) setValue('toAccountId', tpl.toAccountId)
    setValue('note', tpl.note || tpl.name)
    showToast(`已载入模板「${tpl.name}」，请核对后点击确认记账`, 'info')
  }

  async function invalidateAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
      queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['analytics'] }),
      queryClient.invalidateQueries({ queryKey: ['settings'] }),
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
              ? isRepayingCard
                ? `已完成信用卡还款 ${formatCNY(evaluated.cents)}（未重复计消费）`
                : `已记录账户转账 ${formatCNY(evaluated.cents)}`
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
        className="animate-slide-up max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-[18px] bg-[var(--pocket-surface)] p-5 shadow-2xl sm:rounded-[18px] sm:p-6"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-[var(--pocket-text)]">
              {editingTx ? '编辑账单' : '快速记账'}
            </h2>
            <span className="hidden rounded-[6px] bg-[var(--pocket-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--pocket-muted)] sm:inline">
              支持 38.5+12 算式
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {!editingTx && lastTransaction && (
              <button
                type="button"
                onClick={applyLastTransaction}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--pocket-border)] px-2 py-1 text-[11px] font-medium text-[var(--pocket-muted)] transition hover:bg-[var(--pocket-subtle)] hover:text-[var(--pocket-text)]"
              >
                <Copy className="h-3 w-3" />
                复制上一笔
              </button>
            )}
            <button
              type="button"
              onClick={close}
              aria-label="关闭"
              className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--pocket-subtle)] text-[var(--pocket-muted)] hover:text-[var(--pocket-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 重复记账模板快捷预填（需用户确认后入账，绝不自动产生虚假支出） */}
        {!editingTx && recurringTemplates.length > 0 && (
          <div className="mb-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[var(--pocket-muted)]">
              <Repeat className="h-3 w-3" />
              模板：
            </span>
            {recurringTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyTemplate(tpl)}
                className="shrink-0 rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--pocket-text)] transition hover:border-[#183B2D]/40"
              >
                {tpl.name} · {formatCNY(tpl.amountCents, { compact: true })}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {/* 语义染色顶部金额舞台 */}
          <div className={`rounded-[14px] p-3.5 transition-colors duration-200 ${stage.bg}`}>
            <div className="mb-3 grid grid-cols-4 gap-1 rounded-[10px] bg-black/15 p-1">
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
                  className={`rounded-[8px] py-1.5 text-xs font-semibold transition ${
                    txType === opt.value
                      ? 'bg-white text-[#171A18] shadow-xs'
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
                  className="rounded-[8px] bg-white/20 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums"
                >
                  = {formatCNY(exprEval.cents)}
                </button>
              </div>
            )}
          </div>
          {errors.amount && <p className="-mt-2 text-xs text-[#D96B70]">{errors.amount.message}</p>}

          {/* 快捷常用金额 */}
          {!editingTx && txType === 'EXPENSE' && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {[15, 25, 38, 68, 120, 200].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setValue('amount', String(v), { shouldValidate: true })}
                  className="shrink-0 rounded-[8px] bg-[var(--pocket-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--pocket-muted)] tabular-nums transition hover:bg-[#183B2D] hover:text-white dark:hover:bg-[#2F9B72]"
                >
                  ¥{v}
                </button>
              ))}
            </div>
          )}

          {/* 分类选择网格 */}
          {txType !== 'TRANSFER' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--pocket-muted)]">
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
                      className={`flex items-center justify-center gap-1.5 rounded-[10px] border px-2 py-2 text-xs font-medium transition active:scale-[0.98] ${
                        active
                          ? 'border-[#183B2D] bg-[#183B2D] text-white dark:border-[#2F9B72] dark:bg-[#2F9B72]'
                          : 'border-[var(--pocket-border)] bg-[var(--pocket-surface)] text-[var(--pocket-text)] hover:border-[#183B2D]/40'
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
              <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">
                {txType === 'TRANSFER' ? '转出账户' : '账户'}
              </label>
              <select
                {...register('accountId')}
                aria-label={txType === 'TRANSFER' ? '转出账户' : '账户'}
                className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm text-[var(--pocket-text)] outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                    {acc.isLiability ? '（负债）' : ''}
                  </option>
                ))}
              </select>
            </div>

            {txType === 'TRANSFER' ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">转入账户</label>
                <select
                  {...register('toAccountId')}
                  aria-label="转入账户"
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm text-[var(--pocket-text)] outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}
                      {acc.isLiability ? '（信用卡还款）' : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">记账日期</label>
                <input
                  {...register('date')}
                  type="date"
                  aria-label="记账日期"
                  className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm text-[var(--pocket-text)] outline-none"
                />
              </div>
            )}
          </div>

          {isRepayingCard && (
            <p className="rounded-[10px] bg-[#5D96D2]/12 px-3 py-2 text-xs text-[#5D96D2]">
              已识别为「信用卡/负债还款」：将减少对应负债余额，绝不重复计入消费支出。
            </p>
          )}

          {txType === 'TRANSFER' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">日期</label>
              <input
                {...register('date')}
                type="date"
                aria-label="记账日期"
                className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3 py-2 text-sm text-[var(--pocket-text)] outline-none"
              />
            </div>
          )}

          {/* 备注 + 智能联想快捷胶囊 */}
          <div className="space-y-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--pocket-muted)]">备注（选填）</label>
              <input
                {...register('note')}
                type="text"
                placeholder="例如：午饭、攀岩岩馆门票、地铁充值…"
                aria-label="备注"
                className="w-full rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-3.5 py-2.5 text-sm text-[var(--pocket-text)] outline-none"
              />
            </div>
            {txType !== 'TRANSFER' && (
              <div className="flex flex-wrap gap-1.5">
                {quickNotes.map((tip) => (
                  <button
                    key={tip}
                    type="button"
                    onClick={() => setValue('note', tip)}
                    className="rounded-[8px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-2.5 py-0.5 text-[11px] text-[var(--pocket-muted)] transition hover:border-[#183B2D]/40 hover:text-[var(--pocket-text)]"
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
                className={`inline-flex items-center justify-center gap-1 rounded-[10px] border px-3.5 py-2.5 text-sm font-semibold transition ${
                  confirmDeleteStep
                    ? 'border-[#D96B70] bg-[#D96B70] text-white'
                    : 'border-[#D96B70]/40 text-[#D96B70] hover:bg-[#D96B70]/10'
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
                className="inline-flex items-center justify-center gap-1 rounded-[10px] border border-[var(--pocket-border)] px-3.5 py-3 text-xs font-semibold text-[var(--pocket-text)] transition hover:bg-[var(--pocket-subtle)] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                再记一笔
              </button>
            )}
            <button
              type="submit"
              disabled={isSubmitting}
              onClick={() => setKeepOpenAfterSave(false)}
              className={`flex-1 rounded-[10px] py-3 text-sm font-semibold transition active:scale-[0.98] disabled:opacity-50 ${stage.cta}`}
            >
              {isSubmitting ? '保存中…' : editingTx ? '保存修改' : '确认记账'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
