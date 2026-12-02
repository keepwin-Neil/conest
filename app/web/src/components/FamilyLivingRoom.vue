<script setup lang="ts">
import {computed, nextTick, onMounted, ref, watch} from 'vue';
import {AnimatePresence, motion} from 'motion-v';
import {vAutoAnimate} from '@formkit/auto-animate/vue';
import {
  Clock,
  CornerDownRight,
  Plus,
  Send,
  Sofa,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import {useFamilyStore} from '@/stores/family';
import {useStudioStore} from '@/stores/studio';
import {formatShortTime} from '@/utils/format';

const studio = useStudioStore();
const family = useFamilyStore();

const streamEl = ref<HTMLElement | null>(null);
const newNoteText = ref('');
const newNoteTime = ref('');
const addingNote = ref(false);

const visible = computed(() => studio.hostConnected || studio.previewDemo);

const canWrite = computed(
  () =>
    (studio.hostConnected || studio.previewDemo) &&
    !studio.safeModeActive &&
    !studio.isArchive &&
    !studio.isIsolated
);

const modeOptions = [
  {value: 'preview' as const, label: '本地试聊'},
  {value: 'model' as const, label: '模型模式'},
];

const activeNoteCount = computed(
  () => family.notesState?.notes.filter(n => n.status === 'active').length ?? 0
);

function handleModeChange(mode: 'preview' | 'model') {
  if (!canWrite.value || family.view?.mode === mode) return;
  void family.switchMode(mode);
}

async function handleSaveNote() {
  const ok = await family.saveNote(newNoteText.value, newNoteTime.value);
  if (ok) {
    newNoteText.value = '';
    newNoteTime.value = '';
    addingNote.value = false;
  }
}

watch(
  () => family.view?.posts.length ?? 0,
  async () => {
    await nextTick();
    if (streamEl.value) {
      streamEl.value.scrollTo({top: streamEl.value.scrollHeight, behavior: 'smooth'});
    }
  }
);

watch(
  () => [studio.hostConnected, studio.previewDemo] as const,
  ([connected, demo]) => {
    if (connected || demo) {
      void family.load();
    } else {
      family.view = null;
      family.notesState = null;
    }
  }
);

onMounted(() => {
  if (visible.value) void family.load();
});
</script>

<template>
  <section v-if="visible" class="family-grid">
    <!-- Living Room Stream -->
    <div class="card living-card stack-md">
      <div class="living-head">
        <div class="head-title-wrap">
          <span class="medallion medallion-clay" aria-hidden="true">
            <Sofa :size="17" />
          </span>
          <div class="head-copy">
            <div class="row">
              <h3 class="display-serif">家庭客厅 · 共同接话</h3>
              <span v-if="family.view?.busy" class="pill pill-accent">
                <span class="status-dot pulse" />
                <span>{{ family.view.speaker || '接话中' }}</span>
              </span>
            </div>
            <small class="faint">
              {{
                family.view?.busy
                  ? `正在接话：${family.view.speaker || '处理中'}`
                  : family.view?.outcome || '抛出一个日常话头，让客厅里的伙伴自然接话。'
              }}
            </small>
          </div>
        </div>

        <SegmentedControl
          v-if="family.view?.sceneId"
          :model-value="family.view.mode"
          :options="modeOptions"
          :disabled="!canWrite"
          @update:model-value="handleModeChange"
        />
      </div>

      <EmptyState
        v-if="!family.view?.sceneId"
        :icon="Sofa"
        compact
        title="家庭客厅尚未布置"
        description="布置后会自动准备好「妈妈 / 阿龙 / 小鲸鱼」三位席位，随时开启家庭共同话题。"
      >
        <button v-if="canWrite" type="button" class="btn-primary btn-sm" @click="family.setupFamily()">
          <Sparkles :size="14" />
          <span>一键布置家庭客厅</span>
        </button>
      </EmptyState>

      <template v-else>
        <div ref="streamEl" v-auto-animate="{duration: 240}" class="living-stream">
          <div v-if="!family.view.posts.length" class="stream-empty faint">
            客厅里很安静，抛出第一句开场白吧。
          </div>

          <article
            v-for="post in family.view.posts"
            :key="post.id"
            class="post-row"
            :class="{
              'is-owner': post.actor === 'owner' || post.actor_label === '我',
              retracted: post.status !== 'active',
            }"
          >
            <CompanionAvatar
              :name="post.actor_label"
              :seed="post.actor || post.actor_label"
              size="sm"
            />
            <div class="post-bubble">
              <div class="post-meta">
                <strong class="post-author">{{ post.actor_label }}</strong>
                <span v-if="post.replyTo" class="reply-tag">
                  <CornerDownRight :size="11" />
                  <span>{{ post.replyTo }}</span>
                </span>
                <small class="faint post-time mono">{{ formatShortTime(post.created) }}</small>
              </div>
              <p class="post-body">{{ post.body }}</p>
            </div>
          </article>
        </div>

        <!-- Target Member Pills + Floating Input Bar -->
        <div class="living-composer stack-sm">
          <div class="target-pills" role="group" aria-label="指定先回应的伙伴">
            <motion.button
              type="button"
              class="target-chip"
              :class="{active: family.targetRoleId === ''}"
              :disabled="!canWrite"
              :while-press="{scale: 0.96}"
              @click="family.targetRoleId = ''"
            >
              <span>大家自然接话</span>
            </motion.button>
            <motion.button
              v-for="member in family.view.members"
              :key="member.id"
              type="button"
              class="target-chip"
              :class="{active: family.targetRoleId === member.id}"
              :disabled="!canWrite"
              :while-hover="{y: -1}"
              :while-press="{scale: 0.96}"
              @click="family.targetRoleId = member.id"
            >
              <CompanionAvatar :name="member.name" :seed="member.id" size="xs" />
              <span>@{{ member.name }}</span>
            </motion.button>
          </div>

          <div class="composer-bar">
            <input
              v-model="family.draft"
              type="text"
              class="topic-input"
              :disabled="!canWrite || family.sending"
              placeholder="在客厅抛个话头，回车让伙伴们自然接话..."
              @keydown.enter.prevent="family.sendTopic()"
            />
            <button
              v-if="family.view.busy"
              type="button"
              class="btn-danger btn-sm"
              @click="family.stopRound()"
            >
              <Square :size="13" />
              <span>停止</span>
            </button>
            <button
              type="button"
              class="btn-primary btn-sm"
              :disabled="!canWrite || family.sending || !family.draft.trim()"
              @click="family.sendTopic()"
            >
              <Send :size="13" />
              <span>{{ family.sending ? '接话中...' : '发话' }}</span>
            </button>
          </div>
        </div>
      </template>
    </div>

    <!-- Household Pinboard Notes -->
    <aside class="card notes-card stack-md">
      <div class="row-between">
        <div class="head-title-wrap">
          <span class="medallion medallion-ochre" aria-hidden="true">
            <StickyNote :size="16" />
          </span>
          <div>
            <h3 class="display-serif">家庭记事本</h3>
            <small class="faint">{{ activeNoteCount }} 条共同生效</small>
          </div>
        </div>
        <button
          v-if="canWrite && family.notesState"
          type="button"
          class="btn-soft btn-sm"
          @click="addingNote = !addingNote"
        >
          <Plus :size="13" />
          <span>{{ addingNote ? '收起' : '记一条' }}</span>
        </button>
      </div>

      <p v-if="!family.notesState" class="muted note-intro">
        布置家庭客厅后，记下的家事会通过受控共享凭证供三位伙伴核对引用。
      </p>

      <template v-else>
        <AnimatePresence>
          <motion.div
            v-if="canWrite && addingNote"
            key="note-editor"
            class="note-editor stack-sm"
            :initial="{opacity: 0, y: -8, scale: 0.98}"
            :animate="{opacity: 1, y: 0, scale: 1}"
            :exit="{opacity: 0, y: -6, scale: 0.98}"
            :transition="{type: 'spring', stiffness: 420, damping: 32}"
          >
            <textarea
              v-model="newNoteText"
              rows="2"
              maxlength="1600"
              placeholder="记下一件家里发生的事或约定..."
            />
            <div class="row-nowrap">
              <input
                v-model="newNoteTime"
                type="text"
                placeholder="时间口语（可选，如：昨晚饭后）"
              />
              <button
                type="button"
                class="btn-primary btn-sm"
                :disabled="!newNoteText.trim()"
                @click="handleSaveNote"
              >
                保存
              </button>
            </div>
          </motion.div>
        </AnimatePresence>

        <div v-if="!family.notesState.notes.length" class="stream-empty faint">
          还没有家庭记事，点右上角随时记下生活琐事。
        </div>

        <div v-else v-auto-animate="{duration: 220}" class="notes-list stack-sm">
          <article
            v-for="note in family.notesState.notes.slice(0, 10)"
            :key="note.id"
            class="note-item"
            :class="{inactive: note.status !== 'active'}"
          >
            <div class="note-meta">
              <span class="note-time">
                <Clock :size="11" />
                <span>{{ note.eventTime || formatShortTime(note.created) }}</span>
              </span>
              <span class="pill" :class="note.usable ? 'pill-ok' : 'pill-warn'">
                {{ note.status === 'active' ? (note.usable ? '共同可用' : '待核对') : '已停用' }}
              </span>
            </div>
            <p class="note-body">{{ note.content }}</p>
            <div class="note-footer">
              <small class="mono faint">v{{ note.version }}</small>
              <button
                v-if="canWrite && note.status === 'active'"
                type="button"
                class="btn-quiet btn-sm remove-note-btn"
                @click="family.removeNote(note)"
              >
                <Trash2 :size="12" />
                <span>停用</span>
              </button>
            </div>
          </article>
        </div>
      </template>
    </aside>
  </section>
