/**
 * 一句话自然语言记账解析引擎（纯本地、零延迟、确定性）。
 *
 * 支持示例：
 *   "午饭 32.5"                 -> 支出 / 餐饮 / 3250分 / 今天 / 备注"午饭"
 *   "昨天瑞幸咖啡 19.9"          -> 支出 / 餐饮 / 1990分 / 昨天 / 备注"瑞幸咖啡"
 *   "前天打车回家 28+5"          -> 支出 / 交通 / 3300分 / 前天 / 备注"打车回家"
 *   "工资 +8000" / "发工资 8000" -> 收入 / 工资 / 800000分 / 今天 / 备注"工资"
 *   "12月5日 电影票 45元"        -> 支出 / 电影 / 4500分 / YYYY-12-05 / 备注"电影票"
 */

import { addDays, todayKey } from './date'
import { evaluateAmountExpression } from './expression'
import type { Category, DateKey } from '@/types/models'

export interface ParsedSmartEntry {
  type: 'expense' | 'income'
  amountCents: number
  categoryId: string | null
  categoryName: string | null
  /** 识别到的账户关键词（如 支付宝 / 微信 / 银行卡） */
  accountHint?: string | null
  date: DateKey
  note: string
  /** 是否显式带日期词（用于 UI 展示提示） */
  dateExplicit: boolean
  /** 匹配到的算式原文 */
  amountRaw: string
}

const ACCOUNT_HINT_WORDS = [
  '支付宝',
  '花呗',
  '余额宝',
  '微信零钱',
  '微信支付',
  '微信',
  '银行卡',
  '储蓄卡',
  '信用卡',
  '招商',
  '招行',
  '工商',
  '工行',
  '建设',
  '建行',
  '农业',
  '农行',
  '中行',
  '交行',
  '现金',
]

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0, 〇: 0,
  一: 1, 壹: 1,
  二: 2, 两: 2, 俩: 2, 贰: 2,
  三: 3, 叁: 3,
  四: 4, 肆: 4,
  五: 5, 伍: 5,
  六: 6, 陆: 6,
  七: 7, 柒: 7,
  八: 8, 捌: 8,
  九: 9, 玖: 9,
}

/** 将中文整数词转为阿拉伯数字，如 "十九" -> 19, "两百五" -> 250, "八千五" -> 8500 */
function parseChineseInt(token: string): number | null {
  if (!token) return null
  if (/^\d+$/.test(token)) return Number(token)

  // 口语简称：两百五 -> 250, 三千二 -> 3200, 一万五 -> 15000
  const shorthand = token.match(/^([一二两三四五六七八九])([百千万])([一二三四五六七八九])$/)
  if (shorthand) {
    const lead = CN_DIGIT_MAP[shorthand[1]] ?? 0
    const unit = shorthand[2] === '百' ? 100 : shorthand[2] === '千' ? 1000 : 10000
    const tail = CN_DIGIT_MAP[shorthand[3]] ?? 0
    return lead * unit + tail * (unit / 10)
  }

  let total = 0
  let section = 0
  let num = 0
  let seen = false

  for (const ch of token) {
    if (ch in CN_DIGIT_MAP) {
      num = CN_DIGIT_MAP[ch]
      seen = true
    } else if (ch === '十' || ch === '拾') {
      section += (seen ? num : 1) * 10
      num = 0
      seen = true
    } else if (ch === '百' || ch === '佰') {
      section += (num || 1) * 100
      num = 0
      seen = true
    } else if (ch === '千' || ch === '仟') {
      section += (num || 1) * 1000
      num = 0
      seen = true
    } else if (ch === '万') {
      total += (section + num || 1) * 10000
      section = 0
      num = 0
      seen = true
    } else {
      return null
    }
  }
  const result = total + section + num
  return seen && result > 0 ? result : null
}

/**
 * 将语音或口语中的中文数字金额标准化为阿拉伯数字，如：
 *   "十九块九" -> "19.9元"
 *   "三十五块钱" -> "35元"
 *   "两百五" -> "250元"
 *   "三块五" -> "3.5元"
 *   "一点五" -> "1.5"
 */
