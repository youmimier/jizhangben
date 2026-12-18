'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckSquare, FileSpreadsheet, Upload, X } from 'lucide-react'
import { apiFetch, ApiError } from '@/lib/api'
import { parseBankOrWalletCsv, type CsvImportCandidate } from '@/lib/csvImport'
import { formatCNY } from '@/lib/money'
import { usePocketStore } from '@/store/usePocketStore'
import type { AccountDTO, CategoryDTO } from '@/types/pocket'

interface Props {
  open: boolean
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  onClose: () => void
}

const SOURCE_LABELS: Record<string, string> = {
  wechat: '微信支付账单',
  alipay: '支付宝账单',
  pocket: 'Pocket 导出 CSV',
  generic: '通用 CSV 账单',
}

export function CsvImportModal({ open, accounts, categories, onClose }: Props) {
  const queryClient = useQueryClient()
  const showToast = usePocketStore((s) => s.showToast)

  const [source, setSource] = useState<string>('')
  const [rows, setRows] = useState<CsvImportCandidate[]>([])
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [catOverrides, setCatOverrides] = useState<Record<string, string>>({})
  const [accountId, setAccountId] = useState<string>('')
  const [skipDuplicates, setSkipDuplicates] = useState(true)
  const [skippedParseCount, setSkippedParseCount] = useState(0)
  const [busy, setBusy] = useState(false)

  if (!open) return null

  const activeAccountId =
    accountId || accounts.find((a) => a.isDefault)?.id || accounts[0]?.id || ''
  const activeCats = categories.filter((c) => c.isActive)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const buffer = await file.arrayBuffer()
    // 先尝试 UTF-8，若含大量乱码替换符则回退 GB18030（适配支付宝导出编码）
    let text = new TextDecoder('utf-8').decode(buffer)
    if ((text.match(/\uFFFD/g) ?? []).length > 5) {
      try {
        text = new TextDecoder('gb18030').decode(buffer)
      } catch {
        // 回退保持原样
      }
    }
    const result = parseBankOrWalletCsv(text, activeCats)
    setSource(result.source)
    setRows(result.rows)
    setSkippedParseCount(result.skippedCount)
    setSelectedKeys(new Set(result.rows.map((r) => r.rowKey)))
    const initCats: Record<string, string> = {}
    for (const r of result.rows) {
      if (r.suggestedCategoryId) initCats[r.rowKey] = r.suggestedCategoryId
    }
    setCatOverrides(initCats)
    if (result.rows.length === 0) {
      showToast('未识别到可导入的收支行，请确认为微信/支付宝/Pocket CSV 账单', 'error')
    }
  }

  function toggleRow(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAll() {
    if (selectedKeys.size === rows.length) {
      setSelectedKeys(new Set())
    } else {
      setSelectedKeys(new Set(rows.map((r) => r.rowKey)))
    }
  }

  async function submitImport() {
    const picked = rows.filter((r) => selectedKeys.has(r.rowKey))
    if (picked.length === 0 || !activeAccountId) {
      showToast('请先选择要导入的账单与账户', 'error')
      return
    }
    setBusy(true)
    try {
      const res = await apiFetch<{ importedCount: number; duplicateCount: number }>('/api/import/csv', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccountId,
          skipDuplicates,
          items: picked.map((r) => ({
            date: r.date,
            type: r.type,
            amountCents: r.amountCents,
            categoryId: catOverrides[r.rowKey] || r.suggestedCategoryId || null,
            note: r.note,
          })),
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
        `成功导入 ${res.importedCount} 笔账单${
          res.duplicateCount > 0 ? `（自动跳过 ${res.duplicateCount} 笔重复记录）` : ''
        }`,
      )
      setRows([])
      onClose()
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '导入失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="智能导入 CSV 账单"
        onClick={(e) => e.stopPropagation()}
        className="animate-slide-up flex max-h-[88vh] w-full max-w-2xl flex-col rounded-[18px] bg-[var(--pocket-surface)] p-5 shadow-2xl sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[#183B2D] dark:text-[#45B88B]" />
            <div>
              <h3 className="text-base font-semibold text-[var(--pocket-text)]">智能导入 CSV 账单</h3>
              <p className="text-xs text-[var(--pocket-muted)]">
                支持微信支付账单、支付宝账单（自动兼容 UTF-8 / GBK）与 Pocket 导出 CSV
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导入弹窗"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 上传区与目标账户 */}
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-dashed border-[var(--pocket-border)] bg-[var(--pocket-subtle)]/70 p-3.5">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] bg-[#183B2D] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#122E23] dark:bg-[#2F9B72]">
            <Upload className="h-3.5 w-3.5" />
            选择 CSV 文件
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          <select
            value={activeAccountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label="导入目标账户"
            className="rounded-[10px] border border-[var(--pocket-border)] bg-[var(--pocket-surface)] px-3 py-2 text-xs"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                导入到：{a.name}
              </option>
            ))}
          </select>

          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--pocket-muted)]">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => setSkipDuplicates(e.target.checked)}
            />
            自动跳过重复账单
          </label>
        </div>

        {/* 预览与分类校对表 */}
        {rows.length > 0 ? (
          <>
            <div className="mb-2 flex items-center justify-between text-xs text-[var(--pocket-muted)]">
              <span>
                已识别为 <strong className="text-[var(--pocket-text)]">{SOURCE_LABELS[source] ?? source}</strong> · 共{' '}
                {rows.length} 条可导入{skippedParseCount > 0 ? `（已过滤 ${skippedParseCount} 条无效/不计收支行）` : ''}
              </span>
              <button
                type="button"
                onClick={toggleAll}
                className="inline-flex items-center gap-1 font-medium text-[#183B2D] hover:underline dark:text-[#45B88B]"
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {selectedKeys.size === rows.length ? '取消全选' : '全选'}（已选 {selectedKeys.size}）
              </button>
            </div>

            <div className="flex-1 overflow-y-auto rounded-[12px] border border-[var(--pocket-border)]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[var(--pocket-subtle)] text-[var(--pocket-muted)]">
                  <tr>
                    <th className="w-8 px-3 py-2" />
                    <th className="px-2 py-2">日期</th>
                    <th className="px-2 py-2">商户 / 备注</th>
                    <th className="px-2 py-2">自动分类</th>
                    <th className="px-3 py-2 text-right">金额</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--pocket-border)]">
                  {rows.slice(0, 200).map((r) => {
                    const checked = selectedKeys.has(r.rowKey)
                    const catPool = activeCats.filter((c) =>
                      r.type === 'INCOME' ? c.type === 'INCOME' : c.type === 'EXPENSE',
                    )
                    return (
                      <tr key={r.rowKey} className={checked ? '' : 'opacity-45'}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRow(r.rowKey)}
                          />
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 tabular-nums text-[var(--pocket-muted)]">
                          {r.date}
                        </td>
                        <td className="max-w-[200px] truncate px-2 py-2 font-medium text-[var(--pocket-text)]">
                          {r.note}
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={catOverrides[r.rowKey] ?? r.suggestedCategoryId ?? ''}
                            onChange={(e) =>
                              setCatOverrides((prev) => ({ ...prev, [r.rowKey]: e.target.value }))
                            }
                            className="rounded-[6px] border border-[var(--pocket-border)] bg-[var(--pocket-subtle)] px-2 py-1 text-[11px]"
                          >
                            {catPool.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums ${
                            r.type === 'INCOME' || r.type === 'REFUND'
                              ? 'text-[#2F9B72]'
                              : 'text-[var(--pocket-text)]'
                          }`}
                        >
                          {r.type === 'EXPENSE' ? '-' : '+'}
                          {formatCNY(r.amountCents)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[10px] border border-[var(--pocket-border)] px-4 py-2 text-xs font-medium text-[var(--pocket-muted)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy || selectedKeys.size === 0}
                onClick={() => void submitImport()}
                className="rounded-[10px] bg-[#183B2D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#122E23] disabled:opacity-50 dark:bg-[#2F9B72]"
              >
                {busy ? '导入中…' : `确认导入 ${selectedKeys.size} 笔账单`}
              </button>
            </div>
          </>
        ) : (
          <div className="rounded-[14px] border border-[var(--pocket-border)] py-12 text-center text-xs text-[var(--pocket-muted)]">
            请选择从微信支付（账单导出）、支付宝或 Pocket 导出的 `.csv` 文件，系统将自动识别字段并匹配分类。
          </div>
        )}
      </div>
    </div>
  )
}
