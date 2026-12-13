<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import { usePlanningStore } from '@/stores/planningStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import { todayKey } from '@/utils/date'
import { recurrenceLabel } from '@/utils/planning'
import type { Recurrence, RecurrenceFrequency } from '@/types/models'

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

const frequencies: Array<{ value: RecurrenceFrequency; label: string }> = [
  { value: 'monthly', label: '每月' },
  { value: 'weekly', label: '每周' },
  { value: 'daily', label: '每天' },
  { value: 'yearly', label: '每年' },
  { value: 'custom', label: '自定义天数' },
]

const formOpen = ref(false)
const editingId = ref<string | null>(null)
const submitting = ref(false)
const formError = ref<string | null>(null)
const form = reactive({
  type: 'expense' as 'expense' | 'income',
  name: '',
  amount: '',
  categoryId: '',
  frequency: 'monthly' as RecurrenceFrequency,
  interval: '1',
  startDate: todayKey(),
  endDate: '',
  dayOfMonth: '1',
  weekday: '1',
  note: '',
})

const isEditing = computed(() => Boolean(editingId.value))
const formCategories = computed(() =>
  form.type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories,
)

watch(
  () => form.type,
  (type) => {
    // 切换收支类型后，清掉不再适用的分类
    const valid = (type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories).some(
      (category) => category.id === form.categoryId,
    )
    if (!valid) form.categoryId = ''
  },
)

function openCreate(): void {
  editingId.value = null
  form.type = 'expense'
  form.name = ''
  form.amount = ''
  form.categoryId = ''
  form.frequency = 'monthly'
  form.interval = '1'
  form.startDate = todayKey()
  form.endDate = ''
  form.dayOfMonth = '1'
  form.weekday = '1'
  form.note = ''
  formError.value = null
  formOpen.value = true
}

function openEdit(rule: Recurrence): void {
  editingId.value = rule.id
  form.type = rule.type ?? 'expense'
  form.name = rule.name
  form.amount = toYuanString(rule.amountCents)
  form.categoryId = rule.categoryId
  form.frequency = rule.frequency
  form.interval = String(rule.interval)
  form.startDate = rule.startDate
  form.endDate = rule.endDate ?? ''
  form.dayOfMonth = String(rule.dayOfMonth ?? 1)
  form.weekday = String(rule.weekday ?? 1)
  form.note = rule.note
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
    if (!form.name.trim()) throw new Error('请填写账单名称')
    if (!form.categoryId) throw new Error('请选择分类')
    const interval = Number(form.interval)
    if (!Number.isInteger(interval) || interval < 1) throw new Error('间隔至少为 1')

    const payload = {
      name: form.name,
      type: form.type,
      amountCents: cents,
      categoryId: form.categoryId,
      frequency: form.frequency,
      interval,
      startDate: form.startDate,
      endDate: form.endDate || null,
      dayOfMonth: form.frequency === 'monthly' || form.frequency === 'yearly' ? Number(form.dayOfMonth) : null,
      weekday: form.frequency === 'weekly' ? Number(form.weekday) : null,
      note: form.note,
    }
    if (editingId.value) await planningStore.editRecurrence(editingId.value, payload)
    else await planningStore.addRecurrence(payload)
    emit('changed')
    formOpen.value = false
  } catch (error) {
    formError.value = error instanceof Error ? error.message : String(error)
  } finally {
    submitting.value = false
  }
}

async function toggle(rule: Recurrence): Promise<void> {
  await planningStore.toggleRecurrence(rule.id, !rule.enabled)
  emit('changed')
}

const deleteOpen = ref(false)
const deleteTarget = ref<Recurrence | null>(null)

function askDelete(rule: Recurrence): void {
  deleteTarget.value = rule
  deleteOpen.value = true
}

async function doDelete(): Promise<void> {
  if (!deleteTarget.value) return
  await planningStore.removeRecurrence(deleteTarget.value.id)
  deleteOpen.value = false
  deleteTarget.value = null
  emit('changed')
}

async function load(): Promise<void> {
  if (settingsStore.categories.length === 0) await settingsStore.reload()
  await planningStore.load(planningStore.month)
}

