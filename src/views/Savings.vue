<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import BudgetProgress from '@/components/BudgetProgress.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import MoneyCard from '@/components/MoneyCard.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import SavingsGoalSheet from '@/components/SavingsGoalSheet.vue'
import SavingsMovementSheet from '@/components/SavingsMovementSheet.vue'
import SavingsPlanSheet from '@/components/SavingsPlanSheet.vue'
import MonthClosingSheet from '@/components/MonthClosingSheet.vue'
import { useSavingsStore } from '@/stores/savingsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUiStore } from '@/stores/uiStore'
import { getMonthClosingDraft, type MonthClosingDraft } from '@/services/savingsService'
import { addMonths, currentMonthKey, formatMonthLabel, todayKey } from '@/utils/date'
import { formatCents } from '@/utils/money'
import type { SavingsGoal, SavingsPlan } from '@/types/models'

const savingsStore = useSavingsStore()
const settingsStore = useSettingsStore()
const uiStore = useUiStore()
const symbol = computed(() => settingsStore.currencySymbol)

const flash = ref<string | null>(null)
const errorText = ref<string | null>(null)

function fmt(cents: number, withSymbol = true): string {
  const text = formatCents(cents, { symbol: symbol.value, withSymbol })
  return uiStore.privacyHidden ? (withSymbol ? `${symbol.value}••••` : '••••') : text
}

function notify(message: string, isError = false): void {
  if (isError) {
    errorText.value = message
    flash.value = null
  } else {
    flash.value = message
    errorText.value = null
  }
  window.setTimeout(() => {
    if (flash.value === message) flash.value = null
    if (errorText.value === message) errorText.value = null
  }, 2600)
}

/* ----------------------------- 目标 ----------------------------- */

const goalSheetOpen = ref(false)
const editingGoal = ref<SavingsGoal | null>(null)

function openCreateGoal(): void {
  editingGoal.value = null
  goalSheetOpen.value = true
}

function openEditGoal(goal: SavingsGoal): void {
  editingGoal.value = goal
  goalSheetOpen.value = true
}

/* ----------------------------- 存取 ----------------------------- */

const movementOpen = ref(false)
const movementMode = ref<'deposit' | 'withdraw'>('deposit')
const movementGoal = ref<SavingsGoal | null>(null)

function openDeposit(goal: SavingsGoal): void {
  movementGoal.value = goal
  movementMode.value = 'deposit'
  movementOpen.value = true
}

function openWithdraw(goal: SavingsGoal): void {
  movementGoal.value = goal
  movementMode.value = 'withdraw'
  movementOpen.value = true
}

/* ----------------------------- 计划 ----------------------------- */

const planSheetOpen = ref(false)
const editingPlan = ref<SavingsPlan | null>(null)

function openCreatePlan(): void {
  editingPlan.value = null
  planSheetOpen.value = true
}

function openEditPlan(plan: SavingsPlan): void {
  editingPlan.value = plan
  planSheetOpen.value = true
}

const deletePlanOpen = ref(false)
const deletePlanTarget = ref<SavingsPlan | null>(null)

function askDeletePlan(plan: SavingsPlan): void {
  deletePlanTarget.value = plan
  deletePlanOpen.value = true
}

async function doDeletePlan(): Promise<void> {
  if (!deletePlanTarget.value) return
  await savingsStore.removePlan(deletePlanTarget.value.id)
  deletePlanOpen.value = false
  deletePlanTarget.value = null
  notify('储蓄计划已删除')
}

/* ----------------------------- 结余报告 ----------------------------- */

const closingOpen = ref(false)
const closingMonth = ref(addMonths(currentMonthKey(), -1))
const lastMonthDraft = ref<MonthClosingDraft | null>(null)

async function loadLastMonthDraft(): Promise<void> {
  lastMonthDraft.value = await getMonthClosingDraft(closingMonth.value)
}

function openClosing(month: string): void {
  closingMonth.value = month
  closingOpen.value = true
}

async function onClosingConfirmed(): Promise<void> {
  await loadLastMonthDraft()
  notify('结余已转存到储蓄目标')
}

/* ----------------------------- 待确认 ----------------------------- */

async function confirmPending(id: string, amountCents: number): Promise<void> {
  try {
    await savingsStore.confirmPending(id, amountCents)
    notify('已存入储蓄')
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true)
  }
}

async function skipPending(id: string): Promise<void> {
  await savingsStore.skipPending(id)
  notify('已跳过这条存入')
}

