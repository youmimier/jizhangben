<script setup lang="ts">
interface Props {
  open: boolean
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

withDefaults(defineProps<Props>(), {
  confirmText: '确认',
  cancelText: '取消',
  danger: false,
})

const emit = defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <Teleport to="body">
    <Transition name="confirm">
      <div v-if="open" class="confirm-root" role="dialog" aria-modal="true" :aria-label="title">
        <div class="confirm-root__overlay" @click="emit('cancel')" />
        <div class="confirm">
          <h2 class="confirm__title">{{ title }}</h2>
          <p class="confirm__message">{{ message }}</p>
          <div class="confirm__actions">
            <button type="button" class="btn btn--ghost" @click="emit('cancel')">{{ cancelText }}</button>
            <button
              type="button"
              class="btn"
              :class="danger ? 'btn--danger' : 'btn--primary'"
              @click="emit('confirm')"
            >
              {{ confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.confirm-root {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  padding: var(--space-4);
}

.confirm-root__overlay {
  position: absolute;
  inset: 0;
  background: var(--color-overlay);
}

.confirm {
  position: relative;
  width: min(100%, 340px);
  background: var(--color-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-float);
  padding: var(--space-5) var(--space-4) var(--space-4);
  display: grid;
  gap: var(--space-3);
}

.confirm__title {
  font-size: var(--font-lg);
  font-weight: 600;
}

.confirm__message {
  font-size: var(--font-sm);
  color: var(--color-text-muted);
  line-height: 1.6;
}

.confirm__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.confirm-enter-active,
.confirm-leave-active {
  transition: opacity var(--transition-base);
}

.confirm-enter-from,
.confirm-leave-to {
  opacity: 0;
}
</style>
