<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref} from 'vue';
import {companionsClient, hasCompanionsBridge} from '@/api/companions';
import type {CompanionState} from '@/types/companions';
import CompanionFigure from './CompanionFigure.vue';
import {resolveMemberStatus, resolveModeBanner} from './petStatus';

interface DragGesture {
  token: string | null;
  point: {x: number; y: number} | null;
  pending: boolean;
  ended: boolean;
  cancelled: boolean;
}

const state = ref<CompanionState | null>(null);
const selectedId = ref<string | null>(null);
const notice = ref('');
const dragHandleEl = ref<HTMLElement | null>(null);

let generation = 0;
let gesture: DragGesture | null = null;
let offChange: (() => void) | null = null;

const locations = computed(() => {
  const map = new Map<string, string>();
  for (const item of state.value?.integration?.residents ?? []) {
    map.set(item.roleId, item.location);
  }
  return map;
});

const selectedMember = computed(
  () => state.value?.members.find(m => m.id === selectedId.value) ?? null
);

const modeBanner = computed(() =>
  state.value ? resolveModeBanner(state.value) : hasCompanionsBridge() ? '正在读取本机状态' : '预览模式（未连桌宠宿主）'
);

const hintText = computed(() => {
  if (!state.value) return '选择一位伙伴，再回小屋交流';
  if (state.value.paused) return '回小屋可恢复运行';
  if (selectedMember.value) return `所选 ${selectedMember.value.name} · 点击操作回到小屋`;
  return '选择一位伙伴，再回小屋交流';
});

async function runCall<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const value = await fn();
    notice.value = '';
    return value;
  } catch (error) {
    notice.value = error instanceof Error ? error.message : String(error);
    return undefined;
  }
}

async function refresh() {
  if (!hasCompanionsBridge()) return;
  const seq = ++generation;
  const next = await runCall(() => companionsClient.read());
  if (!next || seq !== generation) return;
  state.value = next;
  if (!next.members.some(m => m.id === selectedId.value)) {
    selectedId.value = null;
  }
}

async function flushGesture(g: DragGesture) {
  if (g.cancelled || !g.token || g.pending) return;
  if (g.point) {
    const point = g.point;
    g.point = null;
    g.pending = true;
    await runCall(() => companionsClient.drag('move', point.x, point.y, g.token!));
    g.pending = false;
    if (g.cancelled) return;
    if (g.point) {
      void flushGesture(g);
      return;
    }
  }
  if (g.ended) {
    void runCall(() => companionsClient.drag('end', null, null, g.token!));
    if (gesture === g) gesture = null;
  }
}

function endDrag() {
  const g = gesture;
  if (!g) return;
  gesture = null;
  g.cancelled = true;
  g.point = null;
  if (g.token) void runCall(() => companionsClient.drag('end', null, null, g.token!));
}

async function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || !hasCompanionsBridge()) return;
  endDrag();
  event.preventDefault();
  dragHandleEl.value?.setPointerCapture?.(event.pointerId);
  const g: DragGesture = {token: null, point: null, pending: false, ended: false, cancelled: false};
  gesture = g;
  const res = await runCall(() => companionsClient.drag('start', event.screenX, event.screenY));
  const token = res && typeof res === 'object' && typeof res.token === 'string' ? res.token : null;
  if (!token) {
    if (gesture === g) endDrag();
    return;
  }
  g.token = token;
  if (g.cancelled) {
    void runCall(() => companionsClient.drag('end', null, null, token));
    return;
  }
  void flushGesture(g);
}

function onPointerMove(event: PointerEvent) {
  if (gesture && !gesture.ended) {
    gesture.point = {x: event.screenX, y: event.screenY};
    void flushGesture(gesture);
  }
}

function onPointerUp(event: PointerEvent) {
  if (gesture) {
    gesture.point = {x: event.screenX, y: event.screenY};
    gesture.ended = true;
    void flushGesture(gesture);
  }
}

function onLostPointerCapture() {
  if (gesture && !gesture.ended) endDrag();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') endDrag();
}

function onVisibilityChange() {
  if (document.hidden) endDrag();
  else void refresh();
}

function speakSelected() {
  const id = selectedId.value;
  if (id) void runCall(() => companionsClient.select(id));
}

function chatSelected() {
  const id = selectedId.value;
  if (id) void runCall(() => companionsClient.privateChat(id));
}

onMounted(() => {
  window.addEventListener('blur', endDrag);
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('visibilitychange', onVisibilityChange);
  offChange = companionsClient.onChange(() => {
    if (!document.hidden) void refresh();
  });
  void refresh();
});

onUnmounted(() => {
  endDrag();
  window.removeEventListener('blur', endDrag);
  document.removeEventListener('keydown', onKeydown);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  offChange?.();
});
</script>

