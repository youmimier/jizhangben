<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PlanConfirmSheet from '@/components/PlanConfirmSheet.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import { usePlanningStore } from '@/stores/planningStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import { formatFriendlyDate, todayKey } from '@/utils/date'
import { PLAN_STATUS_CLASS, PLAN_STATUS_LABELS } from '@/utils/planning'
import type { MonthKey, PlannedTransaction } from '@/types/models'

interface Props {
  month: MonthKey
}

const props = defineProps<Props>()
const emit = defineEmits<{ changed: [] }>()

const planningStore = usePlanningStore()
const settingsStore = useSettingsStore()

const symbol = computed(() => settingsStore.currencySymbol)
const categoryMap = computed(() => {
  const map: Record<string, { name: string; icon: string; color: string }> = {}
  for (const category of settingsStore.categories) {
    map[category.id] = { name: category.name, icon: category.icon, color: category.color }
  }
  return map
})

const openPlans = computed(() =>
  planningStore.plans.filter((p) => p.status === 'pending' || p.status === 'overdue'),
)
const closedPlans = computed(() =>
  planningStore.plans.filter((p) => p.status === 'confirmed' || p.status === 'cancelled'),
)

/* ----------------------------- 新增 / 编辑 ----------------------------- */

const formOpen = ref(false)
const editingId = ref<string | null>(null)
const submitting = ref(false)
const formError = ref<string | null>(null)
const form = reactive({
  type: 'expense' as 'expense' | 'income',
  amount: '',
  categoryId: '',
  date: todayKey(),
  note: '',
})

const formCategories = computed(() =>
  form.type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories,
)
const isEditing = computed(() => Boolean(editingId.value))

watch(
  () => form.type,
  (type) => {
    const valid = (type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories).some(
      (category) => category.id === form.categoryId,
    )
    if (!valid) form.categoryId = ''
  },
)

function openCreate(): void {
  editingId.value = null
  form.type = 'expense'
  form.amount = ''
  form.categoryId = ''
  form.date = todayKey()
  form.note = ''
  formError.value = null
  formOpen.value = true
}

function openEdit(plan: PlannedTransaction): void {
  editingId.value = plan.id
  form.type = plan.type ?? 'expense'
  form.amount = toYuanString(plan.amountCents)
  form.categoryId = plan.categoryId
  form.date = plan.plannedDate
  form.note = plan.note
  formError.value = null
  formOpen.value = true
}

async function submit(): Promise<void> {
  if (submitting.value) return
  submitting.value = true
  formError.value = null
  try {
    const cents = toCents(form.amount)
    if (cents === null || cents <= 0) throw new Error('请输入正确的金额')
    if (!form.categoryId) throw new Error('请选择分类')
    const payload = {
      type: form.type,
      amountCents: cents,
      categoryId: form.categoryId,
      plannedDate: form.date,
      note: form.note,
    }
    if (editingId.value) await planningStore.editPlan(editingId.value, payload)
    else await planningStore.addPlan(payload)
    emit('changed')
    formOpen.value = false
  } catch (error) {
    formError.value = error instanceof Error ? error.message : String(error)
  } finally {
    submitting.value = false
  }
}

/* ----------------------------- 确认 ----------------------------- */

const confirmSheetOpen = ref(false)
const confirmingPlan = ref<PlannedTransaction | null>(null)

function openConfirm(plan: PlannedTransaction): void {
  confirmingPlan.value = plan
  confirmSheetOpen.value = true
}

async function afterConfirm(): Promise<void> {
  emit('changed')
}

/* ----------------------------- 取消 ----------------------------- */

const cancelDialogOpen = ref(false)
const cancelTarget = ref<PlannedTransaction | null>(null)

function askCancel(plan: PlannedTransaction): void {
  cancelTarget.value = plan
  cancelDialogOpen.value = true
}

