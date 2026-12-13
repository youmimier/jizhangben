<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import { useSettingsStore } from '@/stores/settingsStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { useUiStore } from '@/stores/uiStore'
import { db } from '@/db/db'
import {
  commitCsvImport,
  decodeCsvBuffer,
  parseBillCsv,
  type CsvImportPreview,
} from '@/services/csvImportService'
import { formatCents, sumCents } from '@/utils/money'

interface Props {
  open: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; imported: [count: number] }>()

const settingsStore = useSettingsStore()
const transactionStore = useTransactionStore()
const budgetStore = useBudgetStore()
const uiStore = useUiStore()

const symbol = computed(() => settingsStore.currencySymbol)
const fileInput = ref<HTMLInputElement | null>(null)
const preview = ref<CsvImportPreview | null>(null)
const errorText = ref<string | null>(null)
const busy = ref(false)
const hideDuplicates = ref(false)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    errorText.value = null
  },
)

const visibleRows = computed(() => {
  if (!preview.value) return []
  return hideDuplicates.value
    ? preview.value.rows.filter((r) => !r.duplicate)
    : preview.value.rows
})

const selectedRows = computed(() => preview.value?.rows.filter((r) => r.selected) ?? [])
const selectedExpenseCents = computed(() =>
  sumCents(selectedRows.value.filter((r) => r.type === 'expense').map((r) => r.amountCents)),
)
const selectedIncomeCents = computed(() =>
  sumCents(selectedRows.value.filter((r) => r.type === 'income').map((r) => r.amountCents)),
)

function categoriesFor(type: 'expense' | 'income') {
  return type === 'expense' ? settingsStore.expenseCategories : settingsStore.incomeCategories
}

function triggerPick(): void {
  fileInput.value?.click()
}

