<script setup lang="ts">
import {watch} from 'vue';
import {useRoute} from 'vue-router';
import CenterAgentStage from '@/components/spatial/CenterAgentStage.vue';
import LeftGlassWing from '@/components/spatial/LeftGlassWing.vue';
import RightGlassWing from '@/components/spatial/RightGlassWing.vue';
import type {RoleRecord} from '@/types/models';
import {useThemeStore, type CenterModule} from '@/stores/theme';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const route = useRoute();
const theme = useThemeStore();

/* 「聊天」页内的旧深链：/groups 打开共同空间，/bili、/study、/story 在主舞台展开对应模块 */
const MODULE_BY_PATH: Record<string, CenterModule> = {'/bili': 'bili', '/study': 'study', '/story': 'story'};

watch(
  () => route.path,
  path => {
    theme.stageMode = path === '/groups' ? 'groups' : 'private';
    const mod = MODULE_BY_PATH[path];
    if (mod) theme.activeModule = mod;
  },
  {immediate: true}
);
</script>

<template>
  <main class="spatial-shell">
    <LeftGlassWing />
    <CenterAgentStage @create-role="emit('create-role')" />
    <RightGlassWing @edit-role="emit('edit-role', $event)" />
  </main>
</template>

<style scoped>
.spatial-shell {
  position: relative;
  z-index: 1;
  width: 100%;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: stretch;
  gap: 12px;
  height: 100%;
  overflow: hidden;
}

@media (max-width: 760px) {
  .spatial-shell {
    gap: 8px;
  }
}
</style>
