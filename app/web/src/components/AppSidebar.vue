<script setup lang="ts">
import {computed, type Component} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {
  Bell,
  BookMarked,
  BookOpen,
  Cpu,
  Feather,
  Globe,
  Home,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  Sun,
  Tv,
  Users,
  UsersRound,
} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import {useStudioStore} from '@/stores/studio';
import {useThemeStore} from '@/stores/theme';

interface NavItem {
  id: string;
  label: string;
  icon: Component;
  to: string;
  capability?: string;
}

const route = useRoute();
const router = useRouter();
const studio = useStudioStore();
const theme = useThemeStore();

const coreNav: NavItem[] = [
  {id: 'home', label: '家庭客厅', icon: Home, to: '/home'},
  {id: 'chat', label: '单独聊天', icon: MessageCircle, to: '/chat'},
  {id: 'roles', label: '伙伴们', icon: Users, to: '/roles'},
  {id: 'memory', label: '记忆书架', icon: BookMarked, to: '/memory'},
  {id: 'story', label: '故事工坊', icon: Feather, to: '/story'},
];

const optionalNav: NavItem[] = [
  {id: 'groups', label: '共同空间', icon: UsersRound, to: '/groups', capability: 'groups'},
  {id: 'web-study', label: '网页阅读', icon: BookOpen, to: '/study', capability: 'web-study'},
  {id: 'bili', label: 'B 站窗口', icon: Tv, to: '/bili', capability: 'bili'},
  {id: 'proactive-contact', label: '主动联系', icon: Bell, to: '/contacts', capability: 'proactive-contact'},
  {id: 'qq-onebot', label: 'QQ 接入', icon: Globe, to: '/accounts', capability: 'qq-onebot'},
];

const systemNav: NavItem[] = [
  {id: 'settings', label: '模型与能力', icon: Cpu, to: '/settings'},
  {id: 'runtime', label: '运行与安全', icon: ShieldCheck, to: '/runtime'},
];

const visibleOptionalNav = computed(() =>
  optionalNav.filter(item => !item.capability || studio.hasCapability(item.capability))
);

function isActive(to: string): boolean {
  return route.path === to;
}

function quickSwitchRole(roleId: string) {
  studio.selectRole(roleId, 'desktop');
  if (route.path === '/home' || route.path === '/roles') {
    void router.push('/chat');
  }
}
</script>

<template>
  <aside class="sidebar" :class="{collapsed: theme.sidebarCollapsed}">
    <div class="brand-row">
      <button type="button" class="brand-btn" title="回到家庭客厅" @click="router.push('/home')">
        <span class="brand-emblem" aria-hidden="true">
          <svg viewBox="0 0 28 28" width="22" height="22" fill="none">
            <rect x="3" y="3" width="22" height="22" rx="7" stroke="currentColor" stroke-width="2" opacity="0.35" />
            <circle cx="14" cy="14" r="5.5" stroke="currentColor" stroke-width="2.2" />
            <circle cx="14" cy="14" r="2" fill="currentColor" />
          </svg>
        </span>
        <span v-if="!theme.sidebarCollapsed" class="brand-copy">
          <strong class="brand-name">共栖</strong>
          <small class="brand-sub">CoNest Studio</small>
        </span>
      </button>

      <button
        type="button"
        class="btn-quiet btn-icon collapse-btn"
        :title="theme.sidebarCollapsed ? '展开侧栏' : '收起侧栏'"
        @click="theme.toggleSidebar()"
      >
        <PanelLeftOpen v-if="theme.sidebarCollapsed" :size="16" />
        <PanelLeftClose v-else :size="16" />
      </button>
    </div>

    <!-- Command Palette Trigger -->
    <button
      type="button"
      class="cmd-trigger"
      :title="theme.sidebarCollapsed ? '快速命令 (Ctrl+K)' : undefined"
      @click="theme.openCommandPalette()"
    >
      <Search :size="15" class="cmd-icon" />
      <template v-if="!theme.sidebarCollapsed">
        <span class="cmd-label">搜索或跳转...</span>
        <span class="kbd">⌘K</span>
      </template>
    </button>

    <!-- Quick Companion Switcher -->
    <div v-if="studio.roles.length" class="companion-rail" :class="{compact: theme.sidebarCollapsed}">
      <span v-if="!theme.sidebarCollapsed" class="nav-label">常驻伙伴</span>
      <div class="companion-avatars">
        <button
          v-for="role in studio.roles.slice(0, 6)"
          :key="role.id"
          type="button"
          class="companion-chip"
          :class="{active: studio.selectedRole?.id === role.id}"
          :title="role.name"
          @click="quickSwitchRole(role.id)"
        >
          <CompanionAvatar
            :name="role.name"
            :seed="role.id"
            size="xs"
            :status="role.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
          />
          <span v-if="!theme.sidebarCollapsed" class="chip-name">{{ role.name }}</span>
        </button>
      </div>
    </div>

    <nav class="side-nav" aria-label="共栖主导航">
      <section class="nav-group">
        <span v-if="!theme.sidebarCollapsed" class="nav-label">日常共处</span>
        <button
          v-for="item in coreNav"
          :key="item.id"
          type="button"
          class="nav-item"
          :title="theme.sidebarCollapsed ? item.label : undefined"
          :aria-current="isActive(item.to) ? 'page' : undefined"
          @click="router.push(item.to)"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.8" class="nav-icon" />
          <span v-if="!theme.sidebarCollapsed" class="nav-text">{{ item.label }}</span>
        </button>
      </section>

      <section v-if="visibleOptionalNav.length" class="nav-group">
        <span v-if="!theme.sidebarCollapsed" class="nav-label">扩展空间</span>
        <button
          v-for="item in visibleOptionalNav"
          :key="item.id"
          type="button"
          class="nav-item"
          :title="theme.sidebarCollapsed ? item.label : undefined"
          :aria-current="isActive(item.to) ? 'page' : undefined"
          @click="router.push(item.to)"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.8" class="nav-icon" />
          <span v-if="!theme.sidebarCollapsed" class="nav-text">{{ item.label }}</span>
        </button>
      </section>

      <section class="nav-group">
        <span v-if="!theme.sidebarCollapsed" class="nav-label">工作台与安全</span>
        <button
          v-for="item in systemNav"
          :key="item.id"
          type="button"
          class="nav-item"
          :title="theme.sidebarCollapsed ? item.label : undefined"
          :aria-current="isActive(item.to) ? 'page' : undefined"
          @click="router.push(item.to)"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.8" class="nav-icon" />
          <span v-if="!theme.sidebarCollapsed" class="nav-text">{{ item.label }}</span>
        </button>
      </section>
    </nav>

    <footer class="side-footer">
      <button
        type="button"
        class="theme-btn"
        :title="theme.mode === 'dark' ? '切换浅色主题' : '切换深色主题'"
        @click="theme.toggleTheme()"
      >
        <Sun v-if="theme.mode === 'dark'" :size="16" />
        <Moon v-else :size="16" />
        <span v-if="!theme.sidebarCollapsed">{{ theme.mode === 'dark' ? '瓷白浅色' : '夜墨深色' }}</span>
      </button>

      <div v-if="!theme.sidebarCollapsed" class="local-pill">
        <span class="status-dot" :class="studio.hostConnected ? 'dot-live' : 'dot-preview'" />
        <span>{{ studio.hostConnected ? '本地加密资料库已连接' : studio.previewDemo ? '示例预览模式' : '浏览器预览态' }}</span>
      </div>
    </footer>
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sidebar-width);
  flex: 0 0 var(--sidebar-width);
  height: 100vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 12px;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-subtle);
  transition: width 0.22s var(--ease-spring), flex-basis 0.22s var(--ease-spring);
  overflow: hidden;
}

