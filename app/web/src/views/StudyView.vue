<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {Globe, Pause, RotateCcw, Sparkles} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

interface WebReadItem {
  id: string;
  title?: string;
  url?: string;
  requestedUrl?: string;
  created?: number;
  textHash?: string;
  status?: string;
  summary?: {text?: string; saved?: boolean} | null;
}

const studio = useStudioStore();

const topics = ref<Array<{room: string; name: string; state: string}>>([]);
const reads = ref<WebReadItem[]>([]);
const planStatus = ref<Record<string, unknown> | null>(null);
const urlInput = ref('');
const busy = ref('');

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function loadAll() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) {
    topics.value = [];
    reads.value = [];
    planStatus.value = null;
    return;
  }
  try {
    const [topicList, readList, plan] = await Promise.all([
      invokeStudio('web.topics', {roleId: role.id}),
      invokeStudio('web.list', {roleId: role.id, room: studio.selectedRoom}).catch(() => []),
      invokeStudio('plan.status', {roleId: role.id, room: studio.selectedRoom}).catch(() => null),
    ]);
    topics.value = topicList ?? [];
    reads.value = Array.isArray(readList) ? (readList as unknown as WebReadItem[]) : [];
    planStatus.value = plan;
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取网页学习记录失败'), 'error');
  }
}

watch(
  () => [studio.selectedRole?.id, studio.selectedRoom],
  () => void loadAll(),
  {immediate: true}
);

async function readPage() {
  const role = studio.selectedRole;
  if (!role || !urlInput.value.trim()) return;
  busy.value = 'read';
  try {
    await invokeStudio('web.read', {
      roleId: role.id,
      room: studio.selectedRoom,
      url: urlInput.value.trim(),
    });
    urlInput.value = '';
    studio.pushToast('已抓取网页原文并登记溯源指纹', 'success');
    await loadAll();
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取网页失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function summarizeRead(item: WebReadItem) {
  const role = studio.selectedRole;
  if (!role) return;
  busy.value = `sum:${item.id}`;
  try {
    await invokeStudio('web.summarize', {
      roleId: role.id,
      room: studio.selectedRoom,
      readId: item.id,
      expectedHash: item.textHash,
    });
    studio.pushToast('已生成带段落引用的学习摘要', 'success');
    await loadAll();
  } catch (error) {
    studio.pushToast(errorMessage(error, '生成摘要失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function withdrawRead(item: WebReadItem) {
  const role = studio.selectedRole;
  if (!role) return;
  busy.value = `wd:${item.id}`;
  try {
    await invokeStudio('web.withdraw', {roleId: role.id, room: studio.selectedRoom, readId: item.id});
    studio.pushToast('已撤回该网页来源及关联学习记录', 'info');
    await loadAll();
  } catch (error) {
    studio.pushToast(errorMessage(error, '撤回失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function pausePlan() {
  const role = studio.selectedRole;
  if (!role) return;
  try {
    await invokeStudio('plan.pause', {roleId: role.id, room: studio.selectedRoom});
    studio.pushToast('已暂停本主题定时阅读计划', 'info');
    await loadAll();
  } catch (error) {
    studio.pushToast(errorMessage(error, '暂停阅读计划失败'), 'error');
  }
}
</script>

<template>
  <div class="study-page stack-lg">
    <EmptyState
      v-if="!studio.selectedRole"
      :icon="Globe"
      title="请先选择一位学习伙伴"
      description="抓取公开 HTTPS 网页的静态正文并登记原文哈希，不执行任何第三方脚本。"
    />

    <template v-else>
      <section class="card stack-md">
        <div class="row-between">
          <div class="row">
            <span class="study-medallion">
              <Globe :size="18" />
            </span>
            <div>
              <h3>网页学习 · 原文摘录</h3>
              <small class="faint">按私人主题隔离存储，撤回网页来源时同步停用衍生摘要。</small>
            </div>
          </div>

          <button v-if="canWrite && planStatus" type="button" class="btn-soft btn-sm" @click="pausePlan">
            <Pause :size="13" />
            <span>暂停定时阅读计划</span>
          </button>
        </div>

        <div class="row-between">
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

          <select
            class="sel"
            :value="studio.selectedRoom"
            aria-label="选择私人主题"
            @change="studio.selectRole(studio.selectedRole.id, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="t in topics" :key="t.room" :value="t.room">{{ t.name || t.room }}</option>
            <option v-if="!topics.length" value="desktop">本机主私聊 (desktop)</option>
          </select>
        </div>

        <form v-if="canWrite" class="url-bar" @submit.prevent="readPage">
          <input
            v-model="urlInput"
            type="url"
            class="url-input"
            required
            placeholder="输入公开 HTTPS 网页地址，安全抓取正文段落（不执行脚本）..."
          />
          <button type="submit" class="btn-primary btn-sm" :disabled="busy === 'read'">
            <Globe :size="14" />
            <span>{{ busy === 'read' ? '抓取中...' : '抓取网页' }}</span>
          </button>
        </form>
      </section>

      <EmptyState
        v-if="!reads.length"
        :icon="Globe"
        title="当前主题暂无网页阅读记录"
        description="输入公开 HTTPS 文章地址后，伙伴会保留原文指纹，并支持生成带段落引用的学习摘要。"
      />

      <div v-else class="stack-sm">
        <article v-for="item in reads" :key="item.id" class="card stack-sm">
          <div class="row-between">
            <div class="stack-xs">
              <h4>{{ item.title || item.url || item.requestedUrl || item.id }}</h4>
              <div class="faint mono">{{ item.url || item.requestedUrl }}</div>
            </div>
            <small class="faint">{{ formatDateTime(item.created) }}</small>
          </div>

          <p v-if="item.summary?.text" class="summary-box">{{ item.summary.text }}</p>

          <div v-if="canWrite" class="row">
            <button
              type="button"
              class="btn-primary btn-sm"
              :disabled="busy === `sum:${item.id}`"
              @click="summarizeRead(item)"
            >
              <Sparkles :size="13" />
              <span>{{ busy === `sum:${item.id}` ? '整理中...' : '生成带引用摘要' }}</span>
            </button>
            <button
              type="button"
              class="btn-danger btn-sm"
              :disabled="busy === `wd:${item.id}`"
              @click="withdrawRead(item)"
            >
              <RotateCcw :size="13" />
              <span>撤回该网页</span>
            </button>
          </div>
        </article>
      </div>
    </template>
  </div>
</template>

<style scoped>
.study-page {
  max-width: 1040px;
  margin: 0 auto;
}

.study-medallion {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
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

.sel {
  width: auto;
  min-width: 170px;
}

.url-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 5px 5px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-default);
}

.url-input {
  flex: 1;
  border: none;
  background: transparent;
  padding: 6px 2px;
  box-shadow: none;
}

.url-input:focus {
  box-shadow: none;
}

.summary-box {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  white-space: pre-wrap;
  font-size: 13.5px;
  line-height: 1.65;
}
</style>
