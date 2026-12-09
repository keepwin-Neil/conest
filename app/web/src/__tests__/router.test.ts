import {describe, expect, it} from 'vitest';
import {router} from '@/router';

describe('主界面路由', () => {
  it('默认进入「今天」，旧深链仍落到对应的房间', async () => {
    await router.push('/');
    expect(router.currentRoute.value.path).toBe('/today');

    await router.push('/family');
    expect(router.currentRoute.value.meta.section).toBe('home');

    await router.push('/bili');
    expect(router.currentRoute.value.meta.section).toBe('chat');

    await router.push('/runtime');
    expect(router.currentRoute.value.meta.section).toBe('settings');

    await router.push('/no-such-room');
    expect(router.currentRoute.value.path).toBe('/today');
  });
});
