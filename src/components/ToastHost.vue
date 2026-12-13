<script setup lang="ts">
import { useUiStore } from '@/stores/uiStore'

const uiStore = useUiStore()

async function runAction(): Promise<void> {
  const fn = uiStore.toast?.onAction
  uiStore.dismissToast()
  if (fn) await fn()
}

async function runSecondaryAction(): Promise<void> {
  const fn = uiStore.toast?.onSecondaryAction
  uiStore.dismissToast()
  if (fn) await fn()
}
</script>

<template>
  <Teleport to="body">
    <Transition name="toast">
      <div
        v-if="uiStore.toast"
        :key="uiStore.toast.id"
        class="toast-host"
        role="status"
        aria-live="polite"
      >
        <div class="toast-pill" :class="`toast-pill--${uiStore.toast.tone}`">
          <span class="toast-pill__dot" aria-hidden="true" />
          <span class="toast-pill__msg">{{ uiStore.toast.message }}</span>
          <button
            v-if="uiStore.toast.secondaryActionLabel"
            type="button"
            class="toast-pill__action toast-pill__action--subtle"
            @click="runSecondaryAction"
          >
            {{ uiStore.toast.secondaryActionLabel }}
          </button>
          <button
            v-if="uiStore.toast.actionLabel"
            type="button"
            class="toast-pill__action"
            @click="runAction"
          >
            {{ uiStore.toast.actionLabel }}
          </button>
          <button
            type="button"
            class="toast-pill__close"
            aria-label="关闭提示"
            @click="uiStore.dismissToast()"
          >
            ×
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.toast-host {
  position: fixed;
  top: calc(var(--safe-top) + 14px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  width: min(calc(100vw - 32px), 420px);
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.toast-pill {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-card) 94%, transparent);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid var(--color-divider);
  box-shadow: var(--shadow-float);
  font-size: var(--font-sm);
  color: var(--color-text);
  max-width: 100%;
}

.toast-pill__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-primary);
  flex: none;
}

.toast-pill--warning .toast-pill__dot {
  background: var(--color-warning);
}

.toast-pill--danger .toast-pill__dot {
  background: var(--color-danger);
}

.toast-pill__msg {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toast-pill__action {
  flex: none;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--color-transfer-wash);
  color: var(--color-transfer);
  font-size: var(--font-xs);
  font-weight: 600;
}

.toast-pill__action--subtle {
  background: var(--color-fill);
  color: var(--color-text);
}

.toast-pill__action:hover {
  background: color-mix(in srgb, var(--color-transfer) 20%, transparent);
}

.toast-pill__close {
  flex: none;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--color-text-muted);
  font-size: 16px;
  line-height: 1;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 180ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -12px) scale(0.96);
}
</style>
