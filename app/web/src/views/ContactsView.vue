<script setup lang="ts">
import {computed, ref, watch} from 'vue';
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
  <div v-if="!studio.selectedRole" class="empty-state">请先选择伙伴。</div>

  <div v-else class="stack-lg">
    <section class="card stack-md">
      <div class="row-between">
        <h3>主动联系策略</h3>
        <select
          class="sel"
          :value="studio.selectedRole.id"
          aria-label="选择伙伴"
          @change="studio.selectRole(($event.target as HTMLSelectElement).value, studio.selectedRoom)"
        >
          <option v-for="r in studio.roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </div>

      <form v-if="status" class="stack-md" @submit.prevent="savePolicy">
        <label class="row">
          <input v-model="enabled" type="checkbox" :disabled="!canWrite" />
          <strong>允许该伙伴在授权时段与本机预算内主动问候</strong>
        </label>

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
          <button type="button" :disabled="!canWrite" @click="dndToday">今日勿扰</button>
          <button type="submit" class="btn-primary" :disabled="!canWrite || saving">
            {{ saving ? '保存中...' : '保存策略' }}
          </button>
        </div>
      </form>
      <div v-else class="muted">正在读取策略...</div>
    </section>

    <section class="card stack-sm">
      <h3>最近主动联系记录</h3>
      <div v-if="!status?.events?.length" class="muted">暂无主动联系记录。</div>
      <div v-else class="stack-sm">
        <div v-for="ev in status.events.slice(0, 12)" :key="ev.id" class="row-between ev-row">
          <div class="row">
            <span class="pill">{{ ev.state }}</span>
            <span>{{ ev.message || ev.reason || ev.id }}</span>
          </div>
          <small class="muted">{{ formatDateTime(ev.created) }}</small>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.sel {
  width: auto;
  min-width: 150px;
}

.grid-4 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
}

.ev-row {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}
</style>
