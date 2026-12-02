<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch, type Component} from 'vue';
import {useRouter} from 'vue-router';
import {AnimatePresence, motion} from 'motion-v';
import {vAutoAnimate} from '@formkit/auto-animate/vue';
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
      label: theme.mode === 'dark' ? '切换为和纸浅色主题' : '切换为炭黑深色主题',
      hint: 'Theme',
      icon: theme.mode === 'dark' ? Sun : Moon,
      keywords: 'theme dark light 主题 深色 浅色 炭黑 和纸',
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
      label: studio.previewDemo ? '退出互动示例沙箱' : '开启互动示例沙箱',
      hint: 'Sandbox',
      icon: Plus,
      keywords: 'demo preview sandbox 示例 预览 互动',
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
  <AnimatePresence>
    <motion.div
      v-if="theme.commandPaletteOpen"
      key="palette-backdrop"
      class="palette-backdrop"
      :initial="{opacity: 0}"
      :animate="{opacity: 1}"
      :exit="{opacity: 0}"
      :transition="{duration: 0.15}"
      @click.self="theme.closeCommandPalette()"
    >
      <motion.div
        class="palette-panel"
        role="dialog"
        aria-modal="true"
        aria-label="快速命令面板"
        :initial="{opacity: 0, y: -14, scale: 0.96}"
        :animate="{opacity: 1, y: 0, scale: 1}"
        :exit="{opacity: 0, y: -8, scale: 0.97}"
        :transition="{type: 'spring', stiffness: 460, damping: 32}"
      >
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

        <div v-auto-animate="{duration: 150}" class="palette-list">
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
            <motion.span
              v-if="idx === activeIndex"
              layout-id="palette-active-bg"
              class="palette-active-bg"
              :transition="{type: 'spring', stiffness: 520, damping: 36}"
              aria-hidden="true"
            />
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

        <div class="palette-footer">
          <span class="faint"><span class="kbd">↑</span> <span class="kbd">↓</span> 移动</span>
          <span class="faint"><span class="kbd">↵</span> 执行</span>
        </div>
      </motion.div>
    </motion.div>
  </AnimatePresence>
</template>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: var(--bg-backdrop);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 12vh 20px 20px;
}

.palette-panel {
  width: min(560px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}

.palette-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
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
  max-height: 350px;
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
  position: relative;
  width: 100%;
  justify-content: space-between;
  border: none;
  box-shadow: none;
  background: transparent;
  padding: 8px 11px;
  min-height: 39px;
  border-radius: 8px;
  color: var(--ink-primary);
  font-weight: 480;
}

.palette-item:hover:not(:disabled) {
  background: transparent;
  border-color: transparent;
}

.palette-item.active {
  color: var(--accent-primary);
}

.palette-active-bg {
  position: absolute;
  inset: 0;
  border-radius: 8px;
  background: var(--bg-active);
  border: 1px solid var(--accent-primary-border);
  z-index: 0;
}

.palette-item-left,
.palette-item-right {
  position: relative;
  z-index: 1;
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

.palette-footer {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-canvas);
  font-size: 11.5px;
}
</style>
