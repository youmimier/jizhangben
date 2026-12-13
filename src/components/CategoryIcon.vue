<script setup lang="ts">
import { computed } from 'vue'
import { ICON_PATHS } from '@/utils/icons'

interface Props {
  icon?: string | null
  color?: string
  size?: number
  /** 只画图标不画底色 */
  bare?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  icon: 'dots',
  color: '#729B83',
  size: 36,
  bare: false,
})

const paths = computed(() => ICON_PATHS[props.icon ?? 'dots'] ?? ICON_PATHS.dots)
const glyphSize = computed(() => Math.round(props.size * 0.58))
</script>

<template>
  <span
    class="category-icon"
    :class="{ 'category-icon--bare': bare }"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      color,
      background: bare ? 'transparent' : `color-mix(in srgb, ${color} 12%, transparent)`,
    }"
  >
    <svg
      :width="glyphSize"
      :height="glyphSize"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path v-for="(d, i) in paths" :key="i" :d="d" />
    </svg>
  </span>
</template>

<style scoped>
.category-icon {
  display: inline-grid;
  place-items: center;
  border-radius: 12px;
  flex: none;
}
</style>
