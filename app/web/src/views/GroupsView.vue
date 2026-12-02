<script setup lang="ts">
import {computed, onMounted, ref, watch} from 'vue';
import {Check, MessagesSquare, Plus, RotateCcw, Send, ShieldCheck, X} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatShortTime} from '@/utils/format';

interface GroupPost {
  id: string;
  actor_label: string;
  body: string;
  status: string;
  created: number;
}

interface GroupDetail {
  space: {scene_id: string; name?: string; state?: string};
  participants: Array<{role_id: string; name?: string; participating?: boolean}>;
  posts: GroupPost[];
}

interface ShareProposal {
  id: string;
  summary: string;
  state: string;
  revision: number;
  reviewHash?: string;
  role_id?: string;
}

const studio = useStudioStore();

const selectedSceneId = ref('');
const detail = ref<GroupDetail | null>(null);
const shares = ref<ShareProposal[]>([]);
const draft = ref('');
const targetRoleId = ref('');
const sending = ref(false);
const showCreate = ref(false);
const newGroupName = ref('');
const newGroupRoleIds = ref<string[]>([]);

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function selectGroup(sceneId: string) {
  selectedSceneId.value = sceneId;
  if (!sceneId || !hasStudioBridge()) {
    if (sceneId && studio.previewDemo) {
      const now = Date.now();
      detail.value = {
        space: {scene_id: sceneId, name: '周末咖啡与书单讨论', state: 'active'},
        participants: [
          {role_id: 'demo-fish', name: '小鲸鱼', participating: true},
          {role_id: 'demo-dragon', name: '阿龙', participating: true},
        ],
        posts: [
          {
            id: 'gp-1',
            actor_label: '小鲸鱼',
            body: '这周想推荐一本关于海洋建筑与风声的散文集，配手冲浅烘特别合适。',
            status: 'active',
            created: now - 42 * 60_000,
          },
          {
            id: 'gp-2',
            actor_label: '阿龙',
            body: '那我补一本系统设计相关的随笔，周日下午我们可以各聊二十分钟。',
            status: 'active',
            created: now - 35 * 60_000,
          },
        ],
      };
      shares.value = [];
      return;
    }
    detail.value = null;
    shares.value = [];
    return;
  }
  try {
    const [viewRes, shareRes] = await Promise.all([
      invokeStudio('group.view', {sceneId}) as unknown as Promise<GroupDetail>,
      invokeStudio('group.share.ownerList', {sceneId}).catch(() => []) as unknown as Promise<ShareProposal[]>,
    ]);
    detail.value = viewRes;
    shares.value = Array.isArray(shareRes) ? shareRes : [];
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取共同空间详情失败'), 'error');
  }
}

async function createGroup() {
  if (!newGroupName.value.trim() || !newGroupRoleIds.value.length) return;
  try {
    const res = (await invokeStudio('group.create', {
      name: newGroupName.value.trim(),
      roleIds: [...newGroupRoleIds.value],
    })) as {scene_id?: string};
    newGroupName.value = '';
    newGroupRoleIds.value = [];
    showCreate.value = false;
    await studio.refresh(true);
    if (res?.scene_id) await selectGroup(res.scene_id);
    studio.pushToast('已创建共同空间', 'success');
  } catch (error) {
    studio.pushToast(errorMessage(error, '创建共同空间失败'), 'error');
  }
}

async function sendGroupMessage() {
  if (!selectedSceneId.value || !draft.value.trim() || sending.value) return;
  sending.value = true;
  try {
    await invokeStudio('group.send', {
      sceneId: selectedSceneId.value,
      content: draft.value.trim(),
      targetRoleId: targetRoleId.value || null,
    });
    draft.value = '';
    await selectGroup(selectedSceneId.value);
  } catch (error) {
    studio.pushToast(errorMessage(error, '发言失败'), 'error');
  } finally {
    sending.value = false;
  }
}

async function withdrawPost(postId: string) {
  if (!selectedSceneId.value) return;
  try {
    await invokeStudio('group.post.withdraw', {sceneId: selectedSceneId.value, id: postId});
    studio.pushToast('已撤回该条共同空间发言', 'info');
    await selectGroup(selectedSceneId.value);
  } catch (error) {
    studio.pushToast(errorMessage(error, '撤回失败'), 'error');
  }
}

