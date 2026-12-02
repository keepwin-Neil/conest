<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from 'vue';
import {useRouter} from 'vue-router';
import {useChatStore} from '@/stores/chat';
import {useStudioStore} from '@/stores/studio';
import {formatShortTime} from '@/utils/format';

const router = useRouter();
const studio = useStudioStore();
const chat = useChatStore();

const messageListEl = ref<HTMLElement | null>(null);
const creatingRoom = ref(false);
const newRoomName = ref('');
const newRoomKind = ref<'private' | 'fiction'>('private');

const canWrite = computed(() => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated);

onMounted(() => {
  chat.bindTurnEvents();
});

onUnmounted(() => {
  chat.disposeTurnEvents();
});

watch(
  () => [studio.selectedRole?.id, studio.selectedRoom] as const,
  ([roleId, room]) => {
    if (roleId) void chat.loadHistory(roleId, room);
  },
  {immediate: true}
);

watch(
  () => [chat.messages.length, chat.streamingText] as const,
  async () => {
    await nextTick();
    if (messageListEl.value) {
      messageListEl.value.scrollTop = messageListEl.value.scrollHeight;
    }
  }
);

function onRoleChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  studio.selectRole(value, 'desktop');
}

function selectRoom(room: string) {
  if (!studio.selectedRole) return;
  studio.selectRole(studio.selectedRole.id, room);
}

async function handleCreateRoom() {
  const created = await chat.createRoom(newRoomName.value, newRoomKind.value);
  if (created) {
    newRoomName.value = '';
    creatingRoom.value = false;
  }
}

async function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    await chat.sendMessage();
  }
}
</script>

<template>
  <div v-if="!studio.selectedRole" class="empty-state">
    请先在「伙伴们」中创建或选择一位伙伴，再开始私聊。
  </div>

  <div v-else class="chat-layout">
    <!-- Left column: role & rooms -->
    <aside class="card chat-rooms stack-md">
      <div class="field">
        <label for="chat-role-select">当前伙伴</label>
        <select id="chat-role-select" :value="studio.selectedRole.id" @change="onRoleChange">
          <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </div>

      <div class="row-between">
        <strong class="section-title">会话范围</strong>
        <button v-if="canWrite" type="button" class="btn-quiet mini-btn" @click="creatingRoom = !creatingRoom">
          {{ creatingRoom ? '收起' : '＋ 新主题' }}
        </button>
      </div>

      <form v-if="creatingRoom" class="new-room-form stack-sm" @submit.prevent="handleCreateRoom">
        <input v-model="newRoomName" type="text" placeholder="主题名称" maxlength="60" required />
        <select v-model="newRoomKind">
          <option value="private">私人主题</option>
          <option value="fiction">剧情世界</option>
        </select>
        <button type="submit" class="btn-primary mini-btn">创建并进入</button>
      </form>

      <div class="room-list stack-sm">
        <button
          v-for="item in chat.rooms"
          :key="item.room"
          type="button"
          class="room-btn"
          :class="{active: item.room === studio.selectedRoom}"
          @click="selectRoom(item.room)"
        >
          <span>{{ item.name || item.room }}</span>
          <small class="muted">{{ item.room === 'desktop' ? '主私聊' : item.kind === 'fiction' ? '剧情' : '私密' }}</small>
        </button>
      </div>
    </aside>

    <!-- Center column: conversation stream + composer -->
    <section class="card chat-main">
      <header class="chat-header row-between">
        <div>
          <h3>{{ chat.conversation?.name || '本机主私聊' }}</h3>
          <small class="muted">
            受众：{{ chat.conversation?.audience?.join(' · ') || '等待核对' }}
          </small>
        </div>
        <div class="row">
          <span class="pill" :class="chat.conversation?.personaAllowed ? 'pill-ok' : 'pill-warn'">
            {{ chat.conversation?.personaAllowed ? '已授权角色设定' : '未带入角色设定' }}
          </span>
          <button
            v-if="canWrite && chat.conversation"
            type="button"
            class="mini-btn"
            @click="chat.setPersonaPermission(!chat.conversation.personaAllowed)"
          >
            {{ chat.conversation.personaAllowed ? '撤销设定授权' : '授权带入设定' }}
          </button>
        </div>
      </header>

      <div ref="messageListEl" class="message-stream">
        <div v-if="chat.loading && !chat.messages.length" class="muted center-note">正在读取历史消息...</div>
        <div v-else-if="!chat.messages.length" class="muted center-note">
          这个会话还没有消息，发一句问候开始吧。
        </div>

        <article
          v-for="msg in chat.messages"
          :key="msg.id"
          class="bubble-row"
          :class="msg.speaker === 'assistant' ? 'is-assistant' : 'is-user'"
        >
          <div class="bubble">
            <div class="bubble-meta">
              <strong>{{ msg.speaker === 'assistant' ? studio.selectedRole.name : '我' }}</strong>
              <small>{{ formatShortTime(msg.created) }}</small>
            </div>
            <p class="bubble-text">{{ msg.content }}</p>
          </div>
        </article>

        <article v-if="chat.streamingText !== null" class="bubble-row is-assistant">
          <div class="bubble bubble-streaming">
            <div class="bubble-meta">
              <strong>{{ studio.selectedRole.name }}</strong>
              <small>正在回复（落盘核对后固定）</small>
            </div>
            <p class="bubble-text">
              {{ chat.streamingText }}<span class="stream-cursor" aria-hidden="true">▍</span>
            </p>
          </div>
        </article>
      </div>

      <footer class="composer stack-sm">
        <div v-if="chat.attachments.length" class="row">
          <span v-for="att in chat.attachments" :key="att.id" class="pill">
            附图：{{ att.name }}
            <button type="button" class="chip-close" aria-label="移除附图" @click="chat.removeAttachment(att.id)">
              ×
            </button>
          </span>
        </div>

        <textarea
          v-model="chat.draft"
          rows="3"
          :disabled="!canWrite || chat.isBusy"
          placeholder="输入消息（Ctrl + Enter 发送）..."
          @keydown="handleKeydown"
        />

        <div class="row-between">
          <div class="row">
            <button type="button" class="mini-btn" :disabled="!canWrite || chat.isBusy" @click="chat.chooseAttachment()">
              ＋ 附图
            </button>
            <label class="checkbox-label">
              <input v-model="chat.requestMemoryCandidate" type="checkbox" :disabled="!canWrite" />
              <span>允许提出记忆候选</span>
            </label>
          </div>

          <div class="row">
            <button v-if="chat.isBusy" type="button" class="btn-danger" @click="chat.stopGeneration()">
              停止生成
            </button>
            <button
              type="button"
              class="btn-primary"
              :disabled="!canWrite || chat.isBusy || !chat.draft.trim()"
              @click="chat.sendMessage()"
            >
              {{ chat.sending ? '发送中...' : '发送' }}
            </button>
          </div>
        </div>
      </footer>
    </section>

    <!-- Right column: scoped memory preview & pending candidates -->
    <aside class="card chat-context stack-md">
      <section v-if="chat.candidates.length" class="stack-sm">
        <div class="row-between">
          <strong class="section-title">待确认记忆提案（{{ chat.candidates.length }}）</strong>
        </div>
        <div v-for="cand in chat.candidates" :key="cand.id" class="cand-card stack-sm">
          <p class="mem-mini-text">{{ cand.content }}</p>
          <div v-if="canWrite" class="row">
            <button type="button" class="btn-primary mini-btn" @click="chat.reviewCandidate(cand.id, 'accepted')">
              采纳
            </button>
            <button type="button" class="mini-btn" @click="chat.reviewCandidate(cand.id, 'rejected')">婉拒</button>
          </div>
        </div>
      </section>

      <div class="row-between">
        <strong class="section-title">本会话记忆（{{ chat.memories.length }}）</strong>
        <button type="button" class="btn-quiet mini-btn" @click="router.push('/memory')">管理书架</button>
      </div>

      <div v-if="!chat.memories.length" class="muted">当前会话暂无记忆条目。</div>
      <div v-else class="context-memories stack-sm">
        <div v-for="mem in chat.memories.slice(0, 12)" :key="mem.id" class="mem-mini">
          <div class="row-between">
            <span class="pill" :class="mem.usable ? 'pill-ok' : 'pill-warn'">
              {{ mem.usable ? mem.label || '可用' : '已停用/待核对' }}
            </span>
          </div>
          <p class="mem-mini-text">{{ mem.content }}</p>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.chat-layout {
  display: grid;
  grid-template-columns: 230px minmax(0, 1fr) 260px;
  gap: 16px;
  height: calc(100vh - 140px);
  min-height: 520px;
}

