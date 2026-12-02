<script setup lang="ts">
import {computed, onMounted, ref} from 'vue';
import {
  Activity,
  FolderSync,
  HardDrive,
  HardDriveDownload,
  Layers,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-vue-next';
import EmptyState from '@/components/ui/EmptyState.vue';
import {hasStudioBridge, invokeStudio} from '@/api/studio';
import type {MaintenanceStatus} from '@/types/models';
import {useStudioStore} from '@/stores/studio';
import {errorMessage, formatDateTime} from '@/utils/format';

const studio = useStudioStore();
const maintenance = ref<MaintenanceStatus | null>(null);
const busyAction = ref<string>('');

const capabilityEntries = computed(() => Object.entries(studio.capabilities));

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
  <div class="runtime-page stack-lg">
    <div class="control-grid">
      <section class="card stack-md">
        <div class="row-between">
          <div class="row">
            <span
              class="ctrl-medallion"
              :class="studio.safeModeActive ? 'danger' : studio.isPaused ? 'warn' : 'ok'"
            >
              <ShieldAlert v-if="studio.safeModeActive" :size="18" />
              <ShieldCheck v-else :size="18" />
            </span>
            <div>
              <h3>运行控制与安全模式</h3>
              <small class="faint">全局暂停或一键切入只读隔离保护</small>
            </div>
          </div>

          <span
            class="pill"
            :class="studio.safeModeActive ? 'pill-danger' : studio.isPaused ? 'pill-warn' : 'pill-ok'"
          >
            <span class="status-dot" :class="{pulse: !studio.safeModeActive && !studio.isPaused}" />
            <span>{{ studio.safeModeActive ? '安全模式' : studio.isPaused ? '已暂停' : '运行正常' }}</span>
          </span>
        </div>

        <p class="muted ctrl-copy">
          安全模式会立即阻断所有写操作与外部调用，仅保留查阅、停止与备份能力；隔离恢复副本永远写入新目录，绝不覆盖原档。
        </p>

        <div class="row">
          <button
            type="button"
            :disabled="!studio.hostConnected || !!busyAction"
            :class="studio.isPaused ? 'btn-primary' : 'btn-danger'"
            @click="studio.toggleGlobalPause()"
          >
            <Play v-if="studio.isPaused" :size="14" />
            <Pause v-else :size="14" />
            <span>{{ studio.isPaused ? '恢复全局运行' : '暂停全部运行' }}</span>
          </button>

          <button
            type="button"
            :disabled="!studio.hostConnected || !!busyAction"
            @click="toggleSafeMode"
          >
            <ShieldAlert :size="14" />
            <span>{{ studio.safeModeActive ? '退出安全模式' : '进入安全模式' }}</span>
          </button>
        </div>
      </section>

      <section class="card stack-md">
        <div class="row-between">
          <div class="row">
            <span class="ctrl-medallion iris">
              <HardDrive :size="18" />
            </span>
            <div>
              <h3>备份与隔离恢复</h3>
              <small class="faint">本机 SQLite 原子快照与独立撤回账本</small>
            </div>
          </div>

          <span v-if="maintenance" class="pill mono">
            v{{ maintenance.appVersion }} · Schema V{{ maintenance.schemaVersion }}
          </span>
        </div>

        <div class="dir-box mono">
          {{ maintenance?.directory || '独立预览模式（连接 Electron 桌面宿主后显示本机数据目录）' }}
        </div>

        <div class="row">
          <button
            type="button"
            class="btn-primary"
            :disabled="!studio.hostConnected || !!busyAction"
            @click="runBackup"
          >
            <HardDriveDownload :size="15" />
            <span>{{ busyAction === 'backup' ? '备份中...' : '创建完整备份' }}</span>
          </button>

          <button
            type="button"
            :disabled="!studio.hostConnected || !!busyAction"
            @click="runRestore"
          >
            <FolderSync :size="15" />
            <span>{{ busyAction === 'restore' ? '恢复中...' : '恢复到隔离新目录' }}</span>
          </button>

          <button
            v-if="studio.snapshot.withdrawals && !studio.snapshot.withdrawals.enrolled"
            type="button"
            class="btn-soft"
            :disabled="!studio.hostConnected || !!busyAction"
            @click="enrollWithdrawals"
          >
            <ShieldCheck :size="15" />
            <span>启用撤回账本</span>
          </button>
        </div>
      </section>
    </div>

    <!-- Microkernel Capabilities Matrix -->
    <section class="card stack-md">
      <div class="row-between">
        <div class="row">
          <Layers :size="16" class="accent-icon" />
          <h3>微内核能力矩阵（Capabilities）</h3>
        </div>
        <span class="pill">{{ capabilityEntries.length }} 个切片</span>
      </div>

      <EmptyState
        v-if="!capabilityEntries.length"
        :icon="Layers"
        compact
        title="未检测到宿主能力声明"
        description="连接 Electron 宿主后将展示微内核挂载的全部内置与可选业务切片状态。"
      />

      <div v-else class="cap-grid">
        <div v-for="[id, enabled] in capabilityEntries" :key="id" class="cap-tile" :class="{enabled}">
          <span class="cap-dot" />
          <span class="mono cap-id">{{ id }}</span>
          <span class="pill cap-pill" :class="enabled ? 'pill-ok' : ''">
            {{ enabled ? '已挂载' : '未启用' }}
          </span>
        </div>
      </div>
    </section>

    <!-- Local Activity Timeline -->
    <section class="card stack-md">
      <div class="row-between">
        <div class="row">
          <Activity :size="16" class="accent-icon" />
          <h3>最近本机活动日志</h3>
        </div>
        <span class="pill">{{ studio.snapshot.events.length }} 条</span>
      </div>

      <EmptyState
        v-if="!studio.snapshot.events.length"
        :icon="Activity"
        compact
        title="暂无活动记录"
      />

      <div v-else class="timeline">
        <div
          v-for="(ev, idx) in studio.snapshot.events.slice(0, 15)"
          :key="ev.id ?? idx"
          class="timeline-row"
        >
          <span class="timeline-dot" />
          <span class="pill pill-accent mono">{{ ev.kind || 'event' }}</span>
          <span class="timeline-msg">{{ ev.message }}</span>
          <small class="faint timeline-time">{{ formatDateTime(ev.created) }}</small>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.runtime-page {
  max-width: 1180px;
  margin: 0 auto;
}

.control-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
  gap: 18px;
}

