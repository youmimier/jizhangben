<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useSavingsStore } from '@/stores/savingsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { CATEGORY_COLORS } from '@/utils/icons'
import { formatCents, toCents, toYuanString } from '@/utils/money'
import type { SavingsGoal } from '@/types/models'

interface Props {
  open: boolean
  goal: SavingsGoal | null
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: []; saved: [] }>()

const savingsStore = useSavingsStore()
const settingsStore = useSettingsStore()
const symbol = computed(() => settingsStore.currencySymbol)

const form = reactive({ name: '', target: '', targetDate: '', description: '', color: CATEGORY_COLORS[0] })
const errorText = ref<string | null>(null)
const saving = ref(false)
const archiveOpen = ref(false)

const isEditing = computed(() => Boolean(props.goal))

watch(
  () => [props.open, props.goal?.id],
  () => {
    if (!props.open) return
    form.name = props.goal?.name ?? ''
    form.target = props.goal ? toYuanString(props.goal.targetAmountCents) : ''
    form.targetDate = props.goal?.targetDate ?? ''
    form.description = props.goal?.description ?? ''
    form.color = props.goal?.color ?? CATEGORY_COLORS[0]
    errorText.value = null
  },
  { immediate: true },
)

async function submit(): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorText.value = null
  try {
    const cents = toCents(form.target)
    if (cents === null || cents <= 0) throw new Error('请输入正确的目标金额')
    const payload = {
      name: form.name,
      targetAmountCents: cents,
      targetDate: form.targetDate || null,
      description: form.description,
      color: form.color,
    }
    if (props.goal) await savingsStore.editGoal(props.goal.id, payload)
    else await savingsStore.addGoal(payload)
    emit('saved')
    emit('close')
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}

async function doArchive(): Promise<void> {
  if (!props.goal) return
  try {
    await savingsStore.archiveGoal(props.goal.id)
    archiveOpen.value = false
    emit('saved')
    emit('close')
  } catch (error) {
    archiveOpen.value = false
    errorText.value = error instanceof Error ? error.message : String(error)
  }
}
</script>

<template>
  <AppSheet :open="open" :title="isEditing ? '编辑储蓄目标' : '新建储蓄目标'" @close="emit('close')">
    <form class="form" @submit.prevent="submit">
      <label class="field">
        <span class="field__label">目标名称</span>
        <input v-model="form.name" class="input" maxlength="16" placeholder="例如：旅行基金" />
      </label>

      <label class="field">
        <span class="field__label">目标金额</span>
        <div class="amount-input">
          <span class="amount-input__symbol">{{ symbol }}</span>
          <input v-model="form.target" class="input input--amount" inputmode="decimal" aria-label="目标金额" />
        </div>
      </label>

      <label class="field">
        <span class="field__label">目标日期（可选）</span>
        <input v-model="form.targetDate" class="input" type="date" />
      </label>

      <label class="field">
        <span class="field__label">说明（可选）</span>
        <input v-model="form.description" class="input" maxlength="60" placeholder="这个目标是为了什么" />
      </label>

      <div class="field">
        <span class="field__label">颜色</span>
        <div class="color-grid">
          <button
            v-for="color in CATEGORY_COLORS"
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

      <p v-if="isEditing" class="field__hint">
        当前已存 {{ formatCents(goal?.currentAmountCents ?? 0, { symbol }) }}，修改目标金额不会改变已存金额。
      </p>
      <p v-if="errorText" class="field__error">{{ errorText }}</p>

      <div class="form__actions">
        <button v-if="isEditing" type="button" class="btn btn--ghost btn--danger-text" @click="archiveOpen = true">归档</button>
        <button type="submit" class="btn btn--primary" :disabled="saving">
          {{ saving ? '保存中…' : '保存' }}
        </button>
      </div>
    </form>

    <ConfirmDialog
      :open="archiveOpen"
      title="归档这个储蓄目标？"
      message="归档后不再出现在新建存入/计划的选择里，历史记录仍保留。目标里必须没有余额。"
      confirm-text="归档"
      danger
      @cancel="archiveOpen = false"
      @confirm="doArchive"
    />
  </AppSheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: var(--space-3);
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

.color-grid {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.color-dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid transparent;
}

.color-dot.active {
  border-color: var(--color-text);
}

.form__actions {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.form__actions .btn--primary {
  flex: 1;
}

.btn--danger-text {
  color: var(--color-danger);
}
</style>
