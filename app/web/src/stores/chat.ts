import {computed, ref} from 'vue';
import {defineStore} from 'pinia';
import {hasStudioBridge, invokeStudio, subscribeTurnEvent} from '@/api/studio';
import type {StudioTurnStreamEvent} from '../../../desktop/ipc/studio-api';
import type {
  ChatMessage,
  ConversationDetail,
  ConversationRoom,
  HistoryPayload,
  MemoryRecord,
} from '@/types/models';
import {errorMessage} from '@/utils/format';
import {getOrCreatePreviewDemoChat} from './previewDemo';
import {useStudioStore} from './studio';

export interface PendingAttachment {
  id: string;
  name: string;
}

export interface MemoryCandidateItem {
  id: string;
  content: string;
  status: string;
  proposedBy?: string;
  created?: number;
}

interface ActiveStream {
  turnId: string;
  roleId: string;
  room: string;
  text: string;
}

export const useChatStore = defineStore('chat', () => {
  const studio = useStudioStore();

  const loading = ref(false);
  const sending = ref(false);
  const messages = ref<ChatMessage[]>([]);
  const rooms = ref<ConversationRoom[]>([]);
  const memories = ref<MemoryRecord[]>([]);
  const candidates = ref<MemoryCandidateItem[]>([]);
  const conversation = ref<ConversationDetail | null>(null);
  const draft = ref('');
  const attachments = ref<PendingAttachment[]>([]);
  const requestMemoryCandidate = ref(false);
  const activeStream = ref<ActiveStream | null>(null);

  let loadSeq = 0;
  let unsubTurn: (() => void) | null = null;
  let demoStreamTimer: number | null = null;

  const isBusy = computed(() => {
    const roleId = studio.selectedRole?.id;
    if (!roleId) return sending.value;
    const key = `${roleId}|${studio.selectedRoom}`;
    const streamingHere =
      activeStream.value?.roleId === roleId && activeStream.value?.room === studio.selectedRoom;
    return sending.value || streamingHere || studio.snapshot.busy.includes(key);
  });

  const streamingText = computed(() => {
    const roleId = studio.selectedRole?.id;
    if (!roleId || !activeStream.value) return null;
    if (activeStream.value.roleId !== roleId || activeStream.value.room !== studio.selectedRoom) {
      return null;
    }
    return activeStream.value.text;
  });

  function handleTurnEvent(event: StudioTurnStreamEvent) {
    if (event.type === 'turn:start') {
      activeStream.value = {
        turnId: event.turnId,
        roleId: event.roleId,
        room: event.room,
        text: '',
      };
      return;
    }
    if (event.type === 'turn:delta') {
      if (activeStream.value && activeStream.value.turnId === event.turnId) {
        activeStream.value = {
          ...activeStream.value,
          text: activeStream.value.text + event.text,
        };
      }
      return;
    }
    if (event.type === 'turn:done' || event.type === 'turn:error') {
      if (activeStream.value?.turnId === event.turnId) {
        const {roleId, room} = activeStream.value;
        activeStream.value = null;
        if (roleId === studio.selectedRole?.id && room === studio.selectedRoom) {
          void loadHistory(roleId, room);
        }
      }
    }
  }

  function bindTurnEvents() {
    disposeTurnEvents();
    unsubTurn = subscribeTurnEvent(handleTurnEvent);
  }

  function disposeTurnEvents() {
    unsubTurn?.();
    unsubTurn = null;
  }

  async function loadCandidates(roleId: string, room: string) {
    if (!hasStudioBridge() || room !== 'desktop') {
      candidates.value = [];
      return;
    }
    try {
      const res = (await invokeStudio('memory.candidates', {roleId, room})) as {
        items?: MemoryCandidateItem[];
        pending?: MemoryCandidateItem[];
      };
      const raw = Array.isArray(res?.pending) ? res.pending : Array.isArray(res?.items) ? res.items : [];
      candidates.value = raw.filter(item => item && item.status === 'pending');
    } catch {
      candidates.value = [];
    }
  }

  async function reviewCandidate(candidateId: string, decision: 'accepted' | 'rejected') {
    const role = studio.selectedRole;
    if (!role) return;
    if (!hasStudioBridge() && studio.previewDemo) {
      const target = candidates.value.find(c => c.id === candidateId);
      candidates.value = candidates.value.filter(c => c.id !== candidateId);
      if (decision === 'accepted' && target) {
        const added: MemoryRecord = {
          id: `mem-demo-${Date.now()}`,
          role_id: role.id,
          room: studio.selectedRoom,
          content: target.content,
          status: 'active',
          usable: true,
          label: '对话采纳',
          version: 1,
          sourceIds: [`src-acc-${Date.now().toString(16).slice(-6)}`],
          created: Date.now(),
        };
        const cache = getOrCreatePreviewDemoChat(role.id);
        cache.memories = [added, ...cache.memories];
        memories.value = cache.memories;
      }
      studio.pushToast(decision === 'accepted' ? '已采纳并写入本会话记忆书架' : '已婉拒这条记忆候选', 'success');
      return;
    }
    try {
      await invokeStudio('memory.candidate.review', {
        roleId: role.id,
        room: studio.selectedRoom,
        candidateId,
        decision,
      });
      studio.pushToast(decision === 'accepted' ? '已采纳并写入记忆书架' : '已婉拒这条记忆候选', 'success');
      await loadHistory(role.id, studio.selectedRoom);
    } catch (error) {
      studio.pushToast(errorMessage(error, '处理记忆候选失败'), 'error');
    }
  }

  async function loadHistory(roleId?: string, room?: string) {
    const targetRole = roleId ?? studio.selectedRole?.id;
    const targetRoom = room ?? studio.selectedRoom;
    if (!targetRole || !hasStudioBridge()) {
      if (targetRole && studio.previewDemo) {
        const demo = getOrCreatePreviewDemoChat(targetRole);
        rooms.value = demo.rooms;
        messages.value = demo.messages;
        memories.value = demo.memories;
        candidates.value = [
          {
            id: 'cand-demo-1',
            content: '主人偏好高通透度的极简界面，并经常在晚间切到暗色模式工作。',
            status: 'pending',
          },
        ];
        conversation.value = {
          id: 'conv-main',
          role_id: targetRole,
          room: targetRoom,
          scene_id: `scene-${targetRole}-${targetRoom}`,
          name: targetRoom === 'desktop' ? '本机主私聊' : '潮汐灯塔 · 故事工坊',
          state: 'active',
          channel: targetRoom === 'desktop' ? 'desktop' : 'local',
          version: 1,
          personaAllowed: true,
          audience: ['human:local-owner', `role:${targetRole}`],
        };
        return;
      }
      messages.value = [];
      rooms.value = [];
      memories.value = [];
      candidates.value = [];
      conversation.value = null;
      return;
    }
    const seq = ++loadSeq;
    loading.value = true;
    try {
      const payload = (await invokeStudio('history', {
        roleId: targetRole,
        room: targetRoom,
      })) as unknown as HistoryPayload;
      if (seq !== loadSeq) return;
      messages.value = Array.isArray(payload.messages) ? payload.messages : [];
      rooms.value = Array.isArray(payload.rooms) ? payload.rooms : [];
      memories.value = Array.isArray(payload.memories) ? payload.memories : [];
      conversation.value = payload.conversation ?? null;
      void loadCandidates(targetRole, targetRoom);
    } catch (error) {
      if (seq === loadSeq) {
        studio.pushToast(errorMessage(error, '加载会话历史失败'), 'error');
      }
    } finally {
      if (seq === loadSeq) loading.value = false;
    }
  }

  async function sendMessage(): Promise<boolean> {
    const role = studio.selectedRole;
    const text = draft.value.trim();
    if (!role || !text || sending.value) return false;

    if (!hasStudioBridge() && studio.previewDemo) {
      sending.value = true;
      draft.value = '';
      const userMsg: ChatMessage = {
        id: `demo-u-${Date.now()}`,
        role_id: role.id,
        room: studio.selectedRoom,
        speaker: 'user',
        content: text,
        created: Date.now(),
      };
      messages.value = [...messages.value, userMsg];

      const replyFull =
        role.id === 'demo-dragon'
          ? `明白你的意思——关于「${text}」，我们可以先把核心边界拆清楚，再一步步验证。这套和纸与炭黑的新界面确实干净多了，看长段文字眼睛舒服不少。`
          : role.id === 'demo-mom'
            ? `听你这么说我就放心啦。关于「${text}」，别给自己太大压力，按自己的节奏来，忙完记得起来走动一下。`
            : `嗯嗯，我认真听完啦！关于「${text}」，这套新换的和纸墨韵界面让人安静下来很多——没有刺眼的霓虹光晕，像翻开一本摸得到纸纹的手账。需要我帮你把这件事记到记忆书架里吗？`;

      const turnId = `demo-turn-${Date.now()}`;
      activeStream.value = {turnId, roleId: role.id, room: studio.selectedRoom, text: ''};
      let cursor = 0;
      const step = () => {
        if (!activeStream.value || activeStream.value.turnId !== turnId) {
          sending.value = false;
          return;
        }
        cursor = Math.min(replyFull.length, cursor + 3);
        activeStream.value = {...activeStream.value, text: replyFull.slice(0, cursor)};
        if (cursor < replyFull.length) {
          demoStreamTimer = window.setTimeout(step, 26);
        } else {
          demoStreamTimer = null;
          activeStream.value = null;
          sending.value = false;
          messages.value = [
            ...messages.value,
            {
              id: `demo-a-${Date.now()}`,
              role_id: role.id,
              room: studio.selectedRoom,
              speaker: 'assistant',
              content: replyFull,
              created: Date.now(),
            },
          ];
          if (requestMemoryCandidate.value) {
            candidates.value = [
              {
                id: `cand-demo-${Date.now()}`,
                content: `对话提及：${text.slice(0, 64)}${text.length > 64 ? '…' : ''}`,
                status: 'pending',
              },
              ...candidates.value,
            ];
            studio.pushToast('伙伴提出了一条待确认记忆提案，可在右侧抽屉审核', 'info');
          }
        }
      };
      demoStreamTimer = window.setTimeout(step, 180);
      return true;
    }

    sending.value = true;
    const pendingIds = attachments.value.map(a => a.id);
    try {
      await invokeStudio('chat.send', {
        roleId: role.id,
        room: studio.selectedRoom,
        content: text,
        attachments: pendingIds.length ? pendingIds : undefined,
        memoryCandidate: requestMemoryCandidate.value || undefined,
      });
      draft.value = '';
      attachments.value = [];
      await Promise.all([loadHistory(role.id, studio.selectedRoom), studio.refresh(true)]);
      return true;
    } catch (error) {
      activeStream.value = null;
      studio.pushToast(errorMessage(error, '发送失败'), 'error');
      await loadHistory(role.id, studio.selectedRoom);
      return false;
    } finally {
      sending.value = false;
    }
  }

  async function stopGeneration() {
    const role = studio.selectedRole;
    if (!role) return;
    if (!hasStudioBridge() && studio.previewDemo) {
      if (demoStreamTimer !== null) {
        window.clearTimeout(demoStreamTimer);
        demoStreamTimer = null;
      }
      if (activeStream.value?.text) {
        messages.value = [
          ...messages.value,
          {
            id: `demo-stop-${Date.now()}`,
            role_id: role.id,
            room: studio.selectedRoom,
            speaker: 'assistant',
            content: `${activeStream.value.text}（已手动停止）`,
            created: Date.now(),
          },
        ];
      }
      activeStream.value = null;
      sending.value = false;
      studio.pushToast('已停止流式生成', 'info');
      return;
    }
    try {
      await invokeStudio('chat.stop', {roleId: role.id, room: studio.selectedRoom});
      studio.pushToast('已请求停止本轮生成', 'info');
      await studio.refresh(true);
    } catch (error) {
      studio.pushToast(errorMessage(error), 'error');
    }
  }

  async function chooseAttachment() {
    const role = studio.selectedRole;
    if (!role) return;
    if (attachments.value.length >= 3) {
      studio.pushToast('单条消息最多附加 3 张图片', 'info');
      return;
    }
    try {
      const picked = await invokeStudio('image.choose', {
        roleId: role.id,
        room: studio.selectedRoom,
      });
      if (Array.isArray(picked) && picked.length) {
        const next = picked
          .filter(item => item && typeof item.id === 'string')
          .map(item => ({id: item.id, name: item.name || '附图'}));
        attachments.value = [...attachments.value, ...next].slice(0, 3);
      }
    } catch (error) {
      studio.pushToast(errorMessage(error, '未能选择附图'), 'error');
    }
  }

  function removeAttachment(id: string) {
    attachments.value = attachments.value.filter(a => a.id !== id);
  }

  async function createRoom(name: string, kind: 'private' | 'fiction' = 'private') {
    const role = studio.selectedRole;
    if (!role || !name.trim()) return null;
    if (!hasStudioBridge() && studio.previewDemo) {
      const created: ConversationRoom = {
        id: `conv-demo-${Date.now()}`,
        role_id: role.id,
        room: `local:${Date.now()}`,
        name: name.trim(),
        channel: 'local',
        kind,
        state: 'active',
      };
      rooms.value = [...rooms.value, created];
      studio.selectRole(role.id, created.room);
      studio.pushToast(`已创建新主题「${name.trim()}」（示例沙箱）`, 'success');
      return created;
    }
    try {
      const created = (await invokeStudio('conversation.create', {
        roleId: role.id,
        name: name.trim(),
        kind,
        includePersona: false,
      })) as unknown as ConversationRoom;
      studio.selectRole(role.id, created.room);
      await loadHistory(role.id, created.room);
      studio.pushToast(`已创建新会话「${name.trim()}」`, 'success');
      return created;
    } catch (error) {
      studio.pushToast(errorMessage(error, '创建会话失败'), 'error');
      return null;
    }
  }

  async function setPersonaPermission(enabled: boolean) {
    const role = studio.selectedRole;
    const conv = conversation.value;
    if (!role || !conv) return;
    if (!hasStudioBridge() && studio.previewDemo) {
      conversation.value = {...conv, personaAllowed: enabled};
      studio.pushToast(enabled ? '已授权本会话使用角色设定' : '已撤销本会话的角色设定授权', 'success');
      return;
    }
    try {
      const approval =
        enabled && conv.personaInfo
          ? {
              sourceId: conv.personaInfo.id,
              sourceVersion: conv.personaInfo.version,
              sceneVersion: conv.version,
              body: conv.personaInfo.body,
            }
          : undefined;
      await invokeStudio('conversation.persona', {
        roleId: role.id,
        sceneId: conv.scene_id,
        enabled,
        approval,
      });
      await loadHistory(role.id, studio.selectedRoom);
      studio.pushToast(enabled ? '已授权本会话使用角色设定' : '已撤销本会话的角色设定授权', 'success');
    } catch (error) {
      studio.pushToast(errorMessage(error, '更新设定授权失败'), 'error');
    }
  }

  return {
    loading,
    sending,
    isBusy,
    streamingText,
    activeStream,
    messages,
    rooms,
    memories,
    candidates,
    conversation,
    draft,
    attachments,
    requestMemoryCandidate,
    handleTurnEvent,
    bindTurnEvents,
    disposeTurnEvents,
    loadHistory,
    reviewCandidate,
    sendMessage,
    stopGeneration,
    chooseAttachment,
    removeAttachment,
    createRoom,
    setPersonaPermission,
  };
});