.sidebar.collapsed {
  width: var(--sidebar-collapsed);
  flex-basis: var(--sidebar-collapsed);
  padding: 14px 10px;
}

.brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.collapsed .brand-row {
  flex-direction: column;
  gap: 8px;
}

.brand-btn {
  flex: 1;
  min-width: 0;
  justify-content: flex-start;
  padding: 4px 6px;
  border: none;
  background: transparent;
  box-shadow: none;
  gap: 10px;
}

.brand-btn:hover {
  background: var(--bg-hover);
}

.collapsed .brand-btn {
  justify-content: center;
  padding: 4px;
}

.brand-emblem {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  background: var(--accent-gradient);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  box-shadow: 0 4px 12px rgba(91, 91, 214, 0.28);
}

.brand-copy {
  display: flex;
  flex-direction: column;
  text-align: left;
  min-width: 0;
}

.brand-name {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1.15;
}

.brand-sub {
  font-size: 11px;
  color: var(--ink-muted);
  letter-spacing: 0.03em;
}

.collapse-btn {
  color: var(--ink-muted);
  flex: none;
}

.cmd-trigger {
  width: 100%;
  justify-content: flex-start;
  min-height: 36px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--ink-muted);
  font-size: 13px;
  font-weight: 460;
  box-shadow: var(--shadow-xs);
}

.cmd-trigger:hover {
  background: var(--bg-surface);
  border-color: var(--border-default);
  color: var(--ink-primary);
}

.collapsed .cmd-trigger {
  justify-content: center;
  padding: 0;
}

.cmd-label {
  flex: 1;
  text-align: left;
}

.cmd-icon {
  flex: none;
}

.companion-rail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-subtle);
}

.companion-avatars {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.companion-rail.compact .companion-avatars {
  flex-direction: column;
  align-items: center;
}

.companion-chip {
  min-height: 30px;
  padding: 3px 9px 3px 4px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-secondary);
  box-shadow: none;
}

.companion-rail.compact .companion-chip {
  padding: 3px;
}

.companion-chip:hover {
  border-color: var(--border-default);
  color: var(--ink-primary);
}

.companion-chip.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.chip-name {
  max-width: 78px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.side-nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 2px 0;
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ink-muted);
  padding: 0 10px 4px;
}

.nav-item {
  position: relative;
  width: 100%;
  justify-content: flex-start;
  min-height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 13.5px;
  font-weight: 500;
  box-shadow: none;
  gap: 10px;
}

.collapsed .nav-item {
  justify-content: center;
  padding: 0;
}

.nav-item:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.nav-item[aria-current='page'] {
  background: var(--bg-active);
  color: var(--accent-primary);
  font-weight: 600;
}

.nav-item[aria-current='page']::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--accent-primary);
}

.collapsed .nav-item[aria-current='page']::before {
  display: none;
}

.nav-icon {
  flex: none;
}

.nav-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.side-footer {
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.theme-btn {
  width: 100%;
  justify-content: flex-start;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-size: 13px;
  box-shadow: none;
}

.collapsed .theme-btn {
  justify-content: center;
  padding: 0;
}

.local-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--bg-subtle);
  font-size: 11.5px;
  color: var(--ink-secondary);
}

.dot-live {
  color: var(--status-ok);
}

.dot-preview {
  color: var(--status-warn);
}
</style>
