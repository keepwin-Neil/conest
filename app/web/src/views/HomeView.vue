<script setup lang="ts">
import {computed} from 'vue';
import {useRouter} from 'vue-router';
import {motion} from 'motion-v';
import {
  ArrowRight,
  BookMarked,
  FlaskConical,
  MessageSquare,
  Pencil,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-vue-next';
import FamilyLivingRoom from '@/components/FamilyLivingRoom.vue';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import InteractiveCard from '@/components/ui/InteractiveCard.vue';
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
  if (hour < 6) return '夜深了，书桌旁还留着一盏暖灯';
  if (hour < 12) return '早安，欢迎回到共栖小屋';
  if (hour < 18) return '午安，今天想和哪位伙伴聊聊？';
  return '晚安时刻，和屋里的伙伴说说话吧';
});

const todayLabel = computed(() => {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }).format(new Date());
  } catch {
    return '本地共栖日历';
  }
});

const activeSlices = computed(() =>
  Object.entries(studio.capabilities)
    .filter(([, enabled]) => enabled)
    .map(([id]) => id)
);

const configuredCount = computed(
  () => studio.roles.filter(role => role.modelConfig?.status === 'configured').length
);

const canEdit = computed(
  () => (studio.hostConnected || studio.previewDemo) && !studio.safeModeActive && !studio.isArchive
);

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
  const target = studio.selectedRole ?? studio.roles[0];
  if (target) openPrivateChat(target);
}
</script>

<template>
  <div class="home-page stack-lg">
    <!-- Editorial Sanctuary Masthead (Zero generic SaaS KPI boxes) -->
    <motion.section
      class="masthead"
      :initial="{opacity: 0, y: 10}"
      :animate="{opacity: 1, y: 0}"
      :transition="{type: 'spring', stiffness: 360, damping: 30}"
    >
      <div class="masthead-main stack-md">
        <div class="masthead-kicker">
          <span class="kicker-date">{{ todayLabel }}</span>
          <span class="kicker-sep" aria-hidden="true">/</span>
          <span class="kicker-trust">
            <ShieldCheck :size="13" />
            <span>本机加密存储 · 哈希可溯源</span>
          </span>
          <span v-if="studio.previewDemo && !studio.hostConnected" class="pill pill-accent">
            <FlaskConical :size="11" />
            <span>互动沙箱模式</span>
          </span>
        </div>

        <div class="stack-xs">
          <h2 class="masthead-title display-serif">{{ greeting }}</h2>
          <p class="masthead-subtitle">
            每位伙伴都有独立的对话边界、可逐条核验原文的记忆书架与独立加密模型凭据。
          </p>
        </div>

        <div class="masthead-actions">
          <motion.button
            v-if="studio.roles.length"
            type="button"
            class="btn-primary"
            :while-hover="{y: -1}"
            :while-press="{scale: 0.97}"
            :transition="{type: 'spring', stiffness: 460, damping: 28}"
            @click="openPrimaryChat"
          >
            <MessageSquare :size="15" />
            <span>和 {{ studio.selectedRole?.name || studio.roles[0]?.name }} 聊聊</span>
            <ArrowRight :size="14" />
          </motion.button>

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
            <FlaskConical :size="15" />
            <span>开启互动示例沙箱</span>
          </button>

          <button type="button" class="btn-quiet cmd-hint-btn" @click="theme.openCommandPalette()">
            <span>快捷指令</span>
            <span class="kbd">Ctrl K</span>
          </button>

          <div v-if="studio.roles.length" class="avatar-stack" aria-label="小屋里的伙伴">
            <motion.button
              v-for="role in studio.roles.slice(0, 5)"
              :key="role.id"
              type="button"
              class="stack-item"
              :title="`进入 ${role.name} 的私聊`"
              :while-hover="{y: -4, scale: 1.08}"
              :while-press="{scale: 0.95}"
              :transition="{type: 'spring', stiffness: 450, damping: 24}"
              @click="openPrivateChat(role)"
            >
              <CompanionAvatar
                :name="role.name"
                :seed="role.id"
                size="sm"
                :status="role.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
              />
            </motion.button>
          </div>
        </div>
      </div>

      <!-- Quiet Architectural Index Ledger -->
      <aside class="ledger-panel" aria-label="小屋概况">
        <div class="ledger-row">
          <span class="ledger-label">常驻伙伴</span>
          <span class="ledger-rule" />
          <strong class="ledger-num mono">{{ String(studio.roles.length).padStart(2, '0') }}</strong>
        </div>
        <div class="ledger-row">
          <span class="ledger-label">模型就绪</span>
          <span class="ledger-rule" />
          <strong class="ledger-num mono ok">{{ String(configuredCount).padStart(2, '0') }}</strong>
        </div>
        <div class="ledger-row">
          <span class="ledger-label">共同空间</span>
          <span class="ledger-rule" />
          <strong class="ledger-num mono">{{ String(studio.snapshot.groups.length).padStart(2, '0') }}</strong>
        </div>
        <div class="ledger-row">
          <span class="ledger-label">已挂载切片</span>
          <span class="ledger-rule" />
          <strong class="ledger-num mono">{{ String(activeSlices.length).padStart(2, '0') }}</strong>
        </div>
      </aside>
    </motion.section>

    <!-- Family Living Room & Pinboard -->
    <FamilyLivingRoom />

    <!-- Companions Editorial Grid -->
    <section class="stack-md">
      <div class="section-header">
        <div class="row">
          <h3 class="section-heading display-serif">屋里的伙伴们</h3>
          <span class="pill mono">{{ studio.roles.length }} 位</span>
        </div>
        <button v-if="canEdit" type="button" class="btn-soft btn-sm" @click="emit('create-role')">
          <Plus :size="14" />
          <span>添加伙伴</span>
        </button>
      </div>

      <EmptyState
        v-if="!studio.roles.length"
        :icon="Users"
        :title="studio.hostConnected ? '还没有常驻伙伴' : '等待桌面宿主或互动沙箱'"
        :description="
          studio.hostConnected
            ? '先为共栖小屋迎来第一位伙伴，你可以随时为 TA 定制性格设定与独立模型。'
            : '启动 Electron 桌面端后会载入本机加密资料库；或点击下方开启内存互动沙箱直接体验客厅与私聊。'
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
          <FlaskConical :size="15" />
          <span>开启互动示例沙箱</span>
        </button>
      </EmptyState>

      <div v-else class="role-grid">
        <InteractiveCard
          v-for="(role, idx) in studio.roles"
          :key="role.id"
          :delay="idx * 0.055"
          class="role-card"
        >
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
                  <span class="version-chip mono">v{{ role.personaInfo?.version ?? 1 }}</span>
                </div>
                <small class="faint mono role-usage-line">
                  {{ formatNumber(role.usage?.calls) }} 次 · {{ formatNumber(role.usage?.charged) }} tok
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
        </InteractiveCard>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home-page {
  max-width: 1280px;
  margin: 0 auto;
}

