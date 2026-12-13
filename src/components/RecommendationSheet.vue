<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import { useBudgetStore } from '@/stores/budgetStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { GROUP_LABELS, recommendBudget, saveRecommendation } from '@/services/recommendationService'
import { formatCents, sumCents, toCents } from '@/utils/money'
import type { CategoryGroup, MonthKey } from '@/types/models'

interface Props {
  open: boolean
  month: MonthKey
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; saved: [] }>()

const budgetStore = useBudgetStore()
const settingsStore = useSettingsStore()
const symbol = computed(() => settingsStore.currencySymbol)

const groups: CategoryGroup[] = ['living', 'entertainment', 'shopping', 'other']

const income = ref('')
const fixed = ref('')
const savings = ref('')
const emergency = ref('')
const fixedCategoryId = ref('')
const groupDrafts = reactive<Record<CategoryGroup, string>>({
  living: '',
  entertainment: '',
  shopping: '',
  other: '',
})

const errorText = ref<string | null>(null)
const saving = ref(false)

const livingCategories = computed(() =>
  settingsStore.expenseCategories.filter((c) => c.group === 'living'),
)

const centsOrZero = (value: string): number => {
  const cents = toCents(value)
  return cents !== null && cents > 0 ? cents : 0
}

const suggestion = computed(() =>
  recommendBudget({
    expectedIncomeCents: centsOrZero(income.value),
    fixedExpenseCents: centsOrZero(fixed.value),
    fixedCategoryId: fixedCategoryId.value || null,
    savingsTargetCents: centsOrZero(savings.value),
    emergencyFundCents: centsOrZero(emergency.value),
  }),
)

const groupTotal = computed(() => sumCents(groups.map((g) => centsOrZero(groupDrafts[g]))))
const monthBudget = computed(() => centsOrZero(fixed.value) + groupTotal.value)
const availableForBudget = computed(
  () => centsOrZero(income.value) - centsOrZero(savings.value) - centsOrZero(emergency.value),
)
const overBudget = computed(() => monthBudget.value > availableForBudget.value)

function resetGroupDrafts(): void {
  for (const item of suggestion.value.groups) {
    groupDrafts[item.group] = (item.amountCents / 100).toFixed(2)
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    errorText.value = null
    if (!fixedCategoryId.value) {
      const rent = settingsStore.expenseCategories.find((c) => c.name === '房租')
      fixedCategoryId.value = (rent ?? livingCategories.value[0])?.id ?? ''
    }
    resetGroupDrafts()
  },
)

watch([income, fixed, savings, emergency], () => {
  if (props.open) resetGroupDrafts()
})

async function submit(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorText.value = null
  try {
    if (centsOrZero(income.value) <= 0) throw new Error('请填写本月预计收入')
    if (overBudget.value) throw new Error('固定支出 + 分类预算超过了「收入 − 储蓄 − 备用金」')
    if (groups.some((g) => centsOrZero(groupDrafts[g]) < 0)) throw new Error('分类预算不能为负数')

    await saveRecommendation({
      month: props.month,
      expectedIncomeCents: centsOrZero(income.value),
      fixedExpenseCents: centsOrZero(fixed.value),
      fixedCategoryId: fixedCategoryId.value || null,
      savingsTargetCents: centsOrZero(savings.value),
      emergencyFundCents: centsOrZero(emergency.value),
      groups: groups.map((group) => ({ group, amountCents: centsOrZero(groupDrafts[group]) })),
    })
    await budgetStore.load(props.month)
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
  <AppSheet :open="open" title="智能预算推荐" :width="520" @close="emit('close')">
    <form class="form" @submit.prevent="submit">
      <p class="field__hint">
        先保证固定支出和储蓄目标，剩下的钱按类别给建议。所有金额都可以改，保存前会做合计校验。
      </p>

      <div class="field-row">
        <label class="field">
          <span class="field__label">本月预计收入</span>
          <input v-model="income" class="input" inputmode="decimal" placeholder="0.00" aria-label="预计收入" />
        </label>
        <label class="field">
          <span class="field__label">固定支出</span>
          <input v-model="fixed" class="input" inputmode="decimal" placeholder="0.00" aria-label="固定支出" />
        </label>
      </div>

      <label v-if="centsOrZero(fixed) > 0" class="field">
        <span class="field__label">固定支出记到哪个分类</span>
        <select v-model="fixedCategoryId" class="select">
          <option v-for="category in settingsStore.expenseCategories" :key="category.id" :value="category.id">
            {{ category.name }}
          </option>
        </select>
      </label>

      <div class="field-row">
        <label class="field">
          <span class="field__label">固定储蓄</span>
          <input v-model="savings" class="input" inputmode="decimal" placeholder="0.00" aria-label="储蓄目标" />
        </label>
        <label class="field">
          <span class="field__label">备用金</span>
          <input v-model="emergency" class="input" inputmode="decimal" placeholder="0.00" aria-label="备用金" />
        </label>
      </div>

      <div class="summary">
        <div>
          <span class="muted text-small">可分配给消费</span>
          <p class="money">{{ formatCents(suggestion.discretionaryCents, { symbol }) }}</p>
        </div>
        <div>
          <span class="muted text-small">建议月预算</span>
          <p class="money">{{ formatCents(monthBudget, { symbol }) }}</p>
        </div>
        <div>
          <span class="muted text-small">差额</span>
          <p class="money" :class="{ 'text-danger': overBudget }">
            {{ formatCents(availableForBudget - monthBudget, { symbol }) }}
          </p>
        </div>
      </div>

      <div class="group-list">
        <label v-for="group in groups" :key="group" class="group-row">
          <span class="group-row__label">{{ GROUP_LABELS[group] }}</span>
          <input
            v-model="groupDrafts[group]"
            class="input input--amount group-row__input"
            inputmode="decimal"
            :aria-label="`${GROUP_LABELS[group]}预算`"
          />
          <button type="button" class="btn btn--ghost btn--sm" @click="resetGroupDrafts">重算</button>
        </label>
      </div>

      <p class="field__hint">
        保存后：月预算 = 固定支出 + 四组金额；固定支出记到所选分类，四组金额平均分给组内计入预算的分类，
        之后可以在「分类」标签里逐个微调。
      </p>

      <div class="issues">
        <p v-for="issue in suggestion.issues" :key="issue" class="field__error">{{ issue }}</p>
        <p v-if="overBudget" class="field__error">固定支出 + 分类预算超过「收入 − 储蓄 − 备用金」</p>
        <p v-if="errorText" class="field__error">{{ errorText }}</p>
      </div>

      <div class="form__actions">
        <button type="button" class="btn btn--ghost" @click="emit('close')">取消</button>
        <button type="submit" class="btn btn--primary" :disabled="saving">
          {{ saving ? '保存中…' : '保存方案' }}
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

.summary {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
  background: var(--color-primary-wash);
  border-radius: var(--radius-md);
  padding: var(--space-3);
}

.summary p {
  margin: 2px 0 0;
  font-size: var(--font-sm);
  font-weight: 600;
}

.group-list {
  display: grid;
  gap: var(--space-2);
}

.group-row {
  display: grid;
  grid-template-columns: 56px 1fr auto;
  align-items: center;
  gap: var(--space-2);
}

.group-row__label {
  font-size: var(--font-sm);
  color: var(--color-text-muted);
}

.group-row__input {
  min-height: 38px;
  font-size: var(--font-md);
}

.issues {
  display: grid;
  gap: 4px;
}

.form__actions {
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: var(--space-2);
  position: sticky;
  bottom: 0;
  padding: var(--space-3) 0 var(--space-2);
  background: var(--color-card);
}
</style>
