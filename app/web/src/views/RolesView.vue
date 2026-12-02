<script setup lang="ts">
import {computed} from 'vue';
import {useRouter} from 'vue-router';
import {
  Activity,
  BookMarked,
  Calendar,
  MessageSquare,
  Pencil,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import InteractiveCard from '@/components/ui/InteractiveCard.vue';
import type {RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {formatDateTime, formatNumber} from '@/utils/format';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const router = useRouter();
const studio = useStudioStore();

const canEdit = computed(
  () => (studio.hostConnected || studio.previewDemo) && !studio.safeModeActive && !studio.isArchive
);

function goTo(path: string, roleId: string) {
  studio.selectRole(roleId, 'desktop');
  void router.push(path);
}
</script>

<template>
  <div class="roles-page stack-lg">
    <div class="page-intro row-between">
      <div class="stack-xs">
        <div class="row">
          <h3>常驻伙伴名册</h3>
          <span class="pill">{{ studio.roles.length }} 位</span>
        </div>
        <p class="muted">
          每位伙伴的角色设定、模型凭据、会话历史与可溯源记忆均按身份严格隔离。
        </p>
      </div>
      <button v-if="canEdit" type="button" class="btn-primary" @click="emit('create-role')">
        <Plus :size="15" />
        <span>新建伙伴</span>
      </button>
    </div>

    <EmptyState
      v-if="!studio.roles.length"
      :icon="Users"
      title="还没有创建任何伙伴"
      description="点击上方「新建伙伴」为共栖小屋创建第一位拥有独立设定和记忆的伙伴。"
    >
      <button v-if="canEdit" type="button" class="btn-primary" @click="emit('create-role')">
        <Plus :size="15" />
        <span>新建第一位伙伴</span>
      </button>
    </EmptyState>

    <div v-else class="roster-grid">
      <InteractiveCard
        v-for="(role, idx) in studio.roles"
        :key="role.id"
        :delay="idx * 0.055"
        class="dossier-card"
      >
        <div class="dossier-head">
          <div class="dossier-identity">
            <CompanionAvatar
              :name="role.name"
              :seed="role.id"
              size="lg"
              :status="role.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
            />
            <div class="stack-xs">
              <div class="row">
                <h4>{{ role.name }}</h4>
                <span class="pill mono">v{{ role.personaInfo?.version ?? 1 }}</span>
              </div>
              <small class="faint mono">{{ role.id }}</small>
            </div>
          </div>

          <span
            class="pill"
            :class="role.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'"
          >
            <span class="status-dot" />
            <span>{{
              role.modelConfig?.status === 'configured'
                ? role.modelConfig.settings?.model || '已配置模型'
                : '待配置模型'
            }}</span>
          </span>
        </div>

        <p class="persona-block">{{ role.persona || '（暂未填写设定）' }}</p>

        <div class="dossier-telemetry">
          <span v-if="role.personaInfo?.desktopApproval" class="telemetry-item ok">
            <ShieldCheck :size="13" />
            <span>主私聊已授权设定</span>
          </span>
          <span class="telemetry-item">
            <Calendar :size="13" />
            <span>{{ formatDateTime(role.created) }}</span>
          </span>
          <span class="telemetry-item">
            <Activity :size="13" />
            <span>{{ formatNumber(role.usage?.calls) }} 次 · {{ formatNumber(role.usage?.charged) }} tok</span>
          </span>
        </div>

        <div class="dossier-actions">
          <button type="button" class="btn-primary btn-sm" @click="goTo('/chat', role.id)">
            <MessageSquare :size="14" />
            <span>私聊</span>
          </button>
          <button type="button" class="btn-sm" @click="goTo('/memory', role.id)">
            <BookMarked :size="14" />
            <span>记忆</span>
          </button>
          <button type="button" class="btn-sm" @click="goTo('/settings', role.id)">
            <SlidersHorizontal :size="14" />
            <span>模型设置</span>
          </button>
          <button
            v-if="!studio.safeModeActive && !studio.isArchive"
            type="button"
            class="btn-quiet btn-sm edit-action"
            @click="emit('edit-role', role)"
          >
            <Pencil :size="13" />
            <span>编辑设定</span>
          </button>
        </div>
      </InteractiveCard>
    </div>
  </div>
</template>

<style scoped>
.roles-page {
  max-width: 1220px;
  margin: 0 auto;
}

.page-intro h3 {
  font-size: 17px;
  font-weight: 660;
}

.roster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(430px, 1fr));
  gap: 18px;
}

.dossier-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dossier-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dossier-identity {
  display: flex;
  align-items: center;
  gap: 13px;
}

.dossier-identity h4 {
  font-size: 17px;
  font-weight: 660;
}

.persona-block {
  white-space: pre-wrap;
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 13px 15px;
  color: var(--ink-secondary);
  font-size: 13.5px;
  line-height: 1.65;
  flex: 1;
}

.dossier-telemetry {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.telemetry-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.telemetry-item.ok {
  color: var(--status-ok);
  font-weight: 540;
}

.dossier-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
}

.edit-action {
  margin-left: auto;
}

@media (max-width: 520px) {
  .roster-grid {
    grid-template-columns: 1fr;
  }
}
</style>
