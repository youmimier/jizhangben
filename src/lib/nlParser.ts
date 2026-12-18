import dayjs from 'dayjs'
import { evaluateMoneyExpression } from './expression'

export interface NlCategoryOption {
  id: string
  name: string
  type: 'EXPENSE' | 'INCOME'
}

export interface NlAccountOption {
  id: string
  name: string
  isDefault?: boolean
  isSavings?: boolean
  isLiability?: boolean
}

export interface ParsedNaturalTx {
  raw: string
  type: 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'REFUND'
  amountCents: number | null
  date: string
  categoryId: string | null
  categoryName: string | null
  accountId: string | null
  accountName: string | null
  toAccountId: string | null
  toAccountName: string | null
  note: string
  confidence: 'high' | 'medium' | 'low'
}

const EXPENSE_KEYWORDS: Array<{ match: RegExp; catNames: string[] }> = [
  { match: /攀岩|抱石|岩馆|镁粉|攀岩鞋|线路/, catNames: ['攀岩'] },
  { match: /房租|水电|燃气|物业|押金|合租/, catNames: ['房租'] },
  { match: /固定账单|宽带|房贷|车贷|保险|物业费/, catNames: ['固定账单'] },
  { match: /地铁|公交|打车|滴滴|高德|车费|加油|停车|话费|流量|gpt|chatgpt|claude|会员|订阅|icloud|梯子/i, catNames: ['话费/GPT/车费'] },
  { match: /电影|聚餐|火锅|烧烤|酒吧|ktv|游戏|steam|switch|剧本杀|桌游|露营|演唱会|展览|演出|门票|旅游|机票|酒店/i, catNames: ['娱乐支出'] },
  { match: /淘宝|京东|拼多多|日用品|洗护|衣服|鞋|护肤|化妆|数码|收纳|宜家|购物|网购|快递/, catNames: ['购物生活'] },
  { match: /早餐|早饭|午饭|午餐|晚饭|晚餐|夜宵|外卖|美团|饿了么|咖啡|星巴克|瑞幸|奶茶|喜茶|霸王茶姬|水果|超市|买菜|生鲜|便利店|面|粉|饭|餐|食堂|零食/, catNames: ['生活费'] },
]

const INCOME_KEYWORDS: Array<{ match: RegExp; catNames: string[] }> = [
  { match: /工资|发薪|薪资|底薪|绩效|年终奖|奖金/, catNames: ['工资'] },
  { match: /报销|红包|兼职|副业|稿费|分红|利息|闲鱼|转卖|返现|补贴|收入|收到|进账/, catNames: ['其他收入'] },
]

/**
 * Pocket 1.2 离线自然语言记账解析引擎（零延迟、确定性、支持中文口语与加减算式）
 * 示例：
 * - "昨天 攀岩门票 120"
 * - "星巴克拿铁 28+10 微信"
 * - "前天 退款 45 淘宝衣服"
 * - "还招行信用卡 500"
 * - "收到报销 260"
 */