.masthead {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(240px, 0.65fr);
  gap: 28px;
  align-items: center;
  padding: 28px 30px;
  border-radius: var(--radius-xl);
  background: var(--hero-mesh);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-sm);
}

.masthead-kicker {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: var(--ink-muted);
}

.kicker-date {
  font-weight: 560;
  color: var(--ink-secondary);
}

.kicker-sep {
  opacity: 0.45;
}

.kicker-trust {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--status-ok);
  font-weight: 540;
}

.masthead-title {
  font-size: 28px;
  font-weight: 700;
  line-height: 1.24;
}

.masthead-subtitle {
  max-width: 560px;
  font-size: 14px;
  color: var(--ink-secondary);
  line-height: 1.65;
}

.masthead-actions {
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
  border-radius: 11px;
  background: transparent;
  box-shadow: none;
  margin-left: -7px;
}

.stack-item:first-child {
  margin-left: 0;
}

.stack-item:hover {
  background: transparent;
  border-color: var(--accent-primary);
  z-index: 3;
}

/* Quiet Editorial Typographic Ledger */
.ledger-panel {
  border-left: 1px solid var(--border-subtle);
  padding-left: 24px;
  display: flex;
  flex-direction: column;
  gap: 13px;
}

.ledger-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.ledger-label {
  font-size: 12.5px;
  color: var(--ink-secondary);
  white-space: nowrap;
}

.ledger-rule {
  flex: 1;
  border-bottom: 1px dashed var(--border-default);
  transform: translateY(-3px);
}

.ledger-num {
  font-size: 17px;
  font-weight: 660;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
}

.ledger-num.ok {
  color: var(--status-ok);
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-heading {
  font-size: 18px;
  font-weight: 700;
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

.role-usage-line {
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.version-chip {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 5px;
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
  font-size: 13.5px;
  line-height: 1.66;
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

@media (max-width: 960px) {
  .masthead {
    grid-template-columns: 1fr;
    padding: 22px;
  }
  .ledger-panel {
    border-left: none;
    border-top: 1px solid var(--border-subtle);
    padding-left: 0;
    padding-top: 16px;
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px 20px;
  }
}
</style>
