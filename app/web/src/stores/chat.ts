import {computed, ref} from 'vue';
import {defineStore} from 'pinia';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import type {
  ChatMessage,
  ConversationDetail,
  ConversationRoom,
  HistoryPayload,
  MemoryRecord,
} from '@/types/models';
import {errorMessage} from '@/utils/format';
import {useStudioStore} from './studio';

export interface PendingAttachment {
  id: string;
  name: string;
}

export const useChatStore = defineStore('chat', () => {
  const studio = useStudioStore();

  const loading = ref(false);
  const sending = ref(false);
  const messages = ref<ChatMessage[]>([]);
  const rooms = ref<ConversationRoom[]>([]);
  const memories = ref<MemoryRecord[]>([]);
  const conversation = ref<ConversationDetail | null>(null);
  const draft = ref('');
  const attachments = ref<PendingAttachment[]>([]);
  const requestMemoryCandidate = ref(false);

  let loadSeq = 0;

  const isBusy = computed(() => {
    const roleId = studio.selectedRole?.id;
    if (!roleId) return sending.value;
    const key = `${roleId}|${studio.selectedRoom}`;
    return sending.value || studio.snapshot.busy.includes(key);
  });

  async function loadHistory(roleId?: string, room?: string) {
    const targetRole = roleId ?? studio.selectedRole?.id;
    const targetRoom = room ?? studio.selectedRoom;
    if (!targetRole || !hasStudioBridge()) {
      messages.value = [];
      rooms.value = [];
      memories.value = [];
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
    messages,
    rooms,
    memories,
    conversation,
    draft,
    attachments,
    requestMemoryCandidate,
    loadHistory,
    sendMessage,
    stopGeneration,
    chooseAttachment,
    removeAttachment,
    createRoom,
    setPersonaPermission,
  };
});