.chat-rooms,
.chat-context {
  overflow-y: auto;
  padding: 16px;
}

.chat-main {
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}

.chat-header {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border-soft);
}

.message-stream {
  flex: 1;
  overflow-y: auto;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--bg-canvas);
}

.center-note {
  margin: auto;
  text-align: center;
}

.bubble-row {
  display: flex;
}

.bubble-row.is-user {
  justify-content: flex-end;
}

.bubble-row.is-assistant {
  justify-content: flex-start;
}

.bubble {
  max-width: 78%;
  padding: 10px 14px;
  border-radius: 14px;
  border: 1px solid var(--border-soft);
  background: var(--bg-paper);
}

.bubble-row.is-user .bubble {
  background: #e3eee8;
  border-color: #c7ddd1;
}

.bubble-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 11.5px;
  color: var(--ink-muted);
  margin-bottom: 4px;
}

.bubble-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13.5px;
}

.bubble-streaming {
  border-color: var(--accent-pine);
  background: #f9fbf9;
}

.stream-cursor {
  display: inline-block;
  margin-left: 2px;
  color: var(--accent-pine);
  animation: blink 1s steps(2, start) infinite;
}

@keyframes blink {
  to {
    opacity: 0;
  }
}

.cand-card {
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--accent-amber-soft);
  border: 1px solid #e5cb9a;
}

.composer {
  padding: 12px 16px 14px;
  border-top: 1px solid var(--border-soft);
  background: var(--bg-paper);
}

.room-btn {
  width: 100%;
  justify-content: space-between;
  text-align: left;
  padding: 8px 10px;
  border-color: var(--border-soft);
}

.room-btn.active {
  background: var(--bg-subtle);
  border-color: var(--accent-pine);
  font-weight: 600;
}

.new-room-form {
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.section-title {
  font-size: 13px;
}

.mini-btn {
  min-height: 30px;
  padding: 0 10px;
  font-size: 12.5px;
}

.checkbox-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink-secondary);
}

.chip-close {
  min-height: 18px;
  padding: 0 4px;
  border: none;
  background: transparent;
}

.mem-mini {
  padding: 9px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.mem-mini-text {
  margin-top: 5px;
  font-size: 12.5px;
  color: var(--ink-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

@media (max-width: 1160px) {
  .chat-layout {
    grid-template-columns: 200px minmax(0, 1fr);
  }
  .chat-context {
    display: none;
  }
}
</style>
