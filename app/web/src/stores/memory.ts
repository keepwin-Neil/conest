import {ref} from 'vue';
import {defineStore} from 'pinia';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import type {HistoryPayload, MemoryRecord, SourceInspection} from '@/types/models';
import {errorMessage} from '@/utils/format';
import {buildPreviewDemoSource, getOrCreatePreviewDemoChat} from './previewDemo';
import {useStudioStore} from './studio';

export const useMemoryStore = defineStore('memory', () => {
  const studio = useStudioStore();

  const loading = ref(false);
  const items = ref<MemoryRecord[]>([]);
  const rooms = ref<Array<{room: string; name: string}>>([]);
  const inspectedSource = ref<SourceInspection | null>(null);
  const inspecting = ref(false);

  let loadSeq = 0;

  async function load(roleId?: string, room?: string) {
    const targetRole = roleId ?? studio.selectedRole?.id;
    const targetRoom = room ?? studio.selectedRoom;
    if (!targetRole || !hasStudioBridge()) {
      if (targetRole && studio.previewDemo) {
        const demo = getOrCreatePreviewDemoChat(targetRole);
        items.value = demo.memories;
        rooms.value = demo.rooms.map(r => ({room: r.room, name: r.name || r.room}));
        return;
      }
      items.value = [];
      rooms.value = [];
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
      items.value = Array.isArray(payload.memories) ? payload.memories : [];
      rooms.value = (payload.rooms ?? []).map(r => ({room: r.room, name: r.name || r.room}));
    } catch (error) {
      if (seq === loadSeq) studio.pushToast(errorMessage(error, '读取记忆书架失败'), 'error');
    } finally {
      if (seq === loadSeq) loading.value = false;
    }
  }

  async function saveManual(content: string, kind: 'observation' | 'fiction' = 'observation'): Promise<boolean> {
    const role = studio.selectedRole;
    if (!role || !content.trim()) return false;
    if (!hasStudioBridge() && studio.previewDemo) {
      const next: MemoryRecord = {
        id: `mem-${Date.now()}`,
        role_id: role.id,
        room: studio.selectedRoom,
        content: content.trim(),
        status: 'active',
        usable: true,
        label: kind === 'fiction' ? '剧情设定' : '现实观察',
        version: 1,
        version_id: `ver-${Date.now()}`,
        sourceIds: [`src-${Date.now().toString(16).slice(-8)}`],
        created: Date.now(),
      };
      const cache = getOrCreatePreviewDemoChat(role.id);
      cache.memories = [next, ...cache.memories];
      items.value = cache.memories;
      studio.pushToast('已保存新记忆并建立来源记录（示例沙箱）', 'success');
      return true;
    }
    try {
      await invokeStudio('memory.save', {
        roleId: role.id,
        room: studio.selectedRoom,
        content: content.trim(),
        kind,
      });
      studio.pushToast('已保存新记忆并建立来源记录', 'success');
      await load(role.id, studio.selectedRoom);
      return true;
    } catch (error) {
      studio.pushToast(errorMessage(error, '保存记忆失败'), 'error');
      return false;
    }
  }

  async function revise(memory: MemoryRecord, nextContent: string): Promise<boolean> {
    const role = studio.selectedRole;
    if (!role || !nextContent.trim()) return false;
    if (!hasStudioBridge() && studio.previewDemo) {
      const cache = getOrCreatePreviewDemoChat(role.id);
      cache.memories = cache.memories.map(item =>
        item.id === memory.id
          ? {...item, content: nextContent.trim(), version: (item.version ?? 1) + 1}
          : item
      );
      items.value = cache.memories;
      studio.pushToast('记忆已更正并生成新版本（示例沙箱）', 'success');
      return true;
    }
    try {
      await invokeStudio('memory.revise', {
        roleId: role.id,
        room: memory.room,
        id: memory.id,
        content: nextContent.trim(),
        expectedVersionId: memory.version_id,
      });
      studio.pushToast('记忆已更正并生成新版本', 'success');
      await load(role.id, studio.selectedRoom);
      return true;
    } catch (error) {
      studio.pushToast(errorMessage(error, '更正记忆失败'), 'error');
      return false;
    }
  }

  async function retract(memory: MemoryRecord): Promise<boolean> {
    const role = studio.selectedRole;
    if (!role) return false;
    if (!hasStudioBridge() && studio.previewDemo) {
      const cache = getOrCreatePreviewDemoChat(role.id);
      cache.memories = cache.memories.map(item =>
        item.id === memory.id
          ? {...item, status: 'retracted', usable: false, withdrawalRecorded: true}
          : item
      );
      items.value = cache.memories;
      studio.pushToast('已撤回该记忆，相关上下文已失效（示例沙箱）', 'info');
      return true;
    }
    try {
      await invokeStudio('memory.revise', {
        roleId: role.id,
        room: memory.room,
        id: memory.id,
        status: 'retracted',
        expectedVersionId: memory.version_id,
      });
      studio.pushToast('已撤回该记忆，相关上下文已失效', 'info');
      await Promise.all([load(role.id, studio.selectedRoom), studio.refresh(true)]);
      return true;
    } catch (error) {
      studio.pushToast(errorMessage(error, '撤回记忆失败'), 'error');
      return false;
    }
  }

  async function inspectSource(sourceId: string, room?: string) {
    const role = studio.selectedRole;
    if (!role) return;
    if (!hasStudioBridge()) {
      if (studio.previewDemo) {
        inspectedSource.value = buildPreviewDemoSource(sourceId);
      }
      return;
    }
    inspecting.value = true;
    try {
      inspectedSource.value = (await invokeStudio('memory.source', {
        roleId: role.id,
        room: room ?? studio.selectedRoom,
        id: sourceId,
      })) as unknown as SourceInspection;
    } catch (error) {
      studio.pushToast(errorMessage(error, '查看来源原文失败'), 'error');
    } finally {
      inspecting.value = false;
    }
  }

  async function retractSource(sourceId: string, room?: string) {
    const role = studio.selectedRole;
    if (!role) return;
    try {
      await invokeStudio('memory.source.retract', {
        roleId: role.id,
        room: room ?? studio.selectedRoom,
        id: sourceId,
      });
      inspectedSource.value = null;
      studio.pushToast('已撤回来源，所有衍生上下文已同步失效', 'info');
      await Promise.all([load(role.id, studio.selectedRoom), studio.refresh(true)]);
    } catch (error) {
      studio.pushToast(errorMessage(error, '撤回来源失败'), 'error');
    }
  }

  async function exportCurrentRoom() {
    const role = studio.selectedRole;
    if (!role) return;
    try {
      const result = await invokeStudio('memory.export', {
        roleId: role.id,
        room: studio.selectedRoom,
      });
      if (result.cancelled) return;
      studio.pushToast(`已导出 ${result.count ?? 0} 条可用记忆（跳过 ${result.excluded ?? 0} 条不可用）`, 'success');
    } catch (error) {
      studio.pushToast(errorMessage(error, '导出记忆失败'), 'error');
    }
  }

  return {
    loading,
    items,
    rooms,
    inspectedSource,
    inspecting,
    load,
    saveManual,
    revise,
    retract,
    inspectSource,
    retractSource,
    exportCurrentRoom,
  };
});