export function parseNaturalTransaction(
  input: string,
  categories: NlCategoryOption[],
  accounts: NlAccountOption[],
  nowDateKey: string = dayjs().format('YYYY-MM-DD'),
): ParsedNaturalTx {
  const raw = input.trim()
  let rest = raw
  let date = nowDateKey

  // 1. 解析日期关键词
  if (/大前天/.test(rest)) {
    date = dayjs(nowDateKey).subtract(3, 'day').format('YYYY-MM-DD')
    rest = rest.replace(/大前天/g, ' ')
  } else if (/前天/.test(rest)) {
    date = dayjs(nowDateKey).subtract(2, 'day').format('YYYY-MM-DD')
    rest = rest.replace(/前天/g, ' ')
  } else if (/昨天|昨日/.test(rest)) {
    date = dayjs(nowDateKey).subtract(1, 'day').format('YYYY-MM-DD')
    rest = rest.replace(/昨天|昨日/g, ' ')
  } else if (/明天/.test(rest)) {
    date = dayjs(nowDateKey).add(1, 'day').format('YYYY-MM-DD')
    rest = rest.replace(/明天/g, ' ')
  } else if (/今天|今日/.test(rest)) {
    rest = rest.replace(/今天|今日/g, ' ')
  } else {
    const mdMatch = rest.match(/(?:(\d{4})[-/年])?(\d{1,2})[月/-](\d{1,2})[日号]?/)
    if (mdMatch) {
      const y = mdMatch[1] ? Number(mdMatch[1]) : dayjs(nowDateKey).year()
      const m = Number(mdMatch[2])
      const d = Number(mdMatch[3])
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
        rest = rest.replace(mdMatch[0], ' ')
      }
    }
  }

  // 2. 提取金额（支持 38.5+12 算式，兼容 元/块/¥ 前后缀）
  let amountCents: number | null = null
  const exprMatch = rest.match(/[¥￥]?\s*(\d+(?:\.\d{1,2})?(?:\s*[+-]\s*\d+(?:\.\d{1,2})?)+)\s*(?:元|块|rmb)?/i)
  if (exprMatch) {
    const ev = evaluateMoneyExpression(exprMatch[1])
    if (ev.valid && ev.cents) {
      amountCents = ev.cents
      rest = rest.replace(exprMatch[0], ' ')
    }
  } else {
    const numMatch = rest.match(/[¥￥]?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块|rmb)?/i)
    if (numMatch) {
      const ev = evaluateMoneyExpression(numMatch[1])
      if (ev.valid && ev.cents) {
        amountCents = ev.cents
        rest = rest.replace(numMatch[0], ' ')
      }
    }
  }

  // 3. 识别交易类型
  let type: ParsedNaturalTx['type'] = 'EXPENSE'
  const liabilityAccs = accounts.filter((a) => a.isLiability)
  const assetAccs = accounts.filter((a) => !a.isLiability && !a.isSavings)
  const defaultAsset = assetAccs.find((a) => a.isDefault) ?? assetAccs[0] ?? accounts[0] ?? null

  if (/退款|退货|退回|冲正/.test(raw)) {
    type = 'REFUND'
  } else if (/还信用卡|还款|还.+卡|转账|转给|转入/.test(raw)) {
    type = 'TRANSFER'
  } else if (/工资|发薪|奖金|绩效|报销|兼职|收入|收到|进账|分红|红包/.test(raw) && !/发红包|给红包/.test(raw)) {
    type = 'INCOME'
  }

  // 4. 匹配账户
  let matchedAcc: NlAccountOption | null = null
  let matchedToAcc: NlAccountOption | null = null

  if (type === 'TRANSFER') {
    const targetCard =
      liabilityAccs.find((a) => raw.includes(a.name)) ??
      (/信用卡|还款/.test(raw) ? liabilityAccs[0] : null)
    if (targetCard) {
      matchedAcc = defaultAsset
      matchedToAcc = targetCard
    } else {
      const mentioned = accounts.filter((a) => raw.includes(a.name))
      matchedAcc = mentioned[0] ?? defaultAsset
      matchedToAcc = mentioned[1] ?? accounts.find((a) => a.id !== matchedAcc?.id) ?? null
    }
  } else {
    matchedAcc =
      accounts.find((a) => raw.includes(a.name)) ??
      (/信用卡/.test(raw) ? liabilityAccs[0] ?? null : null) ??
      (/微信/.test(raw) ? accounts.find((a) => /微信/.test(a.name)) ?? null : null) ??
      (/支付宝/.test(raw) ? accounts.find((a) => /支付宝/.test(a.name)) ?? null : null) ??
      defaultAsset
  }

  // 5. 匹配分类（优先精准命中用户分类名，其次关键词词典）
  let matchedCat: NlCategoryOption | null = null
  if (type !== 'TRANSFER') {
    const pool = categories.filter((c) => c.type === (type === 'INCOME' ? 'INCOME' : 'EXPENSE'))
    matchedCat = pool.find((c) => raw.includes(c.name)) ?? null

    if (!matchedCat) {
      const rules = type === 'INCOME' ? INCOME_KEYWORDS : EXPENSE_KEYWORDS
      for (const rule of rules) {
        if (rule.match.test(raw)) {
          matchedCat = pool.find((c) => rule.catNames.includes(c.name)) ?? null
          if (matchedCat) break
        }
      }
    }
    if (!matchedCat && pool.length > 0) {
      matchedCat = pool.find((c) => c.name === '生活费') ?? pool[0]
    }
  }

  // 6. 清理干净备注
  if (matchedAcc && raw.includes(matchedAcc.name)) {
    rest = rest.replace(matchedAcc.name, ' ')
  }
  const cleanNote = rest
    .replace(/花了|花掉|花费|支出|消费|支付|付了|买了/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const confidence: ParsedNaturalTx['confidence'] =
    amountCents && (matchedCat || type === 'TRANSFER') ? 'high' : amountCents ? 'medium' : 'low'

  return {
    raw,
    type,
    amountCents,
    date,
    categoryId: matchedCat?.id ?? null,
    categoryName: matchedCat?.name ?? null,
    accountId: matchedAcc?.id ?? null,
    accountName: matchedAcc?.name ?? null,
    toAccountId: matchedToAcc?.id ?? null,
    toAccountName: matchedToAcc?.name ?? null,
    note: cleanNote || matchedCat?.name || raw,
    confidence,
  }
}

/** 根据商户/商品摘要自动推荐分类（供微信/支付宝 CSV 导入复用） */
export function guessCategoryByText(
  text: string,
  txType: 'EXPENSE' | 'INCOME' | 'REFUND',
  categories: NlCategoryOption[],
): NlCategoryOption | null {
  const pool = categories.filter((c) => c.type === (txType === 'INCOME' ? 'INCOME' : 'EXPENSE'))
  const exact = pool.find((c) => text.includes(c.name))
  if (exact) return exact
  const rules = txType === 'INCOME' ? INCOME_KEYWORDS : EXPENSE_KEYWORDS
  for (const r of rules) {
    if (r.match.test(text)) {
      const hit = pool.find((c) => r.catNames.includes(c.name))
      if (hit) return hit
    }
  }
  return pool.find((c) => c.name === '生活费') ?? pool[0] ?? null
}
