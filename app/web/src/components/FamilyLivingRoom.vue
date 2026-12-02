<script setup lang="ts">
import {computed, onMounted, ref} from 'vue';
import {useFamilyStore} from '@/stores/family';
import {useStudioStore} from '@/stores/studio';
import {formatShortTime} from '@/utils/format';

const studio = useStudioStore();
const family = useFamilyStore();

const newNoteText = ref('');
const newNoteTime = ref('');

const canWrite = computed(
  () => studio.hostConnected && !studio.safeModeActive && !studio.isArchive && !studio.isIsolated
);

async function handleSaveNote() {
  const ok = await family.saveNote(newNoteText.value, newNoteTime.value);
  if (ok) {
    newNoteText.value = '';
    newNoteTime.value = '';
  }
}

onMounted(() => {
  if (studio.hostConnected) void family.load();
});
</script>

<template>
  <section v-if="studio.hostConnected" class="family-grid">
    <div class="card stack-md">
      <div class="row-between">
        <div>
          <h3>家庭客厅 · 共同接话</h3>
          <small class="muted">
            {{ family.view?.busy ? `正在接话：${family.view.speaker || '处理中'}` : family.view?.outcome || '选定模式后即可抛个话头，让客厅里的伙伴自然接话。' }}
          </small>
        </div>
        <div v-if="family.view?.sceneId" class="row">
          <button
            type="button"
            class="mini-btn"
            :class="{'btn-primary': family.view.mode === 'preview'}"
            :disabled="!canWrite"
            @click="family.switchMode('preview')"
          >
            本地试聊
          </button>
          <button
            type="button"
            class="mini-btn"
            :class="{'btn-primary': family.view.mode === 'model'}"
            :disabled="!canWrite"
            @click="family.switchMode('model')"
          >
            模型模式
          </button>
        </div>
      </div>

      <div v-if="!family.view?.sceneId" class="empty-state stack-sm">
        <p>家庭客厅尚未布置，布置后会自动准备「妈妈 / 阿龙 / 小鲸鱼」三位席位。</p>
        <div v-if="canWrite">
          <button type="button" class="btn-primary" @click="family.setupFamily()">布置家庭客厅</button>
        </div>
      </div>

      <template v-else>
        <div class="living-stream">
          <div v-if="!family.view.posts.length" class="muted center-note">客厅里很安静，先说一句开场白吧。</div>
          <article
            v-for="post in family.view.posts"
            :key="post.id"
            class="post-item"
            :class="{retracted: post.status !== 'active'}"
          >
            <div class="row-between">
              <strong>
                {{ post.actor_label }}
                <small v-if="post.replyTo" class="muted">→ {{ post.replyTo }}</small>
              </strong>
              <small class="muted">{{ formatShortTime(post.created) }}</small>
            </div>
            <p class="post-body">{{ post.body }}</p>
          </article>
        </div>

        <div class="stack-sm">
          <div class="row">
            <select v-model="family.targetRoleId" class="target-select" aria-label="指定先回应的伙伴">
              <option value="">大家自然接话</option>
              <option v-for="m in family.view.members" :key="m.id" :value="m.id">请 {{ m.name }} 先说</option>
            </select>
            <input
              v-model="family.draft"
              type="text"
              class="topic-input"
              :disabled="!canWrite || family.sending"
              placeholder="在客厅抛个话头..."
              @keydown.enter.prevent="family.sendTopic()"
            />
            <button
              v-if="family.view.busy"
              type="button"
              class="btn-danger"
              @click="family.stopRound()"
            >
              停止接话
            </button>
            <button
              type="button"
              class="btn-primary"
              :disabled="!canWrite || family.sending || !family.draft.trim()"
              @click="family.sendTopic()"
            >
              {{ family.sending ? '发送中...' : '发话' }}
            </button>
          </div>
        </div>
      </template>
    </div>

    <aside class="card stack-md">
      <div class="row-between">
        <h3>家庭记事本</h3>
        <span class="pill">{{ family.notesState?.notes.filter(n => n.status === 'active').length ?? 0 }} 条生效</span>
      </div>

      <div v-if="!family.notesState" class="muted">布置家庭客厅后，记下的家事会通过受控共享凭证供三位伙伴核对引用。</div>
      <template v-else>
        <div v-if="canWrite" class="stack-sm">
          <textarea v-model="newNoteText" rows="2" maxlength="1600" placeholder="记下一件家里发生的事..." />
          <div class="row">
            <input v-model="newNoteTime" type="text" placeholder="时间口语（可选，如：昨晚饭后）" />
            <button type="button" class="btn-primary mini-btn" :disabled="!newNoteText.trim()" @click="handleSaveNote">
              记下
            </button>
          </div>
        </div>

        <div v-if="!family.notesState.notes.length" class="muted">还没有家庭记事。</div>
        <div v-else class="notes-list stack-sm">
          <article v-for="note in family.notesState.notes.slice(0, 10)" :key="note.id" class="note-card stack-sm">
            <div class="row-between">
              <span class="pill" :class="note.usable ? 'pill-ok' : 'pill-warn'">
                {{ note.status === 'active' ? (note.usable ? '共同可用' : '待核对') : '已停用' }}
              </span>
              <small class="muted">{{ note.eventTime || formatShortTime(note.created) }}</small>
            </div>
            <p class="note-body">{{ note.content }}</p>
            <div v-if="canWrite && note.status === 'active'" class="row-between">
              <small class="muted">v{{ note.version }}</small>
              <button type="button" class="btn-quiet mini-btn" @click="family.removeNote(note)">停用</button>
            </div>
          </article>
        </div>
      </template>
    </aside>
  </section>
</template>

<style scoped>
.family-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 330px;
  gap: 16px;
  align-items: start;
}

.living-stream {
  max-height: 320px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.center-note {
  text-align: center;
  padding: 20px 0;
}

.post-item {
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-paper);
  border: 1px solid var(--border-soft);
}

.post-item.retracted {
  opacity: 0.65;
}

.post-body {
  margin-top: 4px;
  white-space: pre-wrap;
  font-size: 13.5px;
}

.target-select {
  width: 150px;
  flex: none;
}

.topic-input {
  flex: 1;
  min-width: 160px;
}

.mini-btn {
  min-height: 30px;
  padding: 0 11px;
  font-size: 12.5px;
}

.notes-list {
  max-height: 340px;
  overflow-y: auto;
}

.note-card {
  padding: 10px 11px;
  border-radius: var(--radius-sm);
  background: var(--bg-canvas);
  border: 1px solid var(--border-soft);
}

.note-body {
  font-size: 13px;
  white-space: pre-wrap;
}

@media (max-width: 1020px) {
  .family-grid {
    grid-template-columns: 1fr;
  }
}
</style>
