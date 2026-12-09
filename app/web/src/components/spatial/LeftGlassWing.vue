<script setup lang="ts">
import {computed, ref} from 'vue';
import {AnimatePresence, LayoutGroup, motion} from 'motion-v';
import {vAutoAnimate} from '@formkit/auto-animate/vue';
import {BookOpen, Lock, MessageCircle, PanelLeftClose, Plus, Sofa, UsersRound} from 'lucide-vue-next';
import MagneticButton from '@/components/liquid/MagneticButton.vue';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import {useChatStore} from '@/stores/chat';
import {useStudioStore} from '@/stores/studio';
import {useThemeStore} from '@/stores/theme';

const studio = useStudioStore();
const chat = useChatStore();
const theme = useThemeStore();

const creatingRoom = ref(false);
const newRoomName = ref('');
const newRoomKind = ref<'private' | 'fiction'>('private');

const roomKindOptions = [
  {value: 'private' as const, label: '私密'},
  {value: 'fiction' as const, label: '剧情'},
];

const canWrite = computed(
  () =>
    (studio.hostConnected || studio.previewDemo) &&
    !studio.safeModeActive &&
    !studio.isArchive &&
    !studio.isIsolated
);

function selectRoom(room: string) {
  if (!studio.selectedRole) return;
  studio.selectRole(studio.selectedRole.id, room);
  theme.stageMode = 'private';
}

async function handleCreateRoom() {
  const created = await chat.createRoom(newRoomName.value, newRoomKind.value);
  if (created) {
    newRoomName.value = '';
    creatingRoom.value = false;
    theme.stageMode = 'private';
  }
}
</script>

<template>
  <AnimatePresence>
    <div v-if="!theme.sidebarCollapsed" key="left-wing-layer" class="left-wing-host">
      <div class="narrow-scrim" aria-hidden="true" @click="theme.toggleSidebar()" />

      <motion.aside
        class="left-wing liquid-panel"
        :initial="{opacity: 0, x: -28, scale: 0.98}"
        :animate="{opacity: 1, x: 0, scale: 1}"
        :exit="{opacity: 0, x: -28, scale: 0.98}"
        :transition="{type: 'spring', stiffness: 420, damping: 32}"
      >
        <!-- Brand & Quick Lens -->
        <div class="wing-head">
          <strong class="wing-title">会话</strong>

          <MagneticButton
            variant="glass"
            size="icon"
            title="收起左边栏 (Ctrl + [)"
            aria-label="收起左边栏"
            @click="theme.toggleSidebar()"
          >
            <PanelLeftClose :size="15" />
          </MagneticButton>
        </div>

    <!-- Scrollable Wing Body -->
    <div class="wing-body">
      <!-- Spatial Scenes Switcher -->
      <section class="wing-section">
        <div v-if="!theme.sidebarCollapsed" class="section-row">
          <span class="section-label">共栖场景</span>
        </div>

        <LayoutGroup id="left-scenes">
          <div class="scene-stack">
            <button
              type="button"
              class="scene-row"
              :class="{active: theme.stageMode === 'living'}"
              :title="theme.sidebarCollapsed ? '家庭客厅生态' : undefined"
              @click="theme.stageMode = 'living'"
            >
              <motion.span
                v-if="theme.stageMode === 'living'"
                layout-id="left-scene-pill"
                class="active-liquid-bg"
                :transition="{type: 'spring', stiffness: 460, damping: 34}"
                aria-hidden="true"
              />
              <Sofa :size="15" class="scene-fg" />
              <span v-if="!theme.sidebarCollapsed" class="scene-fg scene-name">家庭客厅生态</span>
              <span v-if="!theme.sidebarCollapsed" class="scene-fg pill-count mono">{{ studio.roles.length }}</span>
            </button>

            <button
              v-if="studio.hasCapability('groups')"
              type="button"
              class="scene-row"
              :class="{active: theme.stageMode === 'groups'}"
              :title="theme.sidebarCollapsed ? '共同空间' : undefined"
              @click="theme.stageMode = 'groups'"
            >
              <motion.span
                v-if="theme.stageMode === 'groups'"
                layout-id="left-scene-pill"
                class="active-liquid-bg"
                :transition="{type: 'spring', stiffness: 460, damping: 34}"
                aria-hidden="true"
              />
              <UsersRound :size="15" class="scene-fg" />
              <span v-if="!theme.sidebarCollapsed" class="scene-fg scene-name">共同空间</span>
              <span v-if="!theme.sidebarCollapsed" class="scene-fg pill-count mono">{{
                studio.snapshot.groups.length
              }}</span>
            </button>
          </div>
        </LayoutGroup>
      </section>

      <!-- Active Companion Threads -->
      <section v-if="studio.selectedRole && !theme.sidebarCollapsed" class="wing-section">
        <div class="section-row">
          <span class="section-label">{{ studio.selectedRole.name }} 的主题线</span>
          <button
            v-if="canWrite"
            type="button"
            class="btn-quiet btn-sm mini-pill-btn"
            @click="creatingRoom = !creatingRoom"
          >
            <Plus :size="12" />
            <span>{{ creatingRoom ? '收起' : '新主题' }}</span>
          </button>
        </div>

        <AnimatePresence>
          <motion.form
            v-if="creatingRoom"
            key="wing-new-room"
            class="room-creator stack-xs"
            :initial="{opacity: 0, y: -6, scale: 0.97}"
            :animate="{opacity: 1, y: 0, scale: 1}"
            :exit="{opacity: 0, y: -4, scale: 0.97}"
            :transition="{type: 'spring', stiffness: 440, damping: 32}"
            @submit.prevent="handleCreateRoom"
          >
            <input v-model="newRoomName" type="text" placeholder="主题名称..." maxlength="50" required />
            <div class="row-between">
              <SegmentedControl v-model="newRoomKind" :options="roomKindOptions" />
              <button type="submit" class="btn-primary btn-sm">创建</button>
            </div>
          </motion.form>
        </AnimatePresence>

        <div v-auto-animate="{duration: 180}" class="thread-stack">
          <button
            v-for="item in chat.rooms"
            :key="item.room"
            type="button"
            class="thread-row"
            :class="{active: theme.stageMode === 'private' && item.room === studio.selectedRoom}"
            @click="selectRoom(item.room)"
          >
            <MessageCircle v-if="item.room === 'desktop'" :size="13" class="thread-icon" />
            <BookOpen v-else-if="item.kind === 'fiction'" :size="13" class="thread-icon" />
            <Lock v-else :size="13" class="thread-icon" />
            <span class="thread-name">{{ item.name || item.room }}</span>
          </button>
        </div>
      </section>
    </div>

      </motion.aside>
    </div>
  </AnimatePresence>
