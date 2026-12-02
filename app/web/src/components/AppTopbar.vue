<script setup lang="ts">
import {computed} from 'vue';
import {useRoute} from 'vue-router';
import {FlaskConical, Pause, Play, Plus, Sparkles} from 'lucide-vue-next';
import {useStudioStore} from '@/stores/studio';

defineEmits<{
  (e: 'create-role'): void;
}>();

const route = useRoute();
const studio = useStudioStore();

const pageTitle = computed(() => String(route.meta.title ?? '共栖工作台'));
const pageEyebrow = computed(() => String(route.meta.eyebrow ?? 'CONEST'));

const statusBadge = computed(() => {
  if (!studio.hostConnected) {
    return studio.previewDemo
      ? {tone: 'pill-accent', text: '互动示例沙箱', pulse: false}
      : {tone: 'pill-warn', text: '浏览器预览态', pulse: false};
  }
  if (studio.safeModeActive) return {tone: 'pill-danger', text: '安全模式（只读保护）', pulse: false};
  if (studio.isIsolated) return {tone: 'pill-warn', text: '隔离恢复副本', pulse: false};
  if (studio.isPaused) return {tone: 'pill-warn', text: '全局已暂停', pulse: false};
  if (studio.snapshot.busy.length > 0) {
    return {tone: 'pill-accent', text: `对话处理中 · ${studio.snapshot.busy.length}`, pulse: true};
  }
  const readyCount = studio.roles.filter(r => r.modelConfig?.status === 'configured').length;
  if (!studio.roles.length) return {tone: 'pill', text: '尚未创建伙伴', pulse: false};
  return readyCount > 0
    ? {tone: 'pill-ok', text: `${readyCount}/${studio.roles.length} 位伙伴就绪`, pulse: false}
    : {tone: 'pill-warn', text: '待配置模型', pulse: false};
});
</script>

<template>
  <header class="topbar">
    <div class="topbar-left">
      <div class="title-group">
        <h1 class="page-title display-serif">{{ pageTitle }}</h1>
        <span class="page-eyebrow mono">{{ pageEyebrow }}</span>
      </div>
    </div>

    <div class="topbar-right">
      <span class="pill" :class="statusBadge.tone">
        <span class="status-dot" :class="{pulse: statusBadge.pulse}" />
        {{ statusBadge.text }}
      </span>

      <button
        v-if="!studio.hostConnected"
        type="button"
        class="btn-sm"
        :class="studio.previewDemo ? '' : 'btn-primary'"
        @click="studio.togglePreviewDemo()"
      >
        <FlaskConical :size="14" />
        {{ studio.previewDemo ? '退出示例' : '开启互动示例' }}
      </button>

      <button
        v-if="studio.hostConnected && !studio.isArchive"
        type="button"
        class="btn-sm"
        :class="studio.isPaused ? 'btn-primary' : 'btn-danger'"
        @click="studio.toggleGlobalPause()"
      >
        <Play v-if="studio.isPaused" :size="14" />
        <Pause v-else :size="14" />
        {{ studio.isPaused ? '恢复运行' : '暂停全部' }}
      </button>

      <button
        v-if="studio.hostConnected"
        type="button"
        class="btn-sm"
        title="唤起轻量 Vue 透明桌面伙伴"
        @click="studio.openDesktopPets()"
      >
        <Sparkles :size="14" />
        桌面伙伴
      </button>

      <button
        v-if="studio.hostConnected && !studio.safeModeActive && !studio.isArchive"
        type="button"
        class="btn-primary btn-sm"
        @click="$emit('create-role')"
      >
        <Plus :size="15" />
        新建伙伴
      </button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  min-height: var(--topbar-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 28px;
  background: var(--bg-topbar);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--border-subtle);
}

.topbar-left,
.topbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.title-group {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.page-title {
  font-size: 19px;
  font-weight: 700;
}

.page-eyebrow {
  font-size: 10.5px;
  font-weight: 500;
  letter-spacing: 0.1em;
  color: var(--ink-muted);
}

@media (max-width: 720px) {
  .topbar {
    padding: 10px 16px;
  }
  .page-eyebrow {
    display: none;
  }
}
</style>