</template>

<style scoped>
.family-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.48fr) minmax(300px, 0.78fr);
  gap: 16px;
  align-items: stretch;
}

.living-card,
.notes-card {
  display: flex;
  flex-direction: column;
}

.living-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.head-title-wrap {
  display: flex;
  align-items: center;
  gap: 11px;
}

.head-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.head-copy h3,
.notes-card h3 {
  font-size: 16px;
  font-weight: 700;
}

.medallion {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.medallion-clay {
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.medallion-ochre {
  background: var(--accent-warm-soft);
  color: var(--accent-warm);
}

.living-stream {
  max-height: 330px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  box-shadow: inset 0 1px 3px rgba(26, 25, 23, 0.03);
}

.stream-empty {
  text-align: center;
  padding: 26px 12px;
  font-size: 13px;
}

.post-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.post-row.retracted {
  opacity: 0.55;
}

.post-bubble {
  flex: 1;
  min-width: 0;
  padding: 10px 13px;
  border-radius: 4px 12px 12px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-xs);
}

.post-row.is-owner .post-bubble {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
}

.post-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 4px;
}

.post-author {
  font-size: 12.5px;
  font-weight: 620;
  color: var(--ink-primary);
}

.reply-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-subtle);
  color: var(--ink-muted);
}

.post-time {
  margin-left: auto;
  font-size: 11px;
}

