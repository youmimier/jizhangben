/**
 * 极轻量的移动端线性马达触感反馈（仅在支持 vibrate 的安卓设备上触发，静默降级）。
 */
export function hapticTap(durationMs = 10): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs)
    }
  } catch {
    // ignore unsupported environments
  }
}

export function hapticSuccess(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([10, 35, 14])
    }
  } catch {
    // ignore
  }
}