</template>

<style scoped>
.left-wing-host {
  display: flex;
  width: 224px;
  flex: 0 0 224px;
  height: 100%;
}

.narrow-scrim {
  display: none;
}

.left-wing {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 12px;
  overflow: hidden;
}

@media (max-width: 900px) {
  .left-wing-host {
    position: fixed;
    inset: 0;
    width: auto;
    flex: none;
    z-index: 60;
    justify-content: flex-start;
    /* 让出左侧图标导航栏 */
    padding: 12px 12px 12px 86px;
  }

  .narrow-scrim {
    display: block;
    position: fixed;
    inset: 0;
    background: var(--glass-backdrop);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
  }

  .left-wing {
    position: relative;
    z-index: 1;
    width: min(272px, calc(100vw - 24px));
    box-shadow: var(--glass-shadow-float);
  }
}

.wing-head,
.wing-body {
  position: relative;
  z-index: 1;
}

.wing-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.wing-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-right: 2px;
}

.wing-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.section-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px;
}

.section-label {
  font-size: 10.5px;
  font-weight: 640;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-muted);
}

.mini-pill-btn {
  min-height: 22px;
  padding: 0 7px;
  font-size: 11px;
}

.scene-stack,
.thread-stack {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.active-liquid-bg {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-md);
  background: var(--glass-elevated);
  border: 1px solid var(--glass-border);
  box-shadow:
    0 4px 14px rgba(15, 28, 44, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.55);
  z-index: 0;
}

.scene-row {
  position: relative;
  width: 100%;
  justify-content: flex-start;
  min-height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  box-shadow: none;
  color: var(--ink-secondary);
}

.scene-row:hover {
  background: var(--glass-recessed);
  color: var(--ink-primary);
}

.scene-row.active {
  color: var(--accent-primary);
  font-weight: 600;
}

.scene-fg {
  position: relative;
  z-index: 1;
}

.scene-name {
  flex: 1;
  text-align: left;
  font-size: 13px;
}

.pill-count {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--glass-recessed);
  color: var(--ink-muted);
}

.room-creator {
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--glass-recessed);
  border: 1px solid var(--border-subtle);
}

.thread-row {
  width: 100%;
  min-height: 32px;
  padding: 0 10px;
  justify-content: flex-start;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  box-shadow: none;
  color: var(--ink-secondary);
  font-size: 12.5px;
}

.thread-row:hover {
  background: var(--glass-recessed);
  color: var(--ink-primary);
}

.thread-row.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 580;
}

.thread-icon {
  flex: none;
  opacity: 0.78;
}

.thread-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wing-title {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.08em;
  padding-left: 4px;
}
</style>
