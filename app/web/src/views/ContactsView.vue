<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {Bell, Moon, Save} from 'lucide-vue-next';
import CompanionAvatar from '@/components/ui/CompanionAvatar.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

interface ContactPolicy {
  enabled: boolean;
  version: number;
  start: string;
  end: string;
  minIntervalMinutes: number;
  dailyLimit: number;
  dndUntil: number;
  timeZone: string;
}

interface ContactStatusData {
  policy: ContactPolicy;
  expectedConfigId?: string | null;
  expectedBudgetId?: string | null;
  events?: Array<{id: string; state: string; reason?: string; message?: string; created?: number}>;
}

const studio = useStudioStore();
const status = ref<ContactStatusData | null>(null);
const enabled = ref(false);
const startTime = ref('10:00');
const endTime = ref('21:00');
const dailyLimit = ref(1);
const minIntervalMinutes = ref(240);
const saving = ref(false);

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function load() {
  const role = studio.selectedRole;
  if (!role || !hasStudioBridge()) {
    status.value = null;
    return;
  }
  try {
    const res = (await invokeStudio('contact.status', {roleId: role.id})) as unknown as ContactStatusData;
    status.value = res;
    if (res?.policy) {
      enabled.value = res.policy.enabled;
      startTime.value = res.policy.start;
      endTime.value = res.policy.end;
      dailyLimit.value = res.policy.dailyLimit;
      minIntervalMinutes.value = res.policy.minIntervalMinutes;
    }
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取主动联系策略失败'), 'error');
  }
}

watch(() => studio.selectedRole?.id, () => void load(), {immediate: true});

async function savePolicy() {
  const role = studio.selectedRole;
  const cur = status.value;
  if (!role || !cur) return;
  saving.value = true;
  try {
    await invokeStudio('contact.save', {
      roleId: role.id,
      expectedVersion: cur.policy.version,
      expectedConfigId: cur.expectedConfigId ?? null,
      expectedBudgetId: cur.expectedBudgetId ?? null,
      enabled: enabled.value,
      rules: {
        timeZone: cur.policy.timeZone || 'Asia/Shanghai',
        start: startTime.value,
        end: endTime.value,
        dailyLimit: Number(dailyLimit.value),
        minIntervalMinutes: Number(minIntervalMinutes.value),
      },
    });
    studio.pushToast('已保存主动联系策略', 'success');
    await load();
  } catch (error) {
    studio.pushToast(errorMessage(error, '保存策略失败'), 'error');
  } finally {
    saving.value = false;
  }
}

async function dndToday() {
  const role = studio.selectedRole;
  const cur = status.value;
  if (!role || !cur) return;
  try {
    await invokeStudio('contact.dnd', {roleId: role.id, expectedVersion: cur.policy.version, today: true});
    studio.pushToast('已设置今日勿扰', 'info');
    await load();
  } catch (error) {
    studio.pushToast(errorMessage(error, '设置勿扰失败'), 'error');
  }
}
</script>

<template>
  <div class="contacts-page stack-lg">
    <EmptyState
      v-if="!studio.selectedRole"
      :icon="Bell"
      title="请先选择一位伙伴"
      description="主动联系策略完全受控于你设定的起止时段、冷却间隔、每日上限与一键今日勿扰。"
    />

    <template v-else>
      <section class="card stack-md">
        <div class="row-between">
          <div class="row">
            <span class="bell-medallion">
              <Bell :size="18" />
            </span>
            <div>
              <h3>主动联系策略</h3>
              <small class="faint">按伙伴单独控制问候窗口、冷却间隔与预算边界。</small>
            </div>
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

        <form v-if="status" class="stack-md" @submit.prevent="savePolicy">
          <div class="policy-toggle-box">
            <ToggleSwitch
              v-model="enabled"
              :disabled="!canWrite"
              label="允许该伙伴在授权时段内主动问候"
              description="仅在本机运行且未开启安全模式或今日勿扰时生效。"
            />
          </div>

          <div class="grid-4">
            <div class="field">
              <label for="c-start">最早时段</label>
              <input id="c-start" v-model="startTime" type="text" placeholder="10:00" />
            </div>
            <div class="field">
              <label for="c-end">最晚时段</label>
              <input id="c-end" v-model="endTime" type="text" placeholder="21:00" />
            </div>
            <div class="field">
              <label for="c-interval">最小间隔（分钟）</label>
              <input id="c-interval" v-model.number="minIntervalMinutes" type="text" />
            </div>
            <div class="field">
              <label for="c-limit">每日上限</label>
              <input id="c-limit" v-model.number="dailyLimit" type="text" />
            </div>
          </div>

          <div class="row-between">
            <button type="button" :disabled="!canWrite" @click="dndToday">
              <Moon :size="14" />
              <span>今日勿扰</span>
            </button>
            <button type="submit" class="btn-primary" :disabled="!canWrite || saving">
              <Save :size="14" />
              <span>{{ saving ? '保存中...' : '保存策略' }}</span>
            </button>
          </div>
        </form>

        <EmptyState
          v-else
          :icon="Bell"
          compact
          :title="studio.hostConnected ? '正在读取主动联系策略...' : '连接桌面宿主后可配置主动联系策略'"
        />
      </section>

      <section class="card stack-md">
        <div class="row-between">
          <h3>最近主动联系记录</h3>
          <span class="pill">{{ status?.events?.length ?? 0 }} 条</span>
        </div>

        <EmptyState
          v-if="!status?.events?.length"
          :icon="Bell"
          compact
          title="暂无主动联系记录"
        />

        <div v-else class="stack-xs">
          <div v-for="ev in status.events.slice(0, 12)" :key="ev.id" class="row-between ev-row">
            <div class="row">
              <span class="pill pill-accent">{{ ev.state }}</span>
              <span>{{ ev.message || ev.reason || ev.id }}</span>
            </div>
            <small class="faint">{{ formatDateTime(ev.created) }}</small>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.contacts-page {
  max-width: 1020px;
  margin: 0 auto;
}

.bell-medallion {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.companion-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.role-pill {
  min-height: 30px;
  padding: 2px 10px 2px 5px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 12.5px;
  box-shadow: none;
}

.role-pill.active {
  background: var(--accent-primary-soft);
  border-color: var(--accent-primary-border);
  color: var(--accent-primary);
  font-weight: 600;
}

.policy-toggle-box {
  padding: 13px 15px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.grid-4 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}

.ev-row {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  font-size: 13px;
}
</style>
