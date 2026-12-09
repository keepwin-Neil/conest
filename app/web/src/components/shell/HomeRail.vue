<script setup lang="ts">
import {computed, watch} from 'vue';
import {useRoute} from 'vue-router';
import {motion} from 'motion-v';
import {
  Bookmark,
  FlaskConical,
  House,
  MessageCircle,
  Pause,
  Play,
  Search,
  Settings2,
  Sparkles,
  Sprout,
  Sun,
} from 'lucide-vue-next';
import RailCompanion from './RailCompanion.vue';
import type {RoleRecord} from '@/types/models';
import {useLifeStore} from '@/stores/life';
import {useStudioStore} from '@/stores/studio';
import {ATMOSPHERES, useThemeStore} from '@/stores/theme';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const route = useRoute();
const studio = useStudioStore();
const theme = useThemeStore();
const life = useLifeStore();

const NAV = [
  {to: '/today', name: 'today', label: '今天', icon: Sun},
  {to: '/life', name: 'life', label: '一生', icon: Sprout},
  {to: '/chat', name: 'chat', label: '聊天', icon: MessageCircle},
  {to: '/memory', name: 'memory', label: '记忆', icon: Bookmark},
  {to: '/home', name: 'home', label: '家', icon: House},
] as const;

/** 旧深链（/groups、/story 等）都归到「聊天」，/settings 一类归到「工作台」。 */
const activeSection = computed(() => {
  const section = route.meta.section;
  return typeof section === 'string' ? section : 'today';
});

watch(
  () => [studio.selectedRole?.id, studio.hostConnected, studio.previewDemo] as const,
  () => void life.loadToday(),
  {immediate: true}
);
</script>

<template>
  <aside class="home-rail liquid-panel" aria-label="共栖导航">
    <div class="rail-brand">
      <span class="seal" aria-hidden="true">
        <svg viewBox="0 0 28 28" width="18" height="18" fill="none">
          <path
            d="M6 14.5 14 7l8 7.5"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path d="M9 13v8h10v-8" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" opacity="0.6" />
          <circle cx="14" cy="17" r="2" fill="currentColor" />
        </svg>
      </span>
      <strong class="brand-name rail-text">共栖</strong>
      <button
        type="button"
        class="btn-quiet btn-icon rail-text search-btn"
        title="快捷指令 (Ctrl+K)"
        aria-label="快捷指令"
        @click="theme.openCommandPalette()"
      >
        <Search :size="14" />
      </button>
    </div>

    <RailCompanion @create-role="emit('create-role')" @edit-role="emit('edit-role', $event)" />

    <nav class="rail-nav">
      <RouterLink
        v-for="item in NAV"
        :key="item.name"
        :to="item.to"
        class="nav-item"
        :class="{active: activeSection === item.name}"
        :title="item.label"
      >
        <motion.span
          v-if="activeSection === item.name"
          layout-id="rail-active"
          class="nav-pill"
          :transition="{type: 'spring', stiffness: 460, damping: 34}"
          aria-hidden="true"
        />
        <component :is="item.icon" :size="17" class="nav-fg" />
        <span class="nav-fg rail-text">{{ item.label }}</span>
      </RouterLink>
    </nav>

    <footer class="rail-foot">
      <div class="atmos rail-text" role="group" aria-label="环境光场">
        <button
          v-for="env in ATMOSPHERES"
          :key="env.id"
          type="button"
          class="env-orb"
          :class="{active: theme.atmosphere === env.id}"
          :style="{background: env.swatch}"
          :title="`环境光场：${env.label}`"
          :aria-label="`切换环境光场：${env.label}`"
          @click="theme.setAtmosphere(env.id)"
        />
      </div>
      <div class="foot-actions">
        <button
          v-if="!studio.hostConnected"
          type="button"
          class="btn-quiet btn-icon"
          :title="studio.previewDemo ? '退出示例' : '开启示例'"
          @click="studio.togglePreviewDemo()"
        >
          <FlaskConical :size="15" />
        </button>
        <button
          v-if="studio.hostConnected"
          type="button"
          class="btn-quiet btn-icon"
          title="透明桌面伙伴"
          aria-label="透明桌面伙伴"
          @click="studio.openDesktopPets()"
        >
          <Sparkles :size="15" />
        </button>
        <button
          v-if="studio.hostConnected && !studio.isArchive"
          type="button"
          class="btn-quiet btn-icon"
          :title="studio.isPaused ? '恢复运行' : '暂停全部'"
          :aria-label="studio.isPaused ? '恢复运行' : '暂停全部'"
          @click="studio.toggleGlobalPause()"
        >
          <Play v-if="studio.isPaused" :size="15" />
          <Pause v-else :size="15" />
        </button>
        <RouterLink
          to="/settings"
          class="btn-quiet btn-icon foot-link"
          :class="{active: activeSection === 'settings'}"
          title="工作台：模型、联系与安全"
          aria-label="工作台"
        >
          <Settings2 :size="15" />
        </RouterLink>
      </div>
    </footer>
  </aside>
</template>

<style scoped>
.home-rail {
  position: relative;
  z-index: 2;
  flex: 0 0 212px;
  width: 212px;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 12px 12px;
}

.home-rail > * {
  position: relative;
  z-index: 1;
}

.rail-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
}

.seal {
  width: 32px;
  height: 32px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--cta-bg);
  color: var(--cta-ink);
  box-shadow: var(--cta-shadow);
  flex: none;
}

.brand-name {
  font-family: var(--font-display);
  font-size: 17px;
  letter-spacing: 0.08em;
  flex: 1;
}

.rail-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 4px;
}

.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 42px;
  padding: 0 14px;
  border-radius: var(--radius-md);
  color: var(--ink-secondary);
  text-decoration: none;
  font-size: 14.5px;
  font-weight: 520;
  letter-spacing: 0.06em;
  transition: color 0.15s;
}

.nav-item:hover {
  color: var(--ink-primary);
  background: var(--glass-hover);
}

.nav-item.active {
  color: var(--ink-primary);
  background: transparent;
}

.nav-pill {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--glass-active);
  border: 1px solid var(--glass-border-strong);
  box-shadow: var(--shadow-sm);
}

.nav-fg {
  position: relative;
  z-index: 1;
}

.rail-foot {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 4px 0;
  border-top: 1px solid var(--border-subtle);
}

.atmos {
  display: flex;
  gap: 8px;
}

.env-orb {
  flex: none;
  width: 18px;
  height: 18px;
  min-height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--glass-border-strong);
  transition: transform 0.15s var(--ease-spring);
}

.env-orb:hover {
  transform: scale(1.15);
}

.env-orb.active {
  box-shadow: 0 0 0 2px var(--accent-primary-ring);
}

.foot-actions {
  display: flex;
  gap: 4px;
}

.foot-link {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-secondary);
}

.foot-link.active {
  color: var(--accent-primary);
  background: var(--accent-primary-soft);
}

/* 窄屏：收成图标栏，内容区留给他 */
@media (max-width: 980px) {
  .home-rail {
    flex-basis: 64px;
    width: 64px;
    padding: 14px 8px 10px;
    align-items: center;
  }

  .rail-text {
    display: none !important;
  }

  .nav-item {
    justify-content: center;
    padding: 0;
    width: 44px;
  }

  .foot-actions {
    flex-direction: column;
  }

  .foot-link {
    margin-left: 0;
  }
}
</style>
