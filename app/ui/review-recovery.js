const find = name => document.querySelector(`[data-review-recovery-${name}]`);
const root = document.querySelector('[data-review-recovery]');
const status = find('status');
const error = find('error');
const role = find('role');
const conversation = find('conversation');
const records = find('records');
const detail = find('detail');
const detailTitle = find('detail-title');
const detailStatus = find('detail-status');
const sourceBody = find('source-body');
const draftBody = find('draft-body');
const date = new Intl.DateTimeFormat('zh-CN', {dateStyle:'medium', timeStyle:'short'});
const homeDate = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', dateStyle:'medium', timeStyle:'short'});
const states = {
  archived:'隔离存档', withdrawn:'已停用 · 有撤回记录', disabled:'已停用', superseded:'已停用 · 有后续版本',
  needs_review:'待核对', changed:'出处已变化'
};
const sourceKinds = {
  message:'原始消息', owner_note:'本地笔记', external:'保存的出处', persona:'角色设定',
  model_operation:'操作记录', role_choice_proposal:'角色原话'
};
const memoryKinds = {observation:'交流记录', external:'外部资料', inference:'待确认判断', fiction:'虚构资料'};
const panels = Object.fromEntries(['history','memories','stories'].map(key => [key, {
  list:find(key), more:document.querySelector(`[data-review-recovery-more="${key}"]`), nextCursor:null
}]));
const empty = {history:'这段私聊还没有可查看的文本。', memories:'这段私聊没有已保存的记忆版本。', stories:'这段私聊没有可核对的旧稿。'};
let selectionVersion = 0;
let detailVersion = 0;

