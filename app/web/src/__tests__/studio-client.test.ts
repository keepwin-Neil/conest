import {afterEach, describe, expect, it, vi} from 'vitest';
import {createPinia, setActivePinia} from 'pinia';
import {StudioClientError, hasStudioBridge, invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';

describe('studio IPC client & store', () => {
  afterEach(() => {
    delete (window as {studio?: unknown}).studio;
    vi.restoreAllMocks();
  });

  it('rejects cleanly with NO_HOST_BRIDGE when running outside Electron', async () => {
    expect(hasStudioBridge()).toBe(false);
    await expect(invokeStudio('snapshot', {})).rejects.toMatchObject({
      name: 'StudioClientError',
      code: 'NO_HOST_BRIDGE',
    });
  });

  it('unwraps StudioResult ok/err payloads and propagates structured error codes', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ok: true, value: {active: false, reason: null, since: null}})
      .mockResolvedValueOnce({ok: false, code: 'SAFE_MODE', error: '安全模式已阻断写操作'});

    (window as {studio?: unknown}).studio = {
      invoke,
      onChange: () => () => {},
      onNavigate: () => () => {},
      onDraftClose: () => () => {},
    };

    const status = await invokeStudio('safe.status', {});
    expect(status.active).toBe(false);
    expect(invoke).toHaveBeenCalledWith('safe.status', {});

    try {
      await invokeStudio('role.save', {name: '测试'});
      expect.unreachable('expected StudioClientError');
    } catch (error) {
      expect(error).toBeInstanceOf(StudioClientError);
      expect((error as StudioClientError).code).toBe('SAFE_MODE');
      expect((error as StudioClientError).message).toContain('安全模式');
    }
  });

  it('loads snapshot capabilities and auto-selects first role in useStudioStore', async () => {
    setActivePinia(createPinia());
    const invoke = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        roles: [
          {id: 'role-fish', name: '小鲸鱼', persona: '温柔耐心'},
          {id: 'role-dragon', name: '阿龙', persona: '直爽可靠'},
        ],
        accounts: [],
        events: [],
        groups: [],
        plugins: [],
        busy: [],
        capabilities: {bili: false, groups: true, 'web-study': true},
        safe: {active: false, reason: null, since: null},
        runtime: {paused: false, automatic: false},
      },
    });
    (window as {studio?: unknown}).studio = {
      invoke,
      onChange: () => () => {},
      onNavigate: () => () => {},
      onDraftClose: () => () => {},
    };

    const store = useStudioStore();
    const loaded = await store.refresh();
    expect(loaded).toBe(true);
    expect(store.selectedRole?.id).toBe('role-fish');
    expect(store.hasCapability('groups')).toBe(true);
    expect(store.hasCapability('bili')).toBe(false);
  });
});
