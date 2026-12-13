/**
 * 初始数据：默认分类、默认账户、默认设置。
 *
 * 这些是「系统默认配置」，不是演示账单，不属于虚假数据。
 * 演示账单必须经由 loadDemoData() 显式导入，并在 meta 表打标记，可一键清空。
 */

import { db } from './db'
import type { AppSettings, Category, CategoryGroup, MetaRecord } from '@/types/models'

export const META_DEMO_LOADED = 'demoDataLoadedAt'
export const META_SCHEMA_READY = 'schemaReady'

const now = () => new Date().toISOString()

interface CategorySeed {
  name: string
  icon: string
  color: string
  group: CategoryGroup
  type: 'expense' | 'income'
}

export const DEFAULT_CATEGORY_SEEDS: CategorySeed[] = [
  // 生活类
  { name: '餐饮', icon: 'utensils', color: '#729B83', group: 'living', type: 'expense' },
  { name: '交通', icon: 'bus', color: '#6E8EA8', group: 'living', type: 'expense' },
  { name: '房租', icon: 'house', color: '#8B7E74', group: 'living', type: 'expense' },
  { name: '水电燃气', icon: 'droplet', color: '#7BA6B3', group: 'living', type: 'expense' },
  { name: '日用品', icon: 'basket', color: '#A9C1AF', group: 'living', type: 'expense' },
  { name: '医疗', icon: 'medical', color: '#C08A86', group: 'living', type: 'expense' },
  // 娱乐类
  { name: '游戏', icon: 'gamepad', color: '#9B8AB8', group: 'entertainment', type: 'expense' },
  { name: '电影', icon: 'film', color: '#7F8CB0', group: 'entertainment', type: 'expense' },
  { name: '聚会', icon: 'users', color: '#D6A15B', group: 'entertainment', type: 'expense' },
  { name: '旅行', icon: 'plane', color: '#6FA3A0', group: 'entertainment', type: 'expense' },
  { name: '兴趣爱好', icon: 'palette', color: '#B08AA8', group: 'entertainment', type: 'expense' },
  // 消费类
  { name: '购物', icon: 'bag', color: '#C9A66B', group: 'shopping', type: 'expense' },
  { name: '服饰', icon: 'shirt', color: '#A98BA0', group: 'shopping', type: 'expense' },
  { name: '美妆', icon: 'sparkles', color: '#CE93A0', group: 'shopping', type: 'expense' },
  { name: '数码产品', icon: 'device', color: '#8093A6', group: 'shopping', type: 'expense' },
  // 其他
  { name: '礼物', icon: 'gift', color: '#D08C7E', group: 'other', type: 'expense' },
  { name: '人情往来', icon: 'handHeart', color: '#B58E7C', group: 'other', type: 'expense' },
  { name: '其他', icon: 'dots', color: '#9AA39D', group: 'other', type: 'expense' },
  // 收入
  { name: '工资', icon: 'wallet', color: '#729B83', group: 'living', type: 'income' },
  { name: '奖金', icon: 'award', color: '#D6A15B', group: 'other', type: 'income' },
  { name: '兼职收入', icon: 'briefcase', color: '#6E8EA8', group: 'other', type: 'income' },
  { name: '退款', icon: 'rotate', color: '#A9C1AF', group: 'other', type: 'income' },
  { name: '其他收入', icon: 'plus', color: '#8A918C', group: 'other', type: 'income' },
]

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'app',
  currency: 'CNY',
  currencySymbol: '¥',
  weekStart: 1,
  thresholds: { normalMax: 69, warnMax: 89, dangerMax: 99 },
  theme: 'system',
  defaultBudgetMode: 'auto',
  monthlySavingsDay: 1,
  remindersEnabled: true,
  updatedAt: now(),
}

export const DEFAULT_ACCOUNT_ID = 'account-default'

function buildCategories(): Category[] {
  const stamp = now()
  return DEFAULT_CATEGORY_SEEDS.map((seed, index) => ({
    id: `category-${index + 1}`,
    name: seed.name,
    icon: seed.icon,
    color: seed.color,
    group: seed.group,
    type: seed.type,
    isActive: true,
    includeInBudget: seed.type === 'expense',
    sortOrder: index,
    createdAt: stamp,
    updatedAt: stamp,
  }))
}

/**
 * 幂等初始化：首次启动写入默认数据；已存在则不覆盖用户改动。
 * 必须在 app 启动时 await 一次。
 */
export async function ensureSeeded(): Promise<void> {
  await db.transaction('rw', [db.settings, db.categories, db.accounts, db.meta], async () => {
    const existingSettings = await db.settings.get('app')
    if (!existingSettings) {
      await db.settings.put({ ...DEFAULT_SETTINGS, updatedAt: now() })
    }

    const categoryCount = await db.categories.count()
    if (categoryCount === 0) {
      await db.categories.bulkPut(buildCategories())
    }

    const accountCount = await db.accounts.count()
    if (accountCount === 0) {
      const stamp = now()
      await db.accounts.put({
        id: DEFAULT_ACCOUNT_ID,
        name: '个人总资金账户',
        initialBalanceCents: 0,
        isDefault: true,
        createdAt: stamp,
        updatedAt: stamp,
      })
    }

    const ready = await db.meta.get(META_SCHEMA_READY)
    if (!ready) {
      const record: MetaRecord = { key: META_SCHEMA_READY, value: now(), updatedAt: now() }
      await db.meta.put(record)
    }
  })
}

export async function isDemoDataLoaded(): Promise<boolean> {
  return Boolean(await db.meta.get(META_DEMO_LOADED))
}
