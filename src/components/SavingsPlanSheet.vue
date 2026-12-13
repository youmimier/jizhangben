<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import { useSavingsStore } from '@/stores/savingsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import { todayKey } from '@/utils/date'
import type { SavingsGoal, SavingsPlan } from '@/types/models'

interface Props {
  open: boolean
  plan: SavingsPlan | null
  goals: SavingsGoal[]
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; saved: [] }>()

const savingsStore = useSavingsStore()
const settingsStore = useSettingsStore()
const symbol = computed(() => settingsStore.currencySymbol)

const form = reactive({ goalId: '', amount: '', dayOfMonth: '1', startDate: todayKey(), endDate: '' })
const errorText = ref<string | null>(null)
const saving = ref(false)

const isEditing = computed(() => Boolean(props.plan))

watch(
  () => [props.open, props.plan?.id],
  () => {
    if (!props.open) return
    const plan = props.plan
    form.goalId = plan?.goalId ?? props.goals[0]?.id ?? ''
    form.amount = plan ? toYuanString(plan.monthlyAmountCents) : ''
    form.dayOfMonth = String(plan?.dayOfMonth ?? settingsStore.settings.monthlySavingsDay ?? 1)
    form.startDate = plan?.startDate ?? todayKey()
    form.endDate = plan?.endDate ?? ''
    errorText.value = null
  },
  { immediate: true },
)

async function submit(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorText.value = null
  try {
    const cents = toCents(form.amount)
    if (cents === null || cents <= 0) throw new Error('请输入正确的金额')
    if (!form.goalId) throw new Error('请选择储蓄目标')
    const day = Number(form.dayOfMonth)
    if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error('存入日期需在 1–31 之间')

    const payload = {
      goalId: form.goalId,
      monthlyAmountCents: cents,
      dayOfMonth: day,
      startDate: form.startDate,
      endDate: form.endDate || null,
    }
    if (props.plan) await savingsStore.editPlan(props.plan.id, payload)
    else await savingsStore.addPlan(payload)
    emit('saved')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppSheet :open="open" :title="isEditing ? '编辑固定储蓄计划' : '新增固定储蓄计划'" @close="emit('close')">
    <form class="form" @submit.prevent="submit">
      <label class="field">
        <span class="field__label">储蓄目标</span>
        <select v-model="form.goalId" class="select">
          <option v-for="goal in goals" :key="goal.id" :value="goal.id">
            {{ goal.name }}（已存 {{ formatCents(goal.currentAmountCents, { symbol }) }} /
            {{ formatCents(goal.targetAmountCents, { symbol }) }}）
          </option>
        </select>
      </label>

      <label class="field">
        <span class="field__label">每月存入金额</span>
        <div class="amount-input">
          <span class="amount-input__symbol">{{ symbol }}</span>
          <input v-model="form.amount" class="input input--amount" inputmode="decimal" aria-label="每月存入金额" />
        </div>
      </label>

      <div class="field-row">
        <label class="field">
          <span class="field__label">每月几号存入</span>
          <input v-model="form.dayOfMonth" class="input" inputmode="numeric" placeholder="1" />
        </label>
        <label class="field">
          <span class="field__label">开始日期</span>
          <input v-model="form.startDate" class="input" type="date" />
        </label>
      </div>

      <label class="field">
        <span class="field__label">结束日期（可选）</span>
        <input v-model="form.endDate" class="input" type="date" />
      </label>

      <p class="field__hint">
        到期后会生成一条「待确认存入」，你确认后才真正从可用资金转入储蓄；资金不足时会被拒绝。
      </p>
      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <div class="form__actions">
        <button type="submit" class="btn btn--primary btn--block" :disabled="saving">
          {{ saving ? '保存中…' : '保存计划' }}
        </button>
      </div>
    </form>
  </AppSheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: var(--space-3);
}

.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}

.amount-input {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-sm);
  padding-left: var(--space-3);
}

.amount-input:focus-within {
  border-color: var(--color-primary);
}

.amount-input__symbol {
  color: var(--color-text-muted);
  font-size: var(--font-lg);
}

.amount-input .input {
  border: none;
  background: transparent;
}

.form__actions {
  margin-top: var(--space-2);
}
</style>
