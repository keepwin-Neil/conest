<script setup lang="ts">
import {computed, watch} from 'vue';
import {useRouter} from 'vue-router';
import {ArrowRight, Bookmark, House, MessageCircle, Sprout} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import LifeNotice from '@/components/life/LifeNotice.vue';
import LifeTimeline from '@/components/life/LifeTimeline.vue';
import {useLifeStore} from '@/stores/life';
import {useMemoryStore} from '@/stores/memory';
import {previewPeriodOf} from '@/stores/previewLifeDemo';
import {useStudioStore} from '@/stores/studio';
import {formatShortTime} from '@/utils/format';

const router = useRouter();
const studio = useStudioStore();
const life = useLifeStore();
const memory = useMemoryStore();

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const GREETINGS: Record<string, string> = {
  night: '夜深了',
  morning: '早上好',
  forenoon: '上午好',
  noon: '中午好',
  afternoon: '下午好',
  evening: '晚上好',
};

const role = computed(() => studio.selectedRole);
const today = computed(() => {
  const data = life.today.data;
  return data && data.roleId === role.value?.id ? data : null;
});

const period = computed(() => today.value?.period ?? previewPeriodOf(new Date().getHours()));
const greeting = computed(() => GREETINGS[period.value.id] ?? '你好');
const dateLine = computed(() => {
  const d = new Date();
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${WEEKDAYS[d.getDay()]}`;
});

const whereLine = computed(() => {
  const t = today.value;
  if (!t || !role.value) return '';
  if (t.away) return `${role.value.name}出门了，离家第 ${t.away.days} 天。`;
  const room = t.whereabouts?.roomName || t.whereabouts?.placeName;
  return room ? `${role.value.name}在${room}。` : `${role.value.name}在家。`;
});

const state = computed(() => today.value?.state ?? null);
const moodWidth = computed(() => `${Math.round(Math.min(1, Math.max(0, state.value?.mood?.intensity ?? 0)) * 100)}%`);

const recentMemories = computed(() => memory.items.filter(m => m.status === 'active').slice(0, 3));
const recentEvents = computed(() =>
  [...studio.snapshot.events].sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).slice(0, 4)
);

watch(
  () => [role.value?.id, studio.hostConnected, studio.previewDemo] as const,
  ([roleId]) => {
    if (roleId) void memory.load(roleId, 'desktop');
  },
  {immediate: true}
);
</script>

<template>
  <div class="page today-page">
    <div class="today-main">
      <section class="hero liquid-panel">
        <div class="hero-inner">
          <p class="date faint">{{ dateLine }}</p>
          <h1 class="greeting">{{ greeting }}<span v-if="role">，我在。</span></h1>
          <p v-if="whereLine" class="where">{{ whereLine }}</p>

          <div v-if="role" class="hero-who">
            <CompanionAvatar :name="role.name" :seed="role.id" size="xl" />
            <div v-if="state" class="state-stack">
              <p class="summary">{{ state.summary }}</p>
              <div class="chips">
                <span v-if="state.mood" class="mood" :title="state.mood.reason">
                  <span class="mood-label">{{ state.mood.label }}</span>
                  <span class="mood-bar"><span :style="{width: moodWidth}" /></span>
                </span>
                <span v-if="state.goal" class="pill pill-accent">惦记：{{ state.goal.title }}</span>
                <span v-if="state.habit" class="pill pill-warm">{{ state.habit.label }}</span>
              </div>
            </div>
          </div>

          <div class="hero-actions">
            <button type="button" class="btn-primary" @click="router.push('/chat')">
              <MessageCircle :size="15" />
              <span>和{{ role?.name ?? '他' }}说说话</span>
            </button>
            <button type="button" class="btn-soft" @click="router.push('/life')">
              <Sprout :size="15" />
              <span>看看一起走过的路</span>
            </button>
          </div>
        </div>
      </section>

      <section class="card stack-md">
        <div class="row-between">
          <h3 class="section-title">今天留下的片段</h3>
          <small v-if="today" class="faint">只记录真实发生过的事</small>
        </div>
        <LifeNotice
          v-if="life.today.status !== 'ready'"
          :status="life.today.status"
          :reason="life.today.reason"
          what="「他的今天」"
          @retry="life.loadToday()"
        />
        <p v-else-if="!today || today.empty || !today.items.length" class="quiet-day">
          今天还很安静。说一句话，这里就会留下第一段。
        </p>
        <LifeTimeline v-else :items="today.items" :group-by-day="false" />
      </section>
    </div>

    <aside class="today-side">
      <section class="card stack-sm">
        <div class="row-between">
          <h3 class="section-title"><House :size="15" /> 家里</h3>
          <RouterLink to="/home" class="more">去客厅 <ArrowRight :size="12" /></RouterLink>
        </div>
        <div v-if="studio.roles.length" class="family">
          <button
            v-for="r in studio.roles"
            :key="r.id"
            type="button"
            class="member"
            :class="{me: r.id === role?.id}"
            @click="studio.selectRole(r.id, 'desktop')"
          >
            <CompanionAvatar
              :name="r.name"
              :seed="r.id"
              size="md"
              :status="r.modelConfig?.status === 'configured' ? 'ready' : 'none'"
            />
            <small>{{ r.name }}</small>
          </button>
        </div>
        <p v-else class="faint small">还没有家人。</p>
      </section>

      <section class="card stack-sm">
        <div class="row-between">
          <h3 class="section-title"><Bookmark :size="15" /> 刚记住的</h3>
          <RouterLink to="/memory" class="more">记忆书架 <ArrowRight :size="12" /></RouterLink>
        </div>
        <ul v-if="recentMemories.length" class="mem-list">
          <li v-for="m in recentMemories" :key="m.id">
            <p>{{ m.content }}</p>
            <small class="faint">{{ formatShortTime(m.created) }}</small>
          </li>
        </ul>
        <p v-else class="faint small">还没有记下什么。</p>
      </section>

      <section v-if="recentEvents.length" class="card stack-sm">
        <h3 class="section-title">最近的动静</h3>
        <ul class="event-list">
          <li v-for="(e, i) in recentEvents" :key="e.id ?? i">
            <span>{{ e.message }}</span>
            <small class="faint mono">{{ formatShortTime(e.created) }}</small>
          </li>
        </ul>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.today-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}

.today-main,
.today-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.hero {
  padding: 34px 36px 30px;
  overflow: hidden;
}

.hero::after {
  content: '';
  position: absolute;
  z-index: 0;
  right: -80px;
  top: -120px;
  width: 360px;
  height: 360px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--accent-warm-soft) 0%, transparent 70%);
  pointer-events: none;
}

.hero-inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.date {
  margin: 0;
  font-size: 13px;
  letter-spacing: 0.12em;
}

.greeting {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(28px, 3.4vw, 40px);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ink-primary);
}

.where {
  margin: 0;
  font-size: 15px;
  color: var(--ink-secondary);
}

.hero-who {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 14px;
}

.state-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.summary {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-primary);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.mood {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  background: var(--glass-pane-soft);
  border: 1px solid var(--glass-border);
  font-size: 12px;
}

.mood-bar {
  width: 54px;
  height: 4px;
  border-radius: 2px;
  background: var(--bg-muted);
  overflow: hidden;
}

.mood-bar > span {
  display: block;
  height: 100%;
  background: var(--accent-warm);
  border-radius: inherit;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 18px;
}

.section-title {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.more {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
  color: var(--ink-muted);
  text-decoration: none;
}

.more:hover {
  color: var(--accent-primary);
}

.quiet-day {
  margin: 6px 0;
  font-family: var(--font-serif);
  color: var(--ink-muted);
}

.family {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: 8px;
}

.member {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 4px;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-secondary);
}

.member.me {
  background: var(--glass-active);
  border-color: var(--glass-border);
  color: var(--ink-primary);
}

.mem-list,
.event-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mem-list p {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
}

.event-list li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-secondary);
}

.small {
  font-size: 12.5px;
  margin: 0;
}

@media (max-width: 1180px) {
  .today-page {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