export function normalizeSpokenChineseAmounts(text: string): string {
  let out = text

  // 1) X块Y / X元Y毛 / X块半 (如 "十九块九", "三块五", "十五块半", "19块9")
  out = out.replace(
    /([零〇一二两俩三四五六七八九十百千万\d]+)\s*(?:块钱|块|元)\s*(半|[零一二三四五六七八九\d])(?:\s*(?:毛|角)(?:\s*([零一二三四五六七八九\d])分?)?)?/g,
    (full, yuanRaw: string, jiaoRaw: string, fenRaw?: string) => {
      const yuan = parseChineseInt(yuanRaw)
      if (yuan === null) return full
      if (jiaoRaw === '半') return `${yuan}.5元`
      const jiao = /^\d$/.test(jiaoRaw) ? Number(jiaoRaw) : (CN_DIGIT_MAP[jiaoRaw] ?? null)
      if (jiao === null) return full
      if (fenRaw) {
        const fen = /^\d$/.test(fenRaw) ? Number(fenRaw) : (CN_DIGIT_MAP[fenRaw] ?? 0)
        return `${yuan}.${jiao}${fen}元`
      }
      return `${yuan}.${jiao}元`
    },
  )

  // 2) X块钱 / X块 / X元 (如 "三十五块", "两百元", "八千五元")
  out = out.replace(
    /([零〇一二两俩三四五六七八九十百千万]+)\s*(?:块钱|块|元)/g,
    (full, yuanRaw: string) => {
      const yuan = parseChineseInt(yuanRaw)
      return yuan !== null ? `${yuan}元` : full
    },
  )

  // 3) 纯中文点小数 (如 "十九点九")
  out = out.replace(
    /([零〇一二两三四五六七八九十百千]+)点([零一二三四五六七八九]{1,2})/g,
    (full, intRaw: string, decRaw: string) => {
      const intVal = parseChineseInt(intRaw)
      if (intVal === null) return full
      const decDigits = [...decRaw].map((c) => CN_DIGIT_MAP[c]).join('')
      return `${intVal}.${decDigits}`
    },
  )

  // 4) 独立口语大数（至少2字且含十/百/千/万，避免误伤"买一个"、"二楼"）
  out = out.replace(
    /(?<![\d零一二两三四五六七八九十百千万])([一二两三四五六七八九]?[十百千万][零一二三四五六七八九十百千]*)(?![月日号楼层杯份个次条本只张件])/g,
    (full, cnRaw: string) => {
      if (cnRaw === '十' || cnRaw.length < 2) {
        if (cnRaw === '十') return '10'
        return full
      }
      const val = parseChineseInt(cnRaw)
      return val !== null ? String(val) : full
    },
  )

  return out
}

/** 收入触发关键词（命中则自动切为收入类型） */
const INCOME_KEYWORDS = [
  '工资',
  '薪水',
  '月薪',
  '底薪',
  '发薪',
  '奖金',
  '年终奖',
  '绩效',
  '提成',
  '分红',
  '报销',
  '兼职',
  '外快',
  '副业',
  '稿费',
  '红包',
  '收款',
  '入账',
  '返现',
  '退税',
  '退款',
  '理财收益',
  '利息',
  '股息',
]

