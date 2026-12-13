import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  createAccount,
  listAccountsWithBalances,
  removeOrArchiveAccount,
  updateAccount,
  type AccountWithBalance,
  type CreateAccountInput,
} from '@/services/accountService'
import { sumCents } from '@/utils/money'
import type { Account } from '@/types/models'

/**
 * Wallet 风格多账户状态（含每个账户实时余额、当前筛选账户 id）
 */
export const useAccountStore = defineStore('accounts', () => {
  const items = ref<AccountWithBalance[]>([])
  /** null 表示查看全部账户合计 */
  const selectedAccountId = ref<string | null>(null)
  const loading = ref(false)

  const totalBalanceCents = computed(() => sumCents(items.value.map((a) => a.balanceCents)))
  const defaultAccount = computed(() => items.value.find((a) => a.isDefault) ?? items.value[0] ?? null)
  const selectedAccount = computed(
    () => items.value.find((a) => a.id === selectedAccountId.value) ?? null,
  )

  const accountMap = computed<Record<string, AccountWithBalance>>(() => {
    const map: Record<string, AccountWithBalance> = {}
    for (const acc of items.value) map[acc.id] = acc
    return map
  })

  async function load(): Promise<void> {
    loading.value = true
    try {
      items.value = await listAccountsWithBalances()
      if (selectedAccountId.value && !items.value.some((a) => a.id === selectedAccountId.value)) {
        selectedAccountId.value = null
      }
    } finally {
      loading.value = false
    }
  }

  function selectAccount(id: string | null): void {
    selectedAccountId.value = selectedAccountId.value === id ? null : id
  }

  async function create(input: CreateAccountInput): Promise<Account> {
    const record = await createAccount(input)
    await load()
    return record
  }

  async function update(
    id: string,
    patch: Partial<Pick<Account, 'name' | 'type' | 'color' | 'initialBalanceCents'>>,
  ): Promise<Account> {
    const record = await updateAccount(id, patch)
    await load()
    return record
  }

  async function remove(id: string): Promise<{ archived: boolean }> {
    const res = await removeOrArchiveAccount(id)
    if (selectedAccountId.value === id) selectedAccountId.value = null
    await load()
    return res
  }

  return {
    items,
    selectedAccountId,
    selectedAccount,
    defaultAccount,
    accountMap,
    totalBalanceCents,
    loading,
    load,
    selectAccount,
    create,
    update,
    remove,
  }
})
