<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useAccountStore } from '@/stores/accountStore'
import { useBudgetStore } from '@/stores/budgetStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUiStore } from '@/stores/uiStore'
import {
  ACCOUNT_PRESET_COLORS,
  ACCOUNT_TYPE_LABELS,
  type AccountWithBalance,
} from '@/services/accountService'
import { toCents, toYuanString } from '@/utils/money'
import type { AccountType } from '@/types/models'

interface Props {
  open: boolean
  account: AccountWithBalance | null
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; saved: [] }>()

const accountStore = useAccountStore()
const budgetStore = useBudgetStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()

const symbol = computed(() => settingsStore.currencySymbol)
const isEditing = computed(() => Boolean(props.account))

const QUICK_PRESETS: Array<{ name: string; type: AccountType; color: string }> = [
  { name: '银行卡', type: 'bank', color: '#2F80ED' },
  { name: '微信零钱', type: 'ewallet', color: '#00A86B' },
  { name: '支付宝', type: 'ewallet', color: '#00A3C4' },
  { name: '信用卡', type: 'credit', color: '#7B61FF' },
]

const form = reactive({
  name: '',
  type: 'bank' as AccountType,
  initialBalance: '0',
  color: ACCOUNT_PRESET_COLORS[1] as string,
})

const saving = ref(false)
const errorText = ref<string | null>(null)
const deleteOpen = ref(false)

watch(
  () => [props.open, props.account?.id],
  () => {
    if (!props.open) return
    errorText.value = null
    if (props.account) {
      form.name = props.account.name
      form.type = props.account.type
      form.initialBalance = toYuanString(props.account.initialBalanceCents)
      form.color = props.account.color
    } else {
      form.name = ''
      form.type = 'bank'
      form.initialBalance = '0'
      form.color = ACCOUNT_PRESET_COLORS[1]
    }
  },
  { immediate: true },
)

function applyPreset(preset: { name: string; type: AccountType; color: string }): void {
  form.name = preset.name
  form.type = preset.type
  form.color = preset.color
}

async function submit(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorText.value = null
  try {
    const cents = form.initialBalance.trim() === '' ? 0 : toCents(form.initialBalance)
    if (cents === null) throw new Error('请输入有效的初始余额')
    if (props.account) {
      await accountStore.update(props.account.id, {
        name: form.name,
        type: form.type,
        color: form.color,
        initialBalanceCents: cents,
      })
      uiStore.showToast(`已更新账户「${form.name.trim()}」`)
    } else {
      await accountStore.create({
        name: form.name,
        type: form.type,
        color: form.color,
        initialBalanceCents: cents,
      })
      uiStore.showToast(`已添加账户「${form.name.trim()}」`)
    }
    await budgetStore.refresh()
    uiStore.bumpDataVersion()
    emit('saved')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}

async function confirmRemove(): Promise<void> {
  if (!props.account) return
  try {
    const res = await accountStore.remove(props.account.id)
    await budgetStore.refresh()
    uiStore.bumpDataVersion()
    deleteOpen.value = false
    emit('saved')
    emit('close')
    uiStore.showToast(res.archived ? '账户已有账单，已归档隐藏' : '账户已删除', { tone: 'warning' })
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
    deleteOpen.value = false
  }
}
</script>

<template>
  <AppSheet :open="open" :title="isEditing ? '编辑账户' : '添加账户'" :width="440" @close="emit('close')">
    <form class="acc-form" @submit.prevent="submit">
      <div v-if="!isEditing" class="presets" aria-label="快捷模板">
        <button
          v-for="preset in QUICK_PRESETS"
          :key="preset.name"
          type="button"
          class="preset-pill"
          @click="applyPreset(preset)"
        >
          <span class="dot" :style="{ background: preset.color }" />
          {{ preset.name }}
        </button>
      </div>

      <label class="field">
        <span class="field__label">账户名称</span>
        <input v-model="form.name" class="input" maxlength="16" placeholder="例如：招行储蓄卡、微信零钱" aria-label="账户名称" />
      </label>

      <div class="field">
        <span class="field__label">账户类型</span>
        <div class="type-grid">
          <button
            v-for="(label, key) in ACCOUNT_TYPE_LABELS"
            :key="key"
            type="button"
            class="type-btn"
            :class="{ active: form.type === key }"
            @click="form.type = key as AccountType"
          >
            {{ label }}
          </button>
        </div>
      </div>

      <label class="field">
        <span class="field__label">初始余额</span>
        <div class="amt-row">
          <span class="amt-sym">{{ symbol }}</span>
          <input
            v-model="form.initialBalance"
            class="input input--amount"
            inputmode="decimal"
            placeholder="0.00"
            aria-label="初始余额"
          />
        </div>
      </label>

      <div class="field">
        <span class="field__label">卡片颜色</span>
        <div class="color-row">
          <button
            v-for="color in ACCOUNT_PRESET_COLORS"
            :key="color"
            type="button"
            class="color-dot"
            :class="{ active: form.color === color }"
            :style="{ background: color }"
            :aria-label="color"
            @click="form.color = color"
          />
        </div>
      </div>

      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <div class="form__actions">
        <button
          v-if="isEditing && !account?.isDefault"
          type="button"
          class="btn btn--ghost btn--danger-text"
          @click="deleteOpen = true"
        >
          删除
        </button>
        <button type="submit" class="btn btn--primary" style="flex: 1" :disabled="saving">
          {{ saving ? '保存中…' : isEditing ? '保存账户' : '创建账户' }}
        </button>
      </div>
    </form>
  </AppSheet>

  <ConfirmDialog
    :open="deleteOpen"
    title="删除该账户？"
    message="若该账户已有历史账单，将自动归档隐藏以保护账目完整。"
    confirm-text="删除"
    danger
    @cancel="deleteOpen = false"
    @confirm="confirmRemove"
  />
</template>

<style scoped>
.acc-form {
  display: grid;
  gap: 14px;
}

.presets {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.preset-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: var(--radius-pill);
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  font-size: var(--font-xs);
}

.preset-pill:hover {
  border-color: var(--color-primary);
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.type-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}

.type-btn {
  min-height: 36px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-divider);
  background: var(--color-bg);
  font-size: var(--font-xs);
  color: var(--color-text-muted);
}

.type-btn.active {
  border-color: var(--color-primary);
  background: var(--color-primary-wash);
  color: var(--color-primary);
  font-weight: 600;
}

.amt-row {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--color-bg);
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-sm);
  padding-left: 12px;
}

.amt-sym {
  font-size: var(--font-lg);
  color: var(--color-text-muted);
}

.amt-row .input {
  border: none;
  background: transparent;
}

.color-row {
  display: flex;
  gap: 10px;
}

.color-dot {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2.5px solid transparent;
  transition: transform var(--transition-fast);
}

.color-dot.active {
  border-color: var(--color-text);
  transform: scale(1.1);
}

.form__actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.btn--danger-text {
  color: var(--color-danger);
}
</style>
