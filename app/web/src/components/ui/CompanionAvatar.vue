<script setup lang="ts">
import {computed} from 'vue';

const props = withDefaults(
  defineProps<{
    name: string;
    seed?: string;
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    status?: 'none' | 'ready' | 'busy' | 'warn';
  }>(),
  {
    seed: '',
    size: 'md',
    status: 'none',
  }
);

const GRADIENTS = [
  'linear-gradient(135deg, #5b5bd6 0%, #8b5cf6 100%)',
  'linear-gradient(135deg, #0ea5e9 0%, #5b5bd6 100%)',
  'linear-gradient(135deg, #d97757 0%, #f59e0b 100%)',
  'linear-gradient(135deg, #10b981 0%, #0d9488 100%)',
  'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)',
  'linear-gradient(135deg, #6366f1 0%, #06b6d4 100%)',
];

const background = computed(() => {
  const key = props.seed || props.name || 'conest';
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return GRADIENTS[hash % GRADIENTS.length];
});

const glyph = computed(() => {
  const trimmed = (props.name || '?').trim();
  return [...trimmed][0] ?? '?';
});
</script>

<template>
  <span class="avatar-wrap" :class="[`sz-${size}`]" :title="name">
    <span class="avatar-disc" :style="{background}" aria-hidden="true">{{ glyph }}</span>
    <span v-if="status !== 'none'" class="avatar-dot" :class="`dot-${status}`" aria-hidden="true" />
  </span>
</template>

<style scoped>
.avatar-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.avatar-disc {
  width: 100%;
  height: 100%;
  border-radius: 30%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-weight: 650;
  letter-spacing: 0.02em;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.3), 0 2px 8px rgba(15, 23, 42, 0.14);
}

.sz-xs {
  width: 24px;
  height: 24px;
  font-size: 11px;
}

.sz-sm {
  width: 32px;
  height: 32px;
  font-size: 13px;
}

.sz-md {
  width: 40px;
  height: 40px;
  font-size: 16px;
}

.sz-lg {
  width: 48px;
  height: 48px;
  font-size: 19px;
}

.sz-xl {
  width: 58px;
  height: 58px;
  font-size: 23px;
}

.avatar-dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--bg-surface);
}

.dot-ready {
  background: var(--status-ok);
}

.dot-warn {
  background: var(--status-warn);
}

.dot-busy {
  background: var(--accent-primary);
  animation: pulse-ring 1.6s ease-out infinite;
}
</style>
