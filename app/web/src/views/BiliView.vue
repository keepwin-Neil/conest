<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

interface FeedbackItem {
  taskId?: string;
  id?: string;
  title?: string;
  state?: string;
  answer?: string;
  created?: number;
}

const studio = useStudioStore();
const biliStatus = ref<Record<string, unknown> | null>(null);
const statusError = ref('');
const feedbacks = ref<FeedbackItem[]>([]);
const busy = ref('');

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function load() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) {
    biliStatus.value = null;
    feedbacks.value = [];
    return;
  }
  statusError.value = '';
  try {
    biliStatus.value = await invokeStudio('bili.status', {roleId: role.id});
  } catch (error) {
    biliStatus.value = null;
    statusError.value = errorMessage(error, '当前入口未挂载 B 站可视化窗口');
  }
  try {
    const res = (await invokeStudio('bili.feedback.list', {roleId: role.id})) as {items?: FeedbackItem[]};
    feedbacks.value = Array.isArray(res?.items) ? res.items : [];
  } catch {
    feedbacks.value = [];
  }
}

watch(() => studio.selectedRole?.id, () => void load(), {immediate: true});

async function runBili(action: 'bili.open' | 'bili.close') {
  const role = studio.selectedRole;
  if (!role) return;
  busy.value = action;
  try {
    await invokeStudio(action, {roleId: role.id});
    studio.pushToast(action === 'bili.open' ? '已打开受控 B 站可视化窗口' : '已关闭 B 站窗口', 'success');
    await load();
  } catch (error) {
    studio.pushToast(errorMessage(error), 'error');
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <div v-if="!studio.selectedRole" class="empty-state">请先选择伙伴。</div>

  <div v-else class="stack-lg">
    <section class="card stack-md">
      <div class="row-between">
        <div>
          <h3>B 站受控可视化窗口</h3>
          <small class="muted">每个角色隔离独立会话分区，只允许精确 HTTPS B 站域，分镜截帧内置 sharp 支持。</small>
        </div>
        <select
          class="sel"
          :value="studio.selectedRole.id"
          aria-label="选择伙伴"
          @change="studio.selectRole(($event.target as HTMLSelectElement).value, studio.selectedRoom)"
        >
          <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </div>

      <p v-if="statusError" class="muted">{{ statusError }}</p>
      <div v-else-if="biliStatus" class="row">
        <span class="pill" :class="biliStatus.open ? 'pill-ok' : 'pill'">
          {{ biliStatus.open ? '窗口已打开' : '窗口未打开' }}
        </span>
        <span v-if="biliStatus.mode" class="pill">模式：{{ biliStatus.mode }}</span>
      </div>

      <div v-if="canWrite" class="row">
        <button type="button" class="btn-primary" :disabled="!!busy" @click="runBili('bili.open')">打开 B 站窗口</button>
        <button type="button" :disabled="!!busy" @click="runBili('bili.close')">关闭窗口</button>
      </div>
    </section>

    <section class="card stack-sm">
      <h3>视觉观影反馈记录（{{ feedbacks.length }}）</h3>
      <div v-if="!feedbacks.length" class="muted">暂无 B 站观影反馈记录。</div>
      <div v-else class="stack-sm">
        <article v-for="(item, idx) in feedbacks.slice(0, 12)" :key="item.taskId || item.id || idx" class="fb-row stack-sm">
          <div class="row-between">
            <strong>{{ item.title || item.taskId || '观影反馈' }}</strong>
            <small class="muted">{{ formatDateTime(item.created) }}</small>
          </div>
          <p v-if="item.answer" class="fb-text">{{ item.answer }}</p>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.sel {
  width: auto;
  min-width: 150px;
}

.fb-row {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.fb-text {
  white-space: pre-wrap;
  font-size: 13px;
  color: var(--ink-secondary);
}
</style>
