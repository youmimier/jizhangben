import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '@/db/db'
import { ensureSeeded } from '@/db/seed'
import { listAccountsWithBalances } from '@/services/accountService'
import {
  drainNativeCapturedPayments,
  isAndroidListenerEnabled,
  isNativeAndroidApp,
  silentAutoCaptureNativeClipboard,
  syncRecentBankSms,
} from '@/services/androidBridge'

function ensureLocalStorage(): void {
  if (typeof localStorage === 'undefined') {
    const store = new Map<string, string>()
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
      clear: () => store.clear(),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size
      },
    }
  } else {
    localStorage.clear()
  }
}

beforeEach(async () => {
  ensureLocalStorage()
  await resetDatabase()
  await ensureSeeded()
})

afterEach(() => {
  if (typeof window !== 'undefined') {
    delete window.MoneyFlowNative
  }
})

describe('Android 原生通知桥接层', () => {
  it('浏览器环境下安全降级，不报错', async () => {
    expect(isNativeAndroidApp()).toBe(false)
    expect(isAndroidListenerEnabled()).toBe(false)
    const res = await drainNativeCapturedPayments()
    expect(res.saved).toHaveLength(0)
  })

  it('原生 APK 后台捕获支付宝与微信通知后自动配齐账户、分类入账并防重', async () => {
    const queue = [
      {
        id: 'n1',
        pkg: 'com.eg.android.AlipayGphone',
        title: '支付宝',
        text: '向瑞幸咖啡付款19.90元，付款方式：余额宝',
        timestamp: new Date('2026-12-13T12:30:00').getTime(),
      },
      {
        id: 'n2',
        pkg: 'com.tencent.mm',
        title: '微信支付',
        text: '已支付¥42.00，收款方：美团外卖',
        timestamp: new Date('2026-12-13T12:35:00').getTime(),
      },
    ]

    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      MoneyFlowNative: {
        isNativeApp: () => true,
        isNotificationAccessEnabled: () => true,
        openNotificationAccessSettings: () => {},
        drainPendingPayments: () => JSON.stringify(queue),
        getPendingCount: () => queue.length,
        getAppVersion: () => '1.0.0',
      },
    }

    expect(isNativeAndroidApp()).toBe(true)
    expect(isAndroidListenerEnabled()).toBe(true)

    const res = await drainNativeCapturedPayments()
    expect(res.saved).toHaveLength(2)
    expect(res.saved[0].accountName).toBe('支付宝')
    expect(res.saved[0].categoryName).toBe('餐饮')
    expect(res.saved[1].accountName).toBe('微信零钱')
    expect(res.saved[1].amountCents).toBe(4200)

    const allTx = await db.transactions.toArray()
    expect(allTx).toHaveLength(2)

    const accounts = await listAccountsWithBalances()
    const alipay = accounts.find((a) => a.name === '支付宝')
    const wechat = accounts.find((a) => a.name === '微信零钱')
    expect(alipay?.balanceCents).toBe(-1990)
    expect(wechat?.balanceCents).toBe(-4200)
  })

  it('一键补录近 30 天银行短信自动解析、匹配分类且重复点击自动去重', async () => {
    const smsList = [
      {
        id: 'sms-1',
        pkg: 'android.sms',
        title: '银行短信(95555)',
        text: '【招商银行】您账户1234于12月10日12:15在星巴克快捷支付消费人民币38.50元，余额9,961.50元。',
        timestamp: new Date('2026-12-10T12:15:00').getTime(),
      },
      {
        id: 'sms-2',
        pkg: 'android.sms',
        title: '银行短信(95588)',
        text: '【工商银行】您尾号8888储蓄卡收入(工资)12,000.00元',
        timestamp: new Date('2026-12-05T09:00:00').getTime(),
      },
    ]

    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      MoneyFlowNative: {
        isNativeApp: () => true,
        isSmsPermissionGranted: () => true,
        isNotificationAccessEnabled: () => false,
        openNotificationAccessSettings: () => {},
        drainPendingPayments: () => '[]',
        scanRecentBankSms: () => JSON.stringify(smsList),
        getPendingCount: () => 0,
        getAppVersion: () => '1.2.0',
      },
    }

    const first = await syncRecentBankSms(30)
    expect(first.imported).toBe(2)

    // 再次点击补录，已入库的短信应 100% 去重跳过
    const second = await syncRecentBankSms(30)
    expect(second.imported).toBe(0)
    expect(second.skipped).toBe(2)
  })

  it('全软件（拼多多/抖音/滴滴/云闪付）付款与静默剪贴板均能自动归类入账', async () => {
    const queue = [
      {
        id: 'u1',
        pkg: 'com.xunmeng.pinduoduo',
        title: '拼多多支付成功',
        text: '拼多多：向拼多多付款39.90元',
        timestamp: new Date('2026-12-13T14:00:00').getTime(),
      },
      {
        id: 'u2',
        pkg: 'com.sdu.didi.psnger',
        title: '滴滴出行支付成功',
        text: '微信零钱：向滴滴出行付款28.50元',
        timestamp: new Date('2026-12-13T14:10:00').getTime(),
      },
      {
        id: 'u3',
        pkg: 'com.unionpay',
        title: '云闪付支付成功',
        text: '云闪付：向盒马鲜生付款65.00元',
        timestamp: new Date('2026-12-13T14:20:00').getTime(),
      },
    ]

    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      MoneyFlowNative: {
        isNativeApp: () => true,
        isNotificationAccessEnabled: () => true,
        openNotificationAccessSettings: () => {},
        drainPendingPayments: () => JSON.stringify(queue),
        readClipboardText: () => '支付宝：向霸王茶姬付款18.00元，付款方式：花呗',
        getPendingCount: () => queue.length,
        getAppVersion: () => '3.1.0',
      },
    }

    const res = await drainNativeCapturedPayments()
    expect(res.saved).toHaveLength(3)
    expect(res.saved[0].categoryName).toBe('购物')
    expect(res.saved[1].categoryName).toBe('交通')
    expect(res.saved[1].accountName).toBe('微信零钱')
    expect(res.saved[2].categoryName).toBe('日用品')
    expect(res.saved[2].accountName).toBe('银行卡')

    const clip1 = await silentAutoCaptureNativeClipboard()
    expect(clip1.saved).toHaveLength(1)
    expect(clip1.saved[0].categoryName).toBe('餐饮')
    expect(clip1.saved[0].accountName).toBe('支付宝')

    // 同一段剪贴板不重复入账
    const clip2 = await silentAutoCaptureNativeClipboard()
    expect(clip2.saved).toHaveLength(0)
  })
})
