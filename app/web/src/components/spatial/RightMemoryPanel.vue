<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {AnimatePresence, motion} from 'motion-v';
import {vAutoAnimate} from '@formkit/auto-animate/vue';
import {
  Check,
  Download,
  Fingerprint,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-vue-next';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import type {MemoryRecord} from '@/types/models';
import {useChatStore} from '@/stores/chat';
import {useMemoryStore} from '@/stores/memory';
import {useStudioStore} from '@/stores/studio';
import {formatShortTime} from '@/utils/format';

const studio = useStudioStore();
const chat = useChatStore();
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
  {value: 'active' as const, label: '生效', count: memory.items.filter(i => i.status === 'active').length},
  {value: 'retracted' as const, label: '撤回', count: memory.items.filter(i => i.status === 'retracted').length},
]);

const kindOptions = [
  {value: 'observation' as const, label: '现实'},
  {value: 'fiction' as const, label: '剧情'},
];

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return memory.items.filter(item => {
    if (statusFilter.value === 'active' && item.status !== 'active') return false;
    if (statusFilter.value === 'retracted' && item.status !== 'retracted') return false;
    if (q && !item.content.toLowerCase().includes(q)) return false;
    return true;
  });
});

watch(
  () => [studio.selectedRole?.id, studio.selectedRoom, studio.previewDemo, chat.memories.length] as const,
  ([roleId, room]) => {
    if (roleId) void memory.load(roleId, room);
  },
  {immediate: true}
);

async function saveNew() {
  const ok = await memory.saveManual(newContent.value, newKind.value);
  if (ok) {
    newContent.value = '';
    addingOpen.value = false;
    if (studio.selectedRole) void chat.loadHistory(studio.selectedRole.id, studio.selectedRoom);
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
    if (studio.selectedRole) void chat.loadHistory(studio.selectedRole.id, studio.selectedRoom);
  }
}

async function handleRetract(item: MemoryRecord) {
  const ok = await memory.retract(item);
  if (ok && studio.selectedRole) {
    void chat.loadHistory(studio.selectedRole.id, studio.selectedRoom);
  }
}

async function handleCandidate(id: string, decision: 'accepted' | 'rejected') {
  await chat.reviewCandidate(id, decision);
  if (studio.selectedRole) void memory.load(studio.selectedRole.id, studio.selectedRoom);
}
</script>

