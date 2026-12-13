/**
 * 微信支付 / 支付宝 / Money Flow CSV 账单智能解析与批量导入（100% 本地解析，不上传任何数据）。
 */

import { db } from '@/db/db'
import { newId } from '@/db/ids'
import { DEFAULT_ACCOUNT_ID } from '@/db/seed'
import { createSnapshot } from './exportService'
import { matchCategoryByText } from '@/utils/smartInput'
import { monthKeyOf } from '@/utils/date'
import { MAX_AMOUNT_CENTS, toCents } from '@/utils/money'
import { toPlain } from '@/utils/plain'
import type { Category, DateKey, Transaction } from '@/types/models'

export type CsvSourceFormat = 'wechat' | 'alipay' | 'money-flow' | 'generic'

export interface CsvImportRow {
  rowId: string
  selected: boolean
  duplicate: boolean
  type: 'expense' | 'income'
  amountCents: number
  date: DateKey
  time: string | null
  categoryId: string
  rawCategory: string
  note: string
  budgetImpact: boolean
}

export interface CsvImportPreview {
  source: CsvSourceFormat
  sourceLabel: string
  rows: CsvImportRow[]
  skippedCount: number
  duplicateCount: number
}

const SOURCE_LABELS: Record<CsvSourceFormat, string> = {
  wechat: '微信支付账单',
  alipay: '支付宝账单',
  'money-flow': 'Money Flow 账单 CSV',
  generic: '通用账单 CSV',
}

/** 自动识别 UTF-8 / GB18030(GBK) 编码，兼容支付宝中文导出 */
export function decodeCsvBuffer(buffer: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buffer).replace(/^\uFEFF/, '')
  const hasReplacement = utf8.includes('\uFFFD')
  const looksValid = /交易时间|日期|收\/支|金额|类型/.test(utf8)
  if (!hasReplacement && looksValid) return utf8

  try {
    const gbk = new TextDecoder('gb18030', { fatal: false }).decode(buffer).replace(/^\uFEFF/, '')
    if (/交易时间|日期|收\/支|金额|类型/.test(gbk)) return gbk
  } catch {
    // 某些运行环境不支持 gb18030 时退回 utf8
  }
  return utf8
}

/** RFC-4180 兼容 CSV 行解析器 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field.trim())
      field = ''
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1
      row.push(field.trim())
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
      field = ''
    } else if (ch === '\n') {
      row.push(field.trim())
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field.trim())
    if (row.some((c) => c !== '')) rows.push(row)
  }

  return rows
}

function parseDateTime(raw: string): { date: DateKey; time: string | null } | null {
  const clean = raw.trim().replace(/\//g, '-')
  const match = clean.match(/(20\d{2})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/)
  if (!match) return null
  const [, y, m, d, hh, mm] = match
  const month = Number(m)
  const day = Number(d)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return {
    date: `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    time: hh && mm ? `${hh.padStart(2, '0')}:${mm}` : null,
  }
}

function normalizeNote(parts: string[]): string {
  const seen = new Set<string>()
  const cleaned: string[] = []
  for (const raw of parts) {
    const t = raw.trim()
    if (!t || t === '/' || t === '-' || seen.has(t)) continue
    seen.add(t)
    cleaned.push(t)
  }
  return cleaned.join(' · ').slice(0, 60)
}

function dupKey(date: string, type: string, amountCents: number, note: string): string {
  return `${date}|${type}|${amountCents}|${note.trim()}`
}

/**
 * 解析微信 / 支付宝 / Money Flow / 通用 CSV 文本为待确认预览列表。
 */
