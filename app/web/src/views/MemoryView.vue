<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {AnimatePresence, motion} from 'motion-v';
import {vAutoAnimate} from '@formkit/auto-animate/vue';
import {
  BookMarked,
  Check,
  Download,
  Fingerprint,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import type {MemoryRecord} from '@/types/models';
import {useMemoryStore} from '@/stores/memory';
import {useStudioStore} from '@/stores/studio';
import {formatDateTime} from '@/utils/format';

const studio = useStudioStore();
const memory = useMemoryStore();

const statusFilter = ref<'all' | 'active' | 'retracted'>('all');
const search = ref('');
const addingOpen = ref(false);
const newContent = ref('');
const newKind = ref<'observation' | 'fiction'>('observation');
const editingId = ref<string | null>(null);
const editingText = ref('');

const canWrite = computed(
  () =>
    (studio.hostConnected || studio.previewDemo) &&
    !studio.safeModeActive &&
    !studio.isArchive &&
    !studio.isIsolated
);

const statusOptions = computed(() => [
  {value: 'all' as const, label: '全部', count: memory.items.length},
  {
    value: 'active' as const,
    label: '生效中',
    count: memory.items.filter(i => i.status === 'active').length,
  },
  {
    value: 'retracted' as const,
    label: '已撤回',
    count: memory.items.filter(i => i.status === 'retracted').length,
  },
]);

const kindOptions = [
  {value: 'observation' as const, label: '现实观察'},
  {value: 'fiction' as const, label: '剧情设定'},
];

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
  () => [studio.selectedRole?.id, studio.selectedRoom, studio.previewDemo] as const,
  ([roleId, room]) => {
    if (roleId) void memory.load(roleId, room);
  },
  {immediate: true}
);

function selectRole(roleId: string) {
  studio.selectRole(roleId, 'desktop');
}

function onRoomChange(event: Event) {
  if (!studio.selectedRole) return;
  studio.selectRole(studio.selectedRole.id, (event.target as HTMLSelectElement).value);
}

