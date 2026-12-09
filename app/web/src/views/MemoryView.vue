<script setup lang="ts">
import RightMemoryPanel from '@/components/spatial/RightMemoryPanel.vue';
import {useStudioStore} from '@/stores/studio';

const studio = useStudioStore();
</script>

<template>
  <div class="page memory-page">
    <header class="page-head">
      <p class="eyebrow faint">按原话、来源和版本核对</p>
      <h1>{{ studio.selectedRole ? `${studio.selectedRole.name}记得的事` : '记忆' }}</h1>
    </header>
    <section class="liquid-panel memory-shelf">
      <div class="shelf-inner">
        <RightMemoryPanel />
      </div>
    </section>
  </div>
</template>

<style scoped>
.memory-page {
  max-width: 820px;
  margin: 0 auto;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.memory-shelf {
  padding: 18px 20px;
}

.shelf-inner {
  position: relative;
  z-index: 1;
}
</style>
