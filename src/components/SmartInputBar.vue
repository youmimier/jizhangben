<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useSettingsStore } from '@/stores/settingsStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { usePlanningStore } from '@/stores/planningStore'
import { useUiStore } from '@/stores/uiStore'
import { parseSmartEntry } from '@/utils/smartInput'
import {
  listQuickTemplates,
  removeQuickTemplate,
  type QuickTemplate,
} from '@/services/templateService'
import { formatFriendlyDate, todayKey } from '@/utils/date'
import { formatCents, toYuanString } from '@/utils/money'
import type { Category } from '@/types/models'

const settingsStore = useSettingsStore()
const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const planningStore = usePlanningStore()
const uiStore = useUiStore()

const symbol = computed(() => settingsStore.currencySymbol)
const text = ref('')
const saving = ref(false)
const templates = ref<QuickTemplate[]>([])
const managingTemplates = ref(false)

const categoryMap = computed(() => {
  const map: Record<string, Category> = {}
  for (const cat of settingsStore.categories) map[cat.id] = cat
  return map
})

const parsed = computed(() => parseSmartEntry(text.value, settingsStore.categories))

async function loadTemplates(): Promise<void> {
  templates.value = await listQuickTemplates()
}

async function refreshAll(): Promise<void> {
  await Promise.all([
    transactionStore.refresh(),
    budgetStore.refresh(),
    planningStore.reload(),
  ])
  uiStore.bumpDataVersion()
}

async function submitSmart(): Promise<void> {
  const entry = parsed.value
  if (!entry || !entry.categoryId || saving.value) return
  saving.value = true
  try {
    const cat = categoryMap.value[entry.categoryId]
    const created = await transactionStore.create({
      type: entry.type,
      amountCents: entry.amountCents,
      categoryId: entry.categoryId,
      date: entry.date,
      note: entry.note,
      budgetImpact: entry.type === 'expense' ? cat?.includeInBudget ?? true : false,
    })
    text.value = ''
    await refreshAll()
    const signed = `${entry.type === 'income' ? '+' : '-'}${formatCents(entry.amountCents, { symbol: symbol.value })}`
    uiStore.showToast(`已记一笔 · ${entry.note} ${signed}`, {
      actionLabel: '撤销',
      onAction: async () => {
        await transactionStore.remove(created.id)
        await refreshAll()
        uiStore.showToast('已撤回这笔账单', { tone: 'warning' })
      },
    })
  } finally {
    saving.value = false
  }
}

function openDetailEdit(): void {
  const entry = parsed.value
  if (!entry) {
    uiStore.openQuickRecord({ type: 'expense' })
    return
  }
  uiStore.openQuickRecord({
    type: entry.type,
    date: entry.date,
    categoryId: entry.categoryId,
    amount: toYuanString(entry.amountCents),
    note: entry.note,
  })
  text.value = ''
}

async function fireTemplate(tpl: QuickTemplate): Promise<void> {
  if (managingTemplates.value) {
    await removeQuickTemplate(tpl.id)
    await loadTemplates()
    uiStore.showToast(`已删除模板「${tpl.label}」`, { tone: 'info' })
    return
  }
  if (saving.value) return
  saving.value = true
  try {
    const cat = categoryMap.value[tpl.categoryId]
    const created = await transactionStore.create({
      type: tpl.type,
      amountCents: tpl.amountCents,
      categoryId: tpl.categoryId,
      date: todayKey(),
      note: tpl.note || tpl.label,
      budgetImpact: tpl.type === 'expense' ? cat?.includeInBudget ?? true : false,
    })
    await refreshAll()
    const signed = `${tpl.type === 'income' ? '+' : '-'}${formatCents(tpl.amountCents, { symbol: symbol.value })}`
    uiStore.showToast(`一键记账 · ${tpl.label} ${signed}`, {
      actionLabel: '撤销',
      onAction: async () => {
        await transactionStore.remove(created.id)
        await refreshAll()
        uiStore.showToast('已撤回这笔账单', { tone: 'warning' })
      },
    })
  } finally {
    saving.value = false
  }
}

watch(
  () => uiStore.dataVersion,
  () => {
    void loadTemplates()
  },
)

onMounted(loadTemplates)
</script>

