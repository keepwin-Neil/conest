<script setup lang="ts" generic="T extends string">
import {useId} from 'vue';
import {LayoutGroup, motion} from 'motion-v';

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

const pillId = `seg-${useId()}`;
</script>

<template>
  <LayoutGroup :id="pillId">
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
        <motion.span
          v-if="opt.value === modelValue"
          :layout-id="pillId"
          class="seg-indicator"
          :transition="{type: 'spring', stiffness: 500, damping: 35, mass: 0.85}"
          aria-hidden="true"
        />
        <span class="seg-label">{{ opt.label }}</span>
        <span v-if="opt.count !== undefined" class="seg-count">{{ opt.count }}</span>
      </button>
    </div>
  </LayoutGroup>
</template>

<style scoped>
.segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  box-shadow: inset 0 1px 2px rgba(26, 25, 23, 0.04);
}

.seg-btn {
  position: relative;
  min-height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: 6px;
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
  color: var(--ink-primary);
  font-weight: 580;
}

.seg-indicator {
  position: absolute;
  inset: 0;
  border-radius: 6px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-xs);
  z-index: 0;
}

.seg-label,
.seg-count {
  position: relative;
  z-index: 1;
}

.seg-count {
  font-size: 11px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--bg-subtle);
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.seg-btn.active .seg-count {
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}
</style>