async function handleSaveNew() {
  const ok = await memory.saveManual(newContent.value, newKind.value);
  if (ok) {
    newContent.value = '';
    addingOpen.value = false;
  }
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
  <div class="memory-page stack-lg">
    <EmptyState
      v-if="!studio.selectedRole"
      :icon="BookMarked"
      title="请先选择一位伙伴"
      description="每位伙伴的记忆按会话严格隔离，每一条都可核验原文出处与撤回账本状态。"
    />

    <template v-else>
      <!-- Companion Pills & Actions -->
      <section class="card filter-card stack-md">
        <div class="row-between">
          <div class="companion-pills">
            <motion.button
              v-for="r in studio.roles"
              :key="r.id"
              type="button"
              class="role-pill"
              :class="{active: r.id === studio.selectedRole.id}"
              :while-press="{scale: 0.96}"
              @click="selectRole(r.id)"
            >
              <CompanionAvatar :name="r.name" :seed="r.id" size="xs" />
              <span>{{ r.name }}</span>
            </motion.button>
          </div>

          <div class="row">
            <button
              v-if="canWrite"
              type="button"
              class="btn-primary btn-sm"
              @click="addingOpen = !addingOpen"
            >
              <Plus :size="14" />
              <span>{{ addingOpen ? '收起录入' : '新增备注记忆' }}</span>
            </button>

            <button
              type="button"
              class="btn-sm"
              :disabled="!studio.hostConnected"
              @click="memory.exportCurrentRoom()"
            >
              <Download :size="14" />
              <span>导出可用记忆</span>
            </button>
          </div>
        </div>

        <div class="filter-bar">
          <select
            class="room-select"
            :value="studio.selectedRoom"
            aria-label="选择会话"
            @change="onRoomChange"
          >
            <option v-for="rm in memory.rooms" :key="rm.room" :value="rm.room">{{ rm.name }}</option>
            <option v-if="!memory.rooms.length" value="desktop">本机主私聊 (desktop)</option>
          </select>

          <SegmentedControl v-model="statusFilter" :options="statusOptions" />

          <div class="search-box">
            <Search :size="14" class="search-icon" />
            <input
              v-model="search"
              type="text"
              placeholder="按正文关键词筛选..."
              class="search-input"
            />
            <button
              v-if="search"
              type="button"
              class="search-clear"
              aria-label="清空搜索"
              @click="search = ''"
            >
              <X :size="13" />
            </button>
          </div>
        </div>
      </section>

      <!-- Collapsible Spring Quick Add -->
      <AnimatePresence>
        <motion.section
          v-if="canWrite && addingOpen"
          key="memory-add-card"
          class="card add-card stack-sm"
          :initial="{opacity: 0, y: -10, scale: 0.985}"
          :animate="{opacity: 1, y: 0, scale: 1}"
          :exit="{opacity: 0, y: -8, scale: 0.985}"
          :transition="{type: 'spring', stiffness: 420, damping: 32}"
        >
          <div class="row-between">
            <div>
              <h4 class="display-serif">新增主人备注记忆</h4>
              <small class="faint">自动生成原文来源记录并纳入哈希溯源链。</small>
            </div>
            <SegmentedControl v-model="newKind" :options="kindOptions" />
          </div>
          <textarea
            v-model="newContent"
            rows="3"
            maxlength="1600"
            placeholder="写下想让这位伙伴在当前会话记住的事实、偏好或剧情设定..."
          />
          <div class="row-between">
            <small class="faint mono">{{ newContent.length }} / 1600</small>
            <div class="row">
              <button type="button" class="btn-quiet btn-sm" @click="addingOpen = false">取消</button>
              <button
                type="button"
                class="btn-primary btn-sm"
                :disabled="!newContent.trim()"
                @click="handleSaveNew"
              >
                <Check :size="14" />
                <span>保存到书架</span>
              </button>
            </div>
          </div>
        </motion.section>
      </AnimatePresence>

      <!-- List with FLIP Auto-Animate -->
      <EmptyState
        v-if="memory.loading && !memory.items.length"
        :icon="BookMarked"
        compact
        title="正在读取记忆书架..."
      />

      <EmptyState
        v-else-if="!filteredMemories.length"
        :icon="BookMarked"
        title="当前筛选条件下暂无记忆条目"
        description="尝试切换状态标签或清空关键词，也可以点击上方按钮记录一条新记忆。"
      />

      <div v-else v-auto-animate="{duration: 240}" class="memory-shelf stack-sm">
        <article
          v-for="item in filteredMemories"
          :key="item.id"
          class="card memory-card"
          :class="{
            'tone-ok': item.status === 'active' && item.usable,
            'tone-warn': item.status === 'active' && !item.usable,
            'tone-retracted': item.status === 'retracted',
          }"
        >
          <div class="row-between">
            <div class="row">
              <span
                class="pill"
                :class="
                  item.status === 'retracted'
                    ? 'pill-danger'
                    : item.usable
                      ? 'pill-ok'
                      : 'pill-warn'
                "
              >
                <span class="status-dot" />
                <span>{{
                  item.status === 'retracted' ? '已撤回' : item.usable ? '生效可用' : '待核对'
                }}</span>
              </span>
              <span v-if="item.label" class="pill">{{ item.label }}</span>
              <span v-if="item.version" class="pill mono">v{{ item.version }}</span>
              <span v-if="item.withdrawalRecorded" class="pill pill-danger">撤回账本已登记</span>
            </div>
            <small class="faint mono">{{ formatDateTime(item.created) }}</small>
          </div>

          <div v-if="editingId === item.id" class="edit-box stack-sm">
            <textarea v-model="editingText" rows="3" maxlength="1600" />
            <div class="row">
              <button type="button" class="btn-primary btn-sm" @click="commitEdit(item)">
                <Check :size="13" />
                <span>保存更正</span>
              </button>
              <button type="button" class="btn-sm" @click="editingId = null">取消</button>
            </div>
          </div>
          <p v-else class="mem-body">{{ item.content }}</p>

          <div class="mem-footer">
            <div class="row">
              <button
                v-for="srcId in item.sourceIds ?? []"
                :key="srcId"
                type="button"
                class="src-chip mono"
                @click="memory.inspectSource(srcId, item.room)"
              >
                <Fingerprint :size="13" />
                <span>溯源 #{{ srcId.slice(0, 8) }}</span>
              </button>
            </div>

            <div v-if="canWrite && item.status === 'active'" class="row">
              <button type="button" class="btn-quiet btn-sm" @click="startEdit(item)">
                <Pencil :size="13" />
                <span>更正</span>
              </button>
              <button type="button" class="btn-danger btn-sm" @click="memory.retract(item)">
                <RotateCcw :size="13" />
                <span>撤回</span>
              </button>
            </div>
          </div>
        </article>
      </div>

      <!-- Spring Provenance Modal -->
      <AnimatePresence>
        <motion.div
          v-if="memory.inspectedSource"
          key="provenance-backdrop"
          class="dialog-backdrop"
          :initial="{opacity: 0}"
          :animate="{opacity: 1}"
          :exit="{opacity: 0}"
          :transition="{duration: 0.16}"
          @click.self="memory.inspectedSource = null"
        >
          <motion.div
            class="dialog-panel stack-md"
            role="dialog"
            aria-modal="true"
            aria-label="原文来源核对"
            :initial="{opacity: 0, y: 14, scale: 0.96}"
            :animate="{opacity: 1, y: 0, scale: 1}"
            :exit="{opacity: 0, y: 8, scale: 0.97}"
            :transition="{type: 'spring', stiffness: 450, damping: 32}"
          >
            <div class="row-between">
              <div class="row">
                <span class="modal-medallion">
                  <ShieldCheck :size="18" />
                </span>
                <div>
                  <h3 class="display-serif">原文来源核对</h3>
                  <small class="faint">按原文 + 哈希 + 受众 + 版本实时验证</small>
                </div>
              </div>
              <button
                type="button"
                class="btn-quiet btn-icon"
                aria-label="关闭窗口"
                @click="memory.inspectedSource = null"
              >
                <X :size="16" />
              </button>
            </div>

            <div class="row">
              <span class="pill pill-accent">类型：{{ memory.inspectedSource.kind }}</span>
              <span
                class="pill"
                :class="memory.inspectedSource.status === 'active' ? 'pill-ok' : 'pill-danger'"
              >
                状态：{{ memory.inspectedSource.status }}
              </span>
              <span class="pill mono">v{{ memory.inspectedSource.version }}</span>
            </div>

            <pre class="source-body">{{ memory.inspectedSource.body }}</pre>

            <div class="row-between">
              <small class="faint mono">{{ memory.inspectedSource.id }}</small>
              <button
                v-if="
                  studio.hostConnected &&
                  canWrite &&
                  memory.inspectedSource.status === 'active' &&
                  memory.inspectedSource.kind !== 'persona'
                "
                type="button"
                class="btn-danger btn-sm"
                @click="memory.retractSource(memory.inspectedSource.id)"
              >
                <RotateCcw :size="13" />
                <span>撤回该原文来源</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      </AnimatePresence>
    </template>
  </div>
