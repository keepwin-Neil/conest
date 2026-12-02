<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from 'vue';
import {useRouter} from 'vue-router';
import {AnimatePresence, LayoutGroup, motion} from 'motion-v';
import {vAutoAnimate} from '@formkit/auto-animate/vue';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  ImagePlus,
  Lock,
  MessageCircle,
  MessageSquare,
  PanelRight,
  PanelRightClose,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue';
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
const drawerOpen = ref(true);
const copiedId = ref<string | null>(null);

const roomKindOptions = [
  {value: 'private' as const, label: '私人主题'},
  {value: 'fiction' as const, label: '剧情世界'},
];

const quickStarters = [
  '聊聊今天窗外的光线和天气',
  '帮我把周末散步的安排记进书架',
  '这套和纸炭黑的新界面你喜欢吗？',
];

const canWrite = computed(
  () =>
    (studio.hostConnected || studio.previewDemo) &&
    !studio.safeModeActive &&
    !studio.isArchive &&
    !studio.isIsolated
);

async function scrollToBottom() {
  await nextTick();
  if (messageListEl.value) {
    messageListEl.value.scrollTop = messageListEl.value.scrollHeight;
  }
}

onMounted(() => {
  chat.bindTurnEvents();
  void scrollToBottom();
});

onUnmounted(() => {
  chat.disposeTurnEvents();
});

watch(
  () => [studio.selectedRole?.id, studio.selectedRoom, studio.previewDemo] as const,
  ([roleId, room]) => {
    if (roleId) {
      void chat.loadHistory(roleId, room).then(() => scrollToBottom());
    }
  },
  {immediate: true}
);

watch(
  () => [chat.messages.length, chat.streamingText] as const,
  () => {
    void scrollToBottom();
  }
);

function selectRole(roleId: string) {
  studio.selectRole(roleId, 'desktop');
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

async function sendQuickPrompt(text: string) {
  if (!canWrite.value || chat.isBusy) return;
  chat.draft = text;
  await chat.sendMessage();
}

async function copyMessage(id: string, content: string) {
  try {
    await navigator.clipboard?.writeText(content);
    copiedId.value = id;
    window.setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 1600);
  } catch {
    studio.pushToast('未能写入剪贴板', 'error');
  }
}
</script>

