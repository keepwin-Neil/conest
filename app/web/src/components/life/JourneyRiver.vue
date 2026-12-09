<script setup lang="ts">
import {LIFE_KINDS} from '@/constants/lifeKinds';
import type {LifeJourney, LifeJourneyYear} from '@/types/life';

const props = defineProps<{journey: LifeJourney}>();
const emit = defineEmits<{(e: 'open-year', year: number): void}>();

function total(year: LifeJourneyYear) {
  return LIFE_KINDS.reduce((sum, meta) => sum + (year.counts[meta.kind] ?? 0), 0);
}

function share(year: LifeJourneyYear, kind: keyof LifeJourneyYear['counts']) {
  const limit = Math.max(1, props.journey.countLimit);
  return `${Math.round(((year.counts[kind] ?? 0) / limit) * 100)}%`;
}
</script>

<template>
  <ol class="river">
    <li v-for="year in journey.years" :key="year.year" class="year" :class="{empty: year.empty}">
      <div class="year-mark">
        <span class="year-num">{{ year.year }}</span>
        <span class="node" aria-hidden="true" />
      </div>
      <article class="year-card card">
        <header class="row-between">
          <h3>{{ year.label }}</h3>
          <button v-if="!year.empty" type="button" class="btn-quiet btn-sm" @click="emit('open-year', year.year)">
            翻开这一年
          </button>
        </header>
        <p v-if="year.empty" class="faint quiet">这一年没有留下可核对的片段。</p>
        <template v-else>
          <ul v-if="year.highlights.length" class="highlights">
            <li v-for="(h, i) in year.highlights" :key="i">{{ h }}</li>
          </ul>
          <div class="counts" :aria-label="`这一年展示了 ${total(year)} 段片段`">
            <div v-for="meta in LIFE_KINDS" :key="meta.kind" class="count" :style="{'--tint': meta.tint}">
              <span class="count-label"><component :is="meta.icon" :size="12" /> {{ meta.label }}</span>
              <span class="bar"><span :style="{width: share(year, meta.kind)}" /></span>
              <span class="num mono">{{ year.counts[meta.kind] ?? 0 }}</span>
            </div>
          </div>
        </template>
      </article>
    </li>
    <li class="year origin">
      <div class="year-mark">
        <span class="year-num">起点</span>
        <span class="node seed" aria-hidden="true" />
      </div>
      <p class="origin-copy">
        {{ journey.bornOn }}，{{ journey.name }}来到这个家。<span v-if="journey.hasEarlier" class="faint"
          >更早的年份暂未展开。</span
        >
      </p>
    </li>
  </ol>
  <p class="footnote faint">每类最多展示 {{ journey.countLimit }} 段，数字是展示条数，不是全年总数。</p>
</template>

<style scoped>
.river {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.year {
  display: grid;
  grid-template-columns: 76px 1fr;
  gap: 14px;
  position: relative;
  padding-bottom: 18px;
}

.year::before {
  content: '';
  position: absolute;
  left: 69px;
  top: 14px;
  bottom: -4px;
  width: 2px;
  background: linear-gradient(var(--accent-primary-border), var(--border-subtle));
}

.year.origin::before {
  display: none;
}

.year-mark {
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 10px;
}

.year-num {
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.node {
  width: 12px;
  height: 12px;
  margin-top: 4px;
  margin-right: -3px;
  border-radius: 50%;
  background: var(--accent-primary);
  box-shadow: 0 0 0 4px var(--accent-primary-soft);
  flex: none;
  position: relative;
  z-index: 1;
}

.node.seed {
  background: var(--accent-warm);
  box-shadow: 0 0 0 4px var(--accent-warm-soft);
}

.year.empty .node {
  background: var(--border-strong);
  box-shadow: none;
}

.year-card h3 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 17px;
}

.highlights {
  margin: 10px 0 14px;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.highlights li {
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: var(--glass-pane-soft);
  border: 1px solid var(--glass-border);
  font-family: var(--font-serif);
  font-size: 13.5px;
}

.counts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 8px 18px;
}

.count {
  display: grid;
  grid-template-columns: 56px 1fr 20px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--ink-secondary);
}

.count-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--tint);
}

.bar {
  height: 6px;
  border-radius: 3px;
  background: var(--bg-muted);
  overflow: hidden;
}

.bar > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--tint);
  opacity: 0.75;
}

.num {
  text-align: right;
}

.quiet {
  margin: 8px 0 0;
}

.origin-copy {
  margin: 8px 0 0;
  font-family: var(--font-serif);
  color: var(--ink-secondary);
}

.footnote {
  margin: 6px 0 0 90px;
  font-size: 12px;
}
</style>
