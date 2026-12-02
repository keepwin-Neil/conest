<script setup lang="ts">
import {computed, onMounted, ref, watch} from 'vue';
import {
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FolderSync,
  Gamepad2,
  HardDriveDownload,
  Image,
  Moon,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Volume2,
} from 'lucide-vue-next';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {MODEL_PRESETS} from '@/constants/modelPresets';
import type {MaintenanceStatus} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {useThemeStore, type StudioSection} from '@/stores/theme';
import {errorMessage, formatDateTime} from '@/utils/format';

const studio = useStudioStore();
const theme = useThemeStore();

const sectionOptions = [
  {value: 'models' as const, label: '模型'},
  {value: 'contacts' as const, label: '联系'},
  {value: 'accounts' as const, label: 'QQ'},
  {value: 'runtime' as const, label: '安全'},
];

/* Models state */
const provider = ref('openai');
const baseUrl = ref('https://api.openai.com/v1');
const model = ref('');
const authMode = ref<'bearer' | 'none'>('bearer');
const apiKey = ref('');
const showKey = ref(false);
const availableModels = ref<string[]>([]);
const credMsg = ref('');
const busy = ref('');

/* Contact state */
const contactEnabled = ref(false);
const contactStart = ref('10:00');
const contactEnd = ref('21:00');
const contactLimit = ref(1);
const contactInterval = ref(240);
const contactMeta = ref<{version: number; expectedConfigId?: string | null; expectedBudgetId?: string | null; timeZone?: string} | null>(null);

/* QQ Account state */
const accName = ref('');
const accWs = ref('ws://127.0.0.1:3001');
const accSelf = ref('');
const accOwners = ref('');
const accToken = ref('');
const accReply = ref(false);

/* Runtime state */
const maintenance = ref<MaintenanceStatus | null>(null);

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);
const selectedPreset = computed(
  () => MODEL_PRESETS.find(p => p.id === provider.value) ?? MODEL_PRESETS[0]
);
const adapterList = computed(() =>
  Object.values(studio.snapshot.integration?.adapters?.adapters ?? {})
);
const adapterLabel: Record<string, string> = {
  media: '媒体解码（sharp）',
  recall: '本地向量召回',
  voice: '桌面语音',
  world: 'Godot 小屋世界',
  qq: 'OneBot 11（QQ）',
};
const adapterStatusLabel: Record<string, string> = {
  available: '就绪',
  degraded: '降级',
  unavailable: '未启用',
  unchecked: '按需',
};
const adapterIcons: Record<string, typeof Image> = {
  media: Image,
  recall: Database,
  voice: Volume2,
  world: Gamepad2,
  qq: Radio,
};

function syncRoleModel() {
  const s = studio.selectedRole?.modelConfig?.settings;
  provider.value = s?.provider || 'openai';
  baseUrl.value = s?.baseUrl || selectedPreset.value.baseUrl;
  model.value = s?.model || '';
  authMode.value = s?.authMode === 'none' ? 'none' : 'bearer';
  apiKey.value = '';
  credMsg.value = '';
}

function applyPreset(id: string) {
  provider.value = id;
  const preset = MODEL_PRESETS.find(p => p.id === id);
  if (!preset) return;
  if (preset.baseUrl) baseUrl.value = preset.baseUrl;
  authMode.value = preset.authMode;
  if (preset.models.length && !model.value) model.value = preset.models[0];
}

