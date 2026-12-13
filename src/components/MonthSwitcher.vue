<script setup lang="ts">
import { computed } from 'vue'
import { currentMonthKey, formatMonthLabel } from '@/utils/date'
import type { MonthKey } from '@/types/models'

interface Props {
  month: MonthKey
}

const props = defineProps<Props>()
const emit = defineEmits<{ change: [delta: number]; reset: [] }>()

const label = computed(() => formatMonthLabel(props.month))
const isCurrent = computed(() => props.month === currentMonthKey())
</script>

<template>
  <div class="month-switcher">
    <button type="button" class="icon-btn" aria-label="上个月" @click="emit('change', -1)">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M14.5 5 8 12l6.5 7" />
      </svg>
    </button>
    <button v-if="!isCurrent" type="button" class="month-switcher__label month-switcher__label--back" @click="emit('reset')">
      {{ label }} · 回到本月
    </button>
    <span v-else class="month-switcher__label">{{ label }}</span>
    <button type="button" class="icon-btn" aria-label="下个月" @click="emit('change', 1)">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M9.5 5 16 12l-6.5 7" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.month-switcher {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: var(--color-card);
  box-shadow: var(--shadow-card);
  border-radius: var(--radius-pill);
  padding: 2px;
}

.month-switcher .icon-btn {
  background: transparent;
  box-shadow: none;
  width: 30px;
  height: 30px;
  color: var(--color-text-muted);
}

.month-switcher .icon-btn:hover {
  background: var(--color-fill);
  color: var(--color-text);
}

.month-switcher__label {
  font-size: var(--font-sm);
  font-weight: 600;
  letter-spacing: -0.015em;
  padding: 0 8px;
  white-space: nowrap;
}

.month-switcher__label--back {
  color: var(--color-transfer);
  font-weight: 600;
}
</style>