export function parseBillCsv(
  text: string,
  categories: Category[],
  existingTransactions: Transaction[] = [],
): CsvImportPreview {
  const matrix = parseCsvRows(text)
  if (matrix.length < 2) {
    throw new Error('CSV 文件内容为空或行数不足')
  }

  // 查找真正的表头行（微信/支付宝前 15~25 行通常是导出说明）
  let headerIdx = -1
  let source: CsvSourceFormat = 'generic'

  for (let i = 0; i < Math.min(matrix.length, 40); i += 1) {
    const cols = matrix[i].map((c) => c.replace(/\s+/g, ''))
    if (cols.includes('交易时间') && cols.includes('收/支') && cols.some((c) => c.startsWith('金额'))) {
      headerIdx = i
      if (cols.includes('商品说明') || cols.includes('交易分类')) source = 'alipay'
      else source = 'wechat'
      break
    }
    if (cols.includes('日期') && cols.includes('类型') && cols.includes('金额')) {
      headerIdx = i
      source = 'money-flow'
      break
    }
    if (cols.some((c) => /日期|时间|date/i.test(c)) && cols.some((c) => /金额|amount/i.test(c))) {
      headerIdx = i
      source = 'generic'
      break
    }
  }

  if (headerIdx < 0) {
    throw new Error('未能识别账单表头。支持微信支付账单、支付宝账单或 Money Flow 导出的 CSV。')
  }

  const headers = matrix[headerIdx].map((c) => c.replace(/\s+/g, ''))
  const colIndex = (candidates: string[]): number => {
    for (const name of candidates) {
      const exact = headers.findIndex((h) => h === name || h.toLowerCase() === name.toLowerCase())
      if (exact >= 0) return exact
    }
    for (const name of candidates) {
      const partial = headers.findIndex((h) => h.includes(name))
      if (partial >= 0) return partial
    }
    return -1
  }

  const idxDate = colIndex(['交易时间', '日期', '时间', 'date'])
  const idxDir = colIndex(['收/支', '类型', 'type'])
  const idxAmount = colIndex(['金额(元)', '金额', 'amount'])
  const idxCategory = colIndex(['交易分类', '分类', 'category'])
  const idxPeer = colIndex(['交易对方', '商户'])
  const idxGoods = colIndex(['商品说明', '商品', '备注', 'note'])
  const idxNote = colIndex(['备注', '说明', 'note'])
  const idxStatus = colIndex(['当前状态', '交易状态', '状态'])
  const idxBudget = colIndex(['计入预算'])

  const existingKeys = new Set(
    existingTransactions.map((t) => dupKey(t.date, t.type, t.amountCents, t.note)),
  )

  const rows: CsvImportRow[] = []
  let skippedCount = 0
  let duplicateCount = 0

  for (let i = headerIdx + 1; i < matrix.length; i += 1) {
    const cols = matrix[i]
    const rawDate = idxDate >= 0 ? cols[idxDate] ?? '' : ''
    const dt = parseDateTime(rawDate)
    if (!dt) {
      skippedCount += 1
      continue
    }

    // 状态过滤：跳过已关闭 / 已全额退款 / 退款成功等无效流水
    const statusText = idxStatus >= 0 ? cols[idxStatus] ?? '' : ''
    if (/已关闭|全额退款|退款成功|交易失败|已撤回/.test(statusText)) {
      skippedCount += 1
      continue
    }

    const dirText = idxDir >= 0 ? cols[idxDir] ?? '' : ''
    let type: 'expense' | 'income' | null = null
    if (/支出|expense/i.test(dirText)) type = 'expense'
    else if (/收入|income/i.test(dirText)) type = 'income'
    else if (/不计收支|中性|转账|\/|^$/.test(dirText)) {
      // 通用 CSV 若没有方向列，通过金额正负判断
      if (source === 'generic') {
        const rawAmt = idxAmount >= 0 ? cols[idxAmount] ?? '' : ''
        if (rawAmt.startsWith('+')) type = 'income'
        else if (rawAmt) type = 'expense'
      }
    }

    if (!type) {
      skippedCount += 1
      continue
    }

    const rawAmount = idxAmount >= 0 ? (cols[idxAmount] ?? '').replace(/^[+-]/, '') : ''
    const cents = toCents(rawAmount)
    if (cents === null || cents <= 0 || cents > MAX_AMOUNT_CENTS) {
      skippedCount += 1
      continue
    }

    const rawCategory = idxCategory >= 0 ? cols[idxCategory] ?? '' : ''
    const note =
      source === 'money-flow'
        ? (idxNote >= 0 ? cols[idxNote] ?? '' : '').slice(0, 60)
        : normalizeNote([
            idxPeer >= 0 ? cols[idxPeer] ?? '' : '',
            idxGoods >= 0 ? cols[idxGoods] ?? '' : '',
            idxNote >= 0 && idxNote !== idxGoods ? cols[idxNote] ?? '' : '',
          ])

    const matched = matchCategoryByText(`${rawCategory} ${note}`, type, categories)
    const fallbackCat = categories.find((c) => c.type === type && c.isActive) ?? categories[0]
    const categoryId = matched?.id ?? fallbackCat?.id ?? ''
    const budgetImpact =
      type === 'expense'
        ? idxBudget >= 0
          ? !/否|false|0/i.test(cols[idxBudget] ?? '')
          : matched?.includeInBudget ?? true
        : false

    const key = dupKey(dt.date, type, cents, note)
    const duplicate = existingKeys.has(key)
    if (duplicate) duplicateCount += 1

    rows.push({
      rowId: `csv-${i}`,
      selected: !duplicate,
      duplicate,
      type,
      amountCents: cents,
      date: dt.date,
      time: dt.time,
      categoryId,
      rawCategory,
      note,
      budgetImpact,
    })
  }

  return {
    source,
    sourceLabel: SOURCE_LABELS[source],
    rows,
    skippedCount,
    duplicateCount,
  }
}

/** 批量写入选中的 CSV 行（导入前自动创建本地快照防误操作） */
export async function commitCsvImport(rows: CsvImportRow[]): Promise<{ imported: number }> {
  const chosen = rows.filter((r) => r.selected && r.amountCents > 0 && r.categoryId)
  if (chosen.length === 0) throw new Error('没有选中可导入的账单')

  await createSnapshot('before-import')

  const stamp = new Date().toISOString()
  const records: Transaction[] = chosen.map((row) =>
    toPlain({
      id: newId(),
      type: row.type,
      amountCents: row.amountCents,
      categoryId: row.categoryId,
      date: row.date,
      month: monthKeyOf(row.date),
      time: row.time,
      note: row.note.trim().slice(0, 60),
      accountId: DEFAULT_ACCOUNT_ID,
      budgetImpact: row.type === 'expense' ? row.budgetImpact : false,
      sourcePlanId: null,
      createdAt: stamp,
      updatedAt: stamp,
    }),
  )

  await db.transaction('rw', db.transactions, async () => {
    await db.transactions.bulkAdd(records)
  })

  return { imported: records.length }
}
