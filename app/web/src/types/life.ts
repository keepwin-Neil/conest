/**
 * 「他的一生」只读视图的前端类型。
 * 与核心 life.today.view / life.days.view / life.journey.view 的契约保持一致；
 * 核心合入并重新生成 studio-api.d.ts 后，可以直接改为从那里引入同名类型。
 */
export type LifeDaysPeriod = 'week' | 'month' | 'year';

export type LifeItemKind = 'chat' | 'memory' | 'home' | 'story' | 'simulation';

export interface LifeDaysItem {
  id: string;
  kind: LifeItemKind;
  at: number;
  title: string;
  text?: string;
}

export interface LifeDaysView {
  period: LifeDaysPeriod;
  offset: number;
  label: string;
  items: LifeDaysItem[];
  chronicle: string[];
  hasOlder: boolean;
}

export interface LifeJourneyYear {
  year: number;
  label: string;
  counts: Record<LifeItemKind, number>;
  highlights: string[];
  empty: boolean;
}

export interface LifeJourney {
  roleId: string;
  name: string;
  bornAt: number;
  bornOn: string;
  daysTogether: number;
  /** 每类最多展示的条数；counts 是展示条数，不是全年总数。 */
  countLimit: number;
  years: LifeJourneyYear[];
  hasEarlier: boolean;
}

export type LifePeriodId = 'night' | 'morning' | 'forenoon' | 'noon' | 'afternoon' | 'evening';

export interface LifeStateView {
  goal?: {id: string; status: string; title: string; progress?: number} | null;
  mood?: {label: string; intensity: number; reason?: string} | null;
  summary?: string;
  habit?: {label: string; count: number} | null;
}

export interface LifeToday {
  roleId: string;
  date: string;
  /** 只是按本机时间给界面的时段称呼，不代表他正在做什么。 */
  period: {id: LifePeriodId; label: string; hour: number};
  whereabouts: {place: string; placeName: string | null; room: string; roomName: string | null} | null;
  away: {id: string; startedAt: string; days: number} | null;
  state: LifeStateView;
  items: LifeDaysItem[];
  empty: boolean;
}

/** ready：有数据；locked：当前档位未开放；offline：不在桌面宿主且未开示例；error：读取失败。 */
export type LifeAvailability = 'ready' | 'locked' | 'offline' | 'error';
