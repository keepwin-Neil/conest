<script setup lang="ts">
import {computed} from 'vue';
import {lifeKindMeta} from '@/constants/lifeKinds';
import type {LifeDaysItem} from '@/types/life';

const props = withDefaults(defineProps<{items: LifeDaysItem[]; groupByDay?: boolean}>(), {groupByDay: true});

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dayKey(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (dayKey(ts) === dayKey(today.getTime())) return '今天';
  if (dayKey(ts) === dayKey(yesterday.getTime())) return '昨天';
  const year = d.getFullYear() === today.getFullYear() ? '' : `${d.getFullYear()} 年 `;
  return `${year}${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${WEEKDAYS[d.getDay()]}`;
}

function clock(ts: number) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const groups = computed(() => {
  const sorted = [...props.items].sort((a, b) => b.at - a.at);
  if (!props.groupByDay) return [{key: 'all', label: '', items: sorted}];
  const out: Array<{key: string; label: string; items: LifeDaysItem[]}> = [];
  for (const item of sorted) {
    const key = dayKey(item.at);
    const last = out[out.length - 1];
    if (last?.key === key) last.items.push(item);
    else out.push({key, label: dayLabel(item.at), items: [item]});
  }
  return out;
});
</script>

<template>
  <div class="timeline">
    <section v-for="group in groups" :key="group.key" class="day">
      <h4 v-if="group.label" class="day-label">{{ group.label }}</h4>
      <ol class="moments">
        <li v-for="item in group.items" :key="item.id" class="moment" :style="{'--tint': lifeKindMeta(item.kind).tint}">
          <time class="clock mono">{{ clock(item.at) }}</time>
          <span class="dot" aria-hidden="true">
            <component :is="lifeKindMeta(item.kind).icon" :size="12" />
          </span>
          <div class="body">
            <div class="title-row">
              <strong>{{ item.title }}</strong>
              <span class="kind">{{ lifeKindMeta(item.kind).label }}</span>
            </div>
            <p v-if="item.text" class="text">{{ item.text }}</p>
          </div>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.timeline {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.day-label {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--ink-muted);
}

.moments {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.moment {
  display: grid;
  grid-template-columns: 44px 26px 1fr;
  align-items: start;
  gap: 10px;
  position: relative;
  padding-bottom: 14px;
}

.moment:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 66px;
  top: 26px;
  bottom: 2px;
  width: 1px;
  background: var(--border-default);
}

.clock {
  font-size: 11.5px;
  color: var(--ink-faint);
  padding-top: 5px;
  text-align: right;
}

.dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--tint);
  background: color-mix(in srgb, var(--tint) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--tint) 30%, transparent);
}

.body {
  min-width: 0;
  padding-top: 3px;
}

.title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.title-row strong {
  font-size: 14px;
  font-weight: 560;
  color: var(--ink-primary);
}

.kind {
  font-size: 11px;
  color: var(--tint);
}

.text {
  margin: 3px 0 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--ink-secondary);
}
</style>
