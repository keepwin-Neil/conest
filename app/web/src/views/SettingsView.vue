<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {motion} from 'motion-v';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  EyeOff,
  Gamepad2,
  Image,
  KeyRound,
  Radio,
  RefreshCw,
  Save,
  ShieldCheck,
  Volume2,
} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import SegmentedControl from '@/components/ui/SegmentedControl.vue';
import {invokeStudio} from '@/api/studio';
import {MODEL_PRESETS} from '@/constants/modelPresets';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatNumber} from '@/utils/format';

const studio = useStudioStore();

const provider = ref('openai');
const baseUrl = ref('https://api.openai.com/v1');
const model = ref('');
const authMode = ref<'bearer' | 'none'>('bearer');
const apiKey = ref('');
const showKey = ref(false);
const availableModels = ref<string[]>([]);
const saving = ref(false);
const listing = ref(false);
const checking = ref(false);
const credentialStatus = ref<string>('');

const authOptions = [
  {value: 'bearer' as const, label: 'API 密钥（加密保存）'},
  {value: 'none' as const, label: '无需密钥（本机服务）'},
];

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
  media: '媒体解码（内置 sharp）',
  recall: '本地向量召回',
  voice: '本机桌面语音',
  world: 'Godot 小屋世界',
  qq: '本机 OneBot 11（QQ）',
};

const adapterStatusLabel: Record<string, string> = {
  available: '就绪',
  degraded: '已降级',
  unavailable: '未启用',
  unchecked: '按需探测',
};

const adapterIcons: Record<string, typeof Image> = {
  media: Image,
  recall: Database,
  voice: Volume2,
  world: Gamepad2,
  qq: Radio,
};

function syncFromSelectedRole() {
  const settings = studio.selectedRole?.modelConfig?.settings;
  provider.value = settings?.provider || 'openai';
  baseUrl.value = settings?.baseUrl || selectedPreset.value.baseUrl;
  model.value = settings?.model || '';
  authMode.value = settings?.authMode === 'none' ? 'none' : 'bearer';
  apiKey.value = '';
  showKey.value = false;
  availableModels.value = [];
  credentialStatus.value = '';
}

watch(() => studio.selectedRole?.id, syncFromSelectedRole, {immediate: true});

function applyPreset(presetId: string) {
  provider.value = presetId;
  const preset = MODEL_PRESETS.find(p => p.id === presetId);
  if (!preset) return;
  if (preset.baseUrl) baseUrl.value = preset.baseUrl;
  authMode.value = preset.authMode;
  if (preset.models.length && !model.value) {
    model.value = preset.models[0];
  }
}

async function fetchModels() {
  const role = studio.selectedRole;
  if (!role) return;
  listing.value = true;
  try {
    const res = await invokeStudio('model.list', {
      roleId: role.id,
      baseUrl: baseUrl.value.trim(),
      authMode: authMode.value,
      ...(apiKey.value.trim() ? {key: apiKey.value.trim()} : {}),
    });
    availableModels.value = res.models ?? [];
    studio.pushToast(`已拉取 ${availableModels.value.length} 个可用模型`, 'success');
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取模型列表失败'), 'error');
  } finally {
    listing.value = false;
  }
}

async function checkCredential() {
  const role = studio.selectedRole;
  if (!role) return;
  checking.value = true;
  try {
    const res = await invokeStudio('model.checkCredential', {roleId: role.id});
    credentialStatus.value =
      res.authMode === 'none'
        ? '当前为无密钥模式（本地服务）'
        : res.readable
          ? '本机加密凭证读取正常（DPAPI / safeStorage）'
          : '未能读取凭证';
  } catch (error) {
    credentialStatus.value = errorMessage(error, '凭证校验失败');
  } finally {
    checking.value = false;
  }
}

