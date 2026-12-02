<script setup lang="ts">
import {AlertCircle, CheckCircle2, Info, X} from 'lucide-vue-next';
import {useStudioStore} from '@/stores/studio';

const studio = useStudioStore();
</script>

<template>
  <TransitionGroup name="toast-slide" tag="div" class="toast-stack" aria-live="polite">
    <div
      v-for="toast in studio.toasts"
      :key="toast.id"
      class="toast-card"
      :class="`tone-${toast.tone}`"
      role="status"
      @click="studio.dismissToast(toast.id)"
    >
      <CheckCircle2 v-if="toast.tone === 'success'" :size="16" class="toast-icon" />
      <AlertCircle v-else-if="toast.tone === 'error'" :size="16" class="toast-icon" />
      <Info v-else :size="16" class="toast-icon" />
      <span class="toast-text">{{ toast.message }}</span>
      <X :size="14" class="toast-close" aria-hidden="true" />
    </div>
  </TransitionGroup>
</template>

<style scoped>
.toast-stack {
  position: fixed;
  right: 22px;
  bottom: 22px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  z-index: 120;
  max-width: 380px;
}

.toast-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  color: var(--ink-primary);
  box-shadow: var(--shadow-lg);
  font-size: 13px;
  line-height: 1.45;
  cursor: pointer;
}

.toast-icon {
  flex: none;
}

.tone-success {
  border-color: var(--status-ok-border);
}

.tone-success .toast-icon {
  color: var(--status-ok);
}

.tone-error {
  border-color: var(--status-danger-border);
}

.tone-error .toast-icon {
  color: var(--status-danger);
}

.tone-info .toast-icon {
  color: var(--accent-primary);
}

.toast-text {
  flex: 1;
}

.toast-close {
  color: var(--ink-muted);
  flex: none;
}

.toast-slide-enter-active,
.toast-slide-leave-active {
  transition: opacity 0.2s var(--ease-smooth), transform 0.24s var(--ease-spring);
}

.toast-slide-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.96);
}

.toast-slide-leave-to {
  opacity: 0;
  transform: translateX(16px);
}
</style>
