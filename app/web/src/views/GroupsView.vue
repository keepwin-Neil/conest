<script setup lang="ts">
import {computed, onMounted, ref} from 'vue';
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

onMounted(() => {
  const first = studio.snapshot.groups[0]?.scene_id;
  if (first) void selectGroup(first);
});
</script>

<template>
  <div class="groups-layout">
    <aside class="card stack-md">
      <div class="row-between">
        <h3>共同空间（{{ studio.snapshot.groups.length }}）</h3>
        <button v-if="canWrite" type="button" class="mini-btn" @click="showCreate = !showCreate">
          {{ showCreate ? '取消' : '＋ 新建' }}
        </button>
      </div>

      <form v-if="showCreate" class="create-box stack-sm" @submit.prevent="createGroup">
        <input v-model="newGroupName" type="text" placeholder="共同空间名称" required />
        <div class="stack-sm">
          <small class="muted">选择参与伙伴：</small>
          <label v-for="role in studio.roles" :key="role.id" class="check-row">
            <input
              type="checkbox"
              :checked="newGroupRoleIds.includes(role.id)"
              @change="toggleRoleSelection(role.id)"
            />
            <span>{{ role.name }}</span>
          </label>
        </div>
        <button type="submit" class="btn-primary mini-btn" :disabled="!newGroupRoleIds.length">创建空间</button>
      </form>

      <div v-if="!studio.snapshot.groups.length" class="muted">暂无共同空间。</div>
      <div v-else class="stack-sm">
        <button
          v-for="g in studio.snapshot.groups"
          :key="g.scene_id"
          type="button"
          class="group-item"
          :class="{active: g.scene_id === selectedSceneId}"
          @click="selectGroup(g.scene_id)"
        >
          <span>{{ g.name || g.scene_id }}</span>
          <span class="pill">{{ g.state || 'active' }}</span>
        </button>
      </div>
    </aside>

    <section class="card stack-md">
      <div v-if="!detail" class="empty-state">请从左侧选择一个共同空间查看公开记录与共享提案。</div>
      <template v-else>
        <div class="row-between">
          <div>
            <h3>{{ detail.space.name || detail.space.scene_id }}</h3>
            <small class="muted">
              成员：{{ detail.participants.map(p => p.name || p.role_id).join('、') || '暂无' }}
            </small>
          </div>
          <span class="pill pill-ok">{{ detail.space.state || 'active' }}</span>
        </div>

        <div class="posts-box">
          <div v-if="!detail.posts.length" class="muted center-note">空间内暂无发言。</div>
          <article v-for="post in detail.posts" :key="post.id" class="post-card">
            <div class="row-between">
              <strong>{{ post.actor_label }}</strong>
              <div class="row">
                <small class="muted">{{ formatShortTime(post.created) }}</small>
                <button
                  v-if="canWrite && post.status === 'active'"
                  type="button"
                  class="btn-quiet mini-btn"
                  @click="withdrawPost(post.id)"
                >
                  撤回
                </button>
              </div>
            </div>
            <p class="post-text">{{ post.status === 'active' ? post.body : '（已撤回）' }}</p>
          </article>
        </div>

        <div v-if="canWrite" class="row">
          <select v-model="targetRoleId" class="target-sel" aria-label="指定回复伙伴">
            <option value="">自动路由</option>
            <option v-for="p in detail.participants" :key="p.role_id" :value="p.role_id">
              @{{ p.name || p.role_id }}
            </option>
          </select>
          <input
            v-model="draft"
            type="text"
            class="flex-1"
            placeholder="在共同空间发言..."
            @keydown.enter.prevent="sendGroupMessage"
          />
          <button type="button" class="btn-primary" :disabled="sending || !draft.trim()" @click="sendGroupMessage">
            {{ sending ? '发送中...' : '发送' }}
          </button>
        </div>

        <section v-if="shares.length" class="stack-sm">
          <h4>跨范围记忆共享提案（{{ shares.length }}）</h4>
          <div v-for="s in shares" :key="s.id" class="share-row row-between">
            <div>
              <span class="pill" :class="s.state === 'approved' ? 'pill-ok' : 'pill-warn'">{{ s.state }}</span>
              <span class="share-text">{{ s.summary }}</span>
            </div>
            <div v-if="canWrite" class="row">
              <button
                v-if="s.state === 'pending' && s.reviewHash"
                type="button"
                class="btn-primary mini-btn"
                @click="approveShare(s)"
              >
                批准
              </button>
              <button
                v-if="s.state === 'approved'"
                type="button"
                class="btn-danger mini-btn"
                @click="revokeShare(s.id)"
              >
                撤销
              </button>
            </div>
          </div>
        </section>
      </template>
    </section>
  </div>
</template>

<style scoped>
.groups-layout {
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.create-box {
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.check-row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
}

.group-item {
  width: 100%;
  justify-content: space-between;
  border-color: var(--border-soft);
}

.group-item.active {
  background: var(--bg-subtle);
  border-color: var(--accent-pine);
  font-weight: 600;
}

.posts-box {
  max-height: 360px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.center-note {
  text-align: center;
  padding: 20px;
}

.post-card {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-paper);
  border: 1px solid var(--border-soft);
}

.post-text {
  margin-top: 4px;
  white-space: pre-wrap;
}

.target-sel {
  width: 150px;
  flex: none;
}

.flex-1 {
  flex: 1;
}

.mini-btn {
  min-height: 28px;
  padding: 0 10px;
  font-size: 12px;
}

.share-row {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.share-text {
  margin-left: 8px;
  font-size: 13px;
}

@media (max-width: 960px) {
  .groups-layout {
    grid-template-columns: 1fr;
  }
}
</style>
