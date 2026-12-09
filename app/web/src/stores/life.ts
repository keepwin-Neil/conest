import {ref} from 'vue';
import {defineStore} from 'pinia';
import {fetchLifeDays, fetchLifeJourney, fetchLifeToday, isLifeLocked} from '@/api/life';
import {hasStudioBridge} from '@/api/studio';
import type {LifeAvailability, LifeDaysPeriod, LifeDaysView, LifeJourney, LifeToday} from '@/types/life';
import type {RoleRecord} from '@/types/models';
import {errorMessage} from '@/utils/format';
import {buildPreviewLifeDays, buildPreviewLifeJourney, buildPreviewLifeToday} from './previewLifeDemo';
import {useStudioStore} from './studio';

interface Section<T> {
  data: T | null;
  status: LifeAvailability;
  loading: boolean;
  reason: string;
}

function blankSection<T>(): Section<T> {
  return {data: null, status: 'offline', loading: false, reason: ''};
}

/**
 * 「今天」与「一生」两页的只读数据。
 * 桌面宿主：调 life.* IPC；当前档位未开放时标记为 locked，界面给出说明。
 * 浏览器预览：只有开启示例沙箱时才返回示例数据。
 */
export const useLifeStore = defineStore('life', () => {
  const studio = useStudioStore();

  const today = ref<Section<LifeToday>>(blankSection());
  const days = ref<Section<LifeDaysView>>(blankSection());
  const journey = ref<Section<LifeJourney>>(blankSection());
  const period = ref<LifeDaysPeriod>('week');
  const offset = ref(0);

  const seq = {today: 0, days: 0, journey: 0};

  async function run<T>(
    section: {value: Section<T>},
    key: keyof typeof seq,
    role: RoleRecord | null,
    remote: (roleId: string) => Promise<T>,
    preview: (role: RoleRecord) => T
  ) {
    const ticket = ++seq[key];
    if (!role) {
      section.value = blankSection();
      return;
    }
    if (!hasStudioBridge()) {
      section.value = studio.previewDemo
        ? {data: preview(role), status: 'ready', loading: false, reason: ''}
        : blankSection();
      return;
    }
    section.value = {...section.value, loading: true};
    try {
      const data = await remote(role.id);
      if (ticket !== seq[key]) return;
      section.value = {data, status: 'ready', loading: false, reason: ''};
    } catch (error) {
      if (ticket !== seq[key]) return;
      const locked = isLifeLocked(error);
      section.value = {
        data: null,
        status: locked ? 'locked' : 'error',
        loading: false,
        reason: errorMessage(error, '读取失败'),
      };
    }
  }

  const bornAtOf = (role: RoleRecord) => role.created ?? Date.now();

  function loadToday(role = studio.selectedRole) {
    return run(today, 'today', role, fetchLifeToday, r => buildPreviewLifeToday(r.id));
  }

  function loadDays(role = studio.selectedRole) {
    const p = period.value;
    const o = offset.value;
    return run(
      days,
      'days',
      role,
      id => fetchLifeDays(id, p, o),
      r => buildPreviewLifeDays(r.id, bornAtOf(r), p, o)
    );
  }

  function loadJourney(role = studio.selectedRole) {
    return run(journey, 'journey', role, fetchLifeJourney, r => buildPreviewLifeJourney(r.id, r.name, bornAtOf(r)));
  }

  /** 切到某个时间尺度；同一尺度且已有数据时不重复读取。 */
  function open(next: LifeDaysPeriod, nextOffset = 0) {
    const target = Math.max(0, Math.floor(nextOffset));
    const loaded = days.value.data;
    if (period.value === next && offset.value === target && loaded?.period === next && loaded.offset === target) return;
    period.value = next;
    offset.value = target;
    void loadDays();
  }

  function step(delta: number) {
    const next = Math.max(0, offset.value + delta);
    if (next === offset.value) return;
    offset.value = next;
    void loadDays();
  }

  function reset() {
    period.value = 'week';
    offset.value = 0;
    days.value = blankSection();
  }

  return {today, days, journey, period, offset, loadToday, loadDays, loadJourney, open, step, reset};
});
