<script setup lang="ts">
import type {Component} from 'vue';

defineProps<{
  icon?: Component;
  title: string;
  description?: string;
  compact?: boolean;
}>();
</script>

<template>
  <div class="empty-card" :class="{compact}">
    <div v-if="icon" class="empty-medallion" aria-hidden="true">
      <component :is="icon" :size="compact ? 18 : 22" :stroke-width="1.75" />
    </div>
    <h4 class="empty-title">{{ title }}</h4>
    <p v-if="description" class="empty-desc">{{ description }}</p>
    <div v-if="$slots.default" class="empty-actions">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  padding: 40px 24px;
  border-radius: var(--radius-lg);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}

.empty-card.compact {
  padding: 24px 18px;
  background: var(--bg-canvas);
}

.empty-medallion {
  width: 48px;
  height: 48px;
  border-radius: 15px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
  margin-bottom: 4px;
}

.compact .empty-medallion {
  width: 38px;
  height: 38px;
  border-radius: 12px;
}

.empty-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-primary);
}

.empty-desc {
  max-width: 420px;
  font-size: 13px;
  color: var(--ink-secondary);
}

.empty-actions {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  justify-content: center;
}
</style>
