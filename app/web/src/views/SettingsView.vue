<script setup lang="ts">
import {watch} from 'vue';
import {useRoute} from 'vue-router';
import RightStudioPanel from '@/components/spatial/RightStudioPanel.vue';
import {useThemeStore, type StudioSection} from '@/stores/theme';

const route = useRoute();
const theme = useThemeStore();

const SECTION_BY_ROUTE: Record<string, StudioSection> = {
  settings: 'models',
  contacts: 'contacts',
  accounts: 'accounts',
  runtime: 'runtime',
};

/* 旧深链 /contacts、/runtime 等直接打开对应分区 */
watch(
  () => route.name,
  name => {
    const section = typeof name === 'string' ? SECTION_BY_ROUTE[name] : undefined;
    if (section && name !== 'settings') theme.studioSection = section;
  },
  {immediate: true}
);
</script>

<template>
  <div class="page settings-page">
    <header class="page-head">
      <p class="eyebrow faint">模型、联系方式、账号与安全</p>
      <h1>工作台</h1>
    </header>
    <section class="liquid-panel settings-body">
      <div class="settings-inner">
        <RightStudioPanel />
      </div>
    </section>
  </div>
</template>

<style scoped>
.settings-page {
  max-width: 820px;
  margin: 0 auto;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.settings-body {
  padding: 18px 20px;
}

.settings-inner {
  position: relative;
  z-index: 1;
}
</style>
