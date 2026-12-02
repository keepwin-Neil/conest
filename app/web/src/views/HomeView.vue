<script setup lang="ts">
import {computed} from 'vue';
import {useRouter} from 'vue-router';
import FamilyLivingRoom from '@/components/FamilyLivingRoom.vue';
import type {RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {formatNumber} from '@/utils/format';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const router = useRouter();
const studio = useStudioStore();

const activeSlices = computed(() =>
  Object.entries(studio.capabilities)
    .filter(([, enabled]) => enabled)
    .map(([id]) => id)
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
</script>

<template>
  <div class="stack-lg">
    <section class="hero card">
      <div class="row-between">
        <div class="stack-sm">
          <span class="pill pill-ok">本地优先 · 独立身份 · 可溯源记忆</span>
          <h2 class="hero-title">欢迎回到共栖小屋</h2>
          <p class="muted">
            每位伙伴都有独立的对话范围、可核对的来源账本与受控模型配置；你可以随时进入私聊、查看记忆书架或切到轻量桌面伙伴。
          </p>
        </div>
        <div class="stats-grid">
          <div class="stat-box">
            <strong>{{ studio.roles.length }}</strong>
            <span>常驻伙伴</span>
          </div>
          <div class="stat-box">
            <strong>{{ studio.snapshot.groups.length }}</strong>
            <span>共同空间</span>
          </div>
          <div class="stat-box">
            <strong>{{ activeSlices.length }}</strong>
            <span>已挂载模块</span>
          </div>
        </div>
      </div>
    </section>

    <FamilyLivingRoom />

    <section class="stack-md">
      <div class="row-between">
        <h3>客厅里的伙伴们</h3>
        <button
          v-if="studio.hostConnected && !studio.safeModeActive && !studio.isArchive"
          type="button"
          @click="emit('create-role')"
        >
          ＋ 添加伙伴
        </button>
      </div>

      <div v-if="!studio.roles.length" class="empty-state stack-sm">
        <p>{{ studio.hostConnected ? '还没有创建伙伴，先为小屋迎来第一位成员吧。' : '连接 Electron 桌面宿主后，这里会显示你本机资料库中的所有伙伴。' }}</p>
        <div v-if="studio.hostConnected">
          <button type="button" class="btn-primary" @click="emit('create-role')">创建第一位伙伴</button>
        </div>
      </div>

      <div v-else class="role-grid">
        <article v-for="role in studio.roles" :key="role.id" class="card role-card stack-md">
          <div class="row-between">
            <div class="row">
              <span class="avatar" aria-hidden="true">{{ role.name.slice(0, 1) }}</span>
              <div>
                <h4 class="role-name">{{ role.name }}</h4>
                <small class="muted">
                  设定 v{{ role.personaInfo?.version ?? 1 }} · 累计调用 {{ formatNumber(role.usage?.calls) }} 次
                </small>
              </div>
            </div>
            <span class="pill" :class="role.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'">
              {{ role.modelConfig?.status === 'configured' ? role.modelConfig.settings?.model || '模型已就绪' : '未配置模型' }}
            </span>
          </div>

          <p class="persona-excerpt">
            {{ role.persona ? role.persona.slice(0, 110) + (role.persona.length > 110 ? '…' : '') : '尚未填写角色设定。' }}
          </p>

          <div class="row">
            <button type="button" class="btn-primary" @click="openPrivateChat(role)">单独聊聊</button>
            <button type="button" @click="openMemory(role)">记忆书架</button>
            <button type="button" @click="openModelSettings(role)">模型配置</button>
            <button
              v-if="!studio.safeModeActive && !studio.isArchive"
              type="button"
              class="btn-quiet"
              @click="emit('edit-role', role)"
            >
              编辑设定
            </button>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.hero {
  background: linear-gradient(135deg, #fffdf8 0%, #f5efe2 100%);
  border-color: #dfd6c3;
}

.hero-title {
  font-size: 20px;
  font-weight: 660;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(84px, 1fr));
  gap: 10px;
}

.stat-box {
  background: rgba(255, 253, 248, 0.85);
  border: 1px solid var(--border-soft);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  text-align: center;
}

.stat-box strong {
  display: block;
  font-size: 20px;
  color: var(--accent-pine);
}

.stat-box span {
  font-size: 11.5px;
  color: var(--ink-secondary);
}

.role-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
}

.avatar {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--bg-pine);
  color: #f4ead2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 650;
  font-size: 16px;
}

.role-name {
  font-size: 16px;
  font-weight: 640;
}

.persona-excerpt {
  color: var(--ink-secondary);
  font-size: 13px;
  min-height: 42px;
}
</style>
