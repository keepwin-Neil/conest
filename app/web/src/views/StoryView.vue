<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {Feather, Pause, Play, Sparkles} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue';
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
    if (role && studio.previewDemo) {
      const now = Date.now();
      view.value = {
        work: {
          id: 'demo-story-1',
          version: 2,
          title: '《潮汐灯塔与蓝纸船》',
          status: '进行中',
          userPaused: false,
          allowMemory: true,
          updated: now - 45 * 60_000,
        },
        drafts: [
          {
            taskId: 'draft-2',
            number: 2,
            state: '已落盘核验',
            created: now - 48 * 60_000,
            excerpt:
              '傍晚的雾气顺着石阶爬上灯塔二层，小鲸鱼把折好的蓝纸船轻轻放在铜灯罩旁，借着微暖的橙光记录下今天听见的三段潮声。',
          },
          {
            taskId: 'draft-1',
            number: 1,
            state: '已落盘核验',
            created: now - 2 * 86_400_000,
            excerpt:
              '开篇定在秋分后的第一个晴夜。旧港口的风铃每隔七分钟响一次，提醒守塔人核对航道志与当晚的星象草图。',
          },
        ],
      };
      allowMemory.value = true;
      return;
    }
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

watch(
  () => [studio.selectedRole?.id, studio.previewDemo] as const,
  () => void load(),
  {immediate: true}
);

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
  <div class="story-page stack-lg">
    <EmptyState
      v-if="!studio.selectedRole"
      :icon="Feather"
      title="请先选择一位共创伙伴"
      description="故事工坊将每一轮续写稿件与引用来源绑定，来源撤回时对应草案自动停用。"
    />

    <template v-else>
      <!-- Studio Banner -->
      <section class="card story-hero stack-md">
        <div class="row-between">
          <div class="row">
            <span class="story-medallion">
              <Feather :size="18" />
            </span>
            <div>
              <h3>故事工坊 · 主私聊共创</h3>
              <small class="faint">每轮续写与引用来源严格绑定，撤回源记录时衍生草案自动停用。</small>
            </div>
          </div>

          <div class="companion-pills">
            <button
              v-for="r in studio.roles"
              :key="r.id"
              type="button"
              class="role-pill"
              :class="{active: r.id === studio.selectedRole.id}"
              @click="studio.selectRole(r.id, 'desktop')"
            >
              <CompanionAvatar :name="r.name" :seed="r.id" size="xs" />
              <span>{{ r.name }}</span>
            </button>
          </div>
        </div>

        <div v-if="view?.work" class="work-banner">
          <div class="stack-xs">
            <div class="row">
              <span class="pill" :class="view.work.userPaused ? 'pill-warn' : 'pill-ok'">
                <span class="status-dot" />
                <span>{{ view.work.userPaused ? '已暂缓' : view.work.status || '进行中' }}</span>
              </span>
              <span class="pill mono">v{{ view.work.version }}</span>
            </div>
            <h2 class="work-title">{{ view.work.title || '进行中的共创作品' }}</h2>
          </div>

          <button
            v-if="canWrite"
            type="button"
            class="btn-soft"
            :disabled="!!busy"
            @click="togglePause"
          >
            <Play v-if="view.work.userPaused" :size="15" />
            <Pause v-else :size="15" />
            <span>{{ view.work.userPaused ? '恢复共创' : '暂缓共创' }}</span>
          </button>
        </div>

        <div v-else-if="canWrite" class="launch-panel stack-md">
          <ToggleSwitch
            v-model="allowMemory"
            label="允许将共创确认结果记录为系统观测记忆"
            description="开启后，经确认的章节关键事实会被写入可溯源书架。"
          />
          <div>
            <button type="button" class="btn-primary" :disabled="!!busy" @click="startStory">
              <Sparkles :size="15" />
              <span>{{ busy === 'start' ? '开启中...' : '为当前伙伴开启共创' }}</span>
            </button>
          </div>
        </div>
      </section>

      <!-- Manuscript Timeline -->
      <section class="card stack-md">
        <div class="row-between">
          <h3>稿件版本记录</h3>
          <span class="pill">{{ view?.drafts?.length ?? 0 }} 稿</span>
        </div>

        <EmptyState
          v-if="!view?.drafts?.length"
          :icon="Feather"
          compact
          title="还没有续写稿件"
          description="开启共创计划后，在主私聊中与伙伴一起推进章节，这里会按稿次沉淀版本。"
        />

        <div v-else class="draft-list stack-sm">
          <article v-for="d in view.drafts" :key="d.taskId" class="draft-card">
            <div class="draft-badge">
              <span>第</span>
              <strong>{{ String(d.number ?? 0).padStart(2, '0') }}</strong>
              <span>稿</span>
            </div>
            <div class="draft-content stack-xs">
              <div class="row-between">
                <span class="pill pill-accent">{{ d.state || 'completed' }}</span>
                <small class="faint">{{ formatDateTime(d.created) }}</small>
              </div>
              <p v-if="d.excerpt" class="draft-excerpt">{{ d.excerpt }}</p>
            </div>
          </article>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.story-page {
  max-width: 1020px;
  margin: 0 auto;
}

.story-medallion {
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

.work-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 18px 20px;
  border-radius: var(--radius-md);
  background: var(--hero-mesh);
  border: 1px solid var(--border-subtle);
}

.work-title {
  font-family: var(--font-serif);
  font-size: 21px;
  font-weight: 700;
  color: var(--ink-primary);
}

.launch-panel {
  padding: 16px 18px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.draft-card {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 16px 18px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.draft-badge {
  width: 56px;
  padding: 8px 4px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.1;
  font-size: 11px;
  color: var(--ink-muted);
  flex: none;
}

.draft-badge strong {
  font-size: 18px;
  font-family: var(--font-mono);
  color: var(--accent-primary);
  margin: 2px 0;
}

.draft-content {
  flex: 1;
  min-width: 0;
}

.draft-excerpt {
  font-family: var(--font-serif);
  font-size: 14.5px;
  line-height: 1.8;
  color: var(--ink-primary);
}
</style>
