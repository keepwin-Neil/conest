<script setup lang="ts">
import {useRouter} from 'vue-router';
import type {RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {formatDateTime, formatNumber} from '@/utils/format';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const router = useRouter();
const studio = useStudioStore();

function goTo(path: string, roleId: string) {
  studio.selectRole(roleId, 'desktop');
  void router.push(path);
}
</script>

<template>
  <div class="stack-md">
    <div class="row-between">
      <p class="muted">每位伙伴的设定与模型、历史、记忆均严格按角色和会话范围隔离。</p>
      <button
        v-if="studio.hostConnected && !studio.safeModeActive && !studio.isArchive"
        type="button"
        class="btn-primary"
        @click="emit('create-role')"
      >
        ＋ 新建伙伴
      </button>
    </div>

    <div v-if="!studio.roles.length" class="empty-state">
      暂无伙伴记录。
    </div>

    <div v-else class="stack-md">
      <article v-for="role in studio.roles" :key="role.id" class="card stack-md">
        <div class="row-between">
          <div class="row">
            <span class="badge-avatar" aria-hidden="true">{{ role.name.slice(0, 1) }}</span>
            <div>
              <h3>{{ role.name }}</h3>
              <small class="muted mono">{{ role.id }}</small>
            </div>
          </div>
          <div class="row">
            <span class="pill">设定 v{{ role.personaInfo?.version ?? 1 }}</span>
            <span v-if="role.personaInfo?.desktopApproval" class="pill pill-ok">主私聊已授权设定</span>
            <span class="pill" :class="role.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'">
              {{ role.modelConfig?.status === 'configured' ? role.modelConfig.settings?.model || '已配置模型' : '待配置模型' }}
            </span>
          </div>
        </div>

        <p class="persona-block">{{ role.persona || '（暂未填写设定）' }}</p>

        <div class="row-between meta-row">
          <small class="muted">
            创建于 {{ formatDateTime(role.created) }} · 调用 {{ formatNumber(role.usage?.calls) }} 次 · 计费 Token
            {{ formatNumber(role.usage?.charged) }}
          </small>
          <div class="row">
            <button type="button" class="btn-primary" @click="goTo('/chat', role.id)">私聊</button>
            <button type="button" @click="goTo('/memory', role.id)">记忆</button>
            <button type="button" @click="goTo('/settings', role.id)">模型设置</button>
            <button
              v-if="!studio.safeModeActive && !studio.isArchive"
              type="button"
              @click="emit('edit-role', role)"
            >
              编辑设定 / 历史
            </button>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.badge-avatar {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: var(--bg-pine);
  color: #f4ead2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  font-weight: 660;
}

.persona-block {
  white-space: pre-wrap;
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
  color: var(--ink-secondary);
  font-size: 13.5px;
}

.meta-row {
  border-top: 1px solid var(--border-soft);
  padding-top: 12px;
}
</style>