</template>

<style scoped>
.memory-page {
  max-width: 1100px;
  margin: 0 auto;
}

.companion-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.role-pill {
  min-height: 32px;
  padding: 3px 11px 3px 5px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 13px;
  box-shadow: none;
}

.role-pill.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.room-select {
  width: auto;
  min-width: 170px;
}

.search-box {
  position: relative;
  flex: 1;
  min-width: 210px;
  display: flex;
  align-items: center;
}

.search-icon {
  position: absolute;
  left: 11px;
  color: var(--ink-muted);
  pointer-events: none;
}

.search-input {
  padding-left: 34px;
  padding-right: 30px;
}

.search-clear {
  position: absolute;
  right: 6px;
  width: 24px;
  height: 24px;
  min-height: 24px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  color: var(--ink-muted);
}

.add-card {
  border-color: var(--accent-primary-border);
  background: var(--bg-elevated);
}

.memory-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-left: 3px solid var(--border-default);
}

.memory-card.tone-ok {
  border-left-color: var(--status-ok);
}

.memory-card.tone-warn {
  border-left-color: var(--status-warn);
}

.memory-card.tone-retracted {
  border-left-color: var(--status-danger);
  opacity: 0.7;
}

.mem-body {
  white-space: pre-wrap;
  font-size: 14.5px;
  line-height: 1.68;
  color: var(--ink-primary);
}

.mem-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}

.src-chip {
  min-height: 28px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-canvas);
  color: var(--ink-secondary);
  box-shadow: none;
  font-size: 11.5px;
}

.src-chip:hover {
  border-color: var(--accent-primary-border);
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.modal-medallion {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--status-ok-soft);
  color: var(--status-ok);
}

.source-body {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  max-height: 320px;
  overflow: auto;
  font-family: var(--font-sans);
  font-size: 13.5px;
  line-height: 1.72;
  color: var(--ink-primary);
}
</style>