<template>
  <div class="panel-stack stack-md">
    <!-- Pending Candidates -->
    <section v-if="chat.candidates.length" v-auto-animate="{duration: 200}" class="stack-xs">
      <div class="row-between">
        <span class="sub-head">
          <Sparkles :size="13" class="warm-ico" />
          <span>待确认记忆提案</span>
        </span>
        <span class="pill pill-warm mono">{{ chat.candidates.length }}</span>
      </div>

      <article v-for="cand in chat.candidates" :key="cand.id" class="cand-glass stack-xs">
        <p class="cand-copy">{{ cand.content }}</p>
        <div v-if="canWrite" class="row">
          <button type="button" class="btn-primary btn-sm" @click="handleCandidate(cand.id, 'accepted')">
            <Check :size="12" />
            <span>采纳</span>
          </button>
          <button type="button" class="btn-sm" @click="handleCandidate(cand.id, 'rejected')">
            <X :size="12" />
            <span>婉拒</span>
          </button>
        </div>
      </article>
    </section>

    <!-- Memory Shelf Toolbar -->
    <section class="stack-sm">
      <div class="row-between">
        <span class="sub-head">可溯源记忆书架</span>
        <div class="row">
          <button v-if="canWrite" type="button" class="btn-soft btn-sm" @click="addingOpen = !addingOpen">
            <Plus :size="12" />
            <span>{{ addingOpen ? '收起' : '记一条' }}</span>
          </button>
          <button
            v-if="studio.hostConnected"
            type="button"
            class="btn-quiet btn-icon"
            title="导出当前会话可用记忆"
            @click="memory.exportCurrentRoom()"
          >
            <Download :size="13" />
          </button>
        </div>
      </div>

      <AnimatePresence>
        <motion.div
          v-if="canWrite && addingOpen"
          key="wing-mem-add"
          class="card stack-xs"
          :initial="{opacity: 0, y: -6, scale: 0.97}"
          :animate="{opacity: 1, y: 0, scale: 1}"
          :exit="{opacity: 0, y: -4, scale: 0.97}"
          :transition="{type: 'spring', stiffness: 440, damping: 32}"
        >
          <textarea
            v-model="newContent"
            rows="2"
            maxlength="1600"
            placeholder="写入想让伙伴记住的事实或设定..."
          />
          <div class="row-between">
            <SegmentedControl v-model="newKind" :options="kindOptions" />
            <button type="button" class="btn-primary btn-sm" :disabled="!newContent.trim()" @click="saveNew">
              保存
            </button>
          </div>
        </motion.div>
      </AnimatePresence>

      <SegmentedControl v-model="statusFilter" :options="statusOptions" />

      <div class="search-wrap">
        <Search :size="13" class="search-ico" />
        <input v-model="search" type="text" class="search-field" placeholder="检索记忆正文..." />
        <button v-if="search" type="button" class="clear-x" aria-label="清空" @click="search = ''">
          <X :size="12" />
        </button>
      </div>
    </section>

    <!-- Memory Cards with FLIP Auto-Animate -->
    <div v-if="!filtered.length" class="faint empty-copy">当前筛选条件下暂无记忆条目。</div>
    <div v-else v-auto-animate="{duration: 220}" class="mem-cards stack-xs">
      <article
        v-for="item in filtered"
        :key="item.id"
        class="mem-glass-card"
        :class="{retracted: item.status === 'retracted'}"
      >
        <div class="row-between">
          <div class="row">
            <span
              class="pill"
              :class="item.status === 'retracted' ? 'pill-danger' : item.usable ? 'pill-ok' : 'pill-warn'"
            >
              <span class="status-dot" />
              <span>{{ item.status === 'retracted' ? '已撤回' : item.label || '可用' }}</span>
            </span>
            <small v-if="item.version" class="mono faint">v{{ item.version }}</small>
          </div>
          <small class="faint mono">{{ formatShortTime(item.created) }}</small>
        </div>

        <div v-if="editingId === item.id" class="stack-xs">
          <textarea v-model="editingText" rows="2" maxlength="1600" />
          <div class="row">
            <button type="button" class="btn-primary btn-sm" @click="commitEdit(item)">保存更正</button>
            <button type="button" class="btn-sm" @click="editingId = null">取消</button>
          </div>
        </div>
        <p v-else class="mem-copy">{{ item.content }}</p>

        <div class="row-between mem-foot">
          <div class="row">
            <button
              v-for="srcId in item.sourceIds ?? []"
              :key="srcId"
              type="button"
              class="src-pill mono"
              @click="memory.inspectSource(srcId, item.room)"
            >
              <Fingerprint :size="11" />
              <span>#{{ srcId.slice(0, 7) }}</span>
            </button>
          </div>
          <div v-if="canWrite && item.status === 'active'" class="row">
            <button type="button" class="btn-quiet btn-icon mini-ico" title="更正" @click="startEdit(item)">
              <Pencil :size="11" />
            </button>
            <button type="button" class="btn-quiet btn-icon mini-ico danger-ico" title="撤回" @click="handleRetract(item)">
              <RotateCcw :size="11" />
            </button>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.sub-head {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 620;
  color: var(--ink-primary);
}

.warm-ico {
  color: var(--accent-warm);
}

.cand-glass {
  padding: 11px 12px;
  border-radius: var(--radius-md);
  background: var(--status-warn-soft);
  border: 1px solid var(--status-warn-border);
}

.cand-copy {
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ink-primary);
}

.search-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.search-ico {
  position: absolute;
  left: 10px;
  color: var(--ink-muted);
  pointer-events: none;
}

.search-field {
  padding-left: 30px;
  padding-right: 26px;
  border-radius: var(--radius-pill);
}

.clear-x {
  position: absolute;
  right: 5px;
  width: 22px;
  height: 22px;
  min-height: 22px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
}

.empty-copy {
  text-align: center;
  padding: 20px 8px;
  font-size: 12px;
}

.mem-glass-card {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--glass-pane-soft);
  border: 1px solid var(--glass-border);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.mem-glass-card.retracted {
  opacity: 0.62;
}

.mem-copy {
  font-size: 12.5px;
  line-height: 1.58;
  color: var(--ink-primary);
  white-space: pre-wrap;
}

.mem-foot {
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}

.src-pill {
  min-height: 22px;
  padding: 0 8px;
  font-size: 10.5px;
  background: var(--glass-recessed);
  border-color: var(--border-subtle);
  box-shadow: none;
}

.src-pill:hover {
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
}

.mini-ico {
  width: 24px;
  height: 24px;
  min-height: 24px;
}

.danger-ico:hover {
  color: var(--status-danger);
}
</style>
