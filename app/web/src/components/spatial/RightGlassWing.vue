<script setup lang="ts">
import {AnimatePresence, motion} from 'motion-v';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import RightEcosystemPanel from './RightEcosystemPanel.vue';
import RightMemoryPanel from './RightMemoryPanel.vue';
import RightStudioPanel from './RightStudioPanel.vue';
import type {RoleRecord} from '@/types/models';
import {useChatStore} from '@/stores/chat';
import {useThemeStore} from '@/stores/theme';
import {computed} from 'vue';

const emit = defineEmits<{
  (e: 'edit-role', role: RoleRecord): void;
}>();

const theme = useThemeStore();
const chat = useChatStore();

const tabOptions = computed(() => [
  {
    value: 'memory' as const,
    label: '记忆',
    count: chat.candidates.length ? chat.candidates.length : undefined,
  },
  {value: 'ecosystem' as const, label: '生态'},
  {value: 'studio' as const, label: '工作台'},
]);
</script>

<template>
  <AnimatePresence>
    <motion.aside
      v-if="theme.rightWingOpen"
      key="right-glass-wing"
      class="right-wing liquid-panel"
      :initial="{opacity: 0, x: 24, scale: 0.98}"
      :animate="{opacity: 1, x: 0, scale: 1}"
      :exit="{opacity: 0, x: 24, scale: 0.98}"
      :transition="{type: 'spring', stiffness: 420, damping: 32}"
    >
      <header class="wing-tabs">
        <SegmentedControl v-model="theme.rightTab" :options="tabOptions" />
      </header>

      <div class="wing-scroll">
        <AnimatePresence mode="wait">
          <motion.div
            :key="theme.rightTab"
            :initial="{opacity: 0, y: 6}"
            :animate="{opacity: 1, y: 0}"
            :exit="{opacity: 0, y: -4}"
            :transition="{duration: 0.16}"
          >
            <RightMemoryPanel v-if="theme.rightTab === 'memory'" />
            <RightEcosystemPanel
              v-else-if="theme.rightTab === 'ecosystem'"
              @edit-role="emit('edit-role', $event)"
            />
            <RightStudioPanel v-else />
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.aside>
  </AnimatePresence>
</template>

<style scoped>
.right-wing {
  width: 324px;
  flex: 0 0 324px;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 13px 13px 14px;
  overflow: hidden;
}

.wing-tabs,
.wing-scroll {
  position: relative;
  z-index: 1;
}

.wing-tabs {
  display: flex;
  justify-content: center;
}

.wing-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

@media (max-width: 1100px) {
  .right-wing {
    position: fixed;
    top: 12px;
    right: 12px;
    bottom: 12px;
    z-index: 50;
    box-shadow: var(--glass-shadow-float);
  }
}
</style>
