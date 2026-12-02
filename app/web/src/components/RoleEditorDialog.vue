<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {invokeStudio} from '@/api/studio';
import type {PersonaRevisionDetail, RoleRecord} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

const props = defineProps<{
  open: boolean;
  role: RoleRecord | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved'): void;
}>();

const studio = useStudioStore();

const name = ref('');
const persona = ref('');
const saving = ref(false);
const error = ref('');
const selectedRevision = ref<PersonaRevisionDetail | null>(null);
const loadingRevision = ref(false);

const isEdit = computed(() => Boolean(props.role));
const approvalTicket = computed(() => props.role?.personaInfo?.desktopApproval ?? null);
const revisions = computed(() => props.role?.personaInfo?.revisions ?? []);

watch(
  () => [props.open, props.role] as const,
  ([isOpen, role]) => {
    if (!isOpen) return;
    name.value = role?.name ?? '';
    persona.value = role?.persona ?? '';
    error.value = '';
    selectedRevision.value = null;
  },
  {immediate: true}
);

async function viewRevision(version: number) {
  if (!props.role) return;
  loadingRevision.value = true;
  error.value = '';
  try {
    selectedRevision.value = (await invokeStudio('persona.revision', {
      roleId: props.role.id,
      version,
    })) as unknown as PersonaRevisionDetail;
  } catch (err) {
    error.value = errorMessage(err, '无法读取该历史设定版本');
  } finally {
    loadingRevision.value = false;
  }
}

async function submit() {
  if (!name.value.trim()) {
    error.value = '请填写伙伴名称。';
    return;
  }
  saving.value = true;
  error.value = '';
  try {
    const trimmedName = name.value.trim();
    const trimmedPersona = persona.value.trim();
    const personaApproval =
      props.role && approvalTicket.value
        ? {
            ...approvalTicket.value,
            name: trimmedName,
            body: trimmedPersona,
          }
        : undefined;
    await invokeStudio('role.save', {
      ...(props.role ? {id: props.role.id} : {}),
      name: trimmedName,
      persona: trimmedPersona,
      ...(personaApproval ? {personaApproval} : {}),
    });
    await studio.refresh(true);
    studio.pushToast(isEdit.value ? `已更新「${trimmedName}」设定` : `已创建新伙伴「${trimmedName}」`, 'success');
    emit('saved');
    emit('close');
  } catch (err) {
    error.value = errorMessage(err, '保存伙伴设定失败');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="dialog-backdrop" @click.self="emit('close')">
    <div class="dialog-panel stack-md" role="dialog" aria-modal="true" :aria-label="isEdit ? '编辑伙伴设定' : '新建伙伴'">
      <div class="row-between">
        <h2>{{ isEdit ? `编辑伙伴 · ${role?.name}` : '新建伙伴' }}</h2>
        <button type="button" class="btn-quiet" @click="emit('close')">关闭</button>
      </div>

      <form class="stack-md" @submit.prevent="submit">
        <div class="field">
          <label for="role-name">伙伴称呼</label>
          <input id="role-name" v-model="name" type="text" maxlength="60" placeholder="例如：小鲸鱼、阿龙、妈妈" required />
        </div>

        <div class="field">
          <label for="role-persona">角色设定（私聊中仅在获准授权后可见）</label>
          <textarea
            id="role-persona"
            v-model="persona"
            rows="6"
            placeholder="描述她的性格、说话风格、生活习惯与和你的关系..."
          />
        </div>

        <div v-if="isEdit && approvalTicket" class="approval-note">
          当前主私聊已授权此设定（版本 v{{ approvalTicket.sourceVersion }}），保存后将自动随审批票据续期并归档旧版，旧回复证明链会自动退役。
        </div>

        <section v-if="isEdit && revisions.length > 1" class="revisions-box stack-sm">
          <div class="row-between">
            <span class="muted">设定历史归档（点击核对）</span>
            <span class="pill">共 {{ revisions.length }} 版</span>
          </div>
          <div class="row">
            <button
              v-for="rev in revisions.slice(0, 6)"
              :key="rev.version"
              type="button"
              class="btn-quiet rev-chip"
              :disabled="loadingRevision"
              @click="viewRevision(rev.version)"
            >
              v{{ rev.version }} · {{ rev.name }}
            </button>
          </div>
          <div v-if="selectedRevision" class="rev-preview">
            <div class="row-between">
              <strong>v{{ selectedRevision.version }} · {{ selectedRevision.name }}</strong>
              <small class="muted">{{ formatDateTime(selectedRevision.at) }}</small>
            </div>
            <p class="rev-body">{{ selectedRevision.body || '（空白设定）' }}</p>
          </div>
        </section>

        <p v-if="error" class="error-text">{{ error }}</p>

        <div class="row-between">
          <span class="muted">{{ isEdit ? '修改前会自动归档旧设定版本' : '创建后可立即配置独立模型与私聊' }}</span>
          <div class="row">
            <button type="button" @click="emit('close')">取消</button>
            <button type="submit" class="btn-primary" :disabled="saving">
              {{ saving ? '保存中...' : '保存设定' }}
            </button>
          </div>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.approval-note {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--accent-ok-soft);
  color: var(--accent-ok);
  font-size: 12.5px;
}

.revisions-box {
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
}

.rev-chip {
  min-height: 28px;
  padding: 0 10px;
  font-size: 12px;
  background: var(--bg-paper);
  border: 1px solid var(--border-soft);
}

.rev-preview {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-paper);
  border: 1px solid var(--border-soft);
}

.rev-body {
  margin-top: 6px;
  white-space: pre-wrap;
  font-size: 13px;
  color: var(--ink-secondary);
}

.error-text {
  color: var(--accent-danger);
  font-size: 13px;
}
</style>
