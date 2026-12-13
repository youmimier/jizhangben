<script setup lang="ts">
/**
 * 框架阶段占位组件：明确告诉用户「这一页要做什么、什么时候做完」，
 * 而不是放一个看起来能点但实际不存数据的假界面。
 */
interface Props {
  title: string
  subtitle: string
  phase: string
  items: string[]
}

defineProps<Props>()
</script>

<template>
  <section class="page">
    <header class="page-header">
      <h1 class="page-title">{{ title }}</h1>
      <p class="muted text-small">{{ subtitle }}</p>
    </header>

    <div class="card placeholder-card">
      <span class="chip">{{ phase }}</span>
      <p class="placeholder-lead">本页框架与数据表已就位，交互功能将在后续阶段按顺序实现：</p>
      <ul class="placeholder-list">
        <li v-for="item in items" :key="item">{{ item }}</li>
      </ul>
    </div>

    <slot />
  </section>
</template>

<style scoped>
.page-header {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-2) 0 var(--space-4);
}

.placeholder-card {
  display: grid;
  gap: var(--space-2);
}

.chip {
  justify-self: start;
  font-size: var(--font-xs);
  color: var(--color-primary);
  background: var(--color-primary-wash);
  border-radius: var(--radius-pill);
  padding: 2px 10px;
}

.placeholder-lead {
  font-size: var(--font-sm);
  color: var(--color-text-muted);
}
</style>