function goalName(goalId: string): string {
  return savingsStore.goals.find((g) => g.id === goalId)?.name ?? '储蓄目标'
}

function goalColor(goalId: string): string {
  return savingsStore.goals.find((g) => g.id === goalId)?.color ?? '#5E8C72'
}

function progressOf(goal: SavingsGoal): number {
  return goal.targetAmountCents > 0 ? goal.currentAmountCents / goal.targetAmountCents : 0
}

/** 距离目标日期的倒计时 + 建议每月储蓄额 */
function goalPaceHint(goal: SavingsGoal): string | null {
  if (goal.currentAmountCents >= goal.targetAmountCents) return '已达成目标'
  if (!goal.targetDate) return null
  const todayMs = new Date(`${todayKey()}T00:00:00`).getTime()
  const targetMs = new Date(`${goal.targetDate}T00:00:00`).getTime()
  const daysLeft = Math.ceil((targetMs - todayMs) / 86400000)
  const remaining = goal.targetAmountCents - goal.currentAmountCents
  if (daysLeft <= 0) return `已到目标日 · 差 ${fmt(remaining)}`
  if (daysLeft <= 45) {
    const perDay = Math.ceil(remaining / daysLeft)
    return `还剩 ${daysLeft} 天 · 建议日存 ${fmt(perDay)}`
  }
  const monthsLeft = Math.max(daysLeft / 30, 1)
  const perMonth = Math.ceil(remaining / monthsLeft)
  return `还剩 ${daysLeft} 天 · 建议月存 ${fmt(perMonth)}`
}

const activeGoals = computed(() => savingsStore.activeGoals)

async function load(): Promise<void> {
  if (settingsStore.categories.length === 0) await settingsStore.reload()
  await savingsStore.load(savingsStore.month || currentMonthKey())
  await loadLastMonthDraft()
}

watch(
  () => uiStore.dataVersion,
  () => {
    void load()
  },
)

onMounted(load)
</script>

