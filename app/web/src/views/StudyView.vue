<script setup lang="ts">
import {computed, ref, watch} from 'vue';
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

watch(() => [studio.selectedRole?.id, studio.selectedRoom], () => void loadAll(), {immediate: true});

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
  <div v-if="!studio.selectedRole" class="empty-state">请先选择伙伴。</div>

  <div v-else class="stack-lg">
    <section class="card stack-md">
      <div class="row-between">
        <div class="row">
          <select
            class="sel"
            :value="studio.selectedRole.id"
            aria-label="选择伙伴"
            @change="studio.selectRole(($event.target as HTMLSelectElement).value, 'desktop')"
          >
            <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
          </select>
          <select
            class="sel"
            :value="studio.selectedRoom"
            aria-label="选择私人主题"
            @change="studio.selectRole(studio.selectedRole.id, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="t in topics" :key="t.room" :value="t.room">{{ t.name || t.room }}</option>
            <option v-if="!topics.length" value="desktop">desktop</option>
          </select>
        </div>

        <button v-if="canWrite && planStatus" type="button" class="btn-quiet" @click="pausePlan">
          暂停定时阅读计划
        </button>
      </div>

      <form v-if="canWrite" class="row" @submit.prevent="readPage">
        <input
          v-model="urlInput"
          type="url"
          class="flex-1"
          required
          placeholder="输入公开 HTTPS 网页地址，抓取原文段落（不执行脚本）..."
        />
        <button type="submit" class="btn-primary" :disabled="busy === 'read'">
          {{ busy === 'read' ? '抓取中...' : '抓取网页' }}
        </button>
      </form>
    </section>

    <div v-if="!reads.length" class="empty-state">当前私人主题暂无网页阅读记录。</div>
    <div v-else class="stack-sm">
      <article v-for="item in reads" :key="item.id" class="card stack-sm">
        <div class="row-between">
          <div>
            <strong>{{ item.title || item.url || item.requestedUrl || item.id }}</strong>
            <div class="muted mono">{{ item.url || item.requestedUrl }}</div>
          </div>
          <small class="muted">{{ formatDateTime(item.created) }}</small>
        </div>

        <p v-if="item.summary?.text" class="summary-box">{{ item.summary.text }}</p>

        <div v-if="canWrite" class="row">
          <button
            type="button"
            class="btn-primary mini-btn"
            :disabled="busy === `sum:${item.id}`"
            @click="summarizeRead(item)"
          >
            {{ busy === `sum:${item.id}` ? '整理中...' : '生成带引用摘要' }}
          </button>
          <button
            type="button"
            class="btn-danger mini-btn"
            :disabled="busy === `wd:${item.id}`"
            @click="withdrawRead(item)"
          >
            撤回该网页
          </button>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.sel {
  width: auto;
  min-width: 150px;
}

.flex-1 {
  flex: 1;
}

.summary-box {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
  white-space: pre-wrap;
  font-size: 13px;
}

.mini-btn {
  min-height: 30px;
  padding: 0 11px;
  font-size: 12.5px;
}
</style>
