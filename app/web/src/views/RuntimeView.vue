<script setup lang="ts">
import {onMounted, ref} from 'vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import type {MaintenanceStatus} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

const studio = useStudioStore();
const maintenance = ref<MaintenanceStatus | null>(null);
const busyAction = ref<string>('');

async function loadMaintenance() {
  if (!hasStudioBridge()) return;
  try {
    maintenance.value = (await invokeStudio('maintenance.status', {})) as unknown as MaintenanceStatus;
  } catch (error) {
    studio.pushToast(errorMessage(error, '读取维护状态失败'), 'error');
  }
}

async function runAction(name: string, fn: () => Promise<void>) {
  busyAction.value = name;
  try {
    await fn();
    await Promise.all([studio.refresh(true), loadMaintenance()]);
  } catch (error) {
    studio.pushToast(errorMessage(error), 'error');
  } finally {
    busyAction.value = '';
  }
}

async function toggleSafeMode() {
  await runAction('safe', async () => {
    if (studio.safeModeActive) {
      await invokeStudio('safe.exit', {});
      studio.pushToast('已退出安全模式', 'success');
    } else {
      await invokeStudio('safe.enter', {reason: '用户从 Vue 3 工作台手动开启安全模式'});
      studio.pushToast('已进入安全模式（只读保护）', 'info');
    }
  });
}

async function runBackup() {
  await runAction('backup', async () => {
    const res = await invokeStudio('maintenance.backup', {});
    if (res.cancelled) return;
    studio.pushToast(`备份已完成：${res.directory ?? ''}`, 'success', 5500);
  });
}

async function runRestore() {
  await runAction('restore', async () => {
    const res = await invokeStudio('maintenance.restore', {});
    if (res.cancelled) return;
    studio.pushToast(`已创建隔离恢复副本：${res.directory ?? ''}`, 'success', 6000);
  });
}

async function enrollWithdrawals() {
  await runAction('withdrawals', async () => {
    await invokeStudio('maintenance.withdrawals.enable', {});
    studio.pushToast('撤回哈希链账本已登记激活', 'success');
  });
}

onMounted(() => {
  void loadMaintenance();
});
</script>

<template>
  <div class="stack-lg">
    <div class="grid-2">
      <section class="card stack-md">
        <div class="row-between">
          <h3>运行控制与安全模式</h3>
          <span class="pill" :class="studio.safeModeActive ? 'pill-danger' : studio.isPaused ? 'pill-warn' : 'pill-ok'">
            {{ studio.safeModeActive ? '安全模式' : studio.isPaused ? '已暂停' : '运行正常' }}
          </span>
        </div>
        <p class="muted">
          安全模式会立即阻断所有写操作与外部调用，仅保留查阅、停止与备份能力；隔离恢复副本永远写入新目录，绝不覆盖原档。
        </p>
        <div class="row">
          <button
            type="button"
            :disabled="!studio.hostConnected || !!busyAction"
            :class="studio.isPaused ? 'btn-primary' : 'btn-danger'"
            @click="studio.toggleGlobalPause()"
          >
            {{ studio.isPaused ? '恢复全局运行' : '暂停全部运行' }}
          </button>
          <button
            type="button"
            :disabled="!studio.hostConnected || !!busyAction"
            @click="toggleSafeMode"
          >
            {{ studio.safeModeActive ? '退出安全模式' : '进入安全模式' }}
          </button>
        </div>
      </section>

      <section class="card stack-md">
        <div class="row-between">
          <h3>备份与隔离恢复</h3>
          <span v-if="maintenance" class="pill">v{{ maintenance.appVersion }} · Schema V{{ maintenance.schemaVersion }}</span>
        </div>
        <p class="muted">
          数据目录：<span class="mono">{{ maintenance?.directory || '（未连接桌面宿主）' }}</span>
        </p>
        <div class="row">
          <button type="button" class="btn-primary" :disabled="!studio.hostConnected || !!busyAction" @click="runBackup">
            {{ busyAction === 'backup' ? '备份中...' : '创建完整备份' }}
          </button>
          <button type="button" :disabled="!studio.hostConnected || !!busyAction" @click="runRestore">
            {{ busyAction === 'restore' ? '恢复中...' : '恢复到隔离新目录' }}
          </button>
          <button
            v-if="studio.snapshot.withdrawals && !studio.snapshot.withdrawals.enrolled"
            type="button"
            :disabled="!studio.hostConnected || !!busyAction"
            @click="enrollWithdrawals"
          >
            启用撤回账本
          </button>
        </div>
      </section>
    </div>

    <section class="card stack-md">
      <div class="row-between">
        <h3>微内核能力矩阵（Capabilities）</h3>
        <span class="pill">{{ Object.keys(studio.capabilities).length }} 个模块</span>
      </div>
      <div v-if="!Object.keys(studio.capabilities).length" class="muted">
        连接 Electron 宿主后将自动展示微内核挂载的全部内置与可选业务切片状态。
      </div>
      <div v-else class="cap-grid">
        <div v-for="(enabled, id) in studio.capabilities" :key="id" class="cap-item">
          <span class="mono">{{ id }}</span>
          <span class="pill" :class="enabled ? 'pill-ok' : 'pill'">{{ enabled ? '已启用' : '未启用' }}</span>
        </div>
      </div>
    </section>

    <section class="card stack-sm">
      <h3>最近本机活动日志</h3>
      <div v-if="!studio.snapshot.events.length" class="muted">暂无活动记录。</div>
      <div v-else class="events-list stack-sm">
        <div v-for="(ev, idx) in studio.snapshot.events.slice(0, 15)" :key="ev.id ?? idx" class="event-row">
          <span class="pill">{{ ev.kind || 'event' }}</span>
          <span class="event-msg">{{ ev.message }}</span>
          <small class="muted">{{ formatDateTime(ev.created) }}</small>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
  gap: 16px;
}

.cap-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 10px;
}

.cap-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.event-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid var(--border-soft);
  font-size: 13px;
}

.event-row:last-child {
  border-bottom: none;
}

.event-msg {
  flex: 1;
}
</style>