<template>
  <div v-if="!studio.selectedRole" class="chat-empty-wrap">
    <EmptyState
      :icon="MessageSquare"
      title="还没有选中对话伙伴"
      description="先在客厅或伙伴列表创建并选择一位伙伴，即可开始受控隔离的一对一私聊。"
    >
      <button type="button" class="btn-primary" @click="router.push('/home')">返回客厅选择伙伴</button>
    </EmptyState>
  </div>

  <div v-else class="chat-workspace" :class="{'drawer-closed': !drawerOpen}">
    <!-- Left Rail: Companion Picker + Threads with gliding layout-id -->
    <aside class="chat-rail">
      <div class="rail-section">
        <div class="rail-heading">对话伙伴</div>
        <LayoutGroup id="chat-companions">
          <div class="companion-list">
            <button
              v-for="r in studio.roles"
              :key="r.id"
              type="button"
              class="companion-row"
              :class="{active: r.id === studio.selectedRole.id}"
              @click="selectRole(r.id)"
            >
              <motion.span
                v-if="r.id === studio.selectedRole.id"
                layout-id="chat-role-active"
                class="rail-active-bg"
                :transition="{type: 'spring', stiffness: 460, damping: 34}"
                aria-hidden="true"
              />
              <CompanionAvatar
                :name="r.name"
                :seed="r.id"
                size="sm"
                :status="r.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
                class="rail-fg"
              />
              <div class="companion-copy rail-fg">
                <span class="companion-name">{{ r.name }}</span>
                <small class="faint companion-model mono">{{
                  r.modelConfig?.settings?.model || '待配置模型'
                }}</small>
              </div>
            </button>
          </div>
        </LayoutGroup>
      </div>

      <div class="rail-divider" />

      <div class="rail-section rail-rooms">
        <div class="row-between">
          <span class="rail-heading">会话范围</span>
          <button
            v-if="canWrite"
            type="button"
            class="btn-quiet btn-sm rail-add-btn"
            @click="creatingRoom = !creatingRoom"
          >
            <Plus :size="13" />
            <span>{{ creatingRoom ? '收起' : '新主题' }}</span>
          </button>
        </div>

        <AnimatePresence>
          <motion.form
            v-if="creatingRoom"
            key="new-room-form"
            class="new-room-card stack-sm"
            :initial="{opacity: 0, y: -8, scale: 0.98}"
            :animate="{opacity: 1, y: 0, scale: 1}"
            :exit="{opacity: 0, y: -6, scale: 0.98}"
            :transition="{type: 'spring', stiffness: 420, damping: 32}"
            @submit.prevent="handleCreateRoom"
          >
            <input v-model="newRoomName" type="text" placeholder="输入主题名称..." maxlength="60" required />
            <SegmentedControl v-model="newRoomKind" :options="roomKindOptions" />
            <button type="submit" class="btn-primary btn-sm">创建并进入</button>
          </motion.form>
        </AnimatePresence>

        <LayoutGroup id="chat-rooms">
          <div v-auto-animate="{duration: 180}" class="room-list">
            <button
              v-for="item in chat.rooms"
              :key="item.room"
              type="button"
              class="room-row"
              :class="{active: item.room === studio.selectedRoom}"
              @click="selectRoom(item.room)"
            >
              <motion.span
                v-if="item.room === studio.selectedRoom"
                layout-id="chat-room-active"
                class="rail-active-bg subtle"
                :transition="{type: 'spring', stiffness: 480, damping: 35}"
                aria-hidden="true"
              />
              <span class="room-icon rail-fg" aria-hidden="true">
                <MessageCircle v-if="item.room === 'desktop'" :size="15" />
                <BookOpen v-else-if="item.kind === 'fiction'" :size="15" />
                <Lock v-else :size="15" />
              </span>
              <span class="room-title rail-fg">{{ item.name || item.room }}</span>
              <span class="room-tag rail-fg">{{
                item.room === 'desktop' ? '主私聊' : item.kind === 'fiction' ? '剧情' : '私密'
              }}</span>
            </button>
          </div>
        </LayoutGroup>
      </div>
    </aside>

    <!-- Center Stage: Conversation Stream + Floating Composer -->
    <section class="chat-stage">
      <header class="stage-header">
        <div class="stage-identity">
          <CompanionAvatar
            :name="studio.selectedRole.name"
            :seed="studio.selectedRole.id"
            size="sm"
            :status="chat.isBusy ? 'busy' : studio.selectedRole.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
          />
          <div class="stage-title-group">
            <h3 class="display-serif">{{ chat.conversation?.name || '本机主私聊' }}</h3>
            <div class="stage-subline">
              <span class="audience-chip mono">
                <Lock :size="11" />
                <span>{{ chat.conversation?.audience?.join(' · ') || '等待核对' }}</span>
              </span>
            </div>
          </div>
        </div>

        <div class="stage-controls">
          <button
            v-if="canWrite && chat.conversation"
            type="button"
            class="btn-sm persona-toggle"
            :class="chat.conversation.personaAllowed ? 'pill-ok' : 'pill-warn'"
            @click="chat.setPersonaPermission(!chat.conversation.personaAllowed)"
          >
            <ShieldCheck v-if="chat.conversation.personaAllowed" :size="14" />
            <ShieldAlert v-else :size="14" />
            <span>{{ chat.conversation.personaAllowed ? '已授权角色设定' : '未带入角色设定' }}</span>
          </button>
          <span
            v-else
            class="pill"
            :class="chat.conversation?.personaAllowed ? 'pill-ok' : 'pill-warn'"
          >
            <ShieldCheck v-if="chat.conversation?.personaAllowed" :size="13" />
            <ShieldAlert v-else :size="13" />
            <span>{{ chat.conversation?.personaAllowed ? '已授权设定' : '未带入设定' }}</span>
          </span>

          <button
            type="button"
            class="btn-quiet btn-icon"
            :title="drawerOpen ? '收起记忆侧栏' : '展开记忆侧栏'"
            :aria-label="drawerOpen ? '收起记忆侧栏' : '展开记忆侧栏'"
            @click="drawerOpen = !drawerOpen"
          >
            <PanelRightClose v-if="drawerOpen" :size="16" />
            <PanelRight v-else :size="16" />
          </button>
        </div>
      </header>

      <div ref="messageListEl" class="message-stream">
        <div v-auto-animate="{duration: 240}" class="stream-inner">
          <div v-if="chat.loading && !chat.messages.length" class="stream-placeholder faint">
            正在读取本机历史记录...
          </div>
          <EmptyState
            v-else-if="!chat.messages.length"
            :icon="MessageSquare"
            compact
            :title="`和 ${studio.selectedRole.name} 开启第一句对话`"
            description="所有消息均在本地隔离存储，你的记忆与撤回记录由独立哈希链守护。"
            class="stream-empty"
          />

          <article
            v-for="msg in chat.messages"
            :key="msg.id"
            class="turn-row"
            :class="msg.speaker === 'assistant' ? 'is-assistant' : 'is-user'"
          >
            <CompanionAvatar
              v-if="msg.speaker === 'assistant'"
              :name="studio.selectedRole.name"
              :seed="studio.selectedRole.id"
              size="sm"
              class="turn-avatar"
            />
            <div class="turn-body">
              <div class="turn-meta">
                <strong>{{ msg.speaker === 'assistant' ? studio.selectedRole.name : '我' }}</strong>
                <small class="mono">{{ formatShortTime(msg.created) }}</small>
                <button
                  type="button"
                  class="copy-btn"
                  title="复制内容"
                  aria-label="复制消息内容"
                  @click="copyMessage(msg.id, msg.content)"
                >
                  <Check v-if="copiedId === msg.id" :size="12" class="ok-icon" />
                  <Copy v-else :size="12" />
                </button>
              </div>
              <div class="bubble">
                <p class="bubble-text">{{ msg.content }}</p>
              </div>
            </div>
          </article>

          <!-- Live Streaming Bubble -->
          <article v-if="chat.streamingText !== null" class="turn-row is-assistant">
            <CompanionAvatar
              :name="studio.selectedRole.name"
              :seed="studio.selectedRole.id"
              size="sm"
              status="busy"
              class="turn-avatar"
            />
            <div class="turn-body">
              <div class="turn-meta">
                <strong>{{ studio.selectedRole.name }}</strong>
                <small class="streaming-badge">正在流式生成 · 落盘核对后固定</small>
              </div>
              <div class="bubble bubble-streaming">
                <p class="bubble-text">
                  {{ chat.streamingText }}<span class="stream-cursor" aria-hidden="true" />
                </p>
              </div>
            </div>
          </article>
        </div>
      </div>

      <!-- Floating Tactile Composer Dock -->
      <footer class="composer-wrap">
        <div v-if="canWrite && !chat.isBusy && !chat.draft" class="starter-row">
          <motion.button
            v-for="prompt in quickStarters"
            :key="prompt"
            type="button"
            class="starter-chip"
            :while-hover="{y: -1}"
            :while-press="{scale: 0.97}"
            @click="sendQuickPrompt(prompt)"
          >
            {{ prompt }}
          </motion.button>
        </div>

        <div class="composer-dock">
          <div v-if="chat.attachments.length" class="attachment-strip">
            <span v-for="att in chat.attachments" :key="att.id" class="pill pill-accent">
              <span>附图：{{ att.name }}</span>
              <button
                type="button"
                class="chip-close"
                aria-label="移除附图"
                @click="chat.removeAttachment(att.id)"
              >
                <X :size="12" />
              </button>
            </span>
          </div>

          <textarea
            v-model="chat.draft"
            rows="2"
            class="composer-input"
            :disabled="!canWrite || chat.isBusy"
            :placeholder="`给 ${studio.selectedRole.name} 写一句话…`"
            @keydown="handleKeydown"
          />

          <div class="composer-toolbar">
            <div class="row">
              <button
                type="button"
                class="btn-quiet btn-sm"
                :disabled="!studio.hostConnected || chat.isBusy"
                :title="studio.hostConnected ? '选择图片附件' : '连接 Electron 桌面端可选择本机图片'"
                @click="chat.chooseAttachment()"
              >
                <ImagePlus :size="15" />
                <span>附图</span>
              </button>

              <ToggleSwitch
                v-model="chat.requestMemoryCandidate"
                :disabled="!canWrite"
                label="允许提出记忆候选"
              />
            </div>

            <div class="row">
              <span class="send-hint faint">
                <span class="kbd">Ctrl</span>
                <span class="kbd">↵</span>
              </span>

              <button
                v-if="chat.isBusy"
                type="button"
                class="btn-danger btn-sm"
                @click="chat.stopGeneration()"
              >
                <Square :size="13" />
                <span>停止生成</span>
              </button>

              <motion.button
                type="button"
                class="btn-primary send-btn"
                :disabled="!canWrite || chat.isBusy || !chat.draft.trim()"
                :while-press="{scale: 0.94}"
                @click="chat.sendMessage()"
              >
                <ArrowUp :size="16" />
                <span>{{ chat.sending ? '发送中' : '发送' }}</span>
              </motion.button>
            </div>
          </div>
        </div>
      </footer>
    </section>

    <!-- Collapsible Spring Right Context Drawer -->
    <AnimatePresence>
      <motion.aside
        v-if="drawerOpen"
        key="chat-context-drawer"
        class="chat-drawer"
        :initial="{opacity: 0, x: 18}"
        :animate="{opacity: 1, x: 0}"
        :exit="{opacity: 0, x: 18}"
        :transition="{type: 'spring', stiffness: 400, damping: 32}"
      >
        <section v-if="chat.candidates.length" v-auto-animate="{duration: 220}" class="drawer-section stack-sm">
          <div class="row-between">
            <span class="drawer-title">
              <Sparkles :size="14" class="warm-icon" />
              <span>待确认记忆提案</span>
            </span>
            <span class="pill pill-warm mono">{{ chat.candidates.length }}</span>
          </div>

          <article v-for="cand in chat.candidates" :key="cand.id" class="cand-card stack-sm">
            <p class="cand-text">{{ cand.content }}</p>
            <div v-if="canWrite" class="row">
              <button
                type="button"
                class="btn-primary btn-sm"
                @click="chat.reviewCandidate(cand.id, 'accepted')"
              >
                <Check :size="13" />
                <span>采纳</span>
              </button>
              <button
                type="button"
                class="btn-sm"
                @click="chat.reviewCandidate(cand.id, 'rejected')"
              >
                <X :size="13" />
                <span>婉拒</span>
              </button>
            </div>
          </article>
        </section>

        <section class="drawer-section stack-sm">
          <div class="row-between">
            <span class="drawer-title">本会话记忆（{{ chat.memories.length }}）</span>
            <button type="button" class="btn-quiet btn-sm" @click="router.push('/memory')">
              <span>书架</span>
              <ArrowUpRight :size="13" />
            </button>
          </div>

          <div v-if="!chat.memories.length" class="drawer-empty faint">
            当前会话还没有落盘记忆。
          </div>

          <div v-else v-auto-animate="{duration: 220}" class="mem-list stack-sm">
            <article v-for="mem in chat.memories.slice(0, 12)" :key="mem.id" class="mem-mini">
              <div class="row-between">
                <span class="pill" :class="mem.usable ? 'pill-ok' : 'pill-warn'">
                  <span class="status-dot" />
                  <span>{{ mem.usable ? mem.label || '可用' : '已停用' }}</span>
                </span>
                <small v-if="mem.version" class="mono faint">v{{ mem.version }}</small>
              </div>
              <p class="mem-mini-text">{{ mem.content }}</p>
            </article>
          </div>
        </section>
      </motion.aside>
    </AnimatePresence>
  </div>