async function saveConfig() {
  const role = studio.selectedRole;
  if (!role) return;
  saving.value = true;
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
    studio.pushToast(`已保存「${role.name}」的模型配置（密钥已加密保护）`, 'success');
  } catch (error) {
    studio.pushToast(errorMessage(error, '保存模型配置失败'), 'error');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="settings-page">
    <EmptyState
      v-if="!studio.selectedRole"
      :icon="Cpu"
      title="请先创建或选择一位伙伴"
      description="每位伙伴都可以绑定独立的模型服务商、接口地址与系统加密密钥。"
    />

    <div v-else class="settings-grid">
      <!-- Left Main Form -->
      <section class="card stack-lg">
        <div class="stack-sm">
          <div class="row-between">
            <div>
              <h3>独立模型配置</h3>
              <small class="faint">按伙伴单独配置接口与凭据，互不共享密钥。</small>
            </div>
            <span
              class="pill"
              :class="studio.selectedRole.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'"
            >
              <span class="status-dot" />
              <span>{{
                studio.selectedRole.modelConfig?.status === 'configured' ? '已配置就绪' : '待配置模型'
              }}</span>
            </span>
          </div>

          <div class="companion-pills">
            <button
              v-for="r in studio.roles"
              :key="r.id"
              type="button"
              class="role-pill"
              :class="{active: r.id === studio.selectedRole.id}"
              @click="studio.selectRole(r.id, studio.selectedRoom)"
            >
              <CompanionAvatar :name="r.name" :seed="r.id" size="xs" />
              <span>{{ r.name }}</span>
            </button>
          </div>
        </div>

        <div class="field">
          <label>模型服务商预设</label>
          <div class="preset-grid">
            <motion.button
              v-for="preset in MODEL_PRESETS"
              :key="preset.id"
              type="button"
              class="preset-card"
              :class="{active: provider === preset.id}"
              :title="preset.label"
              :while-hover="{y: -1.5}"
              :while-press="{scale: 0.98}"
              :transition="{type: 'spring', stiffness: 460, damping: 28}"
              @click="applyPreset(preset.id)"
            >
              <span class="preset-name">{{ preset.label }}</span>
              <small class="faint preset-sub">{{
                preset.authMode === 'none' ? '本地直连' : preset.models[0] || '自定义兼容'
              }}</small>
            </motion.button>
          </div>
        </div>

        <form class="stack-md" @submit.prevent="saveConfig">
          <div class="field">
            <label for="model-base-url">接口地址（远程强制 HTTPS，本机 127.0.0.1 可用 HTTP）</label>
            <input
              id="model-base-url"
              v-model="baseUrl"
              type="url"
              required
              placeholder="https://api.openai.com/v1"
            />
          </div>

          <div class="field">
            <label>认证方式</label>
            <div>
              <SegmentedControl v-model="authMode" :options="authOptions" />
            </div>
          </div>

          <div v-if="authMode === 'bearer'" class="field">
            <div class="row-between">
              <label for="model-api-key">API 密钥</label>
              <span v-if="studio.selectedRole.modelConfig?.settings?.hasKey" class="pill pill-ok">
                <KeyRound :size="11" />
                <span>已加密保存（留空沿用）</span>
              </span>
            </div>
            <div class="secret-wrap">
              <input
                id="model-api-key"
                v-model="apiKey"
                :type="showKey ? 'text' : 'password'"
                autocomplete="off"
                placeholder="sk-..."
                class="secret-input"
              />
              <button
                type="button"
                class="btn-quiet btn-icon eye-btn"
                :aria-label="showKey ? '隐藏密钥' : '显示密钥'"
                @click="showKey = !showKey"
              >
                <EyeOff v-if="showKey" :size="15" />
                <Eye v-else :size="15" />
              </button>
            </div>
          </div>

          <div class="field">
            <div class="row-between">
              <label for="model-name">模型名称</label>
              <button
                type="button"
                class="btn-quiet btn-sm"
                :disabled="!studio.hostConnected || listing"
                @click="fetchModels"
              >
                <RefreshCw :size="13" :class="{spin: listing}" />
                <span>{{ listing ? '读取中...' : '从接口拉取列表' }}</span>
              </button>
            </div>
            <input
              id="model-name"
              v-model="model"
              type="text"
              required
              :placeholder="selectedPreset.placeholder || '例如 gpt-4o-mini / deepseek-chat'"
            />
            <div v-if="availableModels.length || selectedPreset.models.length" class="chip-grid">
              <button
                v-for="m in (availableModels.length ? availableModels : selectedPreset.models).slice(0, 10)"
                :key="m"
                type="button"
                class="model-chip mono"
                :class="{active: model === m}"
                @click="model = m"
              >
                {{ m }}
              </button>
            </div>
          </div>

          <div class="form-footer row-between">
            <button
              type="button"
              :disabled="!studio.hostConnected || checking"
              @click="checkCredential"
            >
              <CheckCircle2 :size="15" />
              <span>{{ checking ? '校验中...' : '校验本机凭证' }}</span>
            </button>
            <button type="submit" class="btn-primary" :disabled="!canWrite || saving">
              <Save :size="15" />
              <span>{{ saving ? '保存中...' : '保存模型配置' }}</span>
            </button>
          </div>

          <p v-if="credentialStatus" class="status-note">
            <ShieldCheck :size="14" />
            <span>{{ credentialStatus }}</span>
          </p>
        </form>
      </section>

      <!-- Right Sidebar: Telemetry, Local Adapters, Security -->
      <aside class="stack-md">
        <section class="card stack-md">
          <div class="row-between">
            <div class="row">
              <Activity :size="16" class="accent-icon" />
              <h4>{{ studio.selectedRole.name }} 用量统计</h4>
            </div>
          </div>
          <div class="metric-pair">
            <div class="metric-box">
              <small class="faint">累计调用</small>
              <strong>{{ formatNumber(studio.selectedRole.usage?.calls) }}</strong>
            </div>
            <div class="metric-box">
              <small class="faint">计费 Token</small>
              <strong>{{ formatNumber(studio.selectedRole.usage?.charged) }}</strong>
            </div>
          </div>
        </section>

        <section class="card stack-md">
          <div class="row-between">
            <h4>本机可选适配器</h4>
            <span class="pill">{{ adapterList.length }} 项</span>
          </div>

          <div v-if="adapterList.length" class="adapter-list stack-sm">
            <div v-for="item in adapterList" :key="item.id" class="adapter-row">
              <span
                class="adapter-icon"
                :class="item.status === 'available' ? 'ok' : item.status === 'degraded' ? 'warn' : ''"
              >
                <component :is="adapterIcons[item.id] ?? Cpu" :size="15" />
              </span>
              <div class="adapter-copy">
                <div class="adapter-head">
                  <span class="adapter-name">{{ adapterLabel[item.id] ?? item.id }}</span>
                  <span
                    class="pill"
                    :class="
                      item.status === 'available'
                        ? 'pill-ok'
                        : item.status === 'degraded'
                          ? 'pill-warn'
                          : ''
                    "
                  >
                    <span class="status-dot" />
                    <span>{{ adapterStatusLabel[item.status] ?? item.status }}</span>
                  </span>
                </div>
                <small v-if="item.detail" class="faint adapter-detail">{{ item.detail }}</small>
              </div>
            </div>
          </div>
          <p v-else class="muted">静态图与 GIF 动图已由内置 sharp 原生支持，无需配置 FFmpeg。</p>
        </section>

        <section class="card security-card stack-sm">
          <div class="row">
            <span class="security-medallion">
              <ShieldCheck :size="17" />
            </span>
            <h4>零明文密钥与网络边界</h4>
          </div>
          <p class="muted security-copy">
            所有 API Key 经 Electron 系统级安全存储（DPAPI / safeStorage）加密保存，绝不写入业务 SQLite、导出快照或日志；渲染层生产态
            <span class="mono">connect-src</span> 锁定为 <span class="mono">'none'</span>，全部外部模型请求由主进程受控发起。
          </p>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.settings-page {
  max-width: 1220px;
  margin: 0 auto;
}

.settings-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(310px, 0.85fr);
  gap: 18px;
  align-items: start;
}

