import {afterEach, describe, expect, it, vi} from 'vitest';
import {flushPromises, mount} from '@vue/test-utils';
import PetApp from '@/pet/PetApp.vue';
import {resolveMemberStatus, resolveModeBanner} from '@/pet/petStatus';
import type {CompanionState} from '@/types/companions';

function sampleState(overrides: Partial<CompanionState> = {}): CompanionState {
  return {
    mode: 'model',
    members: [
      {id: 'r1', key: 'fish', name: '小鲸鱼', ready: true, paused: false, busy: false},
      {id: 'r2', key: 'dragon', name: '阿龙', ready: false, paused: false, busy: false},
      {id: 'r3', key: 'mom', name: '妈妈', ready: true, paused: false, busy: true},
    ],
    needsSetup: false,
    speakerId: 'r1',
    paused: false,
    roomStopped: false,
    restricted: false,
    open: true,
    visible: true,
    mainVisible: true,
    version: '0.27.0',
    ...overrides,
  };
}

describe('Vue 3 transparent pet entry', () => {
  afterEach(() => {
    delete window.companions;
    vi.restoreAllMocks();
  });

  it('derives accurate member status and banner labels', () => {
    const state = sampleState();
    expect(resolveMemberStatus(state, state.members[0])).toEqual({key: 'speaking', label: '正在接话'});
    expect(resolveMemberStatus(state, state.members[1])).toEqual({key: 'unconfigured', label: '等待配置模型'});
    expect(resolveMemberStatus(state, state.members[2])).toEqual({key: 'busy', label: '正在处理对话'});
    expect(resolveModeBanner(sampleState({mainVisible: false}))).toContain('小屋已隐藏');
  });

  it('renders companions, enables selection actions, and sends IPC commands', async () => {
    const select = vi.fn().mockResolvedValue({ok: true, value: true});
    const privateChat = vi.fn().mockResolvedValue({ok: true, value: true});
    const pause = vi.fn().mockResolvedValue({ok: true, value: true});

    window.companions = {
      read: vi.fn().mockResolvedValue({ok: true, value: sampleState()}),
      select,
      privateChat,
      home: vi.fn().mockResolvedValue({ok: true, value: true}),
      pause,
      hide: vi.fn().mockResolvedValue({ok: true, value: true}),
      close: vi.fn().mockResolvedValue({ok: true, value: true}),
      drag: vi.fn().mockResolvedValue({ok: true, value: {token: 'tok-1'}}),
      quit: vi.fn().mockResolvedValue({ok: true, value: true}),
      onChange: () => () => {},
    };

    const wrapper = mount(PetApp);
    await flushPromises();

    const cards = wrapper.findAll('.pet-card');
    expect(cards).toHaveLength(3);
    expect(cards[0].text()).toContain('小鲸鱼');

    const speakBtn = wrapper.find('.action-primary');
    expect((speakBtn.element as HTMLButtonElement).disabled).toBe(true);

    await cards[0].trigger('click');
    expect((speakBtn.element as HTMLButtonElement).disabled).toBe(false);

    await speakBtn.trigger('click');
    await flushPromises();
    expect(select).toHaveBeenCalledWith('r1');

    const privateBtn = wrapper.findAll('.pet-actions button')[1];
    await privateBtn.trigger('click');
    await flushPromises();
    expect(privateChat).toHaveBeenCalledWith('r1');
  });
});