</template>

<style scoped>
.chat-empty-wrap {
  max-width: 540px;
  margin: 48px auto;
}

.chat-workspace {
  flex: 1;
  min-height: 0;
  height: 100%;
  display: grid;
  grid-template-columns: 246px minmax(0, 1fr) 292px;
  gap: 14px;
  overflow: hidden;
}

.chat-workspace.drawer-closed {
  grid-template-columns: 246px minmax(0, 1fr);
}

.chat-rail,
.chat-stage,
.chat-drawer {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  min-height: 0;
  overflow: hidden;
}

.chat-rail {
  display: flex;
  flex-direction: column;
  padding: 14px 12px;
  gap: 12px;
}

.rail-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rail-rooms {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.rail-heading {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-muted);
  padding: 0 6px;
}

.rail-divider {
  height: 1px;
  background: var(--border-subtle);
}

.companion-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 200px;
  overflow-y: auto;
}

.companion-row {
  position: relative;
  width: 100%;
  min-height: 44px;
  padding: 6px 8px;
  justify-content: flex-start;
  border: none;
  background: transparent;
  box-shadow: none;
  border-radius: var(--radius-sm);
  text-align: left;
}

.companion-row:hover {
  background: var(--bg-hover);
  border-color: transparent;
}

.rail-active-bg {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-sm);
  background: var(--bg-active);
  border: 1px solid var(--accent-primary-border);
  z-index: 0;
}