function text(tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  return element;
}
function button(label, marker, onClick) {
  const control = text('button', label);
  control.type = 'button';
  control.setAttribute(`data-review-recovery-${marker}`, '');
  control.addEventListener('click', onClick);
  return control;
}
function badge(state) {
  const element = text('span', states[state] ?? states.needs_review, 'badge');
  element.dataset.state = state;
  return element;
}
function stateLine(label, item) {
  const line = document.createElement('div');
  line.className = 'record-header';
  line.append(text('strong', label), badge(item.state));
  if (item.created !== null) line.append(text('time', date.format(item.created), 'hint'));
  return line;
}
function showError(message = '') {
  error.textContent = message;
  error.hidden = message === '';
}
async function invoke(name, args = {}) {
  const reply = await window.studio.invoke('recovery.' + name, args);
  if (!reply?.ok) throw Error(reply?.error || '读取失败，请关闭并重新打开恢复副本。');
  return reply.value;
}
function fillSelect(select, options, label, blank) {
  select.replaceChildren();
  for (const option of options) {
    const element = text('option', label(option));
    element.value = option.id;
    select.append(element);
  }
  if (!options.length) select.append(text('option', blank));
  select.disabled = options.length === 0;
}
function closeDetail() {
  detailVersion++;
  if (detail.open) detail.close();
}
async function openDetail(kind, label, args) {
  const version = ++detailVersion;
  const body = kind === 'source' ? sourceBody : draftBody;
  detailTitle.textContent = label;
  detailStatus.textContent = '正在核对原文…';
  for (const content of [sourceBody, draftBody]) {
    content.textContent = '';
    content.hidden = true;
  }
  detail.setAttribute(`data-review-recovery-${kind}`, '');
  detail.removeAttribute(kind === 'source' ? 'data-review-recovery-draft' : 'data-review-recovery-source');
  if (!detail.open) detail.showModal();
  try {
    const item = await invoke(kind, args);
    if (version !== detailVersion || !detail.open) return;
    detailStatus.textContent = [states[item.state] ?? states.needs_review, item.created === null ? '' : date.format(item.created)].filter(Boolean).join(' · ');
    if (item.body === null) {
      detailStatus.textContent += '。此版本的原文证据不足。';
    } else {
      body.textContent = item.body || '这条记录没有文字。';
      body.hidden = false;
    }
  } catch (err) {
    if (version === detailVersion && detail.open) detailStatus.textContent = err.message;
  }
}
function makeHistory(item) {
  const row = document.createElement('li');
  row.setAttribute('data-review-recovery-message', item.id);
  const speaker = item.speaker === 'assistant' ? '角色原回复' : '用户原文';
  const body = text('p', item.body ?? '原文绑定待核对。', 'record-body');
  body.setAttribute('data-review-recovery-message-body', '');
  row.append(stateLine(speaker, item), body);
  return row;
}
function makeMemory(item, scope) {
  const row = document.createElement('li');
  row.setAttribute('data-review-recovery-memory', item.versionId);
  const label = `第 ${item.number} 版${item.current ? ' · 快照末版' : ''} · ${memoryKinds[item.kind] ?? '性质待核对'}`;
  row.append(stateLine(label, item), text('p', item.body, 'record-body'));
  if (!item.sources.length) {
    row.append(text('p', '这版没有可精确核对的出处。', 'muted'));
    return row;
  }
  const actions = document.createElement('div');
  actions.className = 'record-actions';
  for (const [index, source] of item.sources.entries()) {
    const label = sourceKinds[source.kind] ?? '出处';
    const control = button(`查看${label}${item.sources.length > 1 ? ` ${index + 1}` : ''}`, 'open-source', () => {
      void openDetail('source', `${label} · 出处第 ${source.version} 版`, {...scope,
        memoryId:item.memoryId, versionId:item.versionId, sourceId:source.id});
    });
    control.setAttribute('data-review-recovery-open-source', source.id);
    actions.append(control);
  }
  row.append(actions);
  return row;
}
function makeStory(item, scope) {
  const row = document.createElement('li');
  row.setAttribute('data-review-recovery-story-version', item.taskId);
  row.append(stateLine(`《${item.title}》`, item));
  const actions = document.createElement('div');
  actions.className = 'record-actions';
  const label = `第 ${item.number} 稿`;
  const control = button(`阅读${label}`, 'open-draft', () => {
    void openDetail('draft', `《${item.title}》 · ${label}`, {...scope, storyId:item.storyId, taskId:item.taskId});
  });
  control.setAttribute('data-review-recovery-open-draft', item.taskId);
  actions.append(control);
  row.append(actions);
  return row;
}
const render = {history:makeHistory, memories:makeMemory, stories:makeStory};
async function loadPanel(key, version, scope, append = false) {
  const panel = panels[key];
  const args = append ? {...scope, before:panel.nextCursor} : scope;
  panel.more.disabled = true;
  if (!append) {
    panel.nextCursor = null;
    panel.more.hidden = true;
    panel.list.replaceChildren(text('li', '正在读取…', 'muted'));
  }
  try {
    const page = await invoke(key, args);
    if (version !== selectionVersion) return;
    if (!append) panel.list.replaceChildren();
    for (const item of page.items) panel.list.append(render[key](item, scope));
    if (!panel.list.children.length && page.nextCursor === null) panel.list.append(text('li', empty[key], 'muted'));
    panel.nextCursor = page.nextCursor;
    panel.more.hidden = page.nextCursor === null;
  } catch (err) {
    if (version !== selectionVersion) return;
    if (!append) panel.list.replaceChildren(text('li', err.message, 'error'));
    else showError(err.message);
  } finally {
    if (version === selectionVersion) panel.more.disabled = false;
  }
}
function chooseConversation() {
  const version = ++selectionVersion;
  closeDetail();
  showError();
  const scope = {roleId:role.value, conversationId:conversation.value};
  records.hidden = conversation.disabled || !scope.conversationId;
  if (records.hidden) return Promise.resolve();
  return Promise.all(Object.keys(panels).map(key => loadPanel(key, version, scope)));
}
async function chooseRole() {
  const version = ++selectionVersion;
  closeDetail();
  showError();
  conversation.replaceChildren(text('option', '正在读取…'));
  conversation.disabled = true;
  records.hidden = true;
  try {
    const options = await invoke('conversations', {roleId:role.value});
    if (version !== selectionVersion) return;
    fillSelect(conversation, options, item => `${item.name}${item.state === 'closed' ? '（已关闭）' : ''}`, '没有可核对的私聊');
    await chooseConversation();
  } catch (err) {
    if (version === selectionVersion) {
      conversation.replaceChildren(text('option', '读取失败'));
      showError(err.message);
    }
  }
}
find('detail-close').addEventListener('click', closeDetail);
role.addEventListener('change', chooseRole);
conversation.addEventListener('change', chooseConversation);
for (const [key, panel] of Object.entries(panels)) {
  panel.more.addEventListener('click', () => {
    if (panel.nextCursor !== null) {
      showError();
      void loadPanel(key,selectionVersion,{roleId:role.value,conversationId:conversation.value},true);
    }
  });
}
async function loadHomeAway() {
  const {latest} = await invoke('homeAway');
  if (!latest) return;
  const panel = find('home-away'), list = find('home-away-events');
  find('home-away-dates').textContent = `${latest.roleName} · ${homeDate.format(new Date(latest.startedAt))} 至 ${homeDate.format(new Date(latest.endedAt))}（北京时间）`;
  for (const event of latest.events) {
    const item = text('li', '', 'record');
    const label = event.source === 'live' ? '运行时记下' : '回家补记';
    item.setAttribute('data-review-recovery-home-away-source', event.source);
    item.append(text('strong', event.title), text('p', `${homeDate.format(new Date(event.at))} · ${event.room} · ${label}`, 'hint'),
      text('p', event.text, 'record-body'));
    list.append(item);
  }
  if (!latest.events.length) list.append(text('li', '这趟没有留下日常。', 'muted'));
  if (latest.truncated) list.append(text('li', '存档只包含离家起首十四天的日常。', 'muted'));
  panel.hidden = false;
}

async function init() {
  try {
    const checked = await invoke('status');
    if (checked.isolated !== true || checked.readOnly !== true || checked.verified !== true) throw Error('隔离状态未通过核对。');
    status.textContent = '只读 · 隔离中';
    const restored = find('restored-at');
    restored.textContent = `恢复时间 ${date.format(Date.parse(checked.restoredAt))}`;
    restored.hidden = false;
    const roles = await invoke('roles');
    fillSelect(role, roles, item => item.name, '没有保存的角色');
    fillSelect(conversation, [], item => item.name, '请选择角色');
    find('filters').hidden = false;
    if (roles.length) await chooseRole();
    try { await loadHomeAway(); }
    catch { showError('这份副本的小屋日常暂时读不到。私聊、记忆与稿件仍可核对。'); }
    root.setAttribute('data-review-recovery-ready', '');
  } catch (err) {
    status.textContent = '查阅未打开';
    showError(err.message);
  }
}
void init();
