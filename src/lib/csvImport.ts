import dayjs from 'dayjs'
import { yuanToCents } from './money'
import { guessCategoryByText, type NlCategoryOption } from './nlParser'

export interface CsvImportCandidate {
  rowKey: string
  date: string
  type: 'EXPENSE' | 'INCOME' | 'REFUND'
  amountCents: number
  note: string
  rawCategory: string
  suggestedCategoryId: string | null
  suggestedCategoryName: string | null
  source: 'wechat' | 'alipay' | 'pocket' | 'generic'
}

/** 轻量 RFC4180 CSV 行解析（支持双引号与内嵌逗号） */
function parseCsvRow(line: string): string[] {
  const cols: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  cols.push(cur.trim())
  return cols
}

function normalizeDateKey(raw: string): string | null {
  const cleaned = raw.trim().replace(/\//g, '-')
  const m = cleaned.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (!m) return null
  const d = dayjs(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`)
  return d.isValid() ? d.format('YYYY-MM-DD') : null
}

/**
 * 智能解析微信支付账单 CSV、支付宝账单 CSV、Pocket 导出 CSV 或通用 CSV
 */
export function parseBankOrWalletCsv(
  csvText: string,
  categories: NlCategoryOption[],
): { source: 'wechat' | 'alipay' | 'pocket' | 'generic'; rows: CsvImportCandidate[]; skippedCount: number } {
  const text = csvText.replace(/^\uFEFF/, '')
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  // 自动定位表头行（微信/支付宝账单前 10~25 行常为统计说明）
  let headerIdx = -1
  let headers: string[] = []
  let source: 'wechat' | 'alipay' | 'pocket' | 'generic' = 'generic'

  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const cols = parseCsvRow(lines[i])
    const joined = cols.join('|')
    if (joined.includes('交易时间') && joined.includes('交易对方') && joined.includes('收/支')) {
      headerIdx = i
      headers = cols
      source = joined.includes('商品说明') || joined.includes('交易分类') ? 'alipay' : 'wechat'
      break
    }
    if (joined.includes('日期') && joined.includes('类型') && joined.includes('金额')) {
      headerIdx = i
      headers = cols
      source = joined.includes('工资周期') ? 'pocket' : 'generic'
      break
    }
  }

  if (headerIdx < 0) {
    return { source: 'generic', rows: [], skippedCount: lines.length }
  }

  const colIndex = (patterns: RegExp[]) =>
    headers.findIndex((h) => patterns.some((p) => p.test(h)))

  const dateCol = colIndex([/交易时间/, /^日期/, /时间/])
  const typeCol = colIndex([/^收\/支$/, /^类型$/, /收支/])
  const amountCol = colIndex([/金额/])
  const merchantCol = colIndex([/交易对方/, /商户/])
  const descCol = colIndex([/商品说明/, /^商品$/, /^备注$/, /说明/])
  const catCol = colIndex([/交易分类/, /^分类$/, /交易类型/])
  const statusCol = colIndex([/当前状态/, /交易状态/, /状态/])

  const rows: CsvImportCandidate[] = []
  let skippedCount = 0

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i])
    if (cols.length < 3) continue

    const dateKey = dateCol >= 0 ? normalizeDateKey(cols[dateCol] || '') : null
    if (!dateKey) {
      skippedCount += 1
      continue
    }

    const statusStr = statusCol >= 0 ? (cols[statusCol] || '') : ''
    if (/已关闭|交易失败|未支付|待支付/.test(statusStr)) {
      skippedCount += 1
      continue
    }

    const rawType = typeCol >= 0 ? (cols[typeCol] || '') : '支出'
    if (/不计收支|中性交易|转账|储蓄/.test(rawType)) {
      skippedCount += 1
      continue
    }

    let type: 'EXPENSE' | 'INCOME' | 'REFUND' = 'EXPENSE'
    if (/退款|冲正/.test(rawType) || /已退款/.test(statusStr)) type = 'REFUND'
    else if (/收入/.test(rawType)) type = 'INCOME'

    const rawAmtStr = (amountCol >= 0 ? cols[amountCol] : '')?.replace(/[¥￥,\s]/g, '') ?? ''
    const amountCents = Math.abs(yuanToCents(rawAmtStr))
    if (amountCents <= 0) {
      skippedCount += 1
      continue
    }

    const merchant = merchantCol >= 0 ? (cols[merchantCol] || '').replace(/^\/$/, '') : ''
    const desc = descCol >= 0 ? (cols[descCol] || '').replace(/^\/$/, '') : ''
    const rawCategory = catCol >= 0 ? (cols[catCol] || '').replace(/^\/$/, '') : ''

    const noteParts = [merchant, desc].filter((s) => s && s !== '/')
    const note = noteParts.join(' · ').slice(0, 100) || rawCategory || '导入账单'

    const guessed = guessCategoryByText(`${rawCategory} ${note}`, type, categories)
    rows.push({
      rowKey: `${i}-${dateKey}-${amountCents}`,
      date: dateKey,
      type,
      amountCents,
      note,
      rawCategory,
      suggestedCategoryId: guessed?.id ?? null,
      suggestedCategoryName: guessed?.name ?? null,
      source,
    })
  }

  return { source, rows, skippedCount }
}
