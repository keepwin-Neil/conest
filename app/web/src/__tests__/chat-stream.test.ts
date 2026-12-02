import {afterEach, describe, expect, it, vi} from 'vitest';
import {createPinia, setActivePinia} from 'pinia';
import type {StudioTurnStreamEvent} from '../../../desktop/ipc/studio-api';
import {useChatStore} from '@/stores/chat';
import {useStudioStore} from '@/stores/studio';

describe('chat streaming & memory candidates store', () => {
  afterEach(() => {
    delete (window as {studio?: unknown}).studio;
    vi.restoreAllMocks();
  });

  it('tracks turn:start -> turn:delta -> turn:done for matching scope and clears on turn:error', async () => {
    setActivePinia(createPinia());
    let listener: ((ev: StudioTurnStreamEvent) => void) | null = null;
    const invoke = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        messages: [],
        rooms: [],
        memories: [],
        conversation: null,
      },
    });
    (window as {studio?: unknown}).studio = {
      invoke,
      onChange: () => () => {},
      onNavigate: () => () => {},
      onDraftClose: () => () => {},
      onTurnEvent: (cb: (ev: StudioTurnStreamEvent) => void) => {
        listener = cb;
        return () => {
          listener = null;
        };
      },
    };

    const studio = useStudioStore();
    studio.snapshot.roles = [{id: 'role-1', name: '小鲸鱼', persona: ''}];
    studio.selectRole('role-1', 'desktop');

    const chat = useChatStore();
    chat.bindTurnEvents();
    expect(listener).not.toBeNull();

    listener!({type: 'turn:start', turnId: 't-1', roleId: 'role-1', room: 'desktop'});
    expect(chat.streamingText).toBe('');
    expect(chat.isBusy).toBe(true);

    listener!({type: 'turn:delta', turnId: 't-1', text: '晚安，'});
    listener!({type: 'turn:delta', turnId: 't-1', text: '早点休息。'});
    expect(chat.streamingText).toBe('晚安，早点休息。');

    // Different room does not display role-1/desktop stream
    studio.selectRole('role-1', 'local:other');
    expect(chat.streamingText).toBeNull();
    studio.selectRole('role-1', 'desktop');
    expect(chat.streamingText).toBe('晚安，早点休息。');

    // turn:done clears streaming preview and reloads committed DB history
    listener!({
      type: 'turn:done',
      turnId: 't-1',
      message: {id: 'msg-1', roleId: 'role-1', room: 'desktop', content: '晚安，早点休息。'},
    });
    expect(chat.streamingText).toBeNull();
    expect(invoke).toHaveBeenCalledWith('history', {roleId: 'role-1', room: 'desktop'});

    // turn:error immediately drops any partial stream so unverified text never lingers
    listener!({type: 'turn:start', turnId: 't-2', roleId: 'role-1', room: 'desktop'});
    listener!({type: 'turn:delta', turnId: 't-2', text: '说到一半'});
    expect(chat.streamingText).toBe('说到一半');
    listener!({type: 'turn:error', turnId: 't-2', code: 'CONTEXT_INVALIDATED', error: '来源已撤回'});
    expect(chat.streamingText).toBeNull();

    chat.disposeTurnEvents();
    expect(listener).toBeNull();
  });
});
