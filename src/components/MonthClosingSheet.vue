<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import { useSavingsStore } from '@/stores/savingsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { getMonthClosingDraft, type MonthClosingDraft } from '@/services/savingsService'
import { formatCents, sumCents, toCents, toYuanString } from '@/utils/money'
import { formatMonthLabel } from '@/utils/date'
import type { MonthKey } from '@/types/models'

interface Props {
  open: boolean
  month: MonthKey
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; confirmed: [] }>()

const savingsStore = useSavingsStore()
const settingsStore = useSettingsStore()
const symbol = computed(() => settingsStore.currencySymbol)

const draft = ref<MonthClosingDraft | null>(null)
const allocationDrafts = reactive<Record<string, string>>({})
const errorText = ref<string | null>(null)
const saving = ref(false)
const loading = ref(false)

const goals = computed(() => savingsStore.activeGoals)
const isConfirmed = computed(() => draft.value?.existing?.status === 'confirmed')

const totalAllocated = computed(() =>
  sumCents(Object.values(allocationDrafts).map((v) => toCents(v) ?? 0)),
)
const retained = computed(() => Math.max((draft.value?.surplusCents ?? 0) - totalAllocated.value, 0))

async function load(): Promise<void> {
  loading.value = true
  errorText.value = null
  try {
    const row = await getMonthClosingDraft(props.month)
    draft.value = row
    for (const key of Object.keys(allocationDrafts)) delete allocationDrafts[key]
    if (row.existing?.status === 'confirmed') {
      for (const allocation of row.existing.allocations) {
        allocationDrafts[allocation.goalId] = toYuanString(allocation.amountCents)
      }
    } else {
      for (const suggestion of row.suggested) {
        allocationDrafts[suggestion.goalId] = toYuanString(suggestion.amountCents)
      }
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.open, props.month],
  () => {
    if (props.open) void load()
  },
  { immediate: true },
)

function remainingOfGoal(goalId: string): number {
  const goal = goals.value.find((g) => g.id === goalId)
  if (!goal) return 0
  return Math.max(goal.targetAmountCents - goal.currentAmountCents, 0)
}

function keepAll(): void {
  for (const key of Object.keys(allocationDrafts)) delete allocationDrafts[key]
}

function resetSuggestion(): void {
  if (!draft.value) return
  for (const key of Object.keys(allocationDrafts)) delete allocationDrafts[key]
  for (const suggestion of draft.value.suggested) {
    allocationDrafts[suggestion.goalId] = toYuanString(suggestion.amountCents)
  }
}

async function submit(): Promise<void> {
  if (!draft.value || saving.value) return
  saving.value = true
  errorText.value = null
  try {
    const allocations = Object.entries(allocationDrafts)
      .map(([goalId, value]) => ({ goalId, amountCents: toCents(value) ?? 0 }))
      .filter((item) => item.amountCents > 0)

    if (allocations.some((item) => item.amountCents < 0)) throw new Error('分配金额不能为负数')
    if (totalAllocated.value > draft.value.surplusCents) throw new Error('转存总额不能超过本月结余')

    await savingsStore.confirmClosing(props.month, allocations)
    emit('confirmed')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppSheet :open="open" :title="`${formatMonthLabel(month)} 结余报告`" :width="520" @close="emit('close')">
    <div v-if="loading" class="muted">正在计算本月结余…</div>
    <div v-else-if="draft" class="form">
      <dl class="metrics">
        <div>
          <dt>本月预算</dt>
          <dd class="money">{{ formatCents(draft.totalBudgetCents, { symbol }) }}</dd>
        </div>
        <div>
          <dt>实际支出</dt>
          <dd class="money">{{ formatCents(draft.actualExpenseCents, { symbol }) }}</dd>
        </div>
        <div>
          <dt>预算结余</dt>
          <dd class="money" :class="{ 'text-danger': draft.surplusCents < 0 }">
            {{ formatCents(draft.surplusCents, { symbol }) }}
          </dd>
        </div>
      </dl>

      <template v-if="isConfirmed">
        <p class="hint">
          已于 {{ draft.existing?.confirmedAt?.slice(0, 10) }} 完成转存，这里是当时的报告快照，不能重复转存。
        </p>
        <div class="report">
          <div v-for="allocation in draft.existing?.allocations ?? []" :key="allocation.goalId" class="report-row">
            <span>{{ goals.find((g) => g.id === allocation.goalId)?.name ?? '储蓄目标' }}</span>
            <span class="money">{{ formatCents(allocation.amountCents, { symbol }) }}</span>
          </div>
          <div class="report-row">
            <span>留在可用资金</span>
            <span class="money">{{ formatCents(draft.existing?.retainedCents ?? 0, { symbol }) }}</span>
          </div>
        </div>
      </template>

      <template v-else-if="draft.surplusCents <= 0">
        <p class="hint text-warning">
          本月没有结余（预算 − 实际支出 ≤ 0），暂时无法转存。超支月份不产生负的转存。
        </p>
      </template>

      <template v-else>
        <p class="hint">
          建议按目标剩余金额分配，你可以自己改。转存是资金在「可用资金」和「储蓄」之间转移，不是消费。
        </p>

        <div class="allocations">
          <div v-for="goal in goals" :key="goal.id" class="allocation-row">
            <CategoryIcon icon="target" :color="goal.color" :size="30" />
            <div class="allocation-row__main">
              <span class="allocation-row__name">{{ goal.name }}</span>
              <span class="muted text-small">还差 {{ formatCents(remainingOfGoal(goal.id), { symbol }) }}</span>
            </div>
            <div class="amount-input amount-input--small">
              <span class="amount-input__symbol">{{ symbol }}</span>
              <input
                v-model="allocationDrafts[goal.id]"
                class="input input--compact"
                inputmode="decimal"
                placeholder="0"
                :aria-label="`${goal.name} 转存金额`"
              />
            </div>
          </div>
        </div>

        <div class="summary">
          <span>转存合计</span>
          <span class="money">{{ formatCents(totalAllocated, { symbol }) }}</span>
          <span>留在可用资金</span>
          <span class="money">{{ formatCents(retained, { symbol }) }}</span>
        </div>

        <div class="form__actions">
          <button type="button" class="btn btn--ghost" @click="resetSuggestion">用建议分配</button>
          <button type="button" class="btn btn--ghost" @click="keepAll">
            全部保留
          </button>
          <button type="button" class="btn btn--primary" :disabled="saving" @click="submit">
            {{ saving ? '转存中…' : '确认转存' }}
          </button>
        </div>
      </template>

      <p v-if="errorText" class="field__error">{{ errorText }}</p>
    </div>
  </AppSheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: var(--space-3);
}

.metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
  margin: 0;
  background: var(--color-primary-wash);
  border-radius: var(--radius-md);
  padding: var(--space-3);
}

.metrics dt {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.metrics dd {
  margin: 2px 0 0;
  font-weight: 600;
}

.hint {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  line-height: 1.6;
}

.report {
  display: grid;
  gap: var(--space-2);
}

.report-row {
  display: flex;
  justify-content: space-between;
  font-size: var(--font-sm);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--color-divider);
}

.allocations {
  display: grid;
  gap: var(--space-2);
}

.allocation-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.allocation-row__main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 1px;
}

.allocation-row__name {
  font-size: var(--font-sm);
  font-weight: 500;
}

.amount-input {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-sm);
  padding-left: var(--space-2);
}

.amount-input--small {
  width: 136px;
  flex: none;
}

.amount-input:focus-within {
  border-color: var(--color-primary);
}

.amount-input__symbol {
  color: var(--color-text-muted);
}

.amount-input .input {
  border: none;
  background: transparent;
  min-height: 38px;
  text-align: right;
  padding-right: var(--space-2);
}

.input--compact {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.summary {
  display: grid;
  grid-template-columns: 1fr auto 1fr auto;
  gap: var(--space-2);
  align-items: center;
  font-size: var(--font-sm);
  background: var(--color-primary-wash);
  border-radius: var(--radius-sm);
  padding: var(--space-2) var(--space-3);
}

.form__actions {
  display: grid;
  grid-template-columns: auto auto 1fr;
  gap: var(--space-2);
  position: sticky;
  bottom: 0;
  padding-top: var(--space-2);
  background: var(--color-card);
}
</style>
