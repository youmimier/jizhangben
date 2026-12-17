'use client'

import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { usePocketStore } from '@/store/usePocketStore'
import { X } from 'lucide-react'

function ToastOverlay() {
  const toast = usePocketStore((s) => s.toast)
  const dismissToast = usePocketStore((s) => s.dismissToast)

  if (!toast) return null

  const dotColor =
    toast.tone === 'error'
      ? 'bg-rose-500'
      : toast.tone === 'info'
        ? 'bg-sky-500'
        : 'bg-emerald-500'

  return (
    <div className="fixed top-4 left-1/2 z-50 -translate-x-1/2 px-4">
      <div
        role="status"
        className="flex items-center gap-2.5 rounded-full border border-zinc-200/80 bg-white/95 px-4 py-2.5 text-sm font-medium text-zinc-900 shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95 dark:text-zinc-50"
      >
        <span className={`h-2 w-2 rounded-full ${dotColor}`} />
        <span>{toast.message}</span>
        <button
          type="button"
          onClick={dismissToast}
          aria-label="关闭提示"
          className="ml-1 rounded-full p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  )

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <ToastOverlay />
    </QueryClientProvider>
  )
}