.companion-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.role-pill {
  min-height: 32px;
  padding: 3px 11px 3px 5px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 13px;
  box-shadow: none;
}

.role-pill.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(186px, 1fr));
  gap: 8px;
}

.preset-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-height: 56px;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-canvas);
  text-align: left;
  box-shadow: none;
  overflow: hidden;
  min-width: 0;
}

.preset-card:hover {
  border-color: var(--border-strong);
  background: var(--bg-subtle);
}

.preset-card.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 2px var(--accent-primary-ring);
}

.preset-name {
  display: block;
  width: 100%;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preset-card.active .preset-name {
  color: var(--accent-primary);
}

.preset-sub {
  display: block;
  width: 100%;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.secret-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.secret-input {
  padding-right: 40px;
}

.eye-btn {
  position: absolute;
  right: 4px;
}

.chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.model-chip {
  min-height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-canvas);
  color: var(--ink-secondary);
  box-shadow: none;
  font-size: 11.5px;
}

.model-chip.active,
.model-chip:hover {
  border-color: var(--accent-primary-border);
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.form-footer {
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
}

.status-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--status-ok);
}

.accent-icon {
  color: var(--accent-primary);
}

.metric-pair {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}

.metric-box {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.metric-box strong {
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.adapter-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 11px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.adapter-icon {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-subtle);
  color: var(--ink-muted);
  flex: none;
  margin-top: 1px;
}

.adapter-icon.ok {
  background: var(--status-ok-soft);
  color: var(--status-ok);
}

.adapter-icon.warn {
  background: var(--status-warn-soft);
  color: var(--status-warn);
}

.adapter-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.adapter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.adapter-name {
  font-size: 13px;
  font-weight: 560;
}

.adapter-detail {
  font-size: 11.5px;
  line-height: 1.5;
}

.security-medallion {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--status-ok-soft);
  color: var(--status-ok);
}

.security-copy {
  font-size: 12.5px;
  line-height: 1.65;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 980px) {
  .settings-grid {
    grid-template-columns: 1fr;
  }
}
</style>