async function approveShare(item: ShareProposal) {
  if (!item.reviewHash) return;
  try {
    await invokeStudio('group.share.approve', {
      id: item.id,
      revision: item.revision,
      reviewHash: item.reviewHash,
    });
    studio.pushToast('已批准跨范围共享摘要', 'success');
    await selectGroup(selectedSceneId.value);
  } catch (error) {
    studio.pushToast(errorMessage(error, '批准共享失败'), 'error');
  }
}

async function revokeShare(id: string) {
  try {
    await invokeStudio('group.share.revoke', {id});
    studio.pushToast('已撤销该共享授权', 'info');
    await selectGroup(selectedSceneId.value);
  } catch (error) {
    studio.pushToast(errorMessage(error, '撤销共享失败'), 'error');
  }
}

function toggleRoleSelection(roleId: string) {
  if (newGroupRoleIds.value.includes(roleId)) {
    newGroupRoleIds.value = newGroupRoleIds.value.filter(id => id !== roleId);
  } else {
    newGroupRoleIds.value = [...newGroupRoleIds.value, roleId];
  }
}

watch(
  () => [studio.snapshot.groups.length, studio.previewDemo] as const,
  () => {
    const first = studio.snapshot.groups[0]?.scene_id;
    if (first && !selectedSceneId.value) void selectGroup(first);
  }
);

onMounted(() => {
  const first = studio.snapshot.groups[0]?.scene_id;
  if (first) void selectGroup(first);
});
</script>