<template>
  <main class="pet-panel" aria-label="共栖桌面伙伴">
    <header class="pet-header">
      <span
        ref="dragHandleEl"
        class="drag-handle"
        title="按住这里拖动"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="endDrag"
        @lostpointercapture="onLostPointerCapture"
      >
        ⠿ 共栖桌面伙伴
      </span>
      <div class="header-actions">
        <button type="button" title="回到小屋" @click="runCall(() => companionsClient.home())">回小屋</button>
        <button type="button" @click="runCall(() => companionsClient.hide())">
          {{ state?.mainVisible === false ? '回小屋并隐藏' : '隐藏' }}
        </button>
        <button
          type="button"
          class="close-btn"
          aria-label="关闭桌面伙伴"
          title="关闭桌宠；小屋隐藏时会显示小屋"
          @click="runCall(() => companionsClient.close())"
        >
          ×
        </button>
      </div>
    </header>

    <p class="mode-bar" role="status">{{ modeBanner }}</p>

    <div class="members-grid" aria-label="桌面伙伴列表">
      <button
        v-for="member in state?.members ?? []"
        :key="member.id"
        type="button"
        class="pet-card"
        :class="{selected: selectedId === member.id}"
        :data-state="state ? resolveMemberStatus(state, member).key : 'idle'"
        :aria-pressed="selectedId === member.id"
        @click="selectedId = member.id"
      >
        <CompanionFigure :member-key="member.key" />
        <strong class="pet-name">{{ member.name }}</strong>
        <small class="pet-status">{{ state ? resolveMemberStatus(state, member).label : '' }}</small>
        <small v-if="locations.get(member.id)" class="pet-location">
          位置：{{ locations.get(member.id) }}
        </small>
      </button>
      <div v-if="!state?.members?.length" class="pet-empty">
        {{ hasCompanionsBridge() ? '暂无常驻伙伴投影' : '在共栖桌面窗口中打开此透明浮窗' }}
      </div>
    </div>

    <div class="pet-actions">
      <button type="button" class="action-primary" :disabled="!selectedId" @click="speakSelected">
        请她先说
      </button>
      <button type="button" :disabled="!selectedId" @click="chatSelected">
        单独聊聊
      </button>
      <button
        type="button"
        class="action-warn"
        :disabled="!state || state.paused || state.restricted"
        @click="runCall(() => companionsClient.pause())"
      >
        {{ state?.paused ? '已暂停' : '暂停全部' }}
      </button>
    </div>

    <footer class="pet-footer">
      <span class="hint">{{ hintText }}</span>
      <button type="button" class="quit-btn" @click="runCall(() => companionsClient.quit())">全部退出</button>
    </footer>

    <p v-if="notice" class="pet-notice" role="status">{{ notice }}</p>
  </main>
</template>

<style scoped>
.pet-panel {
  width: 100%;
  min-height: 100vh;
  padding: 12px 14px 10px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  border: 1px solid rgba(91, 91, 214, 0.18);
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.16), 0 2px 8px rgba(91, 91, 214, 0.08);
  color: #11131a;
  font-family: 'Inter', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif;
  display: flex;
  flex-direction: column;
  gap: 9px;
  user-select: none;
}

.pet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.drag-handle {
  font-size: 13px;
  font-weight: 650;
  color: #11131a;
  letter-spacing: -0.01em;
  cursor: grab;
  padding: 2px 4px;
}

.drag-handle:active {
  cursor: grabbing;
}

.header-actions {
  display: flex;
  gap: 5px;
}

button {
  min-height: 28px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  background: #ffffff;
  color: #11131a;
  font-size: 12px;
  font-weight: 520;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
}

button:hover:not(:disabled) {
  background: #eff1f6;
  border-color: rgba(91, 91, 214, 0.32);
}

button:active:not(:disabled) {
  transform: scale(0.97);
}

button:disabled {
  opacity: 0.44;
  cursor: not-allowed;
}

.close-btn {
  padding: 0 8px;
  font-size: 15px;
}

.mode-bar {
  margin: 0;
  font-size: 11.5px;
  color: #4e5668;
}

.members-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.pet-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 9px 6px;
  min-height: 112px;
  border-radius: 13px;
  background: #f6f7fb;
  border: 1.5px solid transparent;
}

.pet-card.selected {
  background: rgba(91, 91, 214, 0.09);
  border-color: #5b5bd6;
  box-shadow: 0 2px 10px rgba(91, 91, 214, 0.14);
}

.pet-card[data-state='speaking'] {
  box-shadow: 0 0 0 2px rgba(91, 91, 214, 0.3);
}

.pet-name {
  font-size: 13px;
  font-weight: 620;
}

.pet-status {
  font-size: 11px;
  color: #4e5668;
}

.pet-location {
  font-size: 10.5px;
  color: #d97757;
}

.pet-empty {
  grid-column: 1 / -1;
  text-align: center;
  padding: 18px 8px;
  font-size: 12px;
  color: #7c8599;
}

.pet-actions {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 7px;
}

.action-primary {
  background: linear-gradient(135deg, #5b5bd6 0%, #7c5ce6 100%);
  border-color: transparent;
  color: #ffffff;
  font-weight: 580;
}

.action-primary:hover:not(:disabled) {
  filter: brightness(1.06);
  background: linear-gradient(135deg, #5b5bd6 0%, #7c5ce6 100%);
  border-color: transparent;
}

.action-warn {
  background: rgba(225, 29, 72, 0.09);
  border-color: rgba(225, 29, 72, 0.25);
  color: #d92d4b;
}

.pet-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: #7c8599;
}

.quit-btn {
  min-height: 24px;
  font-size: 11px;
}

.pet-notice {
  margin: 0;
  font-size: 11.5px;
  color: #d92d4b;
}
</style>
