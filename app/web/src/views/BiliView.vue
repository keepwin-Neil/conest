<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {ExternalLink, Tv, XCircle} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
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
  <div class="bili-page stack-lg">
    <EmptyState
      v-if="!studio.selectedRole"
      :icon="Tv"
      title="请先选择一位观影伙伴"
      description="每位伙伴隔离独立 B 站浏览分区，仅放行精确 HTTPS 域并由内置 sharp 支持分镜截帧。"
    />

    <template v-else>
      <section class="card stack-md">
        <div class="row-between">
          <div class="row">
            <span class="bili-medallion">
              <Tv :size="18" />
            </span>
            <div>
              <h3>B 站受控可视化窗口</h3>
              <small class="faint">独立会话分区 · 精确 HTTPS 白名单 · 内置 sharp 分镜截帧。</small>
            </div>
          </div>

          <div class="companion-pills">
            <button
              v-for="r in studio.roles"
              :key="r.id"
              type="button"
              class="role-pill"
              :class="{active: r.id === studio.selectedRole.id}"
              @click="studio.selectRole(r.id, studio.selectedRoom)"
            >
              <CompanionAvatar :name="r.name" :seed="r.id" size="xs" />
              <span>{{ r.name }}</span>
            </button>
          </div>
        </div>

        <p v-if="statusError" class="muted">{{ statusError }}</p>
        <div v-else-if="biliStatus" class="row">
          <span class="pill" :class="biliStatus.open ? 'pill-ok' : ''">
            <span class="status-dot" />
            <span>{{ biliStatus.open ? '窗口已打开' : '窗口未打开' }}</span>
          </span>
          <span v-if="biliStatus.mode" class="pill pill-accent">模式：{{ biliStatus.mode }}</span>
        </div>

        <div v-if="canWrite" class="row">
          <button type="button" class="btn-primary" :disabled="!!busy" @click="runBili('bili.open')">
            <ExternalLink :size="15" />
            <span>打开 B 站窗口</span>
          </button>
          <button type="button" :disabled="!!busy" @click="runBili('bili.close')">
            <XCircle :size="15" />
            <span>关闭窗口</span>
          </button>
        </div>
      </section>

      <section class="card stack-md">
        <div class="row-between">
          <h3>视觉观影反馈记录</h3>
          <span class="pill">{{ feedbacks.length }} 条</span>
        </div>

        <EmptyState
          v-if="!feedbacks.length"
          :icon="Tv"
          compact
          title="暂无观影反馈记录"
          description="在受控 B 站窗口观看并触发画面交流后，伙伴的视觉反馈会记录在这里。"
        />

        <div v-else class="stack-sm">
          <article
            v-for="(item, idx) in feedbacks.slice(0, 12)"
            :key="item.taskId || item.id || idx"
            class="fb-row stack-xs"
          >
            <div class="row-between">
              <strong>{{ item.title || item.taskId || '观影反馈' }}</strong>
              <small class="faint">{{ formatDateTime(item.created) }}</small>
            </div>
            <p v-if="item.answer" class="fb-text">{{ item.answer }}</p>
          </article>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.bili-page {
  max-width: 1020px;
  margin: 0 auto;
}

.bili-medallion {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-warm-soft);
  color: var(--accent-warm);
}

.companion-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.role-pill {
  min-height: 30px;
  padding: 2px 10px 2px 5px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 12.5px;
  box-shadow: none;
}

.role-pill.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.fb-row {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.fb-text {
  white-space: pre-wrap;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-secondary);
}
</style>
