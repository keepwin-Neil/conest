<script setup lang="ts">
import {computed} from 'vue';
import {FlaskConical, Pencil, Plus} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import type {RoleRecord} from '@/types/models';
import {useLifeStore} from '@/stores/life';
import {useStudioStore} from '@/stores/studio';

const emit = defineEmits<{
  (e: 'create-role'): void;
  (e: 'edit-role', role: RoleRecord): void;
}>();

const studio = useStudioStore();
const life = useLifeStore();

const canWrite = computed(
  () =>
    (studio.hostConnected || studio.previewDemo) && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

const companion = computed(() => studio.selectedRole);
const others = computed(() => studio.roles.filter(r => r.id !== companion.value?.id));

/** 只描述能核对的事实：时段称呼、所在房间或离家天数，不编造他在做什么。 */
const presence = computed(() => {
  const today = life.today.data;
  if (!today || today.roleId !== companion.value?.id) {
    return companion.value?.modelConfig?.status === 'configured' ? '在家' : '还没配置模型';
  }
  if (today.away) return `离家第 ${today.away.days} 天`;
  const place = today.whereabouts?.roomName || today.whereabouts?.placeName;
  return place ? `${today.period.label} · 在${place}` : today.period.label;
});

function pick(role: RoleRecord) {
  studio.selectRole(role.id, 'desktop');
}
</script>

<template>
  <div class="rail-companion">
    <section v-if="companion" class="companion-card glass-specular">
      <CompanionAvatar
        :name="companion.name"
        :seed="companion.id"
        size="md"
        :status="companion.modelConfig?.status === 'configured' ? 'ready' : 'warn'"
      />
      <div class="companion-meta rail-text">
        <strong>{{ companion.name }}</strong>
        <small class="faint">{{ presence }}</small>
      </div>
      <button
        v-if="canWrite"
        type="button"
        class="btn-quiet btn-icon edit-btn rail-text"
        title="编辑设定"
        aria-label="编辑设定"
        @click="emit('edit-role', companion)"
      >
        <Pencil :size="12" />
      </button>
    </section>
    <section v-else class="companion-card empty">
      <small class="faint rail-text">{{
        studio.hostConnected ? '家里还没有住进伙伴' : '浏览器预览没有真实数据'
      }}</small>
      <button
        v-if="!studio.hostConnected && !studio.previewDemo"
        type="button"
        class="btn-primary btn-sm"
        title="看看示例"
        aria-label="看看示例"
        @click="studio.togglePreviewDemo()"
      >
        <FlaskConical :size="13" />
        <span class="rail-text">看看示例</span>
      </button>
      <button
        v-else-if="canWrite"
        type="button"
        class="btn-primary btn-sm"
        title="迎来伙伴"
        aria-label="迎来伙伴"
        @click="emit('create-role')"
      >
        <Plus :size="13" />
        <span class="rail-text">迎来伙伴</span>
      </button>
    </section>

    <div v-if="others.length || canWrite" class="housemates" aria-label="切换伙伴">
      <button
        v-for="role in others"
        :key="role.id"
        type="button"
        class="mate"
        :title="`切换到 ${role.name}`"
        @click="pick(role)"
      >
        <CompanionAvatar :name="role.name" :seed="role.id" size="xs" />
      </button>
      <button
        v-if="canWrite && companion"
        type="button"
        class="mate add"
        title="迎来一位新伙伴"
        aria-label="迎来一位新伙伴"
        @click="emit('create-role')"
      >
        <Plus :size="12" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.rail-companion {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.companion-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border-radius: var(--radius-lg);
  background: var(--glass-pane-soft);
  border: 1px solid var(--glass-border);
}

.companion-card.empty {
  flex-direction: column;
  align-items: stretch;
  text-align: center;
}

.companion-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  line-height: 1.3;
}

.companion-meta strong {
  color: var(--ink-primary);
  font-size: 15px;
  font-family: var(--font-display);
}

.companion-meta small {
  font-size: 12px;
  line-height: 1.4;
}

.edit-btn {
  position: absolute;
  top: 6px;
  right: 6px;
  opacity: 0;
  transition: opacity 0.15s;
}

.companion-card:hover .edit-btn,
.edit-btn:focus-visible {
  opacity: 1;
}

.housemates {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 4px;
}

.mate {
  width: 28px;
  height: 28px;
  min-height: 28px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--glass-border);
  background: var(--glass-pane-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-muted);
  transition: transform 0.15s var(--ease-spring);
}

.mate:hover {
  transform: translateY(-2px);
}

/* 窄屏：跟随导航栏收成图标 */
@media (max-width: 980px) {
  .rail-text {
    display: none !important;
  }

  .companion-card {
    padding: 6px;
    background: transparent;
    border-color: transparent;
  }

  .housemates {
    flex-direction: column;
    padding: 0;
  }
}
</style>
