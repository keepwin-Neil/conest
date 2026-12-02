<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {AlertTriangle, ShieldAlert, Sparkles} from 'lucide-vue-next';
import AppSidebar from '@/components/AppSidebar.vue';
import AppTopbar from '@/components/AppTopbar.vue';
import RoleEditorDialog from '@/components/RoleEditorDialog.vue';
import CommandPalette from '@/components/ui/CommandPalette.vue';
import ToastContainer from '@/components/ui/ToastContainer.vue';
import type {RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {useThemeStore} from '@/stores/theme';

const route = useRoute();
const router = useRouter();
const studio = useStudioStore();
useThemeStore();

const editorOpen = ref(false);
const editingRole = ref<RoleRecord | null>(null);

const isFullHeightView = computed(() => route.path === '/chat');

const alertBanner = computed(() => {
  if (!studio.hostConnected && !studio.previewDemo) {
    return {
      tone: 'info',
      title: '当前处于独立浏览器预览模式',
      detail: '点右侧「开启互动示例」可直接体验客厅接话、流式私聊与记忆书架；启动 Electron 桌面端即可读写本机加密资料库。',
    };
  }
  if (studio.safeModeActive) {
    return {
      tone: 'danger',
      title: '安全模式已启用（写操作与外部联网已锁定）',
      detail: studio.snapshot.safe?.reason || '当前仅允许查阅、停止运行或创建备份，可在「运行与安全」中退出。',
    };
  }
  if (studio.isIsolated) {
    return {
      tone: 'warn',
      title: '隔离恢复副本模式',
      detail: '当前资料为备份恢复生成的隔离副本，已自动关闭外部模型与渠道以防覆盖原档。',
    };
  }
  if (studio.externalBlocked) {
    return {
      tone: 'danger',
      title: '回合顺序完整性提醒',
      detail: '检测到需要核对的回合顺序记录，外部模型调用已暂停，请前往「运行与安全」查看。',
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

    <div class="app-stage">
      <AppTopbar @create-role="openCreateRole" />

      <main class="app-content" :class="{'is-full-height': isFullHeightView}">
        <div v-if="alertBanner" class="banner" :class="`banner-${alertBanner.tone}`" role="status">
          <ShieldAlert v-if="alertBanner.tone === 'danger'" :size="17" class="banner-icon" />
          <AlertTriangle v-else-if="alertBanner.tone === 'warn'" :size="17" class="banner-icon" />
          <Sparkles v-else :size="17" class="banner-icon" />
          <div class="banner-copy">
            <strong>{{ alertBanner.title }}</strong>
            <span>{{ alertBanner.detail }}</span>
          </div>
          <button
            v-if="alertBanner.tone === 'info'"
            type="button"
            class="btn-primary btn-sm"
            @click="studio.togglePreviewDemo()"
          >
            开启互动示例
          </button>
        </div>

        <RouterView v-slot="{Component}">
          <Transition name="page-fade" mode="out-in">
            <component :is="Component" @create-role="openCreateRole" @edit-role="openEditRole" />
          </Transition>
        </RouterView>
      </main>
    </div>

    <ToastContainer />
    <CommandPalette @create-role="openCreateRole" />
    <RoleEditorDialog :open="editorOpen" :role="editingRole" @close="editorOpen = false" />
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  height: 100vh;
  width: 100vw;
  overflow: hidden;
  background: var(--bg-canvas);
}

.app-stage {
  flex: 1;
  min-width: 0;
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.app-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px 28px 44px;
}

.app-content.is-full-height {
  padding: 16px 20px 20px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.banner {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 16px;
  border-radius: var(--radius-md);
  margin-bottom: 18px;
  font-size: 13px;
}

.banner-icon {
  flex: none;
}

.banner-copy {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
}

.banner-info {
  background: var(--accent-primary-soft);
  border: 1px solid var(--accent-primary-border);
  color: var(--ink-primary);
}

.banner-info .banner-icon {
  color: var(--accent-primary);
}

.banner-warn {
  background: var(--status-warn-soft);
  border: 1px solid var(--status-warn-border);
  color: var(--status-warn);
}

.banner-danger {
  background: var(--status-danger-soft);
  border: 1px solid var(--status-danger-border);
  color: var(--status-danger);
}

@media (max-width: 720px) {
  .app-content {
    padding: 16px 16px 32px;
  }
}
</style>