.ctrl-medallion {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ctrl-medallion.ok {
  background: var(--status-ok-soft);
  color: var(--status-ok);
}

.ctrl-medallion.warn {
  background: var(--status-warn-soft);
  color: var(--status-warn);
}

.ctrl-medallion.danger {
  background: var(--status-danger-soft);
  color: var(--status-danger);
}

.ctrl-medallion.iris {
  background: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.ctrl-copy {
  font-size: 13px;
  line-height: 1.65;
}

.dir-box {
  padding: 10px 13px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  color: var(--ink-secondary);
  overflow-x: auto;
}

.accent-icon {
  color: var(--accent-primary);
}

.cap-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

.cap-tile {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
}

.cap-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ink-faint);
  flex: none;
}

.cap-tile.enabled .cap-dot {
  background: var(--status-ok);
  box-shadow: 0 0 0 3px var(--status-ok-soft);
}

.cap-id {
  flex: 1;
  color: var(--ink-primary);
}

.cap-pill {
  font-size: 11px;
}

.timeline {
  display: flex;
  flex-direction: column;
}

.timeline-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--border-subtle);
  font-size: 13px;
}

.timeline-row:last-child {
  border-bottom: none;
}

.timeline-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-primary);
  flex: none;
}

.timeline-msg {
  flex: 1;
  color: var(--ink-primary);
}

.timeline-time {
  white-space: nowrap;
}
</style>
