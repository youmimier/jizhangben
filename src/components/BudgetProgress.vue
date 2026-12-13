<script setup lang="ts">
import { computed } from 'vue'
import type { BudgetLevel } from '@/services/calculation'

interface Props {
  /** 0~1+，超过 1 表示超预算 */
  ratio: number
  level?: BudgetLevel
  height?: number
}

const props = withDefaults(defineProps<Props>(), { level: 'normal', height: 6 })

const width = computed(() => `${Math.min(Math.max(props.ratio, 0) * 100, 100)}%`)
const color = computed(
  () =>
    ({
      normal: 'var(--level-normal)',
      warning: 'var(--level-warning)',
      danger: 'var(--level-danger)',
      over: 'var(--level-over)',
    })[props.level],
)
</script>

<template>
  <div
    class="progress"
    role="progressbar"
    :aria-valuenow="Math.round(ratio * 100)"
    aria-valuemin="0"
    aria-valuemax="100"
    :style="{ height: `${height}px` }"
  >
    <span class="progress__bar" :style="{ width, background: color }" />
  </div>
</template>

<style scoped>
.progress {
  width: 100%;
  border-radius: var(--radius-pill);
  background: var(--color-divider);
  overflow: hidden;
}

.progress__bar {
  display: block;
  height: 100%;
  border-radius: inherit;
  transition: width var(--transition-base), background-color var(--transition-base);
}
</style>
