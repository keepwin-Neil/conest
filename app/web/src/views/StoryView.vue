<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

interface StoryWorkData {
  id: string;
  version: number;
  title?: string;
  status?: string;
  userPaused?: boolean;
  allowMemory?: boolean;
  updated?: number;
}

interface StoryDraftSummary {
  taskId: string;
  number?: number;
  state?: string;
  created?: number;
  excerpt?: string;
}

interface StoryViewData {
  work?: StoryWorkData | null;
  drafts?: StoryDraftSummary[];
  canStart?: boolean;
}

const studio = useStudioStore();
const view = ref<StoryViewData | null>(null);
const allowMemory = ref(false);
const busy = ref('');

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function load() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) {
    view.value = null;
    return;
  }
  try {
    view.value = (await invokeStudio('story.view', {roleId: role.id, room: 'desktop'})) as unknown as StoryViewData;
    allowMemory.value = view.value?.work?.allowMemory === true;
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取故事工坊失败'), 'error');
  }
}

watch(() => studio.selectedRole?.id, () => void load(), {immediate: true});

async function startStory() {
  const role = studio.selectedRole;
  if (!role) return;
  busy.value = 'start';
  try {
    await invokeStudio('story.start', {
      roleId: role.id,
      room: 'desktop',
      allowMemory: allowMemory.value,
      ...(view.value?.work
        ? {expectedStoryId: view.value.work.id, expectedVersion: view.value.work.version}
        : {}),
    });
    studio.pushToast('已开启新的共创计划，可在主私聊中推进续写', 'success');
    await load();
  } catch (error) {
    studio.pushToast(errorMessage(error, '开启共创失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function togglePause() {
  const role = studio.selectedRole;
  const work = view.value?.work;
  if (!role || !work) return;
  busy.value = 'control';
  try {
    await invokeStudio('story.control', {
      roleId: role.id,
      room: 'desktop',
      storyId: work.id,
      expectedVersion: work.version,
      userPaused: !work.userPaused,
    });
    studio.pushToast(work.userPaused ? '已恢复共创计划' : '已暂缓共创计划', 'info');
    await load();
  } catch (error) {
    studio.pushToast(errorMessage(error, '更新共创状态失败'), 'error');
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
          <h3>故事工坊（主私聊共创）</h3>
          <small class="muted">每一轮续写稿件与引用来源绑定，来源撤回时对应草案自动停用。</small>
        </div>
        <select
          class="sel"
          :value="studio.selectedRole.id"
          aria-label="选择伙伴"
          @change="studio.selectRole(($event.target as HTMLSelectElement).value, 'desktop')"
        >
          <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </div>

      <div v-if="view?.work" class="work-box stack-sm">
        <div class="row-between">
          <strong>{{ view.work.title || '进行中的共创作品' }}</strong>
          <div class="row">
            <span class="pill" :class="view.work.userPaused ? 'pill-warn' : 'pill-ok'">
              {{ view.work.userPaused ? '已暂缓' : view.work.status || '进行中' }}
            </span>
            <span class="pill">v{{ view.work.version }}</span>
          </div>
        </div>
        <div v-if="canWrite" class="row">
          <button type="button" :disabled="!!busy" @click="togglePause">
            {{ view.work.userPaused ? '恢复共创' : '暂缓共创' }}
          </button>
        </div>
      </div>

      <div v-else-if="canWrite" class="stack-sm">
        <label class="row">
          <input v-model="allowMemory" type="checkbox" />
          <span>允许在共创推进时将确认结果记录为系统观测记忆</span>
        </label>
        <div>
          <button type="button" class="btn-primary" :disabled="!!busy" @click="startStory">
            {{ busy === 'start' ? '开启中...' : '为当前伙伴开启共创' }}
          </button>
        </div>
      </div>
    </section>

    <section class="card stack-sm">
      <h3>稿件版本记录（{{ view?.drafts?.length ?? 0 }}）</h3>
      <div v-if="!view?.drafts?.length" class="muted">暂无续写稿件。</div>
      <div v-else class="stack-sm">
        <article v-for="d in view.drafts" :key="d.taskId" class="draft-row">
          <div class="row-between">
            <strong>第 {{ d.number ?? '?' }} 稿</strong>
            <div class="row">
              <span class="pill">{{ d.state || 'completed' }}</span>
              <small class="muted">{{ formatDateTime(d.created) }}</small>
            </div>
          </div>
          <p v-if="d.excerpt" class="muted">{{ d.excerpt }}</p>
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

.work-box,
.draft-row {
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}
</style>
