<script setup lang="ts">
interface Props {
  title: string
  description?: string
}

defineProps<Props>()
</script>

<template>
  <div class="empty">
    <div class="empty__mark" aria-hidden="true">
      <slot name="icon">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
          <path d="M4 6.5h16V20H4z" />
          <path d="M8 3.5v5M16 3.5v5M4 11h16" />
        </svg>
      </slot>
    </div>
    <p class="empty__title">{{ title }}</p>
    <p v-if="description" class="empty__description">{{ description }}</p>
    <slot />
  </div>
</template>

<style scoped>
.empty {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-3);
  text-align: center;
}

.empty__mark {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-pill);
  background: var(--color-primary-wash);
  color: var(--color-primary);
}

.empty__title {
  font-size: var(--font-md);
  font-weight: 600;
}

.empty__description {
  font-size: var(--font-sm);
  color: var(--color-text-muted);
  line-height: 1.6;
  max-width: 26em;
}
</style>
