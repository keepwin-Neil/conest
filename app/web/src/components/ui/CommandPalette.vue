<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch, type Component} from 'vue';
import {useRouter} from 'vue-router';
import {
  Activity,
  Bell,
  BookMarked,
  BookOpen,
  Cpu,
  Feather,
  Globe,
  Home,
  MessageCircle,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  Tv,
  UserPlus,
  Users,
  UsersRound,
} from 'lucide-vue-next';
import {useStudioStore} from '@/stores/studio';
import {useThemeStore} from '@/stores/theme';

interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: Component;
  keywords?: string;
  run: () => void;
}

const emit = defineEmits<{
  (e: 'create-role'): void;
}>();

const router = useRouter();
const studio = useStudioStore();
const theme = useThemeStore();

const query = ref('');
const activeIndex = ref(0);
const inputEl = ref<HTMLInputElement | null>(null);

const allActions = computed<PaletteAction[]>(() => {
  const nav: PaletteAction[] = [
    {id: 'nav-home', group: '前往页面', label: '家庭客厅', hint: 'Home', icon: Home, keywords: 'home family 客厅', run: () => void router.push('/home')},
    {id: 'nav-chat', group: '前往页面', label: '单独聊天', hint: 'Chat', icon: MessageCircle, keywords: 'chat 私聊 对话', run: () => void router.push('/chat')},
    {id: 'nav-roles', group: '前往页面', label: '伙伴们', hint: 'Companions', icon: Users, keywords: 'roles 角色 设定', run: () => void router.push('/roles')},
    {id: 'nav-memory', group: '前往页面', label: '记忆书架', hint: 'Memory', icon: BookMarked, keywords: 'memory 溯源 记忆', run: () => void router.push('/memory')},
    {id: 'nav-story', group: '前往页面', label: '故事工坊', hint: 'Story', icon: Feather, keywords: 'story 创作 稿件', run: () => void router.push('/story')},
    {id: 'nav-groups', group: '前往页面', label: '共同空间', hint: 'Spaces', icon: UsersRound, keywords: 'groups 群 空间', run: () => void router.push('/groups')},
    {id: 'nav-study', group: '前往页面', label: '网页阅读', hint: 'Study', icon: BookOpen, keywords: 'study web 阅读', run: () => void router.push('/study')},
    {id: 'nav-bili', group: '前往页面', label: 'B 站窗口', hint: 'Bilibili', icon: Tv, keywords: 'bili 视频 观影', run: () => void router.push('/bili')},
    {id: 'nav-contacts', group: '前往页面', label: '主动联系', hint: 'Contact', icon: Bell, keywords: 'contact 联系 勿扰', run: () => void router.push('/contacts')},
    {id: 'nav-accounts', group: '前往页面', label: 'QQ 接入', hint: 'OneBot', icon: Globe, keywords: 'qq onebot 渠道', run: () => void router.push('/accounts')},
    {id: 'nav-settings', group: '前往页面', label: '模型与能力', hint: 'Settings', icon: Cpu, keywords: 'settings model api 密钥', run: () => void router.push('/settings')},
    {id: 'nav-runtime', group: '前往页面', label: '运行与安全维护', hint: 'Safety', icon: Activity, keywords: 'runtime backup safe 安全 备份', run: () => void router.push('/runtime')},
  ];

  const roleSwitches: PaletteAction[] = studio.roles.map(role => ({
    id: `role-${role.id}`,
    group: '切换当前伙伴',
    label: `切换到「${role.name}」并进入私聊`,
    hint: role.modelConfig?.status === 'configured' ? role.modelConfig.settings?.model || '就绪' : '未配置模型',
    icon: Sparkles,
    keywords: `${role.name} role switch`,
    run: () => {
      studio.selectRole(role.id, 'desktop');
      void router.push('/chat');
    },
  }));

  const quick: PaletteAction[] = [
    {
      id: 'act-theme',
      group: '快捷操作',
      label: theme.mode === 'dark' ? '切换为瓷白浅色主题' : '切换为夜墨深色主题',
      hint: 'Theme',
      icon: theme.mode === 'dark' ? Sun : Moon,
      keywords: 'theme dark light 主题 深色 浅色',
      run: () => theme.toggleTheme(),
    },
  ];

  if (studio.hostConnected && !studio.safeModeActive && !studio.isArchive) {
    quick.unshift({
      id: 'act-new-role',
      group: '快捷操作',
      label: '新建一位伙伴',
      hint: 'New',
      icon: UserPlus,
      keywords: 'create new role 新建 伙伴',
      run: () => emit('create-role'),
    });
  }

  if (studio.hostConnected) {
    quick.push({
      id: 'act-pets',
      group: '快捷操作',
      label: '打开轻量透明桌面伙伴',
      hint: 'Pet',
      icon: Sparkles,
      keywords: 'pet 桌宠 桌面伙伴',
      run: () => void studio.openDesktopPets(),
    });
  } else {
    quick.push({
      id: 'act-demo',
      group: '快捷操作',
      label: studio.previewDemo ? '退出浏览器示例数据' : '载入浏览器示例数据预览',
      hint: 'Preview',
      icon: Plus,
      keywords: 'demo preview 示例 预览',
      run: () => studio.togglePreviewDemo(),
    });
  }

  return [...quick, ...roleSwitches, ...nav];
});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return allActions.value;
  return allActions.value.filter(item =>
    `${item.label} ${item.group} ${item.hint ?? ''} ${item.keywords ?? ''}`.toLowerCase().includes(q)
  );
});

