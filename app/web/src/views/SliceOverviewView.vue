<script setup lang="ts">
import {computed} from 'vue';
import {useRoute} from 'vue-router';
import {useStudioStore} from '@/stores/studio';

interface SliceMeta {
  title: string;
  description: string;
  capability: string;
}

const SLICE_INFO: Record<string, SliceMeta> = {
  groups: {
    title: '共同空间',
    description: '多角色共同空间与受控共享提案，只允许经明确审批的摘要跨范围共享。',
    capability: 'groups',
  },
  'web-study': {
    title: '网页阅读与学习',
    description: '离线优先的网页阅读计划与学习草稿切片，原始网页引用与摘要严格分离。',
    capability: 'web-study',
  },
  bili: {
    title: 'B 站窗口与视觉分镜',
    description: '受控的 B 站分镜取样与公开反馈预览确认机制（内置 sharp 分镜回退）。',
    capability: 'bili',
  },
  'proactive-contact': {
    title: '主动联系',
    description: '按角色冷却策略与本机预算运行的可控主动问候切片。',
    capability: 'proactive-contact',
  },
  'qq-onebot': {
    title: 'QQ / OneBot 接入',
    description: '可选外部消息渠道，支持受众核对、主人白名单与隔离安全边界。',
    capability: 'qq-onebot',
  },
};

const route = useRoute();
const studio = useStudioStore();

const sliceId = computed(() => String(route.params.sliceId ?? ''));
const meta = computed<SliceMeta>(() => SLICE_INFO[sliceId.value] ?? {
  title: sliceId.value || '扩展切片',
  description: '微内核可插拔业务切片。',
  capability: sliceId.value,
});
const enabled = computed(() => studio.hasCapability(meta.value.capability));
</script>

<template>
  <div class="stack-md">
    <section class="card stack-md">
      <div class="row-between">
        <div>
          <h2>{{ meta.title }}</h2>
          <p class="muted">{{ meta.description }}</p>
        </div>
        <span class="pill" :class="enabled ? 'pill-ok' : 'pill-warn'">
          {{ enabled ? '后端切片已挂载' : '当前实例未启用' }}
        </span>
      </div>

      <template v-if="sliceId === 'groups'">
        <div v-if="!studio.snapshot.groups.length" class="empty-state">暂无共同空间记录。</div>
        <div v-else class="stack-sm">
          <div v-for="g in studio.snapshot.groups" :key="g.scene_id" class="row-between item-row">
            <strong>{{ g.name || g.scene_id }}</strong>
            <span class="pill">{{ g.state || 'active' }}</span>
          </div>
        </div>
      </template>

      <template v-else-if="sliceId === 'qq-onebot'">
        <div v-if="!studio.snapshot.accounts.length" class="empty-state">尚未配置 QQ / OneBot 接入账号。</div>
        <div v-else class="stack-sm">
          <div v-for="acc in studio.snapshot.accounts" :key="acc.id" class="row-between item-row">
            <div>
              <strong>{{ acc.name }}</strong>
              <small class="muted mono"> · {{ acc.ws_url }}</small>
            </div>
            <span class="pill" :class="acc.status === 'connected' ? 'pill-ok' : 'pill'">
              {{ acc.status || 'disconnected' }}
            </span>
          </div>
        </div>
      </template>

      <p class="muted next-note">
        该可选切片的后端微内核与 IPC 契约（`studio-api.d.ts`）已全面就绪；完整交互面板将在 Vue 3 Phase V2 按切片逐一展开。
      </p>
    </section>
  </div>
</template>

<style scoped>
.item-row {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.next-note {
  font-size: 12.5px;
  padding-top: 8px;
  border-top: 1px solid var(--border-soft);
}
</style>
