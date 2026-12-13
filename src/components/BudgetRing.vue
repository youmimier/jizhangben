<script setup lang="ts">
import { computed } from 'vue'

interface Props {
  /** 0~1+ 消耗比例 */
  ratio: number
  /** 环尺寸（px） */
  size?: number
  /** 线宽（px） */
  stroke?: number
  /** 中心主文案 */
  label?: string
  /** 中心次文案 */
  sublabel?: string
  /** 配色主题：hero（深卡白环）或 surface（白卡彩环） */
  variant?: 'hero' | 'surface'
}

const props = withDefaults(defineProps<Props>(), {
  size: 86,
  stroke: 7,
  label: '',
  sublabel: '',
  variant: 'hero',
})

const radius = computed(() => (props.size - props.stroke) / 2)
const circumference = computed(() => 2 * Math.PI * radius.value)
const clamped = computed(() => Math.min(Math.max(props.ratio, 0), 1))
const dashOffset = computed(() => circumference.value * (1 - clamped.value))
const isOver = computed(() => props.ratio > 1)
const isWarn = computed(() => props.ratio > 0.8 && props.ratio <= 1)

const ringColor = computed(() => {
  if (isOver.value) return '#ff8b83'
  if (isWarn.value) return '#f2be6b'
  return props.variant === 'hero' ? '#8ef0c0' : 'var(--color-primary)'
})

const trackColor = computed(() =>
  props.variant === 'hero' ? 'rgba(255, 255, 255, 0.16)' : 'var(--color-divider)',
)
</script>

<template>
  <div class="ring-wrap" :style="{ width: `${size}px`, height: `${size}px` }">
    <svg :width="size" :height="size" :viewBox="`0 0 ${size} ${size}`" class="ring-svg" aria-hidden="true">
      <circle
        :cx="size / 2"
        :cy="size / 2"
        :r="radius"
        fill="none"
        :stroke="trackColor"
        :stroke-width="stroke"
      />
      <circle
        :cx="size / 2"
        :cy="size / 2"
        :r="radius"
        fill="none"
        :stroke="ringColor"
        :stroke-width="stroke"
        stroke-linecap="round"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="dashOffset"
        class="ring-progress"
      />
    </svg>
    <div class="ring-center" :class="`ring-center--${variant}`">
      <strong class="money ring-label">{{ label }}</strong>
      <span v-if="sublabel" class="ring-sub">{{ sublabel }}</span>
    </div>
  </div>
</template>

<style scoped>
.ring-wrap {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
}

.ring-svg {
  transform: rotate(-90deg);
}

.ring-progress {
  transition: stroke-dashoffset 450ms cubic-bezier(0.22, 1, 0.36, 1), stroke 220ms ease;
}

.ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.15;
}

.ring-center--hero {
  color: #fff;
}

.ring-center--surface {
  color: var(--color-text);
}

.ring-label {
  font-size: 16px;
  font-weight: 700;
}

.ring-sub {
  font-size: 10px;
  opacity: 0.72;
  margin-top: 2px;
}
</style>