<template>
  <section class="page">
    <header class="page-header">
      <h1 class="page-title">存钱</h1>
    </header>

    <p v-if="flash" class="flash-flash">{{ flash }}</p>
    <p v-if="errorText" class="flash-error">{{ errorText }}</p>

    <div class="bento-grid">
      <div class="bento-col">
        <div class="card overview-card">
          <MoneyCard
            label="当前储蓄总额"
            :amount-cents="savingsStore.overview?.totalCents ?? 0"
            :symbol="symbol"
          />
          <dl class="overview-grid">
            <div>
              <dt>本月存入</dt>
              <dd class="money amount-income">+{{ fmt(savingsStore.overview?.monthDepositCents ?? 0) }}</dd>
            </div>
            <div>
              <dt>本月取出</dt>
              <dd class="money">-{{ fmt(savingsStore.overview?.monthWithdrawCents ?? 0) }}</dd>
            </div>
            <div>
              <dt>完成率</dt>
              <dd class="money">{{ Math.round((savingsStore.overview?.completionRate ?? 0) * 100) }}%</dd>
            </div>
            <div>
              <dt>待确认</dt>
              <dd class="money">{{ savingsStore.overview?.pendingDepositCount ?? 0 }} 笔</dd>
            </div>
          </dl>
        </div>

        <!-- 待确认存入 -->
        <div v-if="savingsStore.pending.length" class="card">
          <div class="row row--between">
            <h2 class="section-title">待确认存入</h2>
            <span class="chip">合计 {{ fmt(savingsStore.pendingTotalCents) }}</span>
          </div>
          <ul class="list pending-list">
            <li v-for="item in savingsStore.pending" :key="item.id">
              <div class="pending-row">
                <CategoryIcon icon="target" :color="goalColor(item.goalId)" :size="34" />
                <div class="list-item__main">
                  <span class="list-item__title">{{ goalName(item.goalId) }}</span>
                  <span class="list-item__meta">{{ item.dueDate }} · {{ item.note }}</span>
                </div>
                <span class="list-item__amount money">{{ fmt(item.amountCents) }}</span>
                <div class="pending-actions">
                  <button type="button" class="btn btn--soft btn--sm" @click="confirmPending(item.id, item.amountCents)">存入</button>
                  <button type="button" class="btn btn--ghost btn--sm" @click="skipPending(item.id)">跳过</button>
                </div>
              </div>
            </li>
          </ul>
        </div>

        <!-- 储蓄目标 -->
        <div class="card">
          <div class="row row--between">
            <h2 class="section-title">储蓄目标</h2>
            <button type="button" class="btn btn--soft btn--sm" @click="openCreateGoal">新建目标</button>
          </div>

          <ul v-if="activeGoals.length" class="goal-list">
            <li v-for="goal in activeGoals" :key="goal.id" class="goal-item">
              <div class="row row--between">
                <button type="button" class="goal-item__title" @click="openEditGoal(goal)">
                  <CategoryIcon icon="target" :color="goal.color" :size="32" />
                  <span>{{ goal.name }}</span>
                  <span v-if="goal.currentAmountCents >= goal.targetAmountCents" class="chip chip--achieved">
                    已达成
                  </span>
                </button>
                <span class="muted text-small money">
                  {{ fmt(goal.currentAmountCents) }} / {{ fmt(goal.targetAmountCents) }}
                </span>
              </div>
              <BudgetProgress :ratio="progressOf(goal)" :height="6" />
              <div class="row row--between goal-footer">
                <div class="goal-meta">
                  <span class="muted text-small">
                    <template v-if="goal.targetDate">目标 {{ goal.targetDate }}</template>
                    <template v-else>未设置目标日期</template>
                    · {{ Math.round(progressOf(goal) * 100) }}%
                  </span>
                  <span v-if="goalPaceHint(goal)" class="pace-hint">
                    {{ goalPaceHint(goal) }}
                  </span>
                </div>
                <div class="goal-actions">
                  <button type="button" class="btn btn--soft btn--sm" @click="openDeposit(goal)">存入</button>
                  <button type="button" class="btn btn--ghost btn--sm" :disabled="goal.currentAmountCents <= 0" @click="openWithdraw(goal)">
                    取出
                  </button>
                </div>
              </div>
            </li>
          </ul>
          <EmptyState
            v-else
            title="还没有储蓄目标"
            description="旅行基金、设备基金、应急基金……每个目标独立记录进度。"
          >
            <button type="button" class="btn btn--soft btn--sm" @click="openCreateGoal">创建第一个目标</button>
          </EmptyState>
        </div>
      </div>

      <div class="bento-col">
        <!-- 固定储蓄计划 -->
        <div class="card">
          <div class="row row--between">
            <h2 class="section-title">固定储蓄计划</h2>
            <button type="button" class="btn btn--soft btn--sm" :disabled="!activeGoals.length" @click="openCreatePlan">
              新增计划
            </button>
          </div>

          <ul v-if="savingsStore.plans.length" class="list">
            <li v-for="plan in savingsStore.plans" :key="plan.id">
              <div class="plan-row" :class="{ 'is-disabled': !plan.enabled }">
                <button type="button" class="list-item" @click="openEditPlan(plan)">
                  <CategoryIcon icon="calendar" :color="goalColor(plan.goalId)" :size="34" :bare="false" />
                  <div class="list-item__main">
                    <span class="list-item__title">{{ goalName(plan.goalId) }}</span>
                    <span class="list-item__meta">
                      每月 {{ plan.dayOfMonth }} 日 · 下次 {{ plan.nextDate }}
                      <template v-if="plan.endDate"> · 至 {{ plan.endDate }}</template>
                    </span>
                  </div>
                  <span class="list-item__amount money">{{ fmt(plan.monthlyAmountCents) }}</span>
                </button>
                <div class="plan-actions">
                  <button type="button" class="btn btn--ghost btn--sm" @click="savingsStore.togglePlan(plan.id, !plan.enabled)">
                    {{ plan.enabled ? '暂停' : '启用' }}
                  </button>
                  <button type="button" class="btn btn--ghost btn--sm btn--danger-text" @click="askDeletePlan(plan)">删除</button>
                </div>
              </div>
            </li>
          </ul>
          <p v-else class="muted text-small">
            暂无固定存钱计划
          </p>
        </div>

        <!-- 月底结余 -->
        <div class="card">
          <div class="row row--between">
            <h2 class="section-title">月底结余转存</h2>
            <button type="button" class="btn btn--soft btn--sm" @click="openClosing(closingMonth)">查看报告</button>
          </div>
          <p class="muted text-small">
            {{ formatMonthLabel(closingMonth) }}结余
            <strong :class="{ 'text-danger': (lastMonthDraft?.surplusCents ?? 0) < 0 }">
              {{ fmt(lastMonthDraft?.surplusCents ?? 0) }}
            </strong>
            <template v-if="lastMonthDraft?.existing?.status === 'confirmed'"> · 已转存</template>
          </p>

          <ul v-if="savingsStore.closings.length" class="closing-list">
            <li v-for="closing in savingsStore.closings" :key="closing.id">
              <button type="button" class="closing-row" @click="openClosing(closing.month)">
                <span>{{ formatMonthLabel(closing.month) }}</span>
                <span class="muted text-small">
                  转存 {{ fmt(closing.allocations.reduce((s, a) => s + a.amountCents, 0)) }}
                  · 保留 {{ fmt(closing.retainedCents) }}
                </span>
                <span class="chip">已确认</span>
              </button>
            </li>
          </ul>
        </div>

        <!-- 最近储蓄记录（有记录时才展示） -->
        <div v-if="savingsStore.records.length" class="card">
          <h2 class="section-title">最近储蓄记录</h2>
          <ul class="record-list">
            <li v-for="record in savingsStore.records" :key="record.id">
              <div class="list-item__main">
                <span class="list-item__title">{{ goalName(record.goalId) }}</span>
                <span class="list-item__meta">
                  {{ record.date }} · {{ record.type === 'deposit' ? '存入' : '取出' }}
                  <template v-if="record.note"> · {{ record.note }}</template>
                </span>
              </div>
              <span class="list-item__amount" :class="record.type === 'deposit' ? 'amount-income' : 'amount-expense'">
                {{ record.type === 'deposit' ? '+' : '-' }}{{ fmt(record.amountCents, false) }}
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <SavingsGoalSheet
      :open="goalSheetOpen"
      :goal="editingGoal"
      @close="goalSheetOpen = false"
      @saved="savingsStore.reload()"
    />
    <SavingsMovementSheet
      :open="movementOpen"
      :goal="movementGoal"
      :mode="movementMode"
      @close="movementOpen = false"
      @saved="savingsStore.reload()"
    />
    <SavingsPlanSheet
      :open="planSheetOpen"
      :plan="editingPlan"
      :goals="activeGoals"
      @close="planSheetOpen = false"
      @saved="savingsStore.reload()"
    />
    <MonthClosingSheet
      :open="closingOpen"
      :month="closingMonth"
      @close="closingOpen = false"
      @confirmed="onClosingConfirmed"
    />

    <ConfirmDialog
      :open="deletePlanOpen"
      title="删除这条储蓄计划？"
      message="已生成的待确认存入会保留（解除关联），之后不再自动生成。"
      confirm-text="删除"
      danger
      @cancel="deletePlanOpen = false"
      @confirm="doDeletePlan"
    />
  </section>
