<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'

interface Props {
  open: boolean
  title: string
  /** 手机端从底部弹出；桌面端居中显示 */
  width?: number
}

const props = withDefaults(defineProps<Props>(), { width: 480 })
const emit = defineEmits<{ close: [] }>()

const dragOffsetY = ref(0)
const dragging = ref(false)
let startY = 0

function onTouchStart(event: TouchEvent): void {
  if (window.innerWidth >= 640) return
  startY = event.touches[0]?.clientY ?? 0
  dragging.value = true
  dragOffsetY.value = 0
}

function onTouchMove(event: TouchEvent): void {
  if (!dragging.value) return
  const currentY = event.touches[0]?.clientY ?? startY
  const delta = currentY - startY
  dragOffsetY.value = delta > 0 ? Math.min(delta, 240) : 0
}

function onTouchEnd(): void {
  if (!dragging.value) return
  dragging.value = false
  if (dragOffsetY.value > 72) {
    dragOffsetY.value = 0
    emit('close')
  } else {
    dragOffsetY.value = 0
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

function lockScroll(locked: boolean): void {
  document.body.style.overflow = locked ? 'hidden' : ''
  if (locked) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
}

watch(
  () => props.open,
  (open) => {
    dragOffsetY.value = 0
    dragging.value = false
    lockScroll(open)
  },
  { immediate: true },
)

onBeforeUnmount(() => lockScroll(false))
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="sheet-root">
        <div class="sheet__overlay" @click="emit('close')" />
        <div
          class="sheet__panel"
          :class="{ 'is-dragging': dragging }"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          :style="{
            maxWidth: `${width}px`,
            transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
          }"
        >
          <div
            class="sheet__drag-zone"
            @touchstart.passive="onTouchStart"
            @touchmove.passive="onTouchMove"
            @touchend="onTouchEnd"
          >
            <div class="sheet__grabber" aria-hidden="true" />
            <header class="sheet__header">
              <h2 class="sheet__title">{{ title }}</h2>
              <button type="button" class="icon-btn" aria-label="关闭" @click="emit('close')">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </header>
          </div>
          <div class="sheet__body">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="sheet__footer">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-root {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

@media (min-width: 640px) {
  .sheet-root {
    align-items: center;
    padding: var(--space-4);
  }
}

.sheet__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
  -webkit-backdrop-filter: blur(5px);
  backdrop-filter: blur(5px);
}

.sheet__panel {
  position: relative;
  width: 100%;
  max-height: min(92vh, 780px);
  display: flex;
  flex-direction: column;
  background: var(--color-card);
  border: 1px solid var(--color-divider);
  border-bottom: none;
  border-radius: 22px 22px 0 0;
  box-shadow: var(--shadow-float);
  padding-bottom: var(--safe-bottom);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sheet__panel.is-dragging {
  transition: none;
}

.sheet__drag-zone {
  touch-action: pan-y;
}

.sheet__grabber {
  width: 36px;
  height: 4px;
  border-radius: var(--radius-pill);
  background: var(--color-divider);
  margin: 8px auto 0;
  flex: none;
}

@media (min-width: 640px) {
  .sheet__panel {
    border-bottom: 1px solid var(--color-divider);
    border-radius: var(--radius-lg);
  }

  .sheet__grabber {
    display: none;
  }
}

.sheet__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4) var(--space-2);
}

.sheet__title {
  font-size: var(--font-lg);
  font-weight: 600;
}

.sheet__body {
  padding: var(--space-2) var(--space-4) var(--space-4);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.sheet__footer {
  padding: var(--space-3) var(--space-4) calc(var(--space-4) + var(--safe-bottom));
  border-top: 1px solid var(--color-divider);
  display: flex;
  gap: var(--space-2);
}

.sheet-enter-active,
.sheet-leave-active {
  transition: opacity 180ms ease;
}

.sheet-enter-active .sheet__panel,
.sheet-leave-active .sheet__panel {
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}

.sheet-enter-from .sheet__panel,
.sheet-leave-to .sheet__panel {
  transform: translateY(28px);
}
</style>