async function fetchModels() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) return;
  busy.value = 'list';
  try {
    const res = await invokeStudio('model.list', {
      roleId: role.id,
      baseUrl: baseUrl.value.trim(),
      authMode: authMode.value,
      ...(apiKey.value.trim() ? {key: apiKey.value.trim()} : {}),
    });
    availableModels.value = res.models ?? [];
    studio.pushToast(`已拉取 ${availableModels.value.length} 个可用模型`, 'success');
  } catch (e) {
    studio.pushToast(errorMessage(e, '读取模型列表失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function checkCred() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) return;
  busy.value = 'cred';
  try {
    const res = await invokeStudio('model.checkCredential', {roleId: role.id});
    credMsg.value = res.authMode === 'none' ? '无密钥本地服务' : res.readable ? '系统加密凭证正常' : '无法读取凭证';
  } catch (e) {
    credMsg.value = errorMessage(e, '校验失败');
  } finally {
    busy.value = '';
  }
}

async function saveModel() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) return;
  busy.value = 'save-model';
  try {
    await invokeStudio('model.save', {
      roleId: role.id,
      provider: provider.value,
      baseUrl: baseUrl.value.trim(),
      model: model.value.trim(),
      authMode: authMode.value,
      ...(authMode.value === 'bearer' && apiKey.value.trim() ? {key: apiKey.value.trim()} : {}),
    });
    apiKey.value = '';
    await studio.refresh(true);
    studio.pushToast(`已加密保存「${role.name}」模型配置`, 'success');
  } catch (e) {
    studio.pushToast(errorMessage(e, '保存模型配置失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function loadContact() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) return;
  try {
    const res = (await invokeStudio('contact.status', {roleId: role.id})) as {
      policy?: {enabled: boolean; version: number; start: string; end: string; dailyLimit: number; minIntervalMinutes: number; timeZone?: string};
      expectedConfigId?: string | null;
      expectedBudgetId?: string | null;
    };
    if (res?.policy) {
      contactEnabled.value = res.policy.enabled;
      contactStart.value = res.policy.start;
      contactEnd.value = res.policy.end;
      contactLimit.value = res.policy.dailyLimit;
      contactInterval.value = res.policy.minIntervalMinutes;
      contactMeta.value = {
        version: res.policy.version,
        expectedConfigId: res.expectedConfigId,
        expectedBudgetId: res.expectedBudgetId,
        timeZone: res.policy.timeZone,
      };
    }
  } catch {
    contactMeta.value = null;
  }
}

async function saveContact() {
  const role = studio.selectedRole;
  if (!role || !contactMeta.value || !hasStudioBridge()) return;
  busy.value = 'contact';
  try {
    await invokeStudio('contact.save', {
      roleId: role.id,
      expectedVersion: contactMeta.value.version,
      expectedConfigId: contactMeta.value.expectedConfigId ?? null,
      expectedBudgetId: contactMeta.value.expectedBudgetId ?? null,
      enabled: contactEnabled.value,
      rules: {
        timeZone: contactMeta.value.timeZone || 'Asia/Shanghai',
        start: contactStart.value,
        end: contactEnd.value,
        dailyLimit: Number(contactLimit.value),
        minIntervalMinutes: Number(contactInterval.value),
      },
    });
    studio.pushToast('已保存主动联系策略', 'success');
    await loadContact();
  } catch (e) {
    studio.pushToast(errorMessage(e, '保存策略失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function dndToday() {
  const role = studio.selectedRole;
  if (!role || !contactMeta.value || !hasStudioBridge()) return;
  try {
    await invokeStudio('contact.dnd', {roleId: role.id, expectedVersion: contactMeta.value.version, today: true});
    studio.pushToast('已开启今日勿扰', 'info');
    await loadContact();
  } catch (e) {
    studio.pushToast(errorMessage(e, '设置勿扰失败'), 'error');
  }
}

async function saveAccount() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) return;
  busy.value = 'acc';
  try {
    await invokeStudio('account.save', {
      roleId: role.id,
      name: accName.value.trim() || '本机 OneBot',
      wsUrl: accWs.value.trim(),
      selfId: accSelf.value.trim(),
      owners: accOwners.value.trim(),
      token: accToken.value.trim(),
      replyEnabled: accReply.value,
    });
    accToken.value = '';
    await studio.refresh(true);
    studio.pushToast('已保存 OneBot 11 接入配置', 'success');
  } catch (e) {
    studio.pushToast(errorMessage(e, '保存接入失败'), 'error');
  } finally {
    busy.value = '';
  }
}

async function loadMaintenance() {
  if (!hasStudioBridge()) return;
  try {
    maintenance.value = (await invokeStudio('maintenance.status', {})) as unknown as MaintenanceStatus;
  } catch {
    maintenance.value = null;
  }
}

async function runMaintenance(action: 'safe' | 'backup' | 'restore') {
  if (!hasStudioBridge()) return;
  busy.value = action;
  try {
    if (action === 'safe') {
      if (studio.safeModeActive) {
        await invokeStudio('safe.exit', {});
        studio.pushToast('已退出安全模式', 'success');
      } else {
        await invokeStudio('safe.enter', {reason: '用户手动开启安全模式'});
        studio.pushToast('已进入安全模式（只读保护）', 'info');
      }
    } else if (action === 'backup') {
      const res = await invokeStudio('maintenance.backup', {});
      if (!res.cancelled) studio.pushToast(`备份完成：${res.directory ?? ''}`, 'success');
    } else {
      const res = await invokeStudio('maintenance.restore', {});
      if (!res.cancelled) studio.pushToast(`隔离恢复副本已建：${res.directory ?? ''}`, 'success');
    }
    await Promise.all([studio.refresh(true), loadMaintenance()]);
  } catch (e) {
    studio.pushToast(errorMessage(e), 'error');
  } finally {
    busy.value = '';
  }
}

watch(() => studio.selectedRole?.id, () => {
  syncRoleModel();
  if (theme.studioSection === 'contacts') void loadContact();
}, {immediate: true});

watch(
  () => theme.studioSection,
  (sec: StudioSection) => {
    if (sec === 'contacts') void loadContact();
    if (sec === 'runtime') void loadMaintenance();
  }
);

onMounted(() => {
  if (theme.studioSection === 'runtime') void loadMaintenance();
});
</script>

<template>
  <div class="stack-md">
    <SegmentedControl v-model="theme.studioSection" :options="sectionOptions" />

    <!-- MODELS & LOCAL ADAPTERS -->
    <template v-if="theme.studioSection === 'models'">
      <section v-if="studio.selectedRole" class="card stack-sm">
        <div class="row-between">
          <strong class="sec-title">{{ studio.selectedRole.name }} · 模型配置</strong>
          <span
            class="pill"
            :class="studio.selectedRole.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'"
          >
            {{ studio.selectedRole.modelConfig?.status === 'configured' ? '已就绪' : '待配置' }}
          </span>
        </div>

        <div class="preset-chips">
          <button
            v-for="p in MODEL_PRESETS"
            :key="p.id"
            type="button"
            class="preset-mini"
            :class="{active: provider === p.id}"
            :title="p.label"
            @click="applyPreset(p.id)"
          >
            {{ p.label.replace(/（.*?）/, '') }}
          </button>
        </div>

        <form class="stack-sm" @submit.prevent="saveModel">
          <div class="field">
            <label for="rw-url">接口地址</label>
            <input id="rw-url" v-model="baseUrl" type="url" required placeholder="https://api.openai.com/v1" />
          </div>

          <div class="field">
            <label for="rw-key">API 密钥（DPAPI / safeStorage 系统加密）</label>
            <div class="key-box">
              <input
                id="rw-key"
                v-model="apiKey"
                :type="showKey ? 'text' : 'password'"
                placeholder="sk-...（留空沿用）"
              />
              <button type="button" class="btn-quiet btn-icon eye-ico" @click="showKey = !showKey">
                <EyeOff v-if="showKey" :size="13" />
                <Eye v-else :size="13" />
              </button>
            </div>
          </div>

          <div class="field">
            <div class="row-between">
              <label for="rw-model">模型名称</label>
              <button
                type="button"
                class="btn-quiet btn-sm mini-btn"
                :disabled="!studio.hostConnected || busy === 'list'"
                @click="fetchModels"
              >
                <RefreshCw :size="11" />
                <span>拉取</span>
              </button>
            </div>
            <input id="rw-model" v-model="model" type="text" required placeholder="deepseek-chat / gpt-4o-mini" />
            <div class="preset-chips">
              <button
                v-for="m in (availableModels.length ? availableModels : selectedPreset.models).slice(0, 6)"
                :key="m"
                type="button"
                class="preset-mini mono"
                :class="{active: model === m}"
                @click="model = m"
              >
                {{ m }}
              </button>
            </div>
          </div>

          <div class="row-between">
            <button type="button" class="btn-sm" :disabled="!studio.hostConnected || !!busy" @click="checkCred">
              <CheckCircle2 :size="12" />
              <span>校验凭证</span>
            </button>
            <button type="submit" class="btn-primary btn-sm" :disabled="!canWrite || !!busy">
              <Save :size="12" />
              <span>保存配置</span>
            </button>
          </div>
          <small v-if="credMsg" class="ok-copy">{{ credMsg }}</small>
        </form>
      </section>

      <!-- Local Adapters Health Matrix -->
      <section class="card stack-sm">
        <div class="row-between">
          <strong class="sec-title">本机可选适配器</strong>
          <span class="pill mono">{{ adapterList.length }}</span>
        </div>
        <div class="stack-xs">
          <div v-for="item in adapterList" :key="item.id" class="adapter-mini">
            <component :is="adapterIcons[item.id] ?? Cpu" :size="13" class="faint" />
            <span class="adapter-lbl">{{ adapterLabel[item.id] ?? item.id }}</span>
            <span
              class="pill"
              :class="item.status === 'available' ? 'pill-ok' : item.status === 'degraded' ? 'pill-warn' : ''"
            >
              {{ adapterStatusLabel[item.status] ?? item.status }}
            </span>
          </div>
        </div>
      </section>
    </template>

    <!-- PROACTIVE CONTACTS -->
    <template v-else-if="theme.studioSection === 'contacts'">
      <section class="card stack-sm">
        <strong class="sec-title">主动联系与勿扰策略</strong>
        <ToggleSwitch v-model="contactEnabled" :disabled="!canWrite" label="允许在授权时段主动问候" />
        <div class="mini-2col">
          <div class="field">
            <label>最早时段</label>
            <input v-model="contactStart" type="text" placeholder="10:00" />
          </div>
          <div class="field">
            <label>最晚时段</label>
            <input v-model="contactEnd" type="text" placeholder="21:00" />
          </div>
          <div class="field">
            <label>最小间隔（分）</label>
            <input v-model.number="contactInterval" type="text" />
          </div>
          <div class="field">
            <label>每日上限</label>
            <input v-model.number="contactLimit" type="text" />
          </div>
        </div>
        <div class="row-between">
          <button type="button" class="btn-sm" :disabled="!canWrite" @click="dndToday">
            <Moon :size="12" />
            <span>今日勿扰</span>
          </button>
          <button type="button" class="btn-primary btn-sm" :disabled="!canWrite || !!busy" @click="saveContact">
            保存策略
          </button>
        </div>
      </section>
    </template>

    <!-- QQ / ONEBOT -->
    <template v-else-if="theme.studioSection === 'accounts'">
      <section class="card stack-sm">
        <strong class="sec-title">QQ / OneBot 11 渠道</strong>
        <p v-if="!studio.snapshot.accounts.length" class="faint mini-note">
          尚未配置外部 QQ 渠道；未配置时主应用完全正常运行。
        </p>
        <div v-for="acc in studio.snapshot.accounts" :key="acc.id" class="adapter-mini">
          <span class="adapter-lbl">{{ acc.name }}</span>
          <span class="pill" :class="acc.status === 'connected' ? 'pill-ok' : ''">{{ acc.status || '离线' }}</span>
        </div>

        <form v-if="canWrite" class="stack-xs" @submit.prevent="saveAccount">
          <input v-model="accName" type="text" placeholder="接入名称（如：本机 OneBot）" />
          <input v-model="accWs" type="text" required placeholder="ws://127.0.0.1:3001" />
          <input v-model="accSelf" type="text" placeholder="机器人 QQ 号" />
          <input v-model="accOwners" type="text" placeholder="主人白名单 QQ（逗号分隔）" />
          <input v-model="accToken" type="password" placeholder="Access Token（系统加密）" />
          <ToggleSwitch v-model="accReply" label="允许自动回复白名单主人" />
          <button type="submit" class="btn-primary btn-sm" :disabled="!!busy">保存接入</button>
        </form>
      </section>
    </template>

    <!-- RUNTIME & SAFETY -->
    <template v-else>
      <section class="card stack-sm">
        <div class="row-between">
          <strong class="sec-title">运行保护与隔离恢复</strong>
          <span
            class="pill"
            :class="studio.safeModeActive ? 'pill-danger' : studio.isPaused ? 'pill-warn' : 'pill-ok'"
          >
            {{ studio.safeModeActive ? '安全模式' : studio.isPaused ? '已暂停' : '运行正常' }}
          </span>
        </div>
        <div class="row">
          <button
            type="button"
            class="btn-sm"
            :class="studio.isPaused ? 'btn-primary' : 'btn-danger'"
            :disabled="!studio.hostConnected || !!busy"
            @click="studio.toggleGlobalPause()"
          >
            <Play v-if="studio.isPaused" :size="12" />
            <Pause v-else :size="12" />
            <span>{{ studio.isPaused ? '恢复运行' : '暂停全部' }}</span>
          </button>
          <button type="button" class="btn-sm" :disabled="!studio.hostConnected || !!busy" @click="runMaintenance('safe')">
            <ShieldAlert :size="12" />
            <span>{{ studio.safeModeActive ? '退出安全模式' : '安全模式' }}</span>
          </button>
        </div>
        <div class="row">
          <button type="button" class="btn-primary btn-sm" :disabled="!studio.hostConnected || !!busy" @click="runMaintenance('backup')">
            <HardDriveDownload :size="12" />
            <span>完整备份</span>
          </button>
          <button type="button" class="btn-sm" :disabled="!studio.hostConnected || !!busy" @click="runMaintenance('restore')">
            <FolderSync :size="12" />
            <span>隔离恢复</span>
          </button>
        </div>
        <small v-if="maintenance" class="faint mono">
          v{{ maintenance.appVersion }} · Schema V{{ maintenance.schemaVersion }}
        </small>
      </section>

      <section class="card stack-xs">
        <div class="row-between">
          <strong class="sec-title">微内核切片与活动日志</strong>
          <ShieldCheck :size="13" class="ok-copy" />
        </div>
        <div class="preset-chips">
          <span
            v-for="(enabled, id) in studio.capabilities"
            :key="id"
            class="pill mono"
            :class="enabled ? 'pill-ok' : ''"
          >
            {{ id }}
          </span>
        </div>
        <div v-for="(ev, idx) in studio.snapshot.events.slice(0, 5)" :key="ev.id ?? idx" class="log-line">
          <span class="log-msg">{{ ev.message }}</span>
          <small class="faint mono">{{ formatDateTime(ev.created) }}</small>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.sec-title {
  font-size: 12.5px;
  font-weight: 630;
}

.preset-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.preset-mini {
  min-height: 24px;
  padding: 0 8px;
  font-size: 11px;
  background: var(--glass-recessed);
  border-color: var(--border-subtle);
  box-shadow: none;
}

.preset-mini.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
}

.key-box {
  position: relative;
  display: flex;
  align-items: center;
}

.eye-ico {
  position: absolute;
  right: 3px;
  width: 26px;
  height: 26px;
  min-height: 26px;
}

.mini-btn {
  min-height: 22px;
  padding: 0 6px;
  font-size: 11px;
}

.ok-copy {
  color: var(--status-ok);
}

.adapter-mini {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--glass-recessed);
  font-size: 12px;
}

.adapter-lbl {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mini-2col {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
}

.mini-note {
  font-size: 12px;
  line-height: 1.5;
}

.log-line {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px 0;
  border-top: 1px solid var(--border-subtle);
  font-size: 11.5px;
}

.log-msg {
  color: var(--ink-secondary);
}
</style>