.rail-active-bg.subtle {
  background: var(--bg-subtle);
  border-color: var(--border-default);
}

.rail-fg {
  position: relative;
  z-index: 1;
}

.companion-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.companion-name {
  font-size: 13.5px;
  font-weight: 580;
  color: var(--ink-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.companion-model {
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rail-add-btn {
  min-height: 26px;
  padding: 0 7px;
  font-size: 12px;
}

.new-room-card {
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.room-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.room-row {
  position: relative;
  width: 100%;
  min-height: 36px;
  padding: 6px 9px;
  justify-content: flex-start;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  box-shadow: none;
  color: var(--ink-secondary);
}

.room-row:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.room-row.active {
  color: var(--ink-primary);
  font-weight: 580;
}

.room-icon {
  color: var(--ink-muted);
  display: inline-flex;
  flex: none;
}

.room-row.active .room-icon {
  color: var(--accent-primary);
}

.room-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  font-size: 13px;
}

.room-tag {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-canvas);
  color: var(--ink-muted);
}

/* Center Stage */
.chat-stage {
  display: flex;
  flex-direction: column;
}

.stage-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-glass);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.stage-identity {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.stage-title-group {
  min-width: 0;
}

.stage-title-group h3 {
  font-size: 16px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stage-subline {
  display: flex;
  align-items: center;
  gap: 8px;
}

.audience-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--ink-muted);
}

.stage-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.persona-toggle {
  border-radius: var(--radius-pill);
  font-weight: 560;
}

.message-stream {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--bg-canvas);
  padding: 22px 20px 34px;
}

