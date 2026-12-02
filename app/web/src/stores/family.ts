import {ref} from 'vue';
import {defineStore} from 'pinia';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {errorMessage} from '@/utils/format';
import {buildPreviewDemoFamily} from './previewDemo';
import {useStudioStore} from './studio';

export interface FamilyMemberItem {
  key: string;
  id: string;
  name: string;
  ready?: boolean;
  configId?: string | null;
  paused?: boolean;
}

export interface FamilyPostItem {
  id: string;
  number: number;
  actor: string;
  actor_label: string;
  body: string;
  status: string;
  created: number;
  replyTo?: string | null;
}

export interface FamilyViewState {
  mode: 'preview' | 'model';
  sceneId: string | null;
  members: FamilyMemberItem[];
  posts: FamilyPostItem[];
  nextBefore: number | null;
  rootCap: number | null;
  roomStopped: boolean;
  busy: boolean;
  speaker: string | null;
  speakerId: string | null;
  outcome: string | null;
  limit: number;
  isolated: boolean;
}

export interface FamilyNoteItem {
  id: string;
  content: string;
  versionId: string;
  version: number;
  created: number;
  eventTime?: string;
  status: string;
  usable: boolean;
}

export interface FamilyNotesState {
  sceneId: string;
  binding: string;
  names: string[];
  notes: FamilyNoteItem[];
  nextBefore: number | null;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000000';
}

export const useFamilyStore = defineStore('family', () => {
  const studio = useStudioStore();

  const loading = ref(false);
  const sending = ref(false);
  const view = ref<FamilyViewState | null>(null);
  const notesState = ref<FamilyNotesState | null>(null);
  const draft = ref('');
  const targetRoleId = ref<string>('');

  async function load(mode?: 'preview' | 'model') {
    if (!hasStudioBridge()) {
      if (studio.previewDemo) {
        const demo = buildPreviewDemoFamily();
        view.value = demo.view;
        notesState.value = demo.notesState;
        return;
      }
      view.value = null;
      notesState.value = null;
      return;
    }
    loading.value = true;
    try {
      const next = (await invokeStudio('family.view', mode ? {mode} : {})) as unknown as FamilyViewState;
      view.value = next;
      if (next.sceneId) {
        await loadNotes();
      } else {
        notesState.value = null;
      }
    } catch (error) {
      studio.pushToast(errorMessage(error, '读取家庭客厅失败'), 'error');
    } finally {
      loading.value = false;
    }
  }

  async function loadNotes() {
    if (!hasStudioBridge()) return;
    try {
      notesState.value = (await invokeStudio('family.notes', {})) as unknown as FamilyNotesState;
    } catch {
      notesState.value = null;
    }
  }

  async function setupFamily() {
    try {
      view.value = (await invokeStudio('family.setup', {
        mode: view.value?.mode ?? 'preview',
        choices: {},
      })) as unknown as FamilyViewState;
      await Promise.all([studio.refresh(true), loadNotes()]);
      studio.pushToast('已布置家庭客厅，三位伙伴已入座', 'success');
    } catch (error) {
      studio.pushToast(errorMessage(error, '布置家庭客厅失败'), 'error');
    }
  }

  async function switchMode(mode: 'preview' | 'model') {
    try {
      view.value = (await invokeStudio('family.mode', {mode})) as unknown as FamilyViewState;
      studio.pushToast(mode === 'preview' ? '已切换至本地合成试聊模式' : '已切换至角色真实模型模式', 'info');
    } catch (error) {
      studio.pushToast(errorMessage(error, '切换客厅模式失败'), 'error');
    }
  }

  async function sendTopic() {
    const content = draft.value.trim();
    const current = view.value;
    if (!content || !current || sending.value) return;
    sending.value = true;
    try {
      const expectedModels = Object.fromEntries(
        current.members.map(m => [m.id, m.configId ?? null])
      );
      await invokeStudio('family.send', {
        mode: current.mode,
        content,
        targetRoleId: targetRoleId.value || null,
        limit: current.limit || 3,
        requestId: makeUuid(),
        expectedModels,
      });
      draft.value = '';
      await load(current.mode);
    } catch (error) {
      studio.pushToast(errorMessage(error, '客厅发言失败'), 'error');
    } finally {
      sending.value = false;
    }
  }

  async function stopRound() {
    try {
      await invokeStudio('family.stop', {});
      studio.pushToast('已停止本轮客厅接话', 'info');
      await load(view.value?.mode);
    } catch (error) {
      studio.pushToast(errorMessage(error, '停止接话失败'), 'error');
    }
  }

  async function saveNote(content: string, eventTime = ''): Promise<boolean> {
    if (!notesState.value || !content.trim()) return false;
    try {
      await invokeStudio('family.note.save', {
        content: content.trim(),
        eventTime: eventTime.trim(),
        binding: notesState.value.binding,
        requestId: makeUuid(),
      });
      studio.pushToast('已记入家庭共同记事本', 'success');
      await loadNotes();
      return true;
    } catch (error) {
      studio.pushToast(errorMessage(error, '保存家庭记事失败'), 'error');
      return false;
    }
  }

  async function removeNote(note: FamilyNoteItem) {
    try {
      await invokeStudio('family.note.remove', {
        id: note.id,
        expectedVersionId: note.versionId,
      });
      studio.pushToast('已停用该条家庭记事', 'info');
      await loadNotes();
    } catch (error) {
      studio.pushToast(errorMessage(error, '停用记事失败'), 'error');
    }
  }

  return {
    loading,
    sending,
    view,
    notesState,
    draft,
    targetRoleId,
    load,
    loadNotes,
    setupFamily,
    switchMode,
    sendTopic,
    stopRound,
    saveNote,
    removeNote,
  };
});