/** 常见消费/收入场景关键词 -> 分类名映射 */
const CATEGORY_KEYWORD_MAP: Array<{ categoryName: string; keywords: string[] }> = [
  {
    categoryName: '餐饮',
    keywords: [
      '午饭', '午餐', '晚饭', '晚餐', '早饭', '早餐', '宵夜', '夜宵', '吃饭', '聚餐', '外卖',
      '奶茶', '咖啡', '瑞幸', '星巴克', '霸王茶姬', '喜茶', '蜜雪', '库迪', '茶百道', '古茗', '沪上阿姨', '一点点',
      '麦当劳', '肯德基', '汉堡', '必胜客', '海底捞', '塔斯汀',
      '火锅', '烧烤', '拉面', '米线', '面条', '包子', '水果', '零食', '面包', '蛋糕', '甜品',
      '饮料', '矿泉水', '美团', '饿了么', '食堂', '盒饭', '快餐', '饮品', '茶饮', '餐饮', '美食',
    ],
  },
  {
    categoryName: '交通',
    keywords: [
      '地铁', '公交', '打车', '滴滴', '高德', '曹操', 'T3出行', '花小猪', '出租车', '网约车', '高铁', '火车', '动车', '12306', '铁路',
      '机票', '飞机', '加油', '油费', '充电', '停车', '过路费', '高速', 'ETC', '共享单车', '青桔',
      '哈啰', '美团单车', '修车', '洗车', '交通', '车费', '通行费',
    ],
  },
  {
    categoryName: '房租',
    keywords: ['房租', '租房', '月租', '房贷', '按揭', '物业', '物业费', '取暖费'],
  },
  {
    categoryName: '水电燃气',
    keywords: ['水费', '电费', '燃气', '煤气', '水电', '宽带', '网费', '话费', '流量', '手机费', '充话费', '中国移动', '中国联通', '中国电信'],
  },
  {
    categoryName: '日用品',
    keywords: ['日用品', '超市', '盒马', '山姆', '叮咚', '朴朴', '永辉', '大润发', '沃尔玛', '便利店', '罗森', '全家', '7-11', '纸巾', '洗发水', '沐浴露', '牙膏', '洗衣液', '垃圾袋', '清洁', '理发', '剪头', '顺丰', '菜鸟'],
  },
  {
    categoryName: '购物',
    keywords: ['淘宝', '天猫', '京东', '拼多多', '抖音', '小红书', '得物', '唯品会', '闲鱼', '购物', '衣服', '鞋子', '裤子', '包', '护肤', '化妆品', '快递', '网购', '买衣服'],
  },
  {
    categoryName: '数码',
    keywords: ['手机', '电脑', '耳机', '键盘', '鼠标', '充电宝', '数据线', '数码', 'Apple', '苹果', 'iCloud', '会员', '软件', '云盘', '服务器'],
  },
  {
    categoryName: '医疗',
    keywords: ['医院', '看病', '挂号', '买药', '药店', '体检', '牙科', '洗牙', '感冒药', '医疗', '医保'],
  },
  {
    categoryName: '电影',
    keywords: ['电影', '影院', '猫眼', '淘票票', '演出', '话剧', '演唱会', '音乐会'],
  },
  {
    categoryName: '游戏',
    keywords: ['游戏', 'Steam', 'Switch', 'PS5', '充值', '点卡', '氪金', '皮肤', '王者', '原神'],
  },
  {
    categoryName: '娱乐',
    keywords: ['KTV', '密室', '剧本杀', '桌游', '酒吧', '网吧', '游乐场', '门票', '运动', '健身', '羽毛球', '游泳', '攀岩', '台球'],
  },
  {
    categoryName: '旅行',
    keywords: ['酒店', '民宿', '住宿', '旅游', '旅行', '景点', '景区', '签证'],
  },
  {
    categoryName: '社交',
    keywords: ['请客', '送礼', '礼物', '份子钱', '随礼', '红包', '聚会', '鲜花', '转账'],
  },
  {
    categoryName: '学习',
    keywords: ['买书', '书籍', '课程', '网课', '培训', '考试', '报名费', '文具', '学习'],
  },
  {
    categoryName: '工资',
    keywords: ['工资', '薪水', '月薪', '底薪', '发薪'],
  },
  {
    categoryName: '奖金',
    keywords: ['奖金', '年终奖', '绩效', '提成', '分红'],
  },
  {
    categoryName: '兼职',
    keywords: ['兼职', '外快', '副业', '稿费', '私活'],
  },
  {
    categoryName: '理财',
    keywords: ['理财', '利息', '基金', '股票', '股息', '收益'],
  },
]

/** 根据文本和收支类型自动匹配最合适的分类 */
export function matchCategoryByText(
  text: string,
  type: 'expense' | 'income',
  categories: Category[],
): Category | null {
  const pool = categories.filter((c) => c.type === type && c.isActive)
  if (pool.length === 0) return null

  const lower = text.toLowerCase()

  // 1. 优先精确命中用户现有分类名（支持自定义分类，如“咖啡”）
  const byName = [...pool].sort((a, b) => b.name.length - a.name.length)
  for (const cat of byName) {
    if (cat.name && lower.includes(cat.name.toLowerCase())) {
      return cat
    }
  }

  // 2. 命中内置高频场景词库
  for (const entry of CATEGORY_KEYWORD_MAP) {
    if (entry.keywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      const exact = pool.find((c) => c.name === entry.categoryName || c.name.includes(entry.categoryName))
      if (exact) return exact
    }
  }

  // 3. 兜底返回“其他”类或第一个可用分类
  return pool.find((c) => c.name.includes('其他')) ?? pool[0] ?? null
}

/** 解析日期短语并从文本中移除已识别的日期片段 */
function extractDate(input: string, baseToday: DateKey): { date: DateKey; explicit: boolean; rest: string } {
  let rest = input
  const [baseYear] = baseToday.split('-').map(Number)

  // 相对日期词
  const relativeRules: Array<{ pattern: RegExp; offset: number }> = [
    { pattern: /大前天/g, offset: -3 },
    { pattern: /前天/g, offset: -2 },
    { pattern: /昨天|昨日/g, offset: -1 },
    { pattern: /今天|今日/g, offset: 0 },
    { pattern: /明天|明日/g, offset: 1 },
  ]
  for (const rule of relativeRules) {
    if (rule.pattern.test(rest)) {
      return {
        date: addDays(baseToday, rule.offset),
        explicit: true,
        rest: rest.replace(rule.pattern, ' '),
      }
    }
  }

  // YYYY-MM-DD / YYYY/MM/DD
  const fullDateMatch = rest.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?/)
  if (fullDateMatch) {
    const [, y, m, d] = fullDateMatch
    const month = Number(m)
    const day = Number(d)
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        date: `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        explicit: true,
        rest: rest.replace(fullDateMatch[0], ' '),
      }
    }
  }

  // M月D日 / M月D号
  const cnMonthDay = rest.match(/(\d{1,2})月(\d{1,2})[日号]?/)
  if (cnMonthDay) {
    const month = Number(cnMonthDay[1])
    const day = Number(cnMonthDay[2])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        date: `${baseYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        explicit: true,
        rest: rest.replace(cnMonthDay[0], ' '),
      }
    }
  }

  return { date: baseToday, explicit: false, rest }
}

