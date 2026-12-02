<script setup lang="ts" generic="T extends string">
export interface SegmentOption<V extends string = string> {
  value: V;
  label: string;
  count?: number;
}

defineProps<{
  modelValue: T;
  options: SegmentOption<T>[];
  disabled?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: T): void;
}>();
</script>

<template>
  <div class="segmented" role="tablist">
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      role="tab"
      class="seg-btn"
      :class="{active: opt.value === modelValue}"
      :aria-selected="opt.value === modelValue"
      :disabled="disabled"
      @click="emit('update:modelValue', opt.value)"
    >
      <span>{{ opt.label }}</span>
      <span v-if="opt.count !== undefined" class="seg-count">{{ opt.count }}</span>
    </button>
  </div>
</template>

<style scoped>
.segmented {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}

.seg-btn {
  min-height: 28px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12.5px;
  font-weight: 520;
  box-shadow: none;
}

.seg-btn:hover:not(:disabled) {
  background: transparent;
  border-color: transparent;
  color: var(--ink-primary);
}

.seg-btn.active {
  background: var(--bg-surface);
  border-color: var(--border-subtle);
  color: var(--ink-primary);
  font-weight: 580;
  box-shadow: var(--shadow-xs);
}

.seg-count {
  font-size: 11px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--bg-subtle);
  color: var(--ink-muted);
}

.seg-btn.active .seg-count {
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}
</style>
