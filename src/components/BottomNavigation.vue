<script setup lang="ts">
import { RouterLink, useRoute } from 'vue-router'
import { computed } from 'vue'
import { useUiStore } from '@/stores/uiStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { hapticTap } from '@/utils/haptic'

interface NavItem {
  name: string
  label: string
  to: string
  paths: string[]
  circles?: Array<{ cx: number; cy: number; r: number }>
}

const items: NavItem[] = [
  {
    name: 'dashboard',
    label: '首页',
    to: '/',
    paths: ['M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z'],
  },
  {
    name: 'budget',
    label: '预算',
    to: '/budget',
    paths: ['M12 3a9 9 0 1 0 9 9h-9z', 'M14.5 3.4A9 9 0 0 1 20.6 9.5h-6.1z'],
  },
  {
    name: 'transactions',
    label: '记账',
    to: '/transactions',
    paths: ['M12 8v8', 'M8 12h8'],
    circles: [{ cx: 12, cy: 12, r: 9 }],
  },
  {
    name: 'statistics',
    label: '统计',
    to: '/statistics',
    paths: ['M5 20v-8', 'M12 20V5', 'M19 20v-5'],
  },
  {
    name: 'savings',
    label: '存钱',
    to: '/savings',
    paths: ['M4 11h16v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M7 11V8.5a5 5 0 0 1 10 0V11', 'M9 15.5h.01'],
  },
]

const route = useRoute()
const uiStore = useUiStore()
const settingsStore = useSettingsStore()

const activeName = computed(() => (route.meta.nav as string | undefined) ?? (route.name === 'settings' ? 'settings' : ''))

function onMobileTabClick(item: NavItem, event: MouseEvent): void {
  if (activeName.value !== item.name) {
    hapticTap(8)
    return
  }
  // 再次轻点当前页签：首页回顶、记账页秒开记一笔
  if (item.name === 'transactions') {
    event.preventDefault()
    hapticTap(10)
    uiStore.openQuickRecord({ type: 'expense' })
  } else if (item.name === 'dashboard') {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

async function cycleTheme(): Promise<void> {
  const next = settingsStore.settings.theme === 'dark' ? 'light' : 'dark'
  await settingsStore.updateSettings({ theme: next })
}
</script>

<template>
  <!-- 桌面端：极轻盈左侧导航 -->
  <aside class="desktop-sidebar" aria-label="侧边主导航">
    <p class="brand-name">Money Flow</p>

    <button type="button" class="sidebar__cta" @click="uiStore.openQuickRecord({ type: 'expense' })">
      + 记一笔
    </button>

    <ul class="sidebar__nav">
      <li v-for="item in items" :key="item.name">
        <RouterLink
          :to="item.to"
          class="sidebar__link"
          :class="{ 'is-active': activeName === item.name }"
          :aria-current="activeName === item.name ? 'page' : undefined"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-for="(d, i) in item.paths" :key="i" :d="d" />
            <circle v-for="(c, i) in item.circles ?? []" :key="`c${i}`" :cx="c.cx" :cy="c.cy" :r="c.r" />
          </svg>
          <span>{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>

    <div class="sidebar__footer">
      <RouterLink to="/settings" class="sidebar__link" :class="{ 'is-active': activeName === 'settings' }">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6">
          <circle cx="12" cy="12" r="3.2" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09A1.7 1.7 0 0 0 21 10.09H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03z" />
        </svg>
        <span>设置</span>
      </RouterLink>

      <div class="sidebar__tools">
        <button type="button" class="tool-link" @click="uiStore.togglePrivacy()">
          {{ uiStore.privacyHidden ? '显示金额' : '隐藏金额' }}
        </button>
        <button type="button" class="tool-link" @click="cycleTheme">
          {{ settingsStore.settings.theme === 'dark' ? '浅色' : '深色' }}
        </button>
      </div>
    </div>
  </aside>

  <!-- 移动端：极薄半透明底栏 -->
  <nav class="bottom-nav" aria-label="主导航">
    <ul>
      <li v-for="item in items" :key="item.name">
        <RouterLink
          :to="item.to"
          class="nav-item"
          :class="{ 'is-active': activeName === item.name }"
          :aria-current="activeName === item.name ? 'page' : undefined"
          @click="onMobileTabClick(item, $event)"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-for="(d, i) in item.paths" :key="i" :d="d" />
            <circle v-for="(c, i) in item.circles ?? []" :key="`c${i}`" :cx="c.cx" :cy="c.cy" :r="c.r" />
          </svg>
          <span>{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.desktop-sidebar {
  display: none;
}

.bottom-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  background: color-mix(in srgb, var(--color-card) 78%, transparent);
  -webkit-backdrop-filter: saturate(180%) blur(24px);
  backdrop-filter: saturate(180%) blur(24px);
  border-top: 0.5px solid var(--color-hairline);
  padding-bottom: var(--safe-bottom);
}

.bottom-nav ul {
  max-width: 520px;
  margin: 0 auto;
  height: var(--nav-height);
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  align-items: center;
}

.nav-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 100%;
  font-size: 10px;
  font-weight: 500;
  color: var(--color-text-muted);
  transition: color var(--transition-fast), transform var(--transition-fast);
}

.nav-item:active {
  transform: scale(0.92);
}

.nav-item.is-active {
  color: var(--color-transfer);
  font-weight: 600;
}

@media (min-width: 960px) {
  .bottom-nav {
    display: none;
  }

  .desktop-sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: var(--sidebar-width);
    z-index: 35;
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px 16px;
    border-right: 1px solid var(--color-hairline);
    background: var(--color-bg);
  }

  .brand-name {
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.02em;
    padding: 0 8px;
  }

  .sidebar__cta {
    min-height: 40px;
    border-radius: var(--radius-pill);
    background: var(--color-ink-cta);
    color: var(--color-ink-cta-text);
    font-size: var(--font-sm);
    font-weight: 600;
    transition: opacity var(--transition-fast), transform var(--transition-fast);
  }

  .sidebar__cta:active {
    transform: scale(0.97);
  }

  .sidebar__cta:hover {
    opacity: 0.88;
  }

  .sidebar__nav {
    display: grid;
    gap: 3px;
  }

  .sidebar__link {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    font-size: var(--font-sm);
    font-weight: 500;
    color: var(--color-text-muted);
    transition: background var(--transition-fast), color var(--transition-fast);
  }

  .sidebar__link:hover {
    color: var(--color-text);
    background: var(--color-fill);
  }

  .sidebar__link.is-active {
    color: var(--color-transfer);
    background: var(--color-transfer-wash);
    font-weight: 600;
  }

  .sidebar__footer {
    margin-top: auto;
    display: grid;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--color-hairline);
  }

  .sidebar__tools {
    display: flex;
    justify-content: space-between;
    padding: 0 10px;
  }

  .tool-link {
    font-size: var(--font-xs);
    color: var(--color-text-muted);
  }

  .tool-link:hover {
    color: var(--color-primary);
  }
}
</style>
