<script setup lang="ts">
import {computed} from 'vue';
import {useRouter} from 'vue-router';
import {
  ArrowRight,
  BookMarked,
  Cpu,
  Layers,
  MessageSquare,
  Pencil,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-vue-next';
import FamilyLivingRoom from '@/components/FamilyLivingRoom.vue';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import type {RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {useThemeStore} from '@/stores/theme';
import {formatNumber} from '@/utils/format';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const router = useRouter();
const studio = useStudioStore();
const theme = useThemeStore();

const greeting = computed(() => {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了，共栖小屋仍亮着微光';
  if (hour < 12) return '早安，欢迎回到共栖小屋';
  if (hour < 18) return '午安，今天想和哪位伙伴聊聊？';
  return '晚安时刻，欢迎回到共栖小屋';
});

const activeSlices = computed(() =>
  Object.entries(studio.capabilities)
    .filter(([, enabled]) => enabled)
    .map(([id]) => id)
);

const configuredCount = computed(
  () => studio.roles.filter(role => role.modelConfig?.status === 'configured').length
);

const canEdit = computed(() => studio.hostConnected && !studio.safeModeActive && !studio.isArchive);

function openPrivateChat(role: RoleRecord) {
  studio.selectRole(role.id, 'desktop');
  void router.push('/chat');
}

function openMemory(role: RoleRecord) {
  studio.selectRole(role.id, 'desktop');
  void router.push('/memory');
}

function openModelSettings(role: RoleRecord) {
  studio.selectRole(role.id, 'desktop');
  void router.push('/settings');
}

function openPrimaryChat() {
  if (studio.selectedRole) {
    openPrivateChat(studio.selectedRole);
    return;
  }
  if (studio.roles[0]) {
    openPrivateChat(studio.roles[0]);
  }
}
</script>

<template>
  <div class="home-page stack-lg">
    <!-- Sanctuary Hero -->
    <section class="hero-card">
      <div class="hero-main stack-md">
        <div class="row">
          <span class="pill pill-accent">
            <ShieldCheck :size="13" />
            <span>本地加密 · 独立身份 · 哈希溯源</span>
          </span>
          <span v-if="studio.previewDemo && !studio.hostConnected" class="pill pill-warm">
            <Sparkles :size="13" />
            <span>示例预览数据</span>
          </span>
        </div>

        <div class="stack-xs">
          <h2 class="hero-title">{{ greeting }}</h2>
          <p class="hero-subtitle">
            每位伙伴拥有严格隔离的会话边界、可逐条核验原文的记忆书架与受控模型配置。
          </p>
        </div>

        <div class="hero-actions">
          <button
            v-if="studio.roles.length"
            type="button"
            class="btn-primary"
            @click="openPrimaryChat"
          >
            <MessageSquare :size="15" />
            <span>和 {{ studio.selectedRole?.name || studio.roles[0]?.name }} 聊聊</span>
            <ArrowRight :size="14" />
          </button>

          <button
            v-if="canEdit"
            type="button"
            class="btn-soft"
            @click="emit('create-role')"
          >
            <Plus :size="15" />
            <span>新建伙伴</span>
          </button>

          <button
            v-else-if="!studio.hostConnected && !studio.previewDemo"
            type="button"
            class="btn-primary"
            @click="studio.togglePreviewDemo()"
          >
            <Sparkles :size="15" />
            <span>载入示例体验</span>
          </button>

          <button type="button" class="btn-quiet cmd-hint-btn" @click="theme.openCommandPalette()">
            <span>快速跳转</span>
            <span class="kbd">Ctrl K</span>
          </button>

          <div v-if="studio.roles.length" class="avatar-stack" aria-label="小屋里的伙伴">
            <button
              v-for="role in studio.roles.slice(0, 5)"
              :key="role.id"
              type="button"
              class="stack-item"
              :title="`进入 ${role.name} 的私聊`"
              @click="openPrivateChat(role)"
            >
              <CompanionAvatar
                :name="role.name"
                :seed="role.id"
                size="sm"
                :status="role.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
              />
            </button>
          </div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-tile">
          <div class="kpi-head">
            <span class="kpi-label">常驻伙伴</span>
            <Users :size="14" class="kpi-icon" />
          </div>
          <strong class="kpi-value">{{ studio.roles.length }}</strong>
          <small class="faint">独立人设与档案</small>
        </div>

        <div class="kpi-tile">
          <div class="kpi-head">
            <span class="kpi-label">模型就绪</span>
            <Cpu :size="14" class="kpi-icon kpi-ok" />
          </div>
          <strong class="kpi-value">{{ configuredCount }}</strong>
          <small class="faint">共 {{ studio.roles.length }} 位伙伴</small>
        </div>

        <div class="kpi-tile">
          <div class="kpi-head">
            <span class="kpi-label">共同空间</span>
            <MessageSquare :size="14" class="kpi-icon kpi-warm" />
          </div>
          <strong class="kpi-value">{{ studio.snapshot.groups.length }}</strong>
          <small class="faint">多人协同群聊</small>
        </div>

        <div class="kpi-tile">
          <div class="kpi-head">
            <span class="kpi-label">已挂载能力</span>
            <Layers :size="14" class="kpi-icon" />
          </div>
          <strong class="kpi-value">{{ activeSlices.length }}</strong>
          <small class="faint">可插拔业务切片</small>
        </div>
      </div>
    </section>

    <!-- Family Living Room & Pinboard -->
    <FamilyLivingRoom />

    <!-- Companions Bento Grid -->
    <section class="stack-md">
      <div class="section-header">
        <div class="row">
          <h3 class="section-heading">客厅里的伙伴们</h3>
          <span class="pill">{{ studio.roles.length }} 位</span>
        </div>
        <button
          v-if="canEdit"
          type="button"
          class="btn-soft btn-sm"
          @click="emit('create-role')"
        >
          <Plus :size="14" />
          <span>添加伙伴</span>
        </button>
      </div>

      <EmptyState
        v-if="!studio.roles.length"
        :icon="Users"
        :title="studio.hostConnected ? '还没有常驻伙伴' : '等待桌面宿主或示例数据'"
        :description="
          studio.hostConnected
            ? '先为共栖小屋迎来第一位伙伴，你可以随时为 TA 定制性格设定与独立模型。'
            : '在 Electron 桌面端启动后会载入你的本机资料库，或者先载入只读示例体验完整界面。'
        "
      >
        <button v-if="canEdit" type="button" class="btn-primary" @click="emit('create-role')">
          <Plus :size="15" />
          <span>创建第一位伙伴</span>
        </button>
        <button
          v-else-if="!studio.hostConnected"
          type="button"
          class="btn-primary"
          @click="studio.togglePreviewDemo()"
        >
          <Sparkles :size="15" />
          <span>载入示例体验</span>
        </button>
      </EmptyState>

      <div v-else class="role-grid">
        <article v-for="role in studio.roles" :key="role.id" class="card card-interactive role-card">
          <div class="role-card-head">
            <div class="role-identity">
              <CompanionAvatar
                :name="role.name"
                :seed="role.id"
                size="md"
                :status="role.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
              />
              <div class="role-meta">
                <div class="role-title-line">
                  <h4 class="role-name">{{ role.name }}</h4>
                  <span class="version-chip">v{{ role.personaInfo?.version ?? 1 }}</span>
                </div>
                <small class="faint">
                  调用 {{ formatNumber(role.usage?.calls) }} 次 · {{ formatNumber(role.usage?.charged) }} tok
                </small>
              </div>
            </div>

            <span
              class="pill model-pill"
              :class="role.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'"
            >
              <span class="status-dot" />
              <span>{{
                role.modelConfig?.status === 'configured'
                  ? role.modelConfig.settings?.model || '模型已就绪'
                  : '待配置模型'
              }}</span>
            </span>
          </div>

          <p class="persona-excerpt">
            {{ role.persona || '尚未填写角色设定，点击右下角编辑按钮即可补充性格与口吻。' }}
          </p>

          <div class="role-signals">
            <span v-if="role.personaInfo?.desktopApproval" class="signal-chip ok">
              <ShieldCheck :size="12" />
              <span>主私聊已授权设定</span>
            </span>
            <span v-else class="signal-chip">
              <span>主私聊未授权设定</span>
            </span>
          </div>

          <div class="role-actions">
            <button type="button" class="btn-primary btn-sm action-chat" @click="openPrivateChat(role)">
              <MessageSquare :size="14" />
              <span>单独聊聊</span>
            </button>
            <button type="button" class="btn-sm" @click="openMemory(role)">
              <BookMarked :size="14" />
              <span>记忆</span>
            </button>
            <button type="button" class="btn-sm" @click="openModelSettings(role)">
              <SlidersHorizontal :size="14" />
              <span>模型</span>
            </button>
            <button
              v-if="!studio.safeModeActive && !studio.isArchive"
              type="button"
              class="btn-quiet btn-icon edit-btn"
              title="编辑角色设定与修订记录"
              aria-label="编辑角色设定"
              @click="emit('edit-role', role)"
            >
              <Pencil :size="14" />
            </button>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home-page {
  max-width: 1320px;
  margin: 0 auto;
}

.hero-card {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(290px, 0.9fr);
  gap: 24px;
  align-items: center;
  padding: 28px 30px;
  border-radius: var(--radius-xl);
  background: var(--hero-mesh);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-sm);
}

.hero-title {
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.025em;
}

.hero-subtitle {
  max-width: 560px;
  font-size: 14px;
  color: var(--ink-secondary);
  line-height: 1.65;
}

.hero-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 4px;
}

