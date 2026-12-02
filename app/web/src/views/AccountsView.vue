<script setup lang="ts">
import {computed, ref} from 'vue';
import {Link2, Radio, Save, Unplug} from 'lucide-vue-next';
import EmptyState from '@/components/ui/EmptyState.vue';
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue';
import {invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';
import {errorMessage} from '@/utils/format';

const studio = useStudioStore();

const roleId = ref('');
const name = ref('');
const wsUrl = ref('ws://127.0.0.1:3001');
const selfId = ref('');
const owners = ref('');
const token = ref('');
const replyEnabled = ref(false);
const saving = ref(false);

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function saveAccount() {
  const targetRole = roleId.value || studio.selectedRole?.id;
  if (!targetRole || !wsUrl.value.trim()) return;
  saving.value = true;
  try {
    await invokeStudio('account.save', {
      roleId: targetRole,
      name: name.value.trim() || '本机 OneBot',
      wsUrl: wsUrl.value.trim(),
      selfId: selfId.value.trim(),
      owners: owners.value.trim(),
      token: token.value.trim(),
      replyEnabled: replyEnabled.value,
    });
    token.value = '';
    await studio.refresh(true);
    studio.pushToast('已保存 QQ / OneBot 接入配置', 'success');
  } catch (error) {
    studio.pushToast(errorMessage(error, '保存接入失败'), 'error');
  } finally {
    saving.value = false;
  }
}

async function connectAccount(id: string) {
  try {
    await invokeStudio('account.connect', {id});
    studio.pushToast('已发起连接', 'info');
    await studio.refresh(true);
  } catch (error) {
    studio.pushToast(errorMessage(error, '连接失败'), 'error');
  }
}

async function disconnectAccount(id: string) {
  try {
    await invokeStudio('account.disconnect', {id});
    studio.pushToast('已断开连接', 'info');
    await studio.refresh(true);
  } catch (error) {
    studio.pushToast(errorMessage(error, '断开失败'), 'error');
  }
}
</script>

<template>
  <div class="accounts-page stack-lg">
    <section class="card stack-md">
      <div class="row-between">
        <div class="row">
          <span class="radio-medallion">
            <Radio :size="18" />
          </span>
          <div>
            <h3>QQ / OneBot 11 外部接入</h3>
            <small class="faint">完全可选的本机桥接适配器，凭据经系统级安全存储加密。</small>
          </div>
        </div>
        <span class="pill">{{ studio.snapshot.accounts.length }} 个渠道</span>
      </div>

      <EmptyState
        v-if="!studio.snapshot.accounts.length"
        :icon="Radio"
        compact
        title="尚未配置任何 QQ 接入"
        description="QQ 属于可选外部渠道；不配置时主应用所有核心功能均可正常运行。"
      />

      <div v-else class="stack-sm">
        <article v-for="acc in studio.snapshot.accounts" :key="acc.id" class="row-between acc-row">
          <div class="stack-xs">
            <strong>{{ acc.name }}</strong>
            <div class="faint mono">
              {{ acc.ws_url }} · Self {{ acc.self_id || '未核对' }} ·
              {{ acc.reply_enabled ? '允许自动回复白名单主人' : '仅观察模式' }}
            </div>
          </div>
          <div class="row">
            <span class="pill" :class="acc.status === 'connected' ? 'pill-ok' : ''">
              <span class="status-dot" />
              <span>{{ acc.status || 'disconnected' }}</span>
            </span>
            <button
              v-if="canWrite && acc.status !== 'connected'"
              type="button"
              class="btn-primary btn-sm"
              @click="connectAccount(acc.id)"
            >
              <Link2 :size="13" />
              <span>连接</span>
            </button>
            <button
              v-if="canWrite && acc.status === 'connected'"
              type="button"
              class="btn-danger btn-sm"
              @click="disconnectAccount(acc.id)"
            >
              <Unplug :size="13" />
              <span>断开</span>
            </button>
          </div>
        </article>
      </div>
    </section>

    <section v-if="canWrite" class="card stack-md">
      <div>
        <h3>新增 OneBot 11 接入</h3>
        <small class="faint">默认保持只读观察，需显式授权并配置主人 QQ 白名单后才启用自动回复。</small>
      </div>

      <form class="stack-md" @submit.prevent="saveAccount">
        <div class="grid-2">
          <div class="field">
            <label for="acc-role">绑定伙伴</label>
            <select id="acc-role" v-model="roleId">
              <option value="">默认当前伙伴（{{ studio.selectedRole?.name || '未选' }}）</option>
              <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
            </select>
          </div>
          <div class="field">
            <label for="acc-name">接入名称</label>
            <input id="acc-name" v-model="name" type="text" placeholder="例如：本机 OneBot" />
          </div>
          <div class="field">
            <label for="acc-ws">WebSocket 地址</label>
            <input
              id="acc-ws"
              v-model="wsUrl"
              type="text"
              required
              placeholder="ws://127.0.0.1:3001"
            />
          </div>
          <div class="field">
            <label for="acc-self">机器人 QQ 号（Self ID）</label>
            <input id="acc-self" v-model="selfId" type="text" placeholder="5~15 位数字" />
          </div>
          <div class="field">
            <label for="acc-owners">主人白名单 QQ（逗号分隔）</label>
            <input id="acc-owners" v-model="owners" type="text" placeholder="12345678" />
          </div>
          <div class="field">
            <label for="acc-token">Access Token（系统级加密保存）</label>
            <input id="acc-token" v-model="token" type="password" autocomplete="off" />
          </div>
        </div>

        <div class="toggle-box">
          <ToggleSwitch
            v-model="replyEnabled"
            label="允许自动回复白名单主人的私聊消息"
            description="关闭时将仅作为只读观察接入。"
          />
        </div>

        <div>
          <button type="submit" class="btn-primary" :disabled="saving">
            <Save :size="14" />
            <span>{{ saving ? '保存中...' : '保存接入配置' }}</span>
          </button>
        </div>
      </form>
    </section>
  </div>
</template>

<style scoped>
.accounts-page {
  max-width: 1020px;
  margin: 0 auto;
}

.radio-medallion {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.acc-row {
  padding: 13px 15px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
}

.toggle-box {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}
</style>