<template>
  <div class="groups-page">
    <aside class="card stack-md">
      <div class="row-between">
        <div class="row">
          <h3>共同空间</h3>
          <span class="pill">{{ studio.snapshot.groups.length }}</span>
        </div>
        <button
          v-if="canWrite"
          type="button"
          class="btn-soft btn-sm"
          @click="showCreate = !showCreate"
        >
          <Plus :size="13" />
          <span>{{ showCreate ? '取消' : '新建' }}</span>
        </button>
      </div>

      <form v-if="showCreate" class="create-box stack-sm" @submit.prevent="createGroup">
        <input v-model="newGroupName" type="text" placeholder="共同空间名称..." required />
        <div class="stack-xs">
          <small class="faint">选择参与伙伴：</small>
          <div class="member-chips">
            <button
              v-for="role in studio.roles"
              :key="role.id"
              type="button"
              class="member-chip"
              :class="{selected: newGroupRoleIds.includes(role.id)}"
              @click="toggleRoleSelection(role.id)"
            >
              <CompanionAvatar :name="role.name" :seed="role.id" size="xs" />
              <span>{{ role.name }}</span>
            </button>
          </div>
        </div>
        <button type="submit" class="btn-primary btn-sm" :disabled="!newGroupRoleIds.length">
          创建空间
        </button>
      </form>

      <EmptyState
        v-if="!studio.snapshot.groups.length"
        :icon="MessagesSquare"
        compact
        title="暂无共同空间"
      />

      <div v-else class="stack-xs">
        <button
          v-for="g in studio.snapshot.groups"
          :key="g.scene_id"
          type="button"
          class="group-item"
          :class="{active: g.scene_id === selectedSceneId}"
          @click="selectGroup(g.scene_id)"
        >
          <span class="group-name">{{ g.name || g.scene_id }}</span>
          <span class="pill" :class="g.state === 'active' ? 'pill-ok' : ''">{{
            g.state || 'active'
          }}</span>
        </button>
      </div>
    </aside>

    <section class="card stack-md">
      <EmptyState
        v-if="!detail"
        :icon="MessagesSquare"
        title="选择一个共同空间"
        description="从左侧选择共同空间以查看公开互动记录、指定发言成员或审核跨范围共享提案。"
      />

      <template v-else>
        <div class="row-between">
          <div>
            <h3>{{ detail.space.name || detail.space.scene_id }}</h3>
            <small class="faint">
              成员：{{ detail.participants.map(p => p.name || p.role_id).join(' · ') || '暂无' }}
            </small>
          </div>
          <span class="pill pill-ok">
            <span class="status-dot" />
            <span>{{ detail.space.state || 'active' }}</span>
          </span>
        </div>

        <div class="posts-box">
          <div v-if="!detail.posts.length" class="center-note faint">空间内暂无发言。</div>
          <article v-for="post in detail.posts" :key="post.id" class="post-row">
            <CompanionAvatar :name="post.actor_label" :seed="post.actor_label" size="sm" />
            <div class="post-card">
              <div class="row-between">
                <strong>{{ post.actor_label }}</strong>
                <div class="row">
                  <small class="faint">{{ formatShortTime(post.created) }}</small>
                  <button
                    v-if="canWrite && post.status === 'active'"
                    type="button"
                    class="btn-quiet btn-sm"
                    @click="withdrawPost(post.id)"
                  >
                    <RotateCcw :size="12" />
                    <span>撤回</span>
                  </button>
                </div>
              </div>
              <p class="post-text">{{ post.status === 'active' ? post.body : '（已撤回）' }}</p>
            </div>
          </article>
        </div>

        <div v-if="canWrite" class="stack-sm">
          <div class="member-chips">
            <button
              type="button"
              class="member-chip"
              :class="{selected: targetRoleId === ''}"
              @click="targetRoleId = ''"
            >
              自动路由
            </button>
            <button
              v-for="p in detail.participants"
              :key="p.role_id"
              type="button"
              class="member-chip"
              :class="{selected: targetRoleId === p.role_id}"
              @click="targetRoleId = p.role_id"
            >
              @{{ p.name || p.role_id }}
            </button>
          </div>

          <div class="composer-bar">
            <input
              v-model="draft"
              type="text"
              class="topic-input"
              placeholder="在共同空间发言..."
              @keydown.enter.prevent="sendGroupMessage"
            />
            <button
              type="button"
              class="btn-primary btn-sm"
              :disabled="sending || !draft.trim()"
              @click="sendGroupMessage"
            >
              <Send :size="13" />
              <span>{{ sending ? '发送中...' : '发送' }}</span>
            </button>
          </div>
        </div>

        <section v-if="shares.length" class="stack-sm share-section">
          <div class="row">
            <ShieldCheck :size="15" class="accent-icon" />
            <h4>跨范围记忆共享提案（{{ shares.length }}）</h4>
          </div>
          <div v-for="s in shares" :key="s.id" class="share-row row-between">
            <div class="row">
              <span class="pill" :class="s.state === 'approved' ? 'pill-ok' : 'pill-warn'">{{
                s.state
              }}</span>
              <span class="share-text">{{ s.summary }}</span>
            </div>
            <div v-if="canWrite" class="row">
              <button
                v-if="s.state === 'pending' && s.reviewHash"
                type="button"
                class="btn-primary btn-sm"
                @click="approveShare(s)"
              >
                <Check :size="13" />
                <span>批准</span>
              </button>
              <button
                v-if="s.state === 'approved'"
                type="button"
                class="btn-danger btn-sm"
                @click="revokeShare(s.id)"
              >
                <X :size="13" />
                <span>撤销</span>
              </button>
            </div>
          </div>
        </section>
      </template>
    </section>
  </div>
</template>

<style scoped>
.groups-page {
  max-width: 1200px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.create-box {
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.member-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.member-chip {
  min-height: 28px;
  padding: 2px 10px 2px 5px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 12px;
  box-shadow: none;
}

.member-chip.selected {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.group-item {
  width: 100%;
  justify-content: space-between;
  border: 1px solid transparent;
  background: transparent;
  box-shadow: none;
  padding: 8px 10px;
}

.group-item:hover {
  background: var(--bg-hover);
}

.group-item.active {
  background: var(--bg-active);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.group-name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.posts-box {
  max-height: 400px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.center-note {
  text-align: center;
  padding: 26px;
  font-size: 13px;
}

.post-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.post-card {
  flex: 1;
  padding: 10px 13px;
  border-radius: 4px 14px 14px 14px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}

.post-text {
  margin-top: 4px;
  white-space: pre-wrap;
  font-size: 13.5px;
  line-height: 1.6;
}

.composer-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 5px 5px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-default);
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

.share-section {
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
}

.accent-icon {
  color: var(--accent-primary);
}

.share-row {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.share-text {
  font-size: 13px;
}

@media (max-width: 960px) {
  .groups-page {
    grid-template-columns: 1fr;
  }
}
</style>
