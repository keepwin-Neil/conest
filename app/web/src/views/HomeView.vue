<script setup lang="ts">
import LivingEcosystemCanvas from '@/components/spatial/LivingEcosystemCanvas.vue';
import RightEcosystemPanel from '@/components/spatial/RightEcosystemPanel.vue';
import type {RoleRecord} from '@/types/models';

const emit = defineEmits<{(e: 'edit-role', role: RoleRecord): void}>();
</script>

<template>
  <div class="page home-page">
    <section class="liquid-panel living">
      <header class="page-head">
        <p class="eyebrow faint">客厅</p>
        <h1>家</h1>
      </header>
      <div class="living-body">
        <LivingEcosystemCanvas mode="living" />
      </div>
    </section>
    <aside class="liquid-panel household">
      <div class="household-inner">
        <RightEcosystemPanel @edit-role="emit('edit-role', $event)" />
      </div>
    </aside>
  </div>
</template>

<style scoped>
.home-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 16px;
  height: 100%;
  min-height: 0;
}

.living {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 22px 24px;
  min-height: 0;
}

.living > * {
  position: relative;
  z-index: 1;
}

.living-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.household {
  padding: 14px;
  overflow-y: auto;
  min-height: 0;
}

.household-inner {
  position: relative;
  z-index: 1;
}

@media (max-width: 1180px) {
  .home-page {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }

  .living {
    min-height: 560px;
  }
}
</style>
