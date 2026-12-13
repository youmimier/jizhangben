<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import { usePlanningStore } from '@/stores/planningStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import type { PlannedTransaction } from '@/types/models'

interface Props {
  open: boolean
  plan: PlannedTransaction | null
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; confirmed: [] }>()

const planningStore = usePlanningStore()
const settingsStore = useSettingsStore()

const symbol = computed(() => settingsStore.currencySymbol)
const category = computed(() =>
  props.plan ? settingsStore.categories.find((c) => c.id === props.plan?.categoryId) : undefined,
)

const form = reactive({ amount: '', date: '', note: '' })
const errorText = ref<string | null>(null)
const submitting = ref(false)

watch(
  () => [props.open, props.plan?.id],
  () => {
    if (!props.open || !props.plan) return
    form.amount = toYuanString(props.plan.amountCents)
    form.date = props.plan.plannedDate
    form.note = props.plan.note
    errorText.value = null
  },
  { immediate: true },
)

async function submit(): Promise<void> {
  if (!props.plan || submitting.value) return
  submitting.value = true
  errorText.value = null
  try {
    const cents = toCents(form.amount)
    if (cents === null || cents <= 0) throw new Error('请输入实际发生金额')
    await planningStore.confirmPlan(props.plan.id, {
      amountCents: cents,
      date: form.date,
      note: form.note,
    })
    emit('confirmed')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AppSheet :open="open" :title="plan?.type === 'income' ? '确认这笔收入' : '确认这笔支出'" @close="emit('close')">
    <form v-if="plan" class="form" @submit.prevent="submit">
      <div class="plan-summary">
        <CategoryIcon :icon="category?.icon" :color="category?.color" :size="40" />
        <div>
          <p class="plan-summary__title">{{ plan.note || category?.name || (plan.type === 'income' ? '计划收入' : '计划支出') }}</p>
          <p class="muted text-small">
            {{ category?.name }} · 计划 {{ formatCents(plan.amountCents, { symbol }) }}
          </p>
        </div>
      </div>

      <label class="field">
        <span class="field__label">实际金额</span>
        <div class="amount-input">
          <span class="amount-input__symbol">{{ symbol }}</span>
          <input v-model="form.amount" class="input input--amount" inputmode="decimal" aria-label="实际金额" />
        </div>
        <span class="field__hint">可以修改为实际发生的金额，差额不会产生第二次占用。</span>
      </label>

      <label class="field">
        <span class="field__label">发生日期</span>
        <input v-model="form.date" class="input" type="date" aria-label="发生日期" />
      </label>

      <label class="field">
        <span class="field__label">备注</span>
        <input v-model="form.note" class="input" type="text" maxlength="60" aria-label="备注" />
      </label>

      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <div class="form__actions">
        <button type="button" class="btn btn--ghost" @click="emit('close')">取消</button>
        <button type="submit" class="btn btn--primary" :disabled="submitting">
          {{ submitting ? '确认中…' : '确认并记账' }}
        </button>
      </div>
      <p class="field__hint">
        <template v-if="plan.type === 'income'">确认后会生成一笔真实收入，资金余额随之增加。</template>
        <template v-else>确认后会生成一笔真实支出，同时释放这条计划的预算占用。</template>
      </p>
    </form>
  </AppSheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: var(--space-3);
}

.plan-summary {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.plan-summary__title {
  font-size: var(--font-md);
  font-weight: 600;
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
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: var(--space-2);
  margin-top: var(--space-2);
}
</style>
