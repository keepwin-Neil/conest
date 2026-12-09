<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {ChevronLeft, ChevronRight} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import JourneyRiver from '@/components/life/JourneyRiver.vue';
import LifeNotice from '@/components/life/LifeNotice.vue';
import LifeTimeline from '@/components/life/LifeTimeline.vue';
import type {LifeDaysPeriod} from '@/types/life';
import {useLifeStore} from '@/stores/life';
import {useStudioStore} from '@/stores/studio';
import {formatNumber} from '@/utils/format';

type Lens = 'journey' | LifeDaysPeriod;

const studio = useStudioStore();
const life = useLifeStore();
const lens = ref<Lens>('journey');

const lensOptions = [
  {value: 'journey' as const, label: '一生'},
  {value: 'year' as const, label: '年'},
  {value: 'month' as const, label: '月'},
  {value: 'week' as const, label: '周'},
];

const role = computed(() => studio.selectedRole);
const journey = computed(() => {
  const data = life.journey.data;
  return data && data.roleId === role.value?.id ? data : null;
});
const days = computed(() => life.days.data);
const daysEmpty = computed(() => !days.value || days.value.items.length === 0);

watch(
  () => [role.value?.id, studio.hostConnected, studio.previewDemo] as const,
  () => {
    life.reset();
    lens.value = 'journey';
    void life.loadJourney();
  },
  {immediate: true}
);

function pickLens(next: Lens) {
  lens.value = next;
  if (next !== 'journey') life.open(next, life.period === next ? life.offset : 0);
}

function openYear(year: number) {
  lens.value = 'year';
  life.open('year', new Date().getFullYear() - year);
}
</script>

<template>
  <div class="page life-page">
    <header class="life-head liquid-panel">
      <div class="head-inner">
        <CompanionAvatar v-if="role" :name="role.name" :seed="role.id" size="xl" />
        <div class="head-copy">
          <p class="eyebrow faint">一起走过的路</p>
          <h1>{{ role ? `${role.name}的一生` : '他的一生' }}</h1>
          <p v-if="journey" class="since">
            {{ journey.bornOn }} 来到这个家 · 一起走过
            <strong class="days mono">{{ formatNumber(journey.daysTogether) }}</strong> 天
          </p>
        </div>
        <SegmentedControl :model-value="lens" :options="lensOptions" class="lens" @update:model-value="pickLens" />
      </div>
    </header>

    <LifeNotice
      v-if="lens === 'journey' && life.journey.status !== 'ready'"
      :status="life.journey.status"
      :reason="life.journey.reason"
      what="「他的一生」"
      @retry="life.loadJourney()"
    />
    <section v-else-if="lens === 'journey' && journey" class="journey-wrap">
      <JourneyRiver :journey="journey" @open-year="openYear" />
    </section>

    <template v-else-if="lens !== 'journey'">
      <LifeNotice
        v-if="life.days.status !== 'ready'"
        :status="life.days.status"
        :reason="life.days.reason"
        what="这段日子"
        @retry="life.loadDays()"
      />
      <section v-else class="days-wrap">
        <div class="pager card">
          <button
            type="button"
            class="btn-quiet btn-icon"
            :disabled="!days?.hasOlder || life.days.loading"
            aria-label="更早"
            title="更早"
            @click="life.step(1)"
          >
            <ChevronLeft :size="16" />
          </button>
          <strong class="pager-label">{{ days?.label ?? '…' }}</strong>
          <button
            type="button"
            class="btn-quiet btn-icon"
            :disabled="life.offset === 0 || life.days.loading"
            aria-label="更近"
            title="更近"
            @click="life.step(-1)"
          >
            <ChevronRight :size="16" />
          </button>
        </div>

        <article v-if="days?.chronicle.length" class="chronicle card">
          <h3>这段日子</h3>
          <p>{{ days.chronicle.join('') }}</p>
        </article>

        <section class="card">
          <p v-if="daysEmpty" class="quiet faint">这段日子没有留下可核对的片段。</p>
          <LifeTimeline v-else :items="days!.items" />
        </section>
      </section>
    </template>
  </div>
</template>

<style scoped>
.life-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 980px;
  margin: 0 auto;
  width: 100%;
}

.life-head {
  padding: 28px 30px;
  overflow: hidden;
}

.life-head::after {
  content: '';
  position: absolute;
  z-index: 0;
  left: -60px;
  bottom: -140px;
  width: 340px;
  height: 340px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--accent-primary-soft) 0%, transparent 70%);
  pointer-events: none;
}

.head-inner {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
}

.head-copy {
  flex: 1;
  min-width: 220px;
}

.eyebrow {
  margin: 0;
  font-size: 12px;
  letter-spacing: 0.16em;
}

.head-copy h1 {
  margin: 4px 0 6px;
  font-family: var(--font-display);
  font-size: clamp(24px, 3vw, 34px);
  letter-spacing: 0.04em;
}

.since {
  margin: 0;
  color: var(--ink-secondary);
  font-size: 14px;
}

.days {
  font-size: 18px;
  color: var(--accent-primary);
}

.journey-wrap {
  padding: 4px 0 24px;
}

.days-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
}

.pager-label {
  font-family: var(--font-display);
  font-size: 16px;
}

.chronicle h3 {
  margin: 0 0 6px;
  font-size: 13px;
  letter-spacing: 0.1em;
  color: var(--ink-muted);
}

.chronicle p {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 16px;
  line-height: 1.85;
}

.quiet {
  margin: 0;
}
</style>