async function doCancel(): Promise<void> {
  if (!cancelTarget.value) return
  await planningStore.cancelPlan(cancelTarget.value.id)
  cancelDialogOpen.value = false
  cancelTarget.value = null
  emit('changed')
}

async function loadForMonth(month: MonthKey): Promise<void> {
  if (settingsStore.categories.length === 0) await settingsStore.reload()
  await planningStore.load(month)
}

watch(
  () => props.month,
  (month) => {
    void loadForMonth(month)
  },
)

onMounted(() => {
  void loadForMonth(props.month)
})
</script>

<template>
  <div class="plans">
    <div class="row row--between plans__header">
      <div>
        <h2 class="section-title">提前计划</h2>
        <p class="muted text-small">
          待执行 {{ openPlans.length }} 笔 · 占用预算
          {{ formatCents(planningStore.pendingOccupiedCents, { symbol }) }}
          <template v-if="planningStore.pendingIncomeCents > 0">
            · 待确认收入 {{ formatCents(planningStore.pendingIncomeCents, { symbol }) }}
          </template>
          <template v-if="planningStore.overdueCount"> · {{ planningStore.overdueCount }} 笔已过期</template>
        </p>
      </div>
      <button type="button" class="btn btn--primary btn--sm" @click="openCreate">新增计划</button>
    </div>

    <ul v-if="openPlans.length" class="list">
      <li v-for="plan in openPlans" :key="plan.id">
        <div class="plan-row">
          <button type="button" class="list-item" @click="openEdit(plan)">
            <CategoryIcon :icon="categoryMap[plan.categoryId]?.icon" :color="categoryMap[plan.categoryId]?.color" :size="38" />
            <div class="list-item__main">
              <span class="list-item__title">{{ plan.note || categoryMap[plan.categoryId]?.name }}</span>
              <span class="list-item__meta">
                {{ formatFriendlyDate(plan.plannedDate) }} · {{ categoryMap[plan.categoryId]?.name ?? '未分类' }}
                <template v-if="plan.type === 'income'"> · 收入</template>
                <template v-if="plan.recurrenceId"> · 周期</template>
              </span>
            </div>
            <span class="list-item__amount money" :class="plan.type === 'income' ? 'amount-income' : ''">
              {{ plan.type === 'income' ? '+' : '-' }}{{ formatCents(plan.amountCents, { symbol, withSymbol: false }) }}
            </span>
            <span :class="PLAN_STATUS_CLASS[plan.status]">{{ PLAN_STATUS_LABELS[plan.status] }}</span>
          </button>
          <div class="plan-actions">
            <button type="button" class="btn btn--soft btn--sm" @click="openConfirm(plan)">确认</button>
            <button type="button" class="btn btn--ghost btn--sm" @click="askCancel(plan)">取消</button>
          </div>
        </div>
      </li>
    </ul>

    <EmptyState
      v-else
      title="没有待执行的计划"
      description="提前记下确定要花的钱或到账的收入。"
    >
      <button type="button" class="btn btn--soft btn--sm" @click="openCreate">新增一条计划</button>
    </EmptyState>

    <template v-if="closedPlans.length">
      <h3 class="section-title history-title">已处理</h3>
      <ul class="list">
        <li v-for="plan in closedPlans" :key="plan.id">
          <div class="list-item list-item--muted">
            <CategoryIcon :icon="categoryMap[plan.categoryId]?.icon" :color="categoryMap[plan.categoryId]?.color" :size="34" />
            <div class="list-item__main">
              <span class="list-item__title">{{ plan.note || categoryMap[plan.categoryId]?.name }}</span>
              <span class="list-item__meta">{{ formatFriendlyDate(plan.plannedDate) }}</span>
            </div>
            <span class="list-item__amount money" :class="plan.type === 'income' ? 'amount-income' : ''">
              {{ plan.type === 'income' ? '+' : '-' }}{{ formatCents(plan.amountCents, { symbol, withSymbol: false }) }}
            </span>
            <span :class="PLAN_STATUS_CLASS[plan.status]">{{ PLAN_STATUS_LABELS[plan.status] }}</span>
          </div>
        </li>
      </ul>
    </template>

    <AppSheet :open="formOpen" :title="isEditing ? '编辑计划' : '新增计划'" @close="formOpen = false">
      <form class="form" @submit.prevent="submit">
        <div class="segmented segmented--wide" role="group" aria-label="计划类型">
          <button type="button" :class="{ active: form.type === 'expense' }" @click="form.type = 'expense'">支出</button>
          <button type="button" :class="{ active: form.type === 'income' }" @click="form.type = 'income'">收入</button>
        </div>

        <label class="field">
          <span class="field__label">预计金额</span>
          <div class="amount-input">
            <span class="amount-input__symbol">{{ symbol }}</span>
            <input v-model="form.amount" class="input input--amount" inputmode="decimal" aria-label="计划金额" />
          </div>
        </label>

        <div class="field">
          <span class="field__label">分类</span>
          <div class="category-picker">
            <button
              v-for="category in formCategories"
              :key="category.id"
              type="button"
              class="category-option"
              :class="{ active: form.categoryId === category.id }"
              @click="form.categoryId = category.id"
            >
              <CategoryIcon :icon="category.icon" :color="category.color" :size="32" />
              <span>{{ category.name }}</span>
            </button>
          </div>
        </div>

        <label class="field">
          <span class="field__label">计划日期</span>
          <input v-model="form.date" class="input" type="date" aria-label="计划日期" />
        </label>

        <label class="field">
          <span class="field__label">备注</span>
          <input v-model="form.note" class="input" maxlength="60" placeholder="例如：朋友聚餐、会员续费" />
        </label>

        <p class="field__hint">
          <template v-if="form.type === 'expense'">
            计划支出只占用预算，不会扣减真实资金；确认后才生成一笔真实支出，并释放原计划占用。
          </template>
          <template v-else>
            计划收入不占用预算；确认后才生成一笔真实收入，资金余额随之增加。
          </template>
        </p>
        <p v-if="formError" class="field__error">{{ formError }}</p>

        <div class="form__actions">
          <button type="submit" class="btn btn--primary btn--block" :disabled="submitting">
            {{ submitting ? '保存中…' : isEditing ? '保存修改' : '保存计划' }}
          </button>
        </div>
      </form>
    </AppSheet>

    <PlanConfirmSheet
      :open="confirmSheetOpen"
      :plan="confirmingPlan"
      @close="confirmSheetOpen = false"
      @confirmed="afterConfirm"
    />

    <ConfirmDialog
      :open="cancelDialogOpen"
      title="取消这条计划支出？"
      message="取消后会立即释放它占用的预算，不会产生任何真实账单。"
      confirm-text="取消计划"
      danger
      @cancel="cancelDialogOpen = false"
      @confirm="doCancel"
    />
  </div>
</template>

<style scoped>
.plans {
  display: grid;
  gap: var(--space-3);
}

.plans__header {
  align-items: flex-start;
}

.plan-row {
  display: grid;
  gap: var(--space-2);
}

.plan-actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
  padding-right: var(--space-1);
}

.list-item {
  flex-wrap: wrap;
}

.list-item--muted {
  opacity: 0.78;
}

.history-title {
  margin-top: var(--space-3);
}

.form {
  display: grid;
  gap: var(--space-3);
}

.segmented--wide {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
}

.segmented--wide button {
  text-align: center;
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

.category-picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: var(--space-2);
  max-height: 200px;
  overflow-y: auto;
  padding: 2px;
}

.category-option {
  display: grid;
  justify-items: center;
  gap: 4px;
  padding: var(--space-2) 4px;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.category-option span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-option.active {
  border-color: var(--color-primary);
  background: var(--color-primary-wash);
  color: var(--color-text);
}

.form__actions {
  margin-top: var(--space-2);
}
</style>
