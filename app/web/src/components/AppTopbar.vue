<script setup lang="ts">
import {computed} from 'vue';
import {useRoute} from 'vue-router';
import {useStudioStore} from '@/stores/studio';

defineEmits<{
  (e: 'create-role'): void;
}>();

const route = useRoute();
const studio = useStudioStore();

const pageTitle = computed(() => String(route.meta.title ?? '共栖工作台'));
const pageEyebrow = computed(() => String(route.meta.eyebrow ?? 'COHABIT STUDIO'));

const statusBadge = computed(() => {
  if (!studio.hostConnected) return {tone: 'pill-warn', text: '浏览器预览（未连宿主）'};
  if (studio.safeModeActive) return {tone: 'pill-danger', text: '安全模式（只读保护）'};
  if (studio.isIsolated) return {tone: 'pill-warn', text: '隔离恢复副本'};
  if (studio.isPaused) return {tone: 'pill-warn', text: '全局已暂停'};
  if (studio.snapshot.busy.length > 0) return {tone: 'pill-ok', text: `处理中（${studio.snapshot.busy.length}）`};
  const readyCount = studio.roles.filter(r => r.modelConfig?.status === 'configured').length;
  if (!studio.roles.length) return {tone: 'pill', text: '尚未创建伙伴'};
  return readyCount > 0
    ? {tone: 'pill-ok', text: `${readyCount}/${studio.roles.length} 位伙伴模型就绪`}
    : {tone: 'pill-warn', text: '等待配置模型'};
});
</script>

<template>
  <header class="topbar">
    <div>
      <span class="eyebrow">{{ pageEyebrow }}</span>
      <h1 class="page-title">{{ pageTitle }}</h1>
    </div>

    <div class="row">
      <span class="pill" :class="statusBadge.tone">{{ statusBadge.text }}</span>

      <button
        v-if="studio.hostConnected && !studio.isArchive"
        type="button"
        :class="studio.isPaused ? 'btn-primary' : 'btn-danger'"
        @click="studio.toggleGlobalPause()"
      >
        {{ studio.isPaused ? '恢复运行' : '暂停全部' }}
      </button>

      <button
        v-if="studio.hostConnected"
        type="button"
        title="打开轻量 Vue 透明桌面伙伴窗口"
        @click="studio.openDesktopPets()"
      >
        桌面伙伴
      </button>

      <button
        v-if="studio.hostConnected && !studio.safeModeActive && !studio.isArchive"
        type="button"
        class="btn-primary"
        @click="$emit('create-role')"
      >
        ＋ 新建伙伴
      </button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 20px;
}

.eyebrow {
  display: block;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--ink-muted);
}

.page-title {
  margin-top: 3px;
  font-size: 24px;
  font-weight: 680;
  letter-spacing: 0.02em;
  color: var(--ink-primary);
}
</style>