.stream-inner {
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.stream-placeholder {
  text-align: center;
  padding: 40px 0;
  font-size: 13px;
}

.stream-empty {
  margin-top: 32px;
}

.turn-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.turn-row.is-user {
  justify-content: flex-end;
}

.turn-avatar {
  margin-top: 22px;
}

.turn-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-width: 78%;
}

.turn-row.is-user .turn-body {
  align-items: flex-end;
}

.turn-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--ink-muted);
  padding: 0 4px;
}

.turn-meta strong {
  color: var(--ink-secondary);
  font-weight: 580;
}

.copy-btn {
  min-height: 22px;
  width: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-muted);
  box-shadow: none;
  opacity: 0;
  transition: opacity 0.14s ease, background-color 0.14s ease;
}

.ok-icon {
  color: var(--status-ok);
}

.turn-row:hover .copy-btn,
.copy-btn:focus-visible {
  opacity: 1;
}

.copy-btn:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.bubble {
  padding: 12px 16px;
  border-radius: 4px 16px 16px 16px;
  background: var(--bubble-assistant-bg);
  color: var(--ink-primary);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-xs);
}

.turn-row.is-user .bubble {
  background: var(--bubble-user-bg);
  color: var(--bubble-user-ink);
  border-color: var(--border-default);
  border-radius: 16px 16px 4px 16px;
  box-shadow: var(--shadow-sm);
}

