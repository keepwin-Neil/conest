<script setup lang="ts">
import {computed} from 'vue';
import {FlaskConical, Lock, TriangleAlert} from 'lucide-vue-next';
import type {LifeAvailability} from '@/types/life';
import {useStudioStore} from '@/stores/studio';

const props = defineProps<{status: LifeAvailability; reason?: string; what: string}>();
const emit = defineEmits<{(e: 'retry'): void}>();
const studio = useStudioStore();

const copy = computed(() => {
  if (props.status === 'locked')
    return {
      title: `当前档位还没有开放${props.what}`,
      detail: '核心的「一生」能力目前只在日常档位开放。其余页面照常可用。',
    };
  if (props.status === 'error') return {title: `${props.what}没能读出来`, detail: props.reason || '请稍后再试。'};
  return {
    title: `${props.what}需要在共栖桌面窗口里查看`,
    detail: '浏览器预览不读取本机资料库。可以先开启示例看看效果，示例只在内存里，不写任何数据。',
  };
});
</script>

<template>
  <div class="life-notice card" :class="`is-${status}`" role="status">
    <Lock v-if="status === 'locked'" :size="18" />
    <TriangleAlert v-else-if="status === 'error'" :size="18" />
    <FlaskConical v-else :size="18" />
    <div class="copy">
      <strong>{{ copy.title }}</strong>
      <p>{{ copy.detail }}</p>
      <small v-if="status === 'locked' && reason" class="faint mono">{{ reason }}</small>
    </div>
    <button v-if="status === 'error'" type="button" class="btn-soft btn-sm" @click="emit('retry')">重试</button>
    <button
      v-else-if="status === 'offline' && !studio.hostConnected && !studio.previewDemo"
      type="button"
      class="btn-primary btn-sm"
      @click="studio.togglePreviewDemo()"
    >
      开启示例
    </button>
  </div>
</template>

<style scoped>
.life-notice {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  color: var(--ink-secondary);
}

.life-notice.is-error {
  color: var(--status-danger);
}

.copy {
  flex: 1;
  min-width: 0;
}

.copy strong {
  color: var(--ink-primary);
  font-size: 14px;
}

.copy p {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.6;
}
</style>