/**
 * 解析一句话记账文本。如果无法识别有效金额（> 0），返回 null。
 */
export function parseSmartEntry(
  rawInput: string,
  categories: Category[],
  baseToday: DateKey = todayKey(),
): ParsedSmartEntry | null {
  const input = rawInput.trim()
  if (!input) return null

  // 0. 预处理口语中文数字（适配语音输入："十九块九" -> "19.9元"）
  const normalizedInput = normalizeSpokenChineseAmounts(input)

  // 1. 提取日期
  const { date, explicit: dateExplicit, rest: afterDate } = extractDate(normalizedInput, baseToday)

  // 2. 提取金额或加减表达式（支持可选前导 +/-/¥ 与后缀 元/块/块钱）
  const amountMatches = [...afterDate.matchAll(/([+＋-－]?)\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?(?:\s*[+＋-－]\s*\d+(?:\.\d{1,2})?)*)\s*(?:块钱|元|块|rmb|cny)?/gi)]
  if (amountMatches.length === 0) return null

  // 取最后一个金额片段（中文习惯如“午饭 28”或“2杯咖啡 36”，最后一个数字最常是总金额）
  const picked = amountMatches[amountMatches.length - 1]
  const leadingSign = picked[1] ?? ''
  const rawExpr = picked[2] ?? ''
  const evaluated = evaluateAmountExpression(rawExpr)
  if (!evaluated.valid || evaluated.cents === null) return null

  // 移除金额片段得到干净文本
  const fullMatch = picked[0]
  const matchIdx = picked.index ?? afterDate.lastIndexOf(fullMatch)
  const noteRaw = `${afterDate.slice(0, matchIdx)} ${afterDate.slice(matchIdx + fullMatch.length)}`
    .replace(/[¥￥,，。；;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // 2.5 识别账户关键词（如 "瑞幸 19.9 支付宝"）并从备注中剔除
  let accountHint: string | null = null
  let noteWithoutAccount = noteRaw
  for (const hint of ACCOUNT_HINT_WORDS) {
    if (noteWithoutAccount.includes(hint)) {
      accountHint = hint
      noteWithoutAccount = noteWithoutAccount.replace(new RegExp(`(?:用|刷|走)?${hint}(?:付的|付款|付|支付)?`, 'g'), ' ').replace(/\s+/g, ' ').trim()
      break
    }
  }

  // 3. 判断收入/支出类型
  const lowerAll = input.toLowerCase()
  const isExplicitIncome = leadingSign === '+' || leadingSign === '＋' || /^收入\b/.test(noteWithoutAccount)
  const isExplicitExpense = /^支出\b/.test(noteWithoutAccount) || /^(?:刚才)?花(?:了)?/.test(noteWithoutAccount)
  const hasIncomeKeyword = INCOME_KEYWORDS.some((kw) => lowerAll.includes(kw.toLowerCase()))

  const type: 'expense' | 'income' = isExplicitIncome
    ? 'income'
    : isExplicitExpense
      ? 'expense'
      : hasIncomeKeyword
        ? 'income'
        : 'expense'

  // 清理常见口语前缀词如 "刚才"、"收入"、"支出"、"花了"、"买了"、"喝了"、"吃了"
  const cleanedNote = noteWithoutAccount
    .replace(/^(?:刚才|刚刚|刚才去|今天|我去|我)?\s*(?:收入|支出|花了|消费|付了|买了个|买了|吃了|喝了|点了)\s*/i, '')
    .replace(/\s*(?:花了|付了|一共|总共)$/i, '')
    .trim()

  // 4. 匹配分类
  const matched = matchCategoryByText(cleanedNote || input, type, categories)

  return {
    type,
    amountCents: evaluated.cents,
    categoryId: matched?.id ?? null,
    categoryName: matched?.name ?? null,
    accountHint,
    date,
    note: cleanedNote || matched?.name || (type === 'income' ? '收入' : '支出'),
    dateExplicit,
    amountRaw: rawExpr.replace(/\s+/g, ''),
  }
}
