import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createPinia, setActivePinia} from 'pinia';
import {useLifeStore} from '@/stores/life';
import {buildPreviewLifeDays, buildPreviewLifeJourney} from '@/stores/previewLifeDemo';
import {useStudioStore} from '@/stores/studio';
import type {RoleRecord} from '@/types/models';

const ROLE: RoleRecord = {id: 'role-a', name: '小鲸鱼', persona: '', created: Date.UTC(2025, 9, 23)};

function installHost(invoke: ReturnType<typeof vi.fn>) {
  (window as {studio?: unknown}).studio = {
    invoke,
    onChange: () => () => {},
    onNavigate: () => () => {},
    onDraftClose: () => () => {},
  };
}

describe('「今天」与「一生」数据', () => {
  beforeEach(() => setActivePinia(createPinia()));

  afterEach(() => {
    delete (window as {studio?: unknown}).studio;
    vi.restoreAllMocks();
  });

  it('浏览器预览未开示例时不造数据，开启示例后给出示例', async () => {
    const studio = useStudioStore();
    const life = useLifeStore();
    await life.loadToday(ROLE);
    expect(life.today.status).toBe('offline');
    expect(life.today.data).toBeNull();

    studio.togglePreviewDemo();
    await life.loadToday(ROLE);
    await life.loadJourney(ROLE);
    expect(life.today.status).toBe('ready');
    expect(life.today.data?.roleId).toBe('role-a');
    expect(life.journey.data?.years[0].year).toBeGreaterThan(life.journey.data!.years.at(-1)!.year);
  });

  it('桌面宿主：把 roleId、period、offset 原样交给 life.days.view', async () => {
    const view = {period: 'month', offset: 2, label: '2026 年 10 月', items: [], chronicle: [], hasOlder: true};
    const invoke = vi.fn().mockResolvedValue({ok: true, value: view});
    installHost(invoke);
    const studio = useStudioStore();
    studio.snapshot = {...studio.snapshot, roles: [ROLE]};
    const life = useLifeStore();
    life.open('month', 2);
    await vi.waitFor(() => expect(life.days.status).toBe('ready'));
    expect(invoke).toHaveBeenCalledWith('life.days.view', {roleId: 'role-a', period: 'month', offset: 2});
  });

  it('当前档位未开放时标记为 locked，其他错误如实显示', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ok: false, code: 'REVIEW_COMMAND', error: '评审版入口未开放此命令。'})
      .mockResolvedValueOnce({ok: false, error: '资料库读取失败'});
    installHost(invoke);
    const life = useLifeStore();

    await life.loadJourney(ROLE);
    expect(life.journey.status).toBe('locked');

    await life.loadJourney(ROLE);
    expect(life.journey.status).toBe('error');
    expect(life.journey.reason).toBe('资料库读取失败');
  });

  it('示例数据不越过出生日，也不出现未来的片段', () => {
    const now = Date.UTC(2026, 11, 9, 12);
    const born = Date.UTC(2026, 11, 1);
    const week = buildPreviewLifeDays('r', born, 'week', 1, now);
    expect(week.items.every(item => item.at >= born && item.at <= now)).toBe(true);
    const year = buildPreviewLifeDays('r', born, 'year', 0, now);
    expect(year.hasOlder).toBe(false);
    const journey = buildPreviewLifeJourney('r', '小鲸鱼', born, now);
    expect(journey.years).toHaveLength(1);
    expect(journey.daysTogether).toBe(9);
  });
});
