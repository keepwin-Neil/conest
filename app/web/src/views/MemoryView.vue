<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import type {MemoryRecord} from '@/types/models';
import {useMemoryStore} from '@/stores/memory';
import {useStudioStore} from '@/stores/studio';
import {formatDateTime} from '@/utils/format';

const studio = useStudioStore();
const memory = useMemoryStore();

const statusFilter = ref<'all' | 'active' | 'retracted'>('all');
const search = ref('');
const newContent = ref('');
const newKind = ref<'observation' | 'fiction'>('observation');
const editingId = ref<string | null>(null);
const editingText = ref('');

const canWrite = computed(() => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated);

const filteredMemories = computed(() => {
  const q = search.value.trim().toLowerCase();
  return memory.items.filter(item => {
    if (statusFilter.value === 'active' && item.status !== 'active') return false;
    if (statusFilter.value === 'retracted' && item.status !== 'retracted') return false;
    if (q && !item.content.toLowerCase().includes(q)) return false;
    return true;
  });
});

watch(
  () => [studio.selectedRole?.id, studio.selectedRoom] as const,
  ([roleId, room]) => {
    if (roleId) void memory.load(roleId, room);
  },
  {immediate: true}
);

function onRoleChange(event: Event) {
  studio.selectRole((event.target as HTMLSelectElement).value, 'desktop');
}

function onRoomChange(event: Event) {
  if (!studio.selectedRole) return;
  studio.selectRole(studio.selectedRole.id, (event.target as HTMLSelectElement).value);
}

async function handleSaveNew() {
  const ok = await memory.saveManual(newContent.value, newKind.value);
  if (ok) newContent.value = '';
}

function startEdit(item: MemoryRecord) {
  editingId.value = item.id;
  editingText.value = item.content;
}

async function commitEdit(item: MemoryRecord) {
  const ok = await memory.revise(item, editingText.value);
  if (ok) {
    editingId.value = null;
    editingText.value = '';
  }
}
</script>

<template>
  <div v-if="!studio.selectedRole" class="empty-state">请先选择一位伙伴以查看记忆书架。</div>

  <div v-else class="stack-lg">
    <section class="card row-between">
      <div class="row filters">
        <select :value="studio.selectedRole.id" aria-label="选择伙伴" @change="onRoleChange">
          <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>

        <select :value="studio.selectedRoom" aria-label="选择会话" @change="onRoomChange">
          <option v-for="rm in memory.rooms" :key="rm.room" :value="rm.room">{{ rm.name }}</option>
          <option v-if="!memory.rooms.length" value="desktop">desktop</option>
        </select>

        <select v-model="statusFilter" aria-label="状态筛选">
          <option value="all">全部状态</option>
          <option value="active">仅生效记忆</option>
          <option value="retracted">仅已撤回</option>
        </select>

        <input v-model="search" type="text" placeholder="按正文搜索记忆..." class="search-input" />
      </div>

      <button type="button" :disabled="!studio.hostConnected" @click="memory.exportCurrentRoom()">
        导出当前会话可用记忆
      </button>
    </section>

    <section v-if="canWrite" class="card stack-sm">
      <strong>新增主人备注记忆（自动生成原文来源并纳入溯源链）</strong>
      <textarea v-model="newContent" rows="2" maxlength="1600" placeholder="写下想让这位伙伴在当前会话记住的事实或设定..." />
      <div class="row-between">
        <div class="row">
          <label class="muted">类型</label>
          <select v-model="newKind" class="kind-select">
            <option value="observation">现实观察</option>
            <option value="fiction">剧情设定</option>
          </select>
        </div>
        <button type="button" class="btn-primary" :disabled="!newContent.trim()" @click="handleSaveNew">
          保存到书架
        </button>
      </div>
    </section>

    <div v-if="memory.loading && !memory.items.length" class="empty-state">正在读取记忆书架...</div>
    <div v-else-if="!filteredMemories.length" class="empty-state">当前筛选条件下暂无记忆条目。</div>

    <div v-else class="stack-sm">
      <article v-for="item in filteredMemories" :key="item.id" class="card stack-sm">
        <div class="row-between">
          <div class="row">
            <span class="pill" :class="item.status === 'active' && item.usable ? 'pill-ok' : 'pill-warn'">
              {{ item.status === 'retracted' ? '已撤回' : item.usable ? '可用' : '不可用/待核对' }}
            </span>
            <span v-if="item.label" class="pill">{{ item.label }}</span>
            <span v-if="item.version" class="pill">v{{ item.version }}</span>
            <span v-if="item.withdrawalRecorded" class="pill pill-danger">撤回账本已登记</span>
          </div>
          <small class="muted">{{ formatDateTime(item.created) }}</small>
        </div>

        <div v-if="editingId === item.id" class="stack-sm">
          <textarea v-model="editingText" rows="3" maxlength="1600" />
          <div class="row">
            <button type="button" class="btn-primary" @click="commitEdit(item)">保存更正</button>
            <button type="button" @click="editingId = null">取消</button>
          </div>
        </div>
        <p v-else class="mem-body">{{ item.content }}</p>

        <div class="row-between">
          <div class="row">
            <button
              v-for="srcId in item.sourceIds ?? []"
              :key="srcId"
              type="button"
              class="btn-quiet src-btn mono"
              @click="memory.inspectSource(srcId, item.room)"
            >
              溯源 {{ srcId.slice(0, 8) }}
            </button>
          </div>
          <div v-if="canWrite && item.status === 'active'" class="row">
            <button type="button" class="mini-btn" @click="startEdit(item)">更正</button>
            <button type="button" class="btn-danger mini-btn" @click="memory.retract(item)">撤回</button>
          </div>
        </div>
      </article>
    </div>

    <!-- Provenance source inspection modal -->
    <div v-if="memory.inspectedSource" class="dialog-backdrop" @click.self="memory.inspectedSource = null">
      <div class="dialog-panel stack-md" role="dialog" aria-modal="true" aria-label="原文来源核对">
        <div class="row-between">
          <h3>原文来源核对</h3>
          <button type="button" class="btn-quiet" @click="memory.inspectedSource = null">关闭</button>
        </div>
        <div class="row">
          <span class="pill">类型：{{ memory.inspectedSource.kind }}</span>
          <span class="pill">状态：{{ memory.inspectedSource.status }}</span>
          <span class="pill">v{{ memory.inspectedSource.version }}</span>
        </div>
        <pre class="source-body">{{ memory.inspectedSource.body }}</pre>
        <div class="row-between">
          <small class="muted mono">{{ memory.inspectedSource.id }}</small>
          <button
            v-if="canWrite && memory.inspectedSource.status === 'active' && memory.inspectedSource.kind !== 'persona'"
            type="button"
            class="btn-danger"
            @click="memory.retractSource(memory.inspectedSource.id)"
          >
            撤回该原文来源
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.filters select {
  width: auto;
  min-width: 130px;
}

.search-input {
  width: 210px;
}

.kind-select {
  width: auto;
}

.mem-body {
  white-space: pre-wrap;
  font-size: 14px;
}

.src-btn {
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border-soft);
}

.mini-btn {
  min-height: 30px;
  padding: 0 11px;
  font-size: 12.5px;
}

.source-body {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
  max-height: 320px;
  overflow: auto;
  font-family: var(--font-sans);
}
</style>
