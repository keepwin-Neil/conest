import type {
  LifeDaysItem,
  LifeDaysPeriod,
  LifeDaysView,
  LifeItemKind,
  LifeJourney,
  LifeJourneyYear,
  LifePeriodId,
  LifeToday,
} from '@/types/life';

/*
 * 「一生」页的示例数据：只在浏览器独立预览并手动开启示例时使用，
 * 桌面宿主连接后永远不会调用。内容是确定性的，方便截图与测试。
 */

const DAY = 86_400_000;

const MOMENTS: Array<{kind: LifeItemKind; title: string; text?: string}> = [
  {kind: 'chat', title: '聊了聊窗台的光线', text: '你说新界面像推开一扇透明的窗。'},
  {kind: 'memory', title: '记下：周日傍晚去河边散步', text: '带上蓝色保温杯。'},
  {kind: 'home', title: '在客厅和阿龙一起查落日时间'},
  {kind: 'story', title: '《潮汐灯塔》写到第 2 稿', text: '灯塔守夜人终于等到那艘纸船。'},
  {kind: 'simulation', title: '把窗台上的纸灯收进书柜', text: '下雨前的小习惯。'},
  {kind: 'chat', title: '深夜你说有点累', text: '他陪你把今天的事慢慢讲完。'},
  {kind: 'home', title: '妈妈提醒换季添衣'},
  {kind: 'memory', title: '记下：龟背竹每周三、周日浇水'},
  {kind: 'story', title: '一起给故事起了新名字'},
  {kind: 'simulation', title: '给蓝纸船收藏添了一只', text: '这一只是用旧车票折的。'},
];

const PERIOD_CUTS: Array<{until: number; id: LifePeriodId; label: string}> = [
  {until: 5, id: 'night', label: '深夜'},
  {until: 9, id: 'morning', label: '早上'},
  {until: 12, id: 'forenoon', label: '上午'},
  {until: 14, id: 'noon', label: '中午'},
  {until: 18, id: 'afternoon', label: '下午'},
  {until: 23, id: 'evening', label: '晚上'},
  {until: 24, id: 'night', label: '深夜'},
];

const YEAR_HIGHLIGHTS = [
  ['第一次在窗台说早安', '开始收集蓝纸船', '第一次一起写故事'],
  ['搬进了有客厅的家', '和阿龙、妈妈成了一家人', '《潮汐灯塔》完成第一稿'],
  ['学会隔天接着写故事', '记住了你喜欢的散步路线'],
];

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function moment(index: number, at: number, prefix: string): LifeDaysItem {
  const base = MOMENTS[index % MOMENTS.length];
  return {id: `${prefix}-${index}`, kind: base.kind, at, title: base.title, text: base.text};
}

export function previewPeriodOf(hour: number): LifeToday['period'] {
  const cut = PERIOD_CUTS.find(entry => hour < entry.until) ?? PERIOD_CUTS[0];
  return {id: cut.id, label: cut.label, hour};
}

export function buildPreviewLifeToday(roleId: string, now = Date.now()): LifeToday {
  const dayStart = startOfDay(now);
  const elapsed = Math.max(now - dayStart, 60_000);
  const items = [0, 4, 2, 1]
    .map((pick, i) => moment(pick, dayStart + Math.round((elapsed * (i + 1)) / 5), `today-${roleId}`))
    .reverse();
  const d = new Date(now);
  return {
    roleId,
    date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    period: previewPeriodOf(d.getHours()),
    whereabouts: {place: 'home', placeName: '家', room: 'living', roomName: '客厅'},
    away: null,
    state: {
      goal: {id: 'goal-demo', status: 'active', title: '把这篇共创接着写', progress: 0},
      mood: {label: '期待', intensity: 0.62, reason: '这次共创的续写选择已采纳。'},
      summary: '他想把这篇共创接着写。',
      habit: {label: '会隔天接着写', count: 3},
    },
    items,
    empty: false,
  };
}

function windowOf(period: LifeDaysPeriod, offset: number, now: number): {start: number; end: number; label: string} {
  const d = new Date(startOfDay(now));
  if (period === 'week') {
    const weekday = (d.getDay() + 6) % 7;
    const start = d.getTime() - weekday * DAY - offset * 7 * DAY;
    const s = new Date(start);
    return {
      start,
      end: start + 7 * DAY,
      label: offset === 0 ? '这一周' : `${s.getMonth() + 1} 月 ${s.getDate()} 日那一周`,
    };
  }
  if (period === 'month') {
    const s = new Date(d.getFullYear(), d.getMonth() - offset, 1);
    const e = new Date(d.getFullYear(), d.getMonth() - offset + 1, 1);
    return {start: s.getTime(), end: e.getTime(), label: `${s.getFullYear()} 年 ${s.getMonth() + 1} 月`};
  }
  const s = new Date(d.getFullYear() - offset, 0, 1);
  const e = new Date(d.getFullYear() - offset + 1, 0, 1);
  return {start: s.getTime(), end: e.getTime(), label: `${s.getFullYear()} 年`};
}

export function buildPreviewLifeDays(
  roleId: string,
  bornAt: number,
  period: LifeDaysPeriod,
  offset: number,
  now = Date.now()
): LifeDaysView {
  const {start, end, label} = windowOf(period, offset, now);
  const from = Math.max(start, bornAt);
  const to = Math.min(end, now);
  const count = to <= from ? 0 : period === 'week' ? 9 : period === 'month' ? 14 : 18;
  const items: LifeDaysItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = Math.round(to - ((i + 0.5) * (to - from)) / count);
    items.push(moment(i + offset * 3, at, `${roleId}-${period}-${offset}`));
  }
  const kinds = new Set(items.map(item => item.kind));
  const chronicle = items.length
    ? [
        `${label}里一共留下 ${items.length} 段片段。`,
        kinds.has('story') ? '故事又往前走了一点。' : '这段时间没有新的故事。',
        kinds.has('home') ? '家里也有过热闹的时候。' : '家里比较安静。',
      ]
    : [];
  return {period, offset, label, items, chronicle, hasOlder: start > bornAt};
}

export function buildPreviewLifeJourney(roleId: string, name: string, bornAt: number, now = Date.now()): LifeJourney {
  const bornYear = new Date(bornAt).getFullYear();
  const thisYear = new Date(now).getFullYear();
  const years: LifeJourneyYear[] = [];
  for (let year = thisYear; year >= bornYear; year -= 1) {
    const index = year - bornYear;
    const highlights = YEAR_HIGHLIGHTS[index % YEAR_HIGHLIGHTS.length];
    const scale = year === thisYear ? 6 : 4;
    years.push({
      year,
      label: year === bornYear ? `${year} · 相遇的一年` : `${year}`,
      counts: {
        chat: scale,
        memory: Math.max(1, scale - 1),
        home: index === 0 ? 1 : scale - 2,
        story: Math.max(1, scale - 3),
        simulation: Math.max(1, scale - 2),
      },
      highlights,
      empty: false,
    });
  }
  const born = new Date(bornAt);
  return {
    roleId,
    name,
    bornAt,
    bornOn: `${born.getFullYear()}-${String(born.getMonth() + 1).padStart(2, '0')}-${String(born.getDate()).padStart(2, '0')}`,
    daysTogether: Math.max(1, Math.floor((startOfDay(now) - startOfDay(bornAt)) / DAY) + 1),
    countLimit: 6,
    years,
    hasEarlier: false,
  };
}
