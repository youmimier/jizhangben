<script setup lang="ts">
import { computed } from 'vue'
import { formatCents } from '@/utils/money'
import { useUiStore } from '@/stores/uiStore'

interface Props {
  label: string
  amountCents: number
  symbol?: string
  caption?: string
  emphasis?: 'hero' | 'plain'
  negativeTone?: boolean
  /** 深色雕塑主卡内反白样式 */
  inverted?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  symbol: '¥',
  emphasis: 'hero',
  negativeTone: true,
  inverted: false,
})

const uiStore = useUiStore()
const isNegative = computed(() => props.negativeTone && props.amountCents < 0)
const text = computed(() => {
  if (uiStore.privacyHidden) return `${props.symbol}••••`
  return formatCents(props.amountCents, { symbol: props.symbol })
})
</script>

<template>
  <div
    class="money-card"
    :class="[
      `money-card--${emphasis}`,
      { 'is-negative': isNegative, 'is-inverted': inverted },
    ]"
  >
    <p class="money-card__label">{{ label }}</p>
    <p class="money-card__amount money">{{ text }}</p>
    <p v-if="caption" class="money-card__caption">{{ caption }}</p>
    <slot />
  </div>
</template>

<style scoped>
.money-card {
  display: grid;
  gap: 3px;
}

.money-card__label {
  font-size: var(--font-sm);
  color: var(--color-text-muted);
}

.money-card__amount {
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--color-text);
}

.money-card--hero .money-card__amount {
  font-size: var(--font-display);
  line-height: 1.08;
}

.money-card--plain .money-card__amount {
  font-size: var(--font-xl);
}

.money-card.is-negative .money-card__amount {
  color: var(--color-danger);
}

.money-card.is-inverted .money-card__label {
  color: rgba(255, 255, 255, 0.72);
}

.money-card.is-inverted .money-card__amount {
  color: #ffffff;
}

.money-card.is-inverted.is-negative .money-card__amount {
  color: #ff9c95;
}

.money-card.is-inverted .money-card__caption {
  color: rgba(255, 255, 255, 0.66);
}

.money-card__caption {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  line-height: 1.5;
}
</style>