watch(
  () => theme.commandPaletteOpen,
  async open => {
    if (open) {
      query.value = '';
      activeIndex.value = 0;
      await nextTick();
      inputEl.value?.focus();
    }
  }
);

watch(filtered, list => {
  if (activeIndex.value >= list.length) activeIndex.value = 0;
});

function execute(item: PaletteAction) {
  theme.closeCommandPalette();
  item.run();
}

function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (theme.commandPaletteOpen) theme.closeCommandPalette();
    else theme.openCommandPalette();
    return;
  }
  if (!theme.commandPaletteOpen) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    theme.closeCommandPalette();
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (filtered.value.length) activeIndex.value = (activeIndex.value + 1) % filtered.value.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (filtered.value.length) {
      activeIndex.value = (activeIndex.value - 1 + filtered.value.length) % filtered.value.length;
    }
  } else if (event.key === 'Enter') {
    const target = filtered.value[activeIndex.value];
    if (target) {
      event.preventDefault();
      execute(target);
    }
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown));
onUnmounted(() => window.removeEventListener('keydown', onGlobalKeydown));
</script>

<template>
  <div v-if="theme.commandPaletteOpen" class="palette-backdrop" @click.self="theme.closeCommandPalette()">
    <div class="palette-panel" role="dialog" aria-modal="true" aria-label="快速命令面板">
      <div class="palette-input-row">
        <Search :size="17" class="faint" />
        <input
          ref="inputEl"
          v-model="query"
          type="text"
          class="palette-input"
          placeholder="搜索页面、切换伙伴、切换主题或执行快捷操作..."
        />
        <span class="kbd">ESC</span>
      </div>

      <div class="palette-list">
        <div v-if="!filtered.length" class="palette-empty">未找到匹配指令</div>
        <button
          v-for="(item, idx) in filtered"
          :key="item.id"
          type="button"
          class="palette-item"
          :class="{active: idx === activeIndex}"
          @mouseenter="activeIndex = idx"
          @click="execute(item)"
        >
          <span class="palette-item-left">
            <component :is="item.icon" :size="16" :stroke-width="1.8" class="palette-icon" />
            <span>{{ item.label }}</span>
          </span>
          <span class="palette-item-right">
            <span class="palette-group">{{ item.group }}</span>
            <span v-if="item.hint" class="kbd">{{ item.hint }}</span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: var(--bg-backdrop);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 12vh 20px 20px;
  animation: fade-in 0.14s var(--ease-smooth);
}

.palette-panel {
  width: min(580px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
  animation: pop-in 0.18s var(--ease-spring);
}

.palette-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.palette-input {
  border: none !important;
  box-shadow: none !important;
  background: transparent !important;
  padding: 0 !important;
  font-size: 14.5px;
}

.palette-list {
  max-height: 360px;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.palette-empty {
  padding: 28px 12px;
  text-align: center;
  color: var(--ink-muted);
  font-size: 13px;
}

.palette-item {
  width: 100%;
  justify-content: space-between;
  border: none;
  box-shadow: none;
  background: transparent;
  padding: 8px 10px;
  min-height: 38px;
  border-radius: 9px;
  color: var(--ink-primary);
  font-weight: 480;
}

.palette-item:hover:not(:disabled),
.palette-item.active {
  background: var(--bg-active);
  color: var(--accent-primary);
}

.palette-item-left,
.palette-item-right {
  display: inline-flex;
  align-items: center;
  gap: 9px;
}

.palette-icon {
  opacity: 0.85;
  flex: none;
}

.palette-group {
  font-size: 11.5px;
  color: var(--ink-muted);
}
</style>