.bubble-text {
  color: inherit;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 14px;
  line-height: 1.68;
}

.streaming-badge {
  color: var(--accent-primary);
  font-weight: 540;
}

.bubble-streaming {
  border-color: var(--accent-primary-border);
  box-shadow: 0 0 0 3px var(--accent-primary-soft);
}

.stream-cursor {
  display: inline-block;
  width: 7px;
  height: 15px;
  margin-left: 3px;
  vertical-align: text-bottom;
  border-radius: 2px;
  background: var(--accent-primary);
  animation: blink-cursor 0.85s steps(2, start) infinite;
}

@keyframes blink-cursor {
  to {
    opacity: 0;
  }
}

/* Quick Starter Chips & Floating Composer Dock */
.composer-wrap {
  padding: 8px 18px 16px;
  background: var(--bg-canvas);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.starter-row {
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.starter-chip {
  min-height: 27px;
  padding: 0 11px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 480;
  box-shadow: none;
}

.starter-chip:hover {
  border-color: var(--accent-primary-border);
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.composer-dock {
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
  padding: 10px 12px 10px 14px;
  border-radius: var(--radius-lg);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-md);
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color 0.16s var(--ease-smooth), box-shadow 0.16s var(--ease-smooth);
}

.composer-dock:focus-within {
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 3px var(--accent-primary-ring), var(--shadow-md);
}

.attachment-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.chip-close {
  min-height: 18px;
  width: 18px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  color: inherit;
}

.composer-input {
  border: none;
  background: transparent;
  padding: 4px 2px;
  min-height: 50px;
  max-height: 160px;
  resize: none;
  box-shadow: none;
  font-size: 14px;
}

.composer-input:focus {
  box-shadow: none;
}

.composer-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}

.send-hint {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
}

.send-btn {
  min-height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  font-size: 13px;
}

/* Right Drawer */
.chat-drawer {
  padding: 16px 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.drawer-section {
  display: flex;
  flex-direction: column;
}

.drawer-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 640;
  color: var(--ink-primary);
}

.warm-icon {
  color: var(--accent-primary);
}

.cand-card {
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--status-warn-soft);
  border: 1px solid var(--status-warn-border);
}

.cand-text {
  font-size: 12.5px;
  line-height: 1.58;
  color: var(--ink-primary);
}

.drawer-empty {
  font-size: 12.5px;
  padding: 14px 4px;
}

.mem-mini {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mem-mini-text {
  font-size: 12.5px;
  line-height: 1.56;
  color: var(--ink-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

@media (max-width: 1160px) {
  .chat-workspace {
    grid-template-columns: 220px minmax(0, 1fr);
  }
  .chat-drawer {
    display: none;
  }
}

@media (max-width: 820px) {
  .chat-workspace {
    grid-template-columns: 1fr;
  }
  .chat-rail {
    display: none;
  }
}
</style>
