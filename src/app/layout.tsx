import type { Metadata } from 'next'
import './globals.css'
import { Providers } from '@/components/Providers'

export const metadata: Metadata = {
  title: 'Pocket — 个人财务管理与日历记账系统',
  description: '记录过去、掌握现在、规划未来。以月度大日历与工资周期预算为核心的个人财务工作台。',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-screen antialiased selection:bg-zinc-900 selection:text-white dark:selection:bg-white dark:selection:text-zinc-900">
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