.cmd-hint-btn {
  padding: 0 10px;
  font-size: 13px;
}

.avatar-stack {
  display: inline-flex;
  align-items: center;
  margin-left: 6px;
}

.stack-item {
  width: auto;
  min-height: 0;
  padding: 0;
  border: 2px solid var(--bg-surface);
  border-radius: 12px;
  background: transparent;
  box-shadow: none;
  margin-left: -8px;
  transition: transform 0.16s var(--ease-spring), z-index 0s;
}

.stack-item:first-child {
  margin-left: 0;
}

.stack-item:hover {
  transform: translateY(-3px) scale(1.06);
  background: transparent;
  border-color: var(--accent-primary);
  z-index: 3;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.kpi-tile {
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: var(--bg-glass);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.kpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kpi-label {
  font-size: 12px;
  font-weight: 540;
  color: var(--ink-secondary);
}

.kpi-icon {
  color: var(--accent-primary);
}

.kpi-ok {
  color: var(--status-ok);
}

.kpi-warm {
  color: var(--accent-warm);
}

.kpi-value {
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: var(--ink-primary);
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-heading {
  font-size: 16px;
  font-weight: 650;
}

.role-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(335px, 1fr));
  gap: 16px;
}

.role-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: transform 0.2s var(--ease-spring), border-color 0.18s var(--ease-smooth), box-shadow 0.18s var(--ease-smooth);
}

.role-card:hover {
  transform: translateY(-2px);
}

.role-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.role-identity {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.role-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.role-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.role-name {
  font-size: 15.5px;
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.version-chip {
  font-size: 11px;
  font-family: var(--font-mono);
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--bg-subtle);
  color: var(--ink-muted);
}

.model-pill {
  max-width: 145px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.persona-excerpt {
  color: var(--ink-secondary);
  font-size: 13px;
  line-height: 1.65;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 64px;
}

.role-signals {
  display: flex;
  align-items: center;
  gap: 8px;
}

.signal-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--ink-muted);
}

.signal-chip.ok {
  color: var(--status-ok);
}

.role-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
  margin-top: auto;
}

.action-chat {
  flex: 1;
}

.edit-btn {
  margin-left: auto;
}

@media (max-width: 980px) {
  .hero-card {
    grid-template-columns: 1fr;
    padding: 22px;
  }
}
</style>
