'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CornerDownLeft, Mic, MicOff, Sparkles } from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { formatCNY } from '@/lib/money'
import { parseNaturalTransaction } from '@/lib/nlParser'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO } from '@/types/pocket'

interface Props {
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  selectedDate?: string
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

const TYPE_LABEL: Record<string, { text: string; cls: string }> = {
  EXPENSE: { text: '支出', cls: 'bg-[#183B2D] text-white dark:bg-[#2F9B72]' },
  INCOME: { text: '收入', cls: 'bg-[#2F9B72] text-white' },
  TRANSFER: { text: '转账/还款', cls: 'bg-[#5D96D2] text-white' },
  REFUND: { text: '退款', cls: 'bg-[#D8A64C] text-white' },
}

export function SmartQuickBar({ accounts, categories, selectedDate }: Props) {
  const queryClient = useQueryClient()
  const showToast = usePocketStore((s) => s.showToast)
  const openQuickRecord = usePocketStore((s) => s.openQuickRecord)

  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [speechSupported, setSpeechSupported] = useState(false)
  const recRef = useRef<SpeechRecognitionLike | null>(null)

  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    if (win.SpeechRecognition || win.webkitSpeechRecognition) {
      setSpeechSupported(true)
    }
    return () => {
      recRef.current?.stop()
    }
  }, [])

  const parsed = useMemo(() => {
    if (!text.trim()) return null
    return parseNaturalTransaction(
      text,
      categories.filter((c) => c.isActive),
      accounts,
      selectedDate,
    )
  }, [text, categories, accounts, selectedDate])

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop()
      setListening(false)
      return
    }
    const win = window as unknown as Record<string, new () => SpeechRecognitionLike>
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition
    if (!Ctor) {
      showToast('当前浏览器不支持语音识别，请使用 Chrome / Edge / Safari', 'info')
      return
    }
    try {
      const rec = new Ctor()
      rec.lang = 'zh-CN'
      rec.continuous = false
      rec.interimResults = true
      rec.onresult = (ev) => {
        let combined = ''
        for (let i = 0; i < ev.results.length; i++) {
          combined += ev.results[i][0]?.transcript ?? ''
        }
        if (combined.trim()) setText(combined.trim())
      }
      rec.onerror = () => {
        setListening(false)
        showToast('语音识别未获取内容，请重试或直接打字输入', 'info')
      }
      rec.onend = () => setListening(false)
      recRef.current = rec
      setListening(true)
      rec.start()
    } catch {
      setListening(false)
    }
  }

  async function confirmSave(e: React.FormEvent) {
    e.preventDefault()
    if (!parsed || !parsed.amountCents || !parsed.accountId) {
      showToast('请输入包含金额的描述，例如：午饭 35 或 昨天攀岩 120', 'info')
      return
    }
    if (parsed.type === 'TRANSFER' && !parsed.toAccountId) {
      showToast('未能识别转入账户，请点「微调」手动选择账户', 'info')
      return
    }

    setBusy(true)
    try {
      await apiFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          type: parsed.type,
          amountCents: parsed.amountCents,
          categoryId: parsed.type === 'TRANSFER' ? null : parsed.categoryId,
          accountId: parsed.accountId,
          toAccountId: parsed.type === 'TRANSFER' ? parsed.toAccountId : null,
          date: parsed.date,
          note: parsed.note,
        }),
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-meta'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
      ])
      showToast(
        `已记入 ${TYPE_LABEL[parsed.type].text} · ${parsed.note} ${formatCNY(parsed.amountCents)}`,
      )
      setText('')
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '保存失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="一句话速记" className="pocket-card p-3 shadow-xs">
      <form onSubmit={confirmSave} className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-[10px] bg-[var(--pocket-subtle)] px-3 py-2">
          <Sparkles className="h-4 w-4 shrink-0 text-[#183B2D] dark:text-[#45B88B]" />
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="一句话智能记账"
            placeholder="一句话秒记：如「昨天 攀岩门票 120」「午饭 28+12」「还招行信用卡 500」"
            className="w-full bg-transparent text-xs text-[var(--pocket-text)] placeholder:text-[var(--pocket-muted)] outline-none sm:text-sm"
          />
          {speechSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              title={listening ? '停止语音输入' : '语音速记'}
              aria-label="语音速记"
              className={`rounded-[8px] p-1 transition ${
                listening
                  ? 'bg-[#D96B70] text-white'
                  : 'text-[var(--pocket-muted)] hover:bg-[var(--pocket-surface)] hover:text-[var(--pocket-text)]'
              }`}
            >
              {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>

        {parsed && parsed.amountCents ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-[6px] px-2 py-0.5 text-[11px] font-semibold ${TYPE_LABEL[parsed.type].cls}`}>
              {TYPE_LABEL[parsed.type].text}
            </span>
            {parsed.categoryName && (
              <span className="rounded-[6px] bg-[var(--pocket-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--pocket-text)]">
                {parsed.categoryName}
              </span>
            )}
            <span className="text-xs font-bold text-[var(--pocket-text)] tabular-nums">
              {formatCNY(parsed.amountCents)}
            </span>
            <span className="hidden text-[11px] text-[var(--pocket-muted)] sm:inline tabular-nums">
              {parsed.date.slice(5)} · {parsed.accountName}
              {parsed.toAccountName ? `→${parsed.toAccountName}` : ''}
            </span>
            <button
              type="button"
              onClick={() =>
                openQuickRecord({
                  type: parsed.type,
                  amountCents: parsed.amountCents ?? undefined,
                  date: parsed.date,
                  categoryId: parsed.categoryId,
                  accountId: parsed.accountId,
                  note: parsed.note,
                })
              }
              className="rounded-[8px] border border-[var(--pocket-border)] px-2 py-1.5 text-[11px] font-medium text-[var(--pocket-muted)] hover:bg-[var(--pocket-subtle)]"
            >
              微调
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-[8px] bg-[#183B2D] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#122E23] disabled:opacity-50 dark:bg-[#2F9B72]"
            >
              <CornerDownLeft className="h-3.5 w-3.5" />
              {busy ? '入账中…' : '确认入账'}
            </button>
          </div>
        ) : null}
      </form>
    </section>
  )
}
