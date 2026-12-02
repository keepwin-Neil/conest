<script setup lang="ts">
import {computed, ref, watch} from 'vue';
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
const availableModels = ref<string[]>([]);
const saving = ref(false);
const listing = ref(false);
const checking = ref(false);
const credentialStatus = ref<string>('');

const canWrite = computed(() => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated);
const selectedPreset = computed(() => MODEL_PRESETS.find(p => p.id === provider.value) ?? MODEL_PRESETS[0]);
const adapterList = computed(() => Object.values(studio.snapshot.integration?.adapters?.adapters ?? {}));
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

function syncFromSelectedRole() {
  const settings = studio.selectedRole?.modelConfig?.settings;
  provider.value = settings?.provider || 'openai';
  baseUrl.value = settings?.baseUrl || selectedPreset.value.baseUrl;
  model.value = settings?.model || '';
  authMode.value = settings?.authMode === 'none' ? 'none' : 'bearer';
  apiKey.value = '';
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
  <div v-if="!studio.selectedRole" class="empty-state">请先创建伙伴后再配置独立模型。</div>

  <div v-else class="settings-grid">
    <section class="card stack-md">
      <div class="row-between">
        <h3>按伙伴独立配置模型</h3>
        <select
          class="role-select"
          :value="studio.selectedRole.id"
          aria-label="选择伙伴"
          @change="studio.selectRole(($event.target as HTMLSelectElement).value, studio.selectedRoom)"
        >
          <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </div>

      <div class="preset-grid">
        <button
          v-for="preset in MODEL_PRESETS"
          :key="preset.id"
          type="button"
          class="preset-btn"
          :class="{active: provider === preset.id}"
          @click="applyPreset(preset.id)"
        >
          {{ preset.label }}
        </button>
      </div>

      <form class="stack-md" @submit.prevent="saveConfig">
        <div class="field">
          <label for="model-base-url">接口地址（远程接口强制 HTTPS，本地 127.0.0.1 可用 HTTP）</label>
          <input id="model-base-url" v-model="baseUrl" type="url" required placeholder="https://api.openai.com/v1" />
        </div>

        <div class="field">
          <label for="model-auth-mode">认证方式</label>
          <select id="model-auth-mode" v-model="authMode">
            <option value="bearer">API 密钥（系统级加密保存，绝不明文落盘）</option>
            <option value="none">无需密钥（仅限本机 Ollama / LM Studio）</option>
          </select>
        </div>

        <div v-if="authMode === 'bearer'" class="field">
          <label for="model-api-key">
            API 密钥
            <span v-if="studio.selectedRole.modelConfig?.settings?.hasKey" class="muted">
              （已在本机加密保存；留空表示沿用原密钥）
            </span>
          </label>
          <input
            id="model-api-key"
            v-model="apiKey"
            type="password"
            autocomplete="off"
            placeholder="sk-..."
          />
        </div>

        <div class="field">
          <div class="row-between">
            <label for="model-name">模型名称</label>
            <button type="button" class="btn-quiet mini-btn" :disabled="!studio.hostConnected || listing" @click="fetchModels">
              {{ listing ? '读取中...' : '从接口拉取列表' }}
            </button>
          </div>
          <input
            id="model-name"
            v-model="model"
            type="text"
            required
            :placeholder="selectedPreset.placeholder || '例如 gpt-4o-mini / deepseek-chat'"
          />
          <div v-if="availableModels.length || selectedPreset.models.length" class="row">
            <button
              v-for="m in (availableModels.length ? availableModels : selectedPreset.models).slice(0, 10)"
              :key="m"
              type="button"
              class="btn-quiet chip-btn"
              @click="model = m"
            >
              {{ m }}
            </button>
          </div>
        </div>

        <div class="row-between">
          <button type="button" :disabled="!studio.hostConnected || checking" @click="checkCredential">
            {{ checking ? '校验中...' : '校验本机凭证' }}
          </button>
          <button type="submit" class="btn-primary" :disabled="!canWrite || saving">
            {{ saving ? '保存中...' : '保存模型配置' }}
          </button>
        </div>

        <p v-if="credentialStatus" class="muted">{{ credentialStatus }}</p>
      </form>
    </section>

    <aside class="stack-md">
      <section class="card stack-sm">
        <h3>当前伙伴用量统计</h3>
        <div class="usage-row">
          <span class="muted">累计模型调用</span>
          <strong>{{ formatNumber(studio.selectedRole.usage?.calls) }} 次</strong>
        </div>
        <div class="usage-row">
          <span class="muted">已计费 Token</span>
          <strong>{{ formatNumber(studio.selectedRole.usage?.charged) }}</strong>
        </div>
        <div class="usage-row">
          <span class="muted">配置状态</span>
          <span class="pill" :class="studio.selectedRole.modelConfig?.status === 'configured' ? 'pill-ok' : 'pill-warn'">
            {{ studio.selectedRole.modelConfig?.status === 'configured' ? '已配置' : '未配置' }}
          </span>
        </div>
      </section>

      <section class="card stack-sm">
        <h3>本机可选能力状态</h3>
        <div v-if="adapterList.length" class="stack-sm">
          <div v-for="item in adapterList" :key="item.id" class="usage-row">
            <div>
              <div>{{ adapterLabel[item.id] ?? item.id }}</div>
              <small v-if="item.detail" class="muted">{{ item.detail }}</small>
            </div>
            <span
              class="pill"
              :class="item.status === 'available' ? 'pill-ok' : item.status === 'degraded' ? 'pill-warn' : ''"
            >
              {{ adapterStatusLabel[item.status] ?? item.status }}
            </span>
          </div>
        </div>
        <p v-else class="muted">静态图与 GIF 动图已由内置 sharp 支持，无需配置外部 FFmpeg。</p>
      </section>

      <section class="card stack-sm">
        <h3>安全边界说明</h3>
        <p class="muted">
          所有 API Key 均通过 Electron 系统级加密保存（DPAPI / safeStorage），不会写入业务 SQLite 数据库、快照或前端内存日志；渲染层生产态 `connect-src` 锁定为 `'none'`，所有模型请求均由主进程受控发出。
        </p>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.settings-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 18px;
  align-items: start;
}

.role-select {
  width: auto;
  min-width: 150px;
}

.preset-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.preset-btn {
  min-height: 32px;
  padding: 0 11px;
  font-size: 12.5px;
}

.preset-btn.active {
  background: var(--accent-pine);
  border-color: var(--accent-pine);
  color: #fffdf8;
}

.mini-btn {
  min-height: 28px;
  padding: 0 8px;
  font-size: 12px;
}

.chip-btn {
  min-height: 26px;
  padding: 0 9px;
  font-size: 12px;
  border: 1px solid var(--border-soft);
}

.usage-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 0;
  border-bottom: 1px solid var(--border-soft);
}

.usage-row:last-child {
  border-bottom: none;
}

@media (max-width: 980px) {
  .settings-grid {
    grid-template-columns: 1fr;
  }
}
</style>
