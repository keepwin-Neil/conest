<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    disabled?: boolean;
    label?: string;
    description?: string;
  }>(),
  {
    disabled: false,
    label: '',
    description: '',
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

function toggle() {
  if (props.disabled) return;
  emit('update:modelValue', !props.modelValue);
}
</script>

<template>
  <label class="switch-row" :class="{disabled}">
    <button
      type="button"
      role="switch"
      class="switch-track"
      :class="{checked: modelValue}"
      :aria-checked="modelValue"
      :disabled="disabled"
      @click="toggle"
    >
      <span class="switch-thumb" />
    </button>
    <span v-if="label || description" class="switch-copy">
      <span v-if="label" class="switch-label">{{ label }}</span>
      <small v-if="description" class="faint">{{ description }}</small>
    </span>
  </label>
</template>

<style scoped>
.switch-row {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  user-select: none;
}

.switch-row.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.switch-track {
  position: relative;
  width: 38px;
  height: 22px;
  min-height: 22px;
  padding: 2px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-default);
  background: var(--bg-muted);
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.08);
  transition: background-color 0.2s var(--ease-smooth), border-color 0.2s var(--ease-smooth);
  flex: none;
}

.switch-track:hover:not(:disabled) {
  background: var(--bg-muted);
  border-color: var(--border-strong);
}

.switch-track.checked {
  background: var(--accent-primary);
  border-color: var(--accent-primary);
}

.switch-track.checked:hover:not(:disabled) {
  background: var(--accent-primary-hover);
  border-color: var(--accent-primary-hover);
}

.switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.28);
  transform: translateX(0);
  transition: transform 0.2s var(--ease-spring);
}

.switch-track.checked .switch-thumb {
  transform: translateX(16px);
}

.switch-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.switch-label {
  font-size: 13.5px;
  font-weight: 520;
  color: var(--ink-primary);
}
</style>