async function onFilePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  busy.value = true
  errorText.value = null
  try {
    if (settingsStore.categories.length === 0) await settingsStore.reload()
    const buffer = await file.arrayBuffer()
    const text = decodeCsvBuffer(buffer)
    const existing = await db.transactions.toArray()
    preview.value = parseBillCsv(text, settingsStore.categories, existing)
    if (preview.value.rows.length === 0) {
      errorText.value = '没有识别到有效的收支记录（可能均为中性转账或退款）'
    }
  } catch (error) {
    preview.value = null
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function toggleAll(selected: boolean): void {
  if (!preview.value) return
  for (const row of preview.value.rows) {
    if (selected && row.duplicate) continue
    row.selected = selected
  }
}

async function confirmImport(): Promise<void> {
  if (!preview.value || busy.value || selectedRows.value.length === 0) return
  busy.value = true
  errorText.value = null
  try {
    const result = await commitCsvImport(preview.value.rows)
    await Promise.all([transactionStore.refresh(), budgetStore.refresh()])
    uiStore.bumpDataVersion()
    uiStore.showToast(`已成功导入 ${result.imported} 笔账单（导入前已存本地快照）`)
    preview.value = null
    emit('imported', result.imported)
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppSheet :open="open" title="导入微信 / 支付宝 / CSV 账单" :width="620" @close="emit('close')">
    <div class="csv-wrap">
      <div class="csv-drop">
        <p class="csv-drop__title">选择导出的账单 CSV 文件（纯本地解析，不上传云端）</p>
        <p class="field__hint">
          自动识别微信支付账单、支付宝账单（含 GBK 编码）与 Money Flow CSV；自动匹配分类并跳过重复记录，导入前自动保存快照。
        </p>
        <div class="row">
          <button type="button" class="btn btn--primary btn--sm" :disabled="busy" @click="triggerPick">
            {{ preview ? '重新选择 CSV' : '选择 CSV 文件' }}
          </button>
          <span v-if="preview" class="chip">已识别：{{ preview.sourceLabel }}</span>
        </div>
        <input
          ref="fileInput"
          type="file"
          accept=".csv,text/csv,text/plain"
          class="sr-only"
          aria-label="选择账单 CSV 文件"
          @change="onFilePicked"
        />
      </div>

      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <template v-if="preview && preview.rows.length">
        <div class="csv-stats">
          <div>
            <span class="muted text-small">已选导入</span>
            <p class="money">{{ selectedRows.length }} / {{ preview.rows.length }} 笔</p>
          </div>
          <div>
            <span class="muted text-small">支出合计</span>
            <p class="money">-{{ formatCents(selectedExpenseCents, { symbol }) }}</p>
          </div>
          <div>
            <span class="muted text-small">收入合计</span>
            <p class="money amount-income">+{{ formatCents(selectedIncomeCents, { symbol }) }}</p>
          </div>
        </div>

        <div class="csv-toolbar">
          <div class="row">
            <button type="button" class="btn btn--ghost btn--sm" @click="toggleAll(true)">全选非重复</button>
            <button type="button" class="btn btn--ghost btn--sm" @click="toggleAll(false)">全不选</button>
          </div>
          <label v-if="preview.duplicateCount > 0" class="row text-small muted">
            <input v-model="hideDuplicates" type="checkbox" />
            <span>隐藏 {{ preview.duplicateCount }} 条疑似重复</span>
          </label>
        </div>

        <ul class="csv-list">
          <li
            v-for="row in visibleRows"
            :key="row.rowId"
            class="csv-row"
            :class="{ 'is-dup': row.duplicate, 'is-unchecked': !row.selected }"
          >
            <input v-model="row.selected" type="checkbox" class="csv-check" :aria-label="`选择 ${row.note || row.date}`" />
            <div class="csv-row__main">
              <div class="row row--between">
                <span class="csv-row__title">
                  {{ row.note || '未备注' }}
                  <span v-if="row.duplicate" class="chip chip--warn">疑似重复</span>
                </span>
                <span class="money csv-row__amount" :class="row.type === 'income' ? 'amount-income' : ''">
                  {{ row.type === 'income' ? '+' : '-' }}{{ formatCents(row.amountCents, { symbol, withSymbol: false }) }}
                </span>
              </div>
              <div class="csv-row__meta">
                <span class="muted">{{ row.date }}<template v-if="row.time"> {{ row.time }}</template></span>
                <select v-model="row.categoryId" class="select csv-cat" aria-label="导入分类">
                  <option v-for="cat in categoriesFor(row.type)" :key="cat.id" :value="cat.id">
                    {{ cat.name }}
                  </option>
                </select>
              </div>
            </div>
          </li>
        </ul>
      </template>
    </div>

    <template #footer>
      <button type="button" class="btn btn--ghost" @click="emit('close')">取消</button>
      <button
        type="button"
        class="btn btn--primary"
        style="flex: 1"
        :disabled="busy || selectedRows.length === 0"
        @click="confirmImport"
      >
        {{ busy ? '导入中…' : `确认导入 ${selectedRows.length} 笔账单` }}
      </button>
    </template>
  </AppSheet>
</template>

<style scoped>
.csv-wrap {
  display: grid;
  gap: var(--space-3);
}

.csv-drop {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  border: 1.5px dashed var(--color-divider);
}

.csv-drop__title {
  font-size: var(--font-sm);
  font-weight: 600;
}

.csv-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-primary-wash);
}

.csv-stats p {
  font-size: var(--font-md);
  font-weight: 700;
  margin-top: 2px;
}

.csv-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.csv-list {
  display: grid;
  gap: 6px;
  max-height: 320px;
  overflow-y: auto;
}

.csv-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
}

.csv-row.is-unchecked {
  opacity: 0.55;
}

.csv-check {
  margin-top: 4px;
  width: 16px;
  height: 16px;
  accent-color: var(--color-primary);
  flex: none;
}

.csv-row__main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 4px;
}

.csv-row__title {
  font-size: var(--font-sm);
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.csv-row__amount {
  font-size: var(--font-sm);
  font-weight: 600;
  flex: none;
}

.csv-row__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-xs);
}

.csv-cat {
  width: auto;
  min-height: 28px;
  padding: 2px 8px;
  font-size: var(--font-xs);
  border-radius: var(--radius-pill);
}
</style>