watch(
  () => planningStore.month,
  () => {
    void load()
  },
)

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="rules">
    <div class="row row--between rules__header">
      <div>
        <h2 class="section-title">周期性账单</h2>
        <p class="muted text-small">只生成待确认的计划，不会自动记账</p>
      </div>
      <button type="button" class="btn btn--primary btn--sm" @click="openCreate">新增周期</button>
    </div>

    <ul v-if="planningStore.recurrences.length" class="list">
      <li v-for="rule in planningStore.recurrences" :key="rule.id">
        <div class="rule-item" :class="{ 'is-disabled': !rule.enabled }">
          <button type="button" class="list-item" @click="openEdit(rule)">
            <CategoryIcon :icon="categoryMap[rule.categoryId]?.icon" :color="categoryMap[rule.categoryId]?.color" :size="38" />
            <div class="list-item__main">
              <span class="list-item__title">{{ rule.name }}</span>
              <span class="list-item__meta">
                {{ recurrenceLabel(rule) }} · 下次 {{ rule.nextDate }}
                <template v-if="rule.type === 'income'"> · 收入</template>
                <template v-if="rule.endDate"> · 至 {{ rule.endDate }}</template>
              </span>
            </div>
            <span class="list-item__amount money" :class="rule.type === 'income' ? 'amount-income' : ''">
              {{ rule.type === 'income' ? '+' : '-' }}{{ formatCents(rule.amountCents, { symbol, withSymbol: false }) }}
            </span>
          </button>
          <div class="rule-actions">
            <button type="button" class="btn btn--ghost btn--sm" @click="toggle(rule)">
              {{ rule.enabled ? '暂停' : '启用' }}
            </button>
            <button type="button" class="btn btn--ghost btn--sm btn--danger-text" @click="askDelete(rule)">删除</button>
          </div>
        </div>
      </li>
    </ul>

    <EmptyState
      v-else
      title="还没有周期性账单"
      description="房租、会员、工资等固定账单，到期生成待确认计划。"
    >
      <button type="button" class="btn btn--soft btn--sm" @click="openCreate">新增一条</button>
    </EmptyState>

    <AppSheet :open="formOpen" :title="isEditing ? '编辑周期账单' : '新增周期账单'" @close="formOpen = false">
      <form class="form" @submit.prevent="submit">
        <div class="segmented segmented--wide" role="group" aria-label="周期类型">
          <button type="button" :class="{ active: form.type === 'expense' }" @click="form.type = 'expense'">支出</button>
          <button type="button" :class="{ active: form.type === 'income' }" @click="form.type = 'income'">收入</button>
        </div>

        <label class="field">
          <span class="field__label">名称</span>
          <input v-model="form.name" class="input" maxlength="16" placeholder="例如：房租、视频会员、工资" />
        </label>

        <label class="field">
          <span class="field__label">每期金额</span>
          <div class="amount-input">
            <span class="amount-input__symbol">{{ symbol }}</span>
            <input v-model="form.amount" class="input input--amount" inputmode="decimal" aria-label="每期金额" />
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

        <div class="field-row">
          <label class="field">
            <span class="field__label">周期</span>
            <select v-model="form.frequency" class="select">
              <option v-for="item in frequencies" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </label>
          <label class="field">
            <span class="field__label">{{ form.frequency === 'custom' ? '每几天' : '间隔' }}</span>
            <input v-model="form.interval" class="input" inputmode="numeric" />
          </label>
        </div>

        <div v-if="form.frequency === 'monthly' || form.frequency === 'yearly'" class="field">
          <span class="field__label">每期日期（几号）</span>
          <input v-model="form.dayOfMonth" class="input" inputmode="numeric" placeholder="1" />
        </div>

        <div v-if="form.frequency === 'weekly'" class="field">
          <span class="field__label">星期几（1=周一 … 7=周日）</span>
          <input v-model="form.weekday" class="input" inputmode="numeric" />
        </div>

        <div class="field-row">
          <label class="field">
            <span class="field__label">开始日期</span>
            <input v-model="form.startDate" class="input" type="date" />
          </label>
          <label class="field">
            <span class="field__label">结束日期（可选）</span>
            <input v-model="form.endDate" class="input" type="date" />
          </label>
        </div>

        <label class="field">
          <span class="field__label">备注</span>
          <input v-model="form.note" class="input" maxlength="60" placeholder="例如：自动续费" />
        </label>

        <p class="field__hint">
          <template v-if="form.type === 'expense'">
            到期后会生成一条「待执行」的计划支出，占用预算但不扣钱；需要你确认后才变成真实账单。
          </template>
          <template v-else>
            到期后会生成一条「待确认」的计划收入，不占用预算；确认后才变成真实收入。
          </template>
        </p>
        <p v-if="formError" class="field__error">{{ formError }}</p>

        <div class="form__actions">
          <button type="submit" class="btn btn--primary btn--block" :disabled="submitting">
            {{ submitting ? '保存中…' : isEditing ? '保存修改' : '保存周期账单' }}
          </button>
        </div>
      </form>
    </AppSheet>

    <ConfirmDialog
      :open="deleteOpen"
      title="删除这条周期账单？"
      message="已经生成的待执行计划会保留（解除关联），之后不再自动生成新的计划。"
      confirm-text="删除"
      danger
      @cancel="deleteOpen = false"
      @confirm="doDelete"
    />
  </div>
</template>

<style scoped>
.rules {
  display: grid;
  gap: var(--space-3);
}

.rules__header {
  align-items: flex-start;
}

.rule-item {
  display: grid;
  gap: var(--space-2);
}

.rule-item.is-disabled {
  opacity: 0.6;
}

.rule-actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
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

.category-picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: var(--space-2);
  max-height: 190px;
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

.btn--danger-text {
  color: var(--color-danger);
}
</style>
