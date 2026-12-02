<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref} from 'vue';
import {useRouter} from 'vue-router';
import AppSidebar from '@/components/AppSidebar.vue';
import AppTopbar from '@/components/AppTopbar.vue';
import RoleEditorDialog from '@/components/RoleEditorDialog.vue';
import type {RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';

const router = useRouter();
const studio = useStudioStore();

const editorOpen = ref(false);
const editingRole = ref<RoleRecord | null>(null);

const alertBanner = computed(() => {
  if (!studio.hostConnected) {
    return {
      tone: 'warn',
      title: '当前为独立浏览器预览态',
      detail: '未检测到 window.studio Electron 桥接。请通过 CONEST_WEB_DEV_URL=http://127.0.0.1:5173 启动 Electron 桌面窗口以连接真实本地资料库。',
    };
  }
  if (studio.safeModeActive) {
    return {
      tone: 'danger',
      title: '安全模式已启用（写操作与外部联网已锁定）',
      detail: studio.snapshot.safe?.reason || '当前仅允许查阅、停止运行或创建备份，可在「运行与维护」中退出。',
    };
  }
  if (studio.isIsolated) {
    return {
      tone: 'warn',
      title: '隔离恢复副本模式',
      detail: '当前资料为备份恢复生成的隔离副本，已自动关闭外部模型与渠道以防误操作或覆盖原档。',
    };
  }
  if (studio.externalBlocked) {
    return {
      tone: 'danger',
      title: '回合顺序完整性提醒',
      detail: '检测到需要核对的回合顺序记录，外部模型调用已暂停，请前往「运行与维护」查看详情。',
    };
  }
  return null;
});

function openCreateRole() {
  editingRole.value = null;
  editorOpen.value = true;
}

function openEditRole(role: RoleRecord) {
  editingRole.value = role;
  editorOpen.value = true;
}

onMounted(() => {
  studio.bindHostEvents(target => {
    if (target.kind === 'private' || target.page === 'chat') {
      void router.push('/chat');
    } else if (target.page === 'roles') {
      void router.push('/roles');
    } else if (target.page === 'memory') {
      void router.push('/memory');
    } else if (target.page === 'settings') {
      void router.push('/settings');
    } else if (target.kind === 'select' || target.page === 'family' || target.page === 'home') {
      void router.push('/home');
    }
  });
  void studio.refresh();
});

onUnmounted(() => {
  studio.disposeHostEvents();
});
</script>

<template>
  <div class="app-shell">
    <AppSidebar />

    <main class="app-main">
      <AppTopbar @create-role="openCreateRole" />

      <div v-if="alertBanner" class="banner" :class="`banner-${alertBanner.tone}`" role="status">
        <strong>{{ alertBanner.title }}</strong>
        <span>{{ alertBanner.detail }}</span>
      </div>

      <RouterView v-slot="{Component}">
        <component :is="Component" @create-role="openCreateRole" @edit-role="openEditRole" />
      </RouterView>
    </main>

    <div class="toast-stack" aria-live="polite">
      <div
        v-for="toast in studio.toasts"
        :key="toast.id"
        class="toast"
        :class="`toast-${toast.tone}`"
        @click="studio.dismissToast(toast.id)"
      >
        {{ toast.message }}
      </div>
    </div>

    <RoleEditorDialog :open="editorOpen" :role="editingRole" @close="editorOpen = false" />
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  min-height: 100vh;
}

.app-main {
  flex: 1;
  min-width: 0;
  padding: 24px 32px 40px;
}

.banner {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 12px 16px;
  border-radius: var(--radius-md);
  margin-bottom: 18px;
  font-size: 13px;
}

.banner-warn {
  background: var(--accent-amber-soft);
  border: 1px solid #e7cd9c;
  color: #6b4b1b;
}

.banner-danger {
  background: var(--accent-danger-soft);
  border: 1px solid #e7bab3;
  color: var(--accent-danger);
}

.toast-stack {
  position: fixed;
  right: 22px;
  bottom: 22px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  z-index: 80;
  max-width: 360px;
}

.toast {
  padding: 11px 15px;
  border-radius: var(--radius-md);
  background: var(--bg-pine);
  color: var(--ink-on-pine);
  box-shadow: var(--shadow-pop);
  font-size: 13px;
  cursor: pointer;
}

.toast-success {
  background: var(--accent-ok);
}

.toast-error {
  background: var(--accent-danger);
}
</style>
