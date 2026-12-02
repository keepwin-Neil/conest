<script setup lang="ts">
import {computed} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {useStudioStore} from '@/stores/studio';

interface NavItem {
  id: string;
  label: string;
  icon: string;
  to: string;
  capability?: string;
}

const route = useRoute();
const router = useRouter();
const studio = useStudioStore();

const coreNav: NavItem[] = [
  {id: 'home', label: '家庭客厅', icon: '⌂', to: '/home'},
  {id: 'roles', label: '伙伴们', icon: '◉', to: '/roles'},
  {id: 'chat', label: '单独聊天', icon: '☷', to: '/chat'},
  {id: 'memory', label: '记忆书架', icon: '⌘', to: '/memory'},
  {id: 'story', label: '故事工坊', icon: '◇', to: '/story'},
];

const optionalNav: NavItem[] = [
  {id: 'groups', label: '共同空间', icon: '◎', to: '/groups', capability: 'groups'},
  {id: 'web-study', label: '网页阅读', icon: '▤', to: '/study', capability: 'web-study'},
  {id: 'bili', label: 'B 站窗口', icon: '▷', to: '/bili', capability: 'bili'},
  {id: 'proactive-contact', label: '主动联系', icon: '◴', to: '/contacts', capability: 'proactive-contact'},
  {id: 'qq-onebot', label: 'QQ 接入', icon: '⌁', to: '/accounts', capability: 'qq-onebot'},
];

const systemNav: NavItem[] = [
  {id: 'settings', label: '模型与用量', icon: '⚙', to: '/settings'},
  {id: 'runtime', label: '运行与维护', icon: '▣', to: '/runtime'},
];

const visibleOptionalNav = computed(() =>
  optionalNav.filter(item => !item.capability || studio.hasCapability(item.capability))
);

const enabledCapCount = computed(() =>
  Object.values(studio.capabilities).filter(Boolean).length
);

function isActive(to: string): boolean {
  return route.path === to;
}
</script>

<template>
  <aside class="sidebar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">⌂</span>
      <div>
        <div class="brand-name">共栖</div>
        <small class="brand-sub">AI 生活工作台</small>
      </div>
    </div>
    <p class="side-caption">各有故事，也能相遇</p>

    <nav class="side-nav" aria-label="共栖主导航">
      <section class="nav-group">
        <span class="nav-label">日常共处</span>
        <button
          v-for="item in coreNav"
          :key="item.id"
          type="button"
          class="nav-item"
          :aria-current="isActive(item.to) ? 'page' : undefined"
          @click="router.push(item.to)"
        >
          <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>
          <span>{{ item.label }}</span>
        </button>
      </section>

      <section v-if="visibleOptionalNav.length" class="nav-group">
        <span class="nav-label">可选切片</span>
        <button
          v-for="item in visibleOptionalNav"
          :key="item.id"
          type="button"
          class="nav-item"
          :aria-current="isActive(item.to) ? 'page' : undefined"
          @click="router.push(item.to)"
        >
          <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>
          <span>{{ item.label }}</span>
        </button>
      </section>

      <section class="nav-group">
        <span class="nav-label">系统与安全</span>
        <button
          v-for="item in systemNav"
          :key="item.id"
          type="button"
          class="nav-item"
          :aria-current="isActive(item.to) ? 'page' : undefined"
          @click="router.push(item.to)"
        >
          <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>
          <span>{{ item.label }}</span>
        </button>
      </section>
    </nav>

    <footer class="side-footer">
      <div class="local-indicator">
        <span class="local-dot" :class="{offline: !studio.hostConnected}"></span>
        <span>{{ studio.hostConnected ? '记录保存在本机' : '浏览器预览模式' }}</span>
      </div>
      <small class="side-meta">
        Vue 3 工作台
        <template v-if="enabledCapCount"> · {{ enabledCapCount }} 项模块已挂载</template>
      </small>
    </footer>
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sidebar-width);
  flex: 0 0 var(--sidebar-width);
  display: flex;
  flex-direction: column;
  height: 100vh;
  position: sticky;
  top: 0;
  padding: 22px 14px 14px;
  background: var(--bg-pine);
  border-right: 1px solid var(--border-pine);
  color: var(--ink-on-pine);
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 0 6px;
}

.brand-mark {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: #e7d6ae;
  color: #294136;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  flex: none;
}

.brand-name {
  font-size: 20px;
  font-weight: 680;
  letter-spacing: 0.12em;
  line-height: 1.2;
}

.brand-sub {
  display: block;
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--ink-on-pine-muted);
}

.side-caption {
  margin: 12px 6px 16px;
  font-size: 12px;
  color: var(--ink-on-pine-muted);
}

.side-nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 2px 2px 10px;
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.nav-label {
  font-size: 10.5px;
  letter-spacing: 0.12em;
  color: #9cb3a5;
  padding: 2px 10px 4px;
}

.nav-item {
  width: 100%;
  justify-content: flex-start;
  min-height: 36px;
  padding: 6px 10px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: #e2ebe1;
  font-size: 13.5px;
}

.nav-item:hover:not(:disabled) {
  background: var(--bg-pine-hover);
  color: #fffdf8;
}

.nav-item[aria-current='page'] {
  background: var(--bg-pine-active);
  color: #1f392e;
  box-shadow: inset 3px 0 0 var(--accent-amber);
  font-weight: 620;
}

.nav-icon {
  width: 22px;
  text-align: center;
  flex: none;
}

.side-footer {
  border-top: 1px solid var(--border-pine);
  padding: 12px 6px 2px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.local-indicator {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: #d7e2d4;
}

.local-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #67c587;
}

.local-dot.offline {
  background: #dfb05d;
}

.side-meta {
  font-size: 11px;
  color: #9bb1a3;
}
</style>
