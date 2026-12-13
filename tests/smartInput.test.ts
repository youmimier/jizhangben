import { describe, expect, it } from 'vitest'
import { parseSmartEntry } from '@/utils/smartInput'
import type { Category } from '@/types/models'

const MOCK_CATEGORIES: Category[] = [
  { id: 'c-food', name: '餐饮', icon: 'utensils', color: '#729B83', group: 'living', type: 'expense', isActive: true, includeInBudget: true, sortOrder: 1, createdAt: '', updatedAt: '' },
  { id: 'c-trans', name: '交通', icon: 'car', color: '#6E8EA8', group: 'living', type: 'expense', isActive: true, includeInBudget: true, sortOrder: 2, createdAt: '', updatedAt: '' },
  { id: 'c-movie', name: '电影', icon: 'film', color: '#9B8AB8', group: 'entertainment', type: 'expense', isActive: true, includeInBudget: true, sortOrder: 3, createdAt: '', updatedAt: '' },
  { id: 'c-other', name: '其他', icon: 'dots', color: '#9AA39D', group: 'other', type: 'expense', isActive: true, includeInBudget: true, sortOrder: 4, createdAt: '', updatedAt: '' },
  { id: 'c-salary', name: '工资', icon: 'wallet', color: '#729B83', group: 'other', type: 'income', isActive: true, includeInBudget: false, sortOrder: 1, createdAt: '', updatedAt: '' },
]

describe('一句话自然语言记账解析', () => {
  it('解析常见消费、场景关键词与算式', () => {
    const res = parseSmartEntry('昨天瑞幸咖啡 19.9+5.1', MOCK_CATEGORIES, '2026-12-12')
    expect(res).not.toBeNull()
    expect(res?.type).toBe('expense')
    expect(res?.amountCents).toBe(2500)
    expect(res?.categoryId).toBe('c-food')
    expect(res?.date).toBe('2026-12-11')
    expect(res?.note).toBe('瑞幸咖啡')
  })

  it('解析显式中文日期与收入关键词', () => {
    const income = parseSmartEntry('工资 +8000', MOCK_CATEGORIES, '2026-12-12')
    expect(income?.type).toBe('income')
    expect(income?.amountCents).toBe(800000)
    expect(income?.categoryId).toBe('c-salary')

    const movie = parseSmartEntry('12月5日 电影票 45元', MOCK_CATEGORIES, '2026-12-12')
    expect(movie?.date).toBe('2026-12-05')
    expect(movie?.categoryId).toBe('c-movie')
    expect(movie?.amountCents).toBe(4500)
  })

  it('无效金额返回 null', () => {
    expect(parseSmartEntry('只写备注不写钱', MOCK_CATEGORIES, '2026-12-12')).toBeNull()
    expect(parseSmartEntry('午饭 0', MOCK_CATEGORIES, '2026-12-12')).toBeNull()
  })

  it('解析口语中文数字金额与账户关键词（适配语音记账）', () => {
    const coffee = parseSmartEntry('刚才喝了瑞幸十九块九支付宝', MOCK_CATEGORIES, '2026-12-12')
    expect(coffee?.type).toBe('expense')
    expect(coffee?.amountCents).toBe(1990)
    expect(coffee?.categoryId).toBe('c-food')
    expect(coffee?.accountHint).toBe('支付宝')
    expect(coffee?.note).toBe('瑞幸')

    const taxi = parseSmartEntry('打车三十五块用微信', MOCK_CATEGORIES, '2026-12-12')
    expect(taxi?.amountCents).toBe(3500)
    expect(taxi?.categoryId).toBe('c-trans')
    expect(taxi?.accountHint).toBe('微信')

    const salary = parseSmartEntry('发工资八千五', MOCK_CATEGORIES, '2026-12-12')
    expect(salary?.type).toBe('income')
    expect(salary?.amountCents).toBe(850000)
    expect(salary?.categoryId).toBe('c-salary')
  })
})