</template>

<style scoped>
.page-header {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-1) 0 var(--space-3);
  padding-right: 88px;
}

@media (min-width: 960px) {
  .page-header {
    padding-right: 0;
  }
}

.flash-flash,
.flash-error {
  font-size: var(--font-sm);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-3);
}

.flash-flash {
  color: var(--color-primary);
  background: var(--color-primary-wash);
}

.flash-error {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
}

.overview-card {
  display: grid;
  gap: 16px;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px 12px;
  margin: 0;
  padding-top: 14px;
  border-top: 1px solid var(--color-hairline);
}

@media (min-width: 480px) {
  .overview-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}

.overview-grid dt {
  font-size: 11px;
  color: var(--color-text-muted);
}

.overview-grid dd {
  margin: 2px 0 0;
  font-size: var(--font-sm);
  font-weight: 600;
}

.pending-list {
  margin-top: var(--space-2);
}

.plan-row {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: 1fr;
}

.pending-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: var(--space-2);
  align-items: center;
}

.pending-actions {
  grid-column: 2 / -1;
  justify-content: flex-end;
}

.pending-actions,
.plan-actions,
.goal-actions {
  display: flex;
  gap: var(--space-2);
}

.goal-list {
  display: grid;
  gap: var(--space-4);
  margin-top: var(--space-2);
}

.goal-item {
  display: grid;
  gap: var(--space-2);
}

.goal-item__title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-sm);
  font-weight: 600;
}

.chip--achieved {
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
}

.goal-footer {
  align-items: flex-end;
  flex-wrap: wrap;
}

.goal-meta {
  display: grid;
  gap: 2px;
}

.pace-hint {
  font-size: var(--font-xs);
  color: var(--color-primary);
  font-weight: 500;
}

.plan-row.is-disabled {
  opacity: 0.6;
}

.plan-actions {
  justify-content: flex-end;
}

.closing-list {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

.closing-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  font-size: var(--font-sm);
  text-align: left;
}

.closing-row:hover {
  background: var(--color-primary-wash);
}

.record-list {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.record-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.btn--danger-text {
  color: var(--color-danger);
}
</style>