<template>
  <div class="smart-box">
    <form class="smart-bar" @submit.prevent="submitSmart">
      <span class="smart-bar__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" />
        </svg>
      </span>
      <input
        v-model="text"
        class="smart-bar__input"
        type="text"
        autocomplete="off"
        placeholder="快速输入：午饭 28、打车 35、工资 +8000"
        aria-label="一句话智能记账"
      />
      <button
        v-if="parsed"
        type="submit"
        class="btn btn--primary btn--sm"
        :disabled="saving"
      >
        {{ saving ? '记账中…' : '记一笔' }}
      </button>
    </form>

    <!-- 实时自然语言解析预览 -->
    <div v-if="parsed" class="smart-preview" role="status">
      <div class="smart-preview__tags">
        <span class="chip" :class="parsed.type === 'income' ? 'chip--income' : ''">
          {{ parsed.type === 'income' ? '收入' : '支出' }}
        </span>
        <span class="chip">{{ parsed.categoryName || '未匹配分类' }}</span>
        <span class="chip">{{ formatFriendlyDate(parsed.date) }}</span>
        <span class="smart-preview__note">{{ parsed.note }}</span>
      </div>
      <div class="smart-preview__right">
        <strong class="money" :class="parsed.type === 'income' ? 'amount-income' : ''">
          {{ parsed.type === 'income' ? '+' : '-' }}{{ formatCents(parsed.amountCents, { symbol }) }}
        </strong>
        <button type="button" class="link-tweak" @click="openDetailEdit">微调</button>
      </div>
    </div>

    <!-- 一键常用模板栏 -->
    <div v-if="templates.length" class="tpl-bar">
      <div class="tpl-list">
        <button
          v-for="tpl in templates"
          :key="tpl.id"
          type="button"
          class="tpl-chip"
          :class="{ 'is-deleting': managingTemplates }"
          @click="fireTemplate(tpl)"
        >
          <span>{{ tpl.label }}</span>
          <span class="money tpl-chip__amt">
            {{ tpl.type === 'income' ? '+' : '' }}{{ formatCents(tpl.amountCents, { symbol, decimals: false }) }}
          </span>
          <span v-if="managingTemplates" class="tpl-chip__x">×</span>
        </button>
      </div>
      <button type="button" class="tpl-manage" @click="managingTemplates = !managingTemplates">
        {{ managingTemplates ? '完成' : '管理' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.smart-box {
  display: grid;
  gap: 8px;
}

.smart-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 4px 8px 4px 14px;
  background: var(--color-card);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-pill);
  transition: border-color var(--transition-fast);
}

.smart-bar:focus-within {
  border-color: var(--color-primary);
}

.smart-bar__icon {
  color: var(--color-primary);
  display: grid;
  place-items: center;
  flex: none;
}

.smart-bar__input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  min-height: 36px;
  font-size: var(--font-sm);
}

.smart-bar__input:focus {
  outline: none;
}

.smart-preview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--color-primary-wash);
  border: 1px solid color-mix(in srgb, var(--color-primary) 26%, transparent);
}

.smart-preview__tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.smart-preview__note {
  font-size: var(--font-sm);
  font-weight: 500;
}

.smart-preview__right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.chip--income {
  color: var(--color-primary);
  font-weight: 600;
}

.link-tweak {
  font-size: var(--font-xs);
  color: var(--color-primary);
  font-weight: 600;
}

.tpl-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.tpl-list {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  flex: 1;
  scrollbar-width: none;
}

.tpl-list::-webkit-scrollbar {
  display: none;
}

.tpl-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  padding: 5px 11px;
  border-radius: var(--radius-pill);
  background: var(--color-card);
  border: 1px solid var(--color-divider);
  font-size: var(--font-xs);
  color: var(--color-text);
  transition: border-color var(--transition-fast), background var(--transition-fast);
}

.tpl-chip:hover {
  border-color: var(--color-primary-soft);
  background: var(--color-primary-wash);
}

.tpl-chip.is-deleting {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

.tpl-chip__amt {
  color: var(--color-text-muted);
  font-weight: 600;
}

.tpl-chip__x {
  font-weight: 700;
}

.tpl-manage {
  font-size: var(--font-xs);
  color: var(--color-text-muted);
  flex: none;
}

.tpl-manage:hover {
  color: var(--color-primary);
}
</style>