.post-body {
  font-size: 13.5px;
  line-height: 1.62;
  white-space: pre-wrap;
  color: var(--ink-primary);
}

.living-composer {
  margin-top: auto;
}

.target-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.target-chip {
  min-height: 30px;
  padding: 2px 10px 2px 6px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 520;
  box-shadow: none;
}

.target-chip:first-child {
  padding-left: 11px;
}

.target-chip.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.composer-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 5px 5px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-default);
  transition: border-color 0.16s var(--ease-smooth), box-shadow 0.16s var(--ease-smooth);
}

.composer-bar:focus-within {
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 3px var(--accent-primary-ring);
}

.topic-input {
  flex: 1;
  border: none;
  background: transparent;
  padding: 6px 2px;
  box-shadow: none;
}

.topic-input:focus {
  box-shadow: none;
}

.note-intro {
  font-size: 13px;
  line-height: 1.6;
}

.note-editor {
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.notes-list {
  max-height: 380px;
  overflow-y: auto;
}

.note-item {
  padding: 11px 13px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--accent-warm);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.note-item.inactive {
  border-left-color: var(--border-strong);
  opacity: 0.58;
}

.note-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.note-time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--ink-muted);
}

.note-body {
  font-size: 13px;
  line-height: 1.62;
  white-space: pre-wrap;
  color: var(--ink-primary);
}

.note-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.remove-note-btn {
  min-height: 24px;
  padding: 0 7px;
  font-size: 11.5px;
}

@media (max-width: 1040px) {
  .family-grid {
    grid-template-columns: 1fr;
  }
}
</style>
