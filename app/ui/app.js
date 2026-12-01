import {homeFigure} from './companion-figure.js';
import {roomPanel} from './integration-room.js';
import {renderHomeAway} from './home-away.js';
import {createCoreEdition} from './core-edition.js';
import {
  bindDailyLayout,
  createDailyDrafts,
  createDailyHistory,
  createDailyPortraits,
  dailyPrivateScope,
} from './daily-convergence.js';
const api = window.studio;
const $ = s => document.querySelector(s),
  el = (tag, cls, value) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (value !== undefined) n.textContent = value;
    return n;
  };
const button = (label, fn, cls = '') => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = fn;
  return b;
};
let snapshot = {roles: [], accounts: [], events: [], model: {}, busy: []},
  view = location.hash === '#family' ? 'family' : 'roles',
  selected = null,
  room = 'desktop',
  noticeTimer,
  saveEditor = null,
  activeImagePainter = null,
  refreshQueued = false,
  renderGeneration = 0,
  snapshotGeneration = 0,
  selectionGeneration = 0;
let selectedGroup = null;
const groupDrafts = new Map(),
  groupTargets = new Map();
const simulationDrafts = new Map();
const sendingRoles = new Set(),
  chatDrafts = new Map(),
  imageDrafts = new Map();
const storyExpanded = new Map(),
  memoryChoices = new Map();
let homeStoryIntent = null,
  homeInputIntent = null;
const storyChoice = {
  continue: '继续',
  revise: '调整计划',
  pause: '暂缓',
  abandon: '放弃这次计划',
  unchanged: '本轮不改变创作',
};
function memoryDisplayContent(memory) {
  const operation = memory.claim?.operation;
  return memory.claim?.creationMethod === 'story_progress_choice' && operation?.state === 'succeeded'
    ? operation.actor + '：' + operation.action + '。\n作品：' + operation.target + '。'
    : memory.content;
}
const roleImages = id => imageDrafts.get(id) || [];
const nav = [
  ['family', '⌂', '家庭客厅'],
  ['roles', '◉', '伙伴们'],
  ['groups', '◎', '共同空间'],
  ['chat', '☷', '单独聊天'],
  ['study', '▤', '网页阅读'],
  ['bili', '▷', 'B 站窗口'],
  ['contacts', '◴', '主动联系'],
  ['memory', '⌘', '记忆书架'],
  ['works', '◇', '作品'],
  ['days', '◷', '一起的日子'],
  ['accounts', '⌁', 'Snow 接入'],
  ['runtime', '⏯', '运行与预算'],
  ['settings', '⚙', '模型与用量'],
  ['preferences', '⚙', '设置'],
  ['connections', '⌁', '接入'],
  ['backup', '▣', '备份与恢复'],
  ['events', '◷', '活动记录'],
];
const isStandalone = () => snapshot.integration?.standalone === true;
const isReview = () => snapshot.integration?.review === true;
const isFriend = () => isReview() && snapshot.integration.friend === true;
const isDailyCandidate = () => !!snapshot.integration?.candidate;
const isDailyConvergence = () => snapshot.integration?.daily === true;
const isCoreEdition = () => snapshot.integration?.coreEdition === true;
const originalTrial = () => snapshot.integration?.originalTrial ?? null;
const reviewArchive = () => isReview() && snapshot.integration.archive === true;
const usesHomeLanding = () =>
  isStandalone() || isFriend() || (!isReview() && (isDailyCandidate() || snapshot.integration?.archive === true));
const FRIEND_DEMO = {
  id: 'conest-local-demo',
  base: 'http://127.0.0.1:9/v1',
  model: 'conest-local-demo',
  label: '本机示例（无需账号）',
  models: [],
};
// Only compare addresses here; host policy still authorizes every request.
function modelBaseForUi(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      return null;
    const base = url.pathname
      .replace(/\/+$/u, '')
      .replace(/\/chat\/completions$/u, '')
      .replace(/\/+$/u, '');
    return url.origin + base;
  } catch {
    return null;
  }
}
const isDemoEndpoint = base => modelBaseForUi(base) === FRIEND_DEMO.base;
const isFriendDemo = config =>
  isFriend() &&
  config?.settings?.provider === FRIEND_DEMO.id &&
  config.settings.model === FRIEND_DEMO.model &&
  config.settings.authMode === 'none' &&
  isDemoEndpoint(config.settings.baseUrl);
const friendLocalNotice = '本机示例在此设备生成回复，无需账号或 API 密钥，不会把聊天发给第三方。';
const friendExternalNotice = '发送消息时，本轮内容和获准引用的上下文会发给你配置的模型服务。';
const onHomeLanding = () => view === 'family' && usesHomeLanding();
const reviewWritable = () => isReview() && !reviewArchive();
const portablePets = () => reviewWritable() && snapshot.integration.portablePets === true;
const markReview = (node, part, value = '') => {
  if (isReview()) node.setAttribute('data-review-' + part, value);
  return node;
};
const pageLabel = id =>
  isReview() && id === 'settings'
    ? '模型设置'
    : isReview() && id === 'roles'
      ? '角色管理'
      : nav.find(n => n[0] === id)[2];
let reviewModelReturn = null,
  snapshotLoaded = false;
async function call(action, args = {}) {
  const r = await api.invoke(action, args);
  if (!r.ok) throw Object.assign(new Error(r.error), {hostRejected: true});
  return r.value;
}
function notify(message, error = false) {
  $('#notice').textContent = message;
  $('#notice').classList.toggle('error', error);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('#notice').textContent = ''), 6500);
}
const dailyDrafts = createDailyDrafts({api, call, el, button, enabled: isDailyConvergence, notify});
const dailyHistory = createDailyHistory({call, el, button});
const coreEdition = createCoreEdition({
  call,
  el,
  button,
  notify,
  canManage: () =>
    isCoreEdition() &&
    !snapshot.integration?.archive &&
    !snapshot.recovery?.isolated &&
    !snapshot.safe?.active &&
    !snapshot.withdrawals?.blocked &&
    !snapshot.integrity?.externalBlocked &&
    !(snapshot.offline?.profile && !snapshot.offline.active),
  openChat: (roleId, context) => (context.current() ? openHomePrivate(roleId) : undefined),
  locateChat: openCorePrivateRecord,
});
const syncDailyLayout = bindDailyLayout(isDailyConvergence);
const dailyPortraits = createDailyPortraits({
  call,
  el,
  button,
  enabled: isDailyConvergence,
  metadata: () => snapshot.portraits,
  defaultArt: key => (Object.hasOwn(householdPortraits, key) ? householdPortraits[key] : null),
  onChange: (scope, revision) => {
    const portraits = snapshot.portraits;
    if (portraits) {
      if (scope.kind === 'brand') snapshot.portraits = {...portraits, brand: revision};
      else
        snapshot.portraits = {
          ...portraits,
          roles: [
            ...(portraits.roles || []).filter(item => item.roleId !== scope.roleId),
            ...(revision ? [{roleId: scope.roleId, revision}] : []),
          ],
        };
    }
    void refresh(false).catch(() => {});
  },
});
let dailyHistoryJump = null,
  deferredDailyChat = false;
function dailyDraftAccess(data) {
  return JSON.stringify([
    data.conversation?.state,
    !!snapshot.safe?.active,
    !!snapshot.recovery?.isolated,
    !!snapshot.withdrawals?.blocked,
    !!snapshot.integrity?.externalBlocked,
    !!snapshot.offline?.profile,
    !!snapshot.offline?.active,
  ]);
}
function dailyChatGuard(currentRole) {
  return JSON.stringify([
    currentRole?.modelConfig?.status,
    currentRole?.modelConfig?.id,
    !!snapshot.safe?.active,
    !!snapshot.recovery?.isolated,
    !!snapshot.withdrawals?.blocked,
    !!snapshot.integrity?.externalBlocked,
    !!snapshot.runtime?.paused,
    !!snapshot.offline?.profile,
    !!snapshot.offline?.active,
  ]);
}
async function safe(fn, current = () => true) {
  try {
    return await fn();
  } catch (e) {
    if (current()) notify(e.message, true);
  }
}
function role() {
  return snapshot.roles.find(x => x.id === selected);
}
function choose(id) {
  selected = id;
  room = 'desktop';
  selectionGeneration++;
  homeStoryIntent = null;
  homeInputIntent = null;
}
function updateModelStatus() {
  const config = role()?.modelConfig;
  const ready =
    !snapshot.withdrawals?.blocked &&
    !snapshot.offline?.profile &&
    view !== 'groups' &&
    view !== 'family' &&
    config?.status === 'configured' &&
    !snapshot.recovery?.isolated &&
    !snapshot.integrity?.externalBlocked;
  const status = $('#model-status'),
    stop = $('#global-stop');
  status.textContent =
    view === 'family'
      ? '软件内小屋 · 无需 QQ'
      : snapshot.withdrawals?.blocked
        ? '停用记录待核对 · 自动调用关闭'
        : snapshot.offline?.profile
          ? snapshot.offline.active
            ? '离线演练 · 合成回复'
            : '离线资料 · 外部调用关闭'
          : snapshot.integrity?.externalBlocked
            ? '旧资料待核对 · 外部调用关闭'
            : snapshot.recovery?.isolated
              ? '恢复副本 · 外部调用关闭'
              : view === 'groups'
                ? '共同空间 · 各自的模型'
                : ready
                  ? role().name + ' · 模型 v' + config.version
                  : config?.status === 'needs_credentials'
                    ? '当前角色缺少凭证'
                    : '当前角色尚未配置模型';
  status.classList.toggle('ready', ready);
  if (isReview()) {
    if (isFriend() && onHomeLanding()) status.removeAttribute('data-review-model-status');
    else markReview(status, 'model-status');
    if (reviewArchive()) status.textContent = '恢复副本 · 隔离查阅';
    else if (isFriend()) {
      if (snapshot.safe?.active || snapshot.withdrawals?.blocked || snapshot.integrity?.externalBlocked)
        status.textContent = '当前只读 · 模型调用关闭';
      else if (isFriendDemo(config)) status.textContent = role().name + ' · 本机示例';
      else if (config?.status === 'configured') status.textContent = role().name + ' · 自设模型';
      else
        status.textContent = config?.status === 'needs_credentials' ? '当前角色缺少模型凭据' : '当前角色尚未配置模型';
    } else if (view === 'family')
      status.textContent =
        snapshot.withdrawals?.blocked || snapshot.integrity?.externalBlocked
          ? '资料待核对 · 模型调用关闭'
          : '家庭客厅 · 角色模型';
    $('#integration-profile').textContent = originalTrial()
      ? '原档试接 · 本机示例'
      : isCoreEdition() && !reviewArchive()
        ? '核心初版 · 独立本机资料'
        : isDailyConvergence() && !reviewArchive()
          ? '日用合流候选 · 独立本机资料'
          : isStandalone() && !reviewArchive()
            ? '独立版 · 本机资料'
            : isFriend()
              ? reviewArchive()
                ? '共栖朋友版 · 隔离恢复副本'
                : '共栖朋友版 · 独立本机资料'
              : reviewArchive()
                ? '评审版 · 恢复副本'
                : '独立评审档';
    stop.hidden = reviewArchive() || (isFriend() && view !== 'runtime');
    const pets = $('#open-pets');
    pets.hidden = isFriend() || !portablePets();
    if (isFriend()) pets.removeAttribute('data-review-pets-open');
    else if (portablePets()) {
      pets.textContent = '桌面伙伴';
      pets.title = '打开桌面伙伴，选中伙伴后点「单独聊聊」回到原私聊';
      markReview(pets, 'pets-open');
    }
    $('#open-motion-pet').hidden = true;
    const create = $('#new-role');
    create.hidden = reviewArchive() || (isFriend() && view !== 'roles');
    markReview(create, 'new-role');
    markReview(stop, 'global-stop');
  } else if (snapshot.integration) {
    status.textContent = isDailyCandidate()
      ? '自用候选 · 本机合成回复'
      : snapshot.integration.archive
        ? '原档副本 · 本机查阅'
        : '本地演练 · 合成回复';
    $('#integration-profile').textContent = isDailyCandidate()
      ? '自用候选 · 独立合成资料'
      : snapshot.integration.archive
        ? '独立整合版 · 原档副本'
        : '独立整合版 · 本地演练';
    stop.hidden = snapshot.integration.archive;
  }
  stop.textContent = snapshot.recovery?.isolated
    ? '恢复副本隔离中'
    : snapshot.runtime?.paused
      ? '恢复运行'
      : '暂停全部';
  stop.disabled =
    !!snapshot.recovery?.isolated ||
    !!snapshot.integrity?.externalBlocked ||
    !!(snapshot.offline?.profile && !snapshot.offline.active) ||
    !!(snapshot.withdrawals?.blocked && snapshot.runtime?.paused);
  paintIntegrityWarning();
  paintOfflineWarning();
  paintWithdrawalWarning();
  if (snapshot.integrity?.externalBlocked) $('#content .composer')?.remove();
}
async function refresh(render = true) {
  const request = ++snapshotGeneration,
    whenRequested = renderGeneration;
  let next;
  try {
    next = await call('snapshot');
  } catch (e) {
    if (request === snapshotGeneration && whenRequested === renderGeneration) throw e;
    return false;
  }
  if (request !== snapshotGeneration) return false;
  snapshot = next;
  if (!snapshotLoaded) {
    snapshotLoaded = true;
    if (isStandalone()) {
      view = 'family';
      if (!reviewArchive()) document.title = '共栖';
    }
    if (isFriend()) familyUI.notesOpen = false;
    if (isDailyCandidate()) choose(snapshot.integration.candidate.roleId);
    if (isReview()) {
      view = 'family';
      document.title = reviewArchive()
        ? '共栖 · 隔离恢复副本'
        : isStandalone()
          ? '共栖'
          : isFriend()
            ? '共栖 · 朋友版'
            : '共栖 · 评审版';
      const stylesheet = el('link');
      stylesheet.rel = 'stylesheet';
      stylesheet.href = './review.css';
      document.head.append(stylesheet);
    }
  }
  if (!role() && snapshot.roles.length) choose(snapshot.roles[0].id);
  if (isReview()) {
    document.body.dataset.review = 'true';
    document.body.dataset.reviewArchive = String(reviewArchive());
    document.body.dataset.friend = String(isFriend());
  }
  updateModelStatus();
  document.body.dataset.standalone = String(isStandalone());
  document.body.toggleAttribute('data-core-edition', isCoreEdition());
  if (isCoreEdition()) document.body.dataset.coreEdition = 'true';
  if (isDailyConvergence()) {
    document.body.dataset.daily = 'true';
    syncDailyLayout();
    dailyPortraits.sync();
  }
  if (render && whenRequested === renderGeneration) {
    await draw();
    return renderGeneration === whenRequested + 1;
  }
  return false;
}
function field(parent, label, value = '', type = 'text', placeholder = '') {
  const wrap = el('div', 'form-row'),
    caption = el('label', '', label);
  let input = el(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  if (isReview()) input.setAttribute('aria-label', label);
  input.value = value;
  input.placeholder = placeholder;
  caption.append(input);
  wrap.append(caption);
  caption.style.display = 'contents';
  parent.append(wrap);
  return input;
}
function selector(parent, label, items, value) {
  const wrap = el('div', 'form-row'),
    caption = el('label', '', label),
    input = el('select');
  input.setAttribute('aria-label', label);
  for (const item of items) {
    const o = el('option', '', item.label);
    o.value = item.value;
    input.append(o);
  }
  input.value = value || '';
  caption.append(input);
  wrap.append(caption);
  caption.style.display = 'contents';
  parent.append(wrap);
  return input;
}
function closeEditor() {
  saveEditor = null;
  $('#editor').close();
  if (view === 'family') void safe(() => draw());
}
function openEditor(title, build, save, submitLabel = '保存') {
  $('#editor-title').textContent = title;
  $('#editor-fields').replaceChildren();
  $('#editor-error').textContent = '';
  const fields = build($('#editor-fields')),
    session = {submitting: false};
  session.current = () => saveEditor === session && $('#editor').open;
  session.save = () => save(fields, session);
  saveEditor = session;
  $('#editor-form button[type="submit"]').disabled = false;
  $('#editor-form button[type="submit"]').textContent = submitLabel;
  $('#editor').showModal();
}
$('#editor-close').onclick = closeEditor;
$('#editor').oncancel = e => {
  e.preventDefault();
  closeEditor();
};
$('#editor').onclose = () => {
  if (!$('#editor').open) saveEditor = null;
};
$('#editor-form').onsubmit = async event => {
  event.preventDefault();
  const session = saveEditor;
  if (!session?.current() || session.submitting) return;
  session.submitting = true;
  const submit = event.submitter || $('#editor-form button[type="submit"]'),
    controls = [...$('#editor-fields').querySelectorAll('input,textarea,select')].map(control => ({
      control,
      disabled: control.disabled,
    }));
  submit.disabled = true;
  for (const item of controls) item.control.disabled = true;
  try {
    await session.save();
    if (session.current()) {
      closeEditor();
      await refresh();
    }
  } catch (e) {
    if (session.current()) $('#editor-error').textContent = e.message;
  } finally {
    if (session.current()) {
      session.submitting = false;
      submit.disabled = false;
      for (const item of controls) item.control.disabled = item.disabled;
    }
  }
};
function editRole(existing) {
  openEditor(
    existing ? '编辑角色' : '迎接一位新伙伴',
    box => {
      const f = {
        name: field(box, '名字', existing?.name || ''),
        aliases: field(box, '别名（逗号分隔，仍是同一个角色）', existing?.aliases?.join('，') || ''),
        persona: field(
          box,
          '角色设定',
          existing?.persona || '',
          'textarea',
          '性格、说话方式、兴趣，以及你希望它记住的身份。'
        ),
        limit: field(box, '每日模型用量上限（token）', existing?.daily_limit || 30000, 'number'),
      };
      if (isReview()) for (const [name, input] of Object.entries(f)) markReview(input, 'role-field', name);
      if (existing?.personaInfo?.desktopApproval) {
        f.approval = el('input');
        f.approval.type = 'checkbox';
        const label = el('label', 'check');
        label.append(f.approval, document.createTextNode('确认将这次填写的名字和设定用于同一段原私聊'));
        box.append(label);
        box.append(el('p', 'muted', '其他对话的授权保持原样；旧设定下的回复留给你查阅。'));
      }
      if ((isDailyCandidate() || (isFriend() && reviewWritable())) && existing?.personaInfo?.revisions?.length) {
        const versions = existing.personaInfo.revisions.map(revision => ({
          value: String(revision.version),
          label: '第 ' + revision.version + ' 版 · ' + revision.name,
        }));
        const pick = selector(box, '曾保存的设定', versions, versions[0].value);
        box.append(
          button(
            '把选中的旧版填入编辑框',
            () =>
              safe(async () => {
                const revision = await call('persona.revision', {roleId: existing.id, version: Number(pick.value)});
                if (!revision || !pick.isConnected || !$('#editor').open) return;
                f.name.value = revision.name;
                f.persona.value = revision.body;
                if (f.approval) f.approval.checked = false;
                $('#editor-error').textContent = '旧版已填入；保存时会作为一版新设定。';
              }),
            'quiet'
          )
        );
      }
      if (!existing && snapshot.hasModelTemplate) {
        const label = el('label', 'check'),
          check = el('input');
        check.type = 'checkbox';
        check.checked = true;
        label.append(check, document.createTextNode('从默认模板建立一份独立模型配置'));
        box.append(label);
        f.template = check;
      }
      return f;
    },
    async (f, session) => {
      const name = f.name.value,
        body = f.persona.value;
      const personaApproval = f.approval?.checked
        ? {...existing.personaInfo.desktopApproval, name: name.trim().slice(0, 60), body: body.trim().slice(0, 12000)}
        : undefined;
      const r = await call('role.save', {
        id: existing?.id,
        name,
        aliases: f.aliases.value,
        persona: body,
        dailyLimit: f.limit.value,
        useTemplate: f.template?.checked || false,
        ...(personaApproval ? {personaApproval} : {}),
      });
      if (session.current()) {
        choose(r.id);
        notify(personaApproval ? '新版设定已接回原私聊' : '角色已经保存');
      }
    }
  );
}
$('#new-role').onclick = () => editRole();
$('#global-stop').onclick = () =>
  safe(async () => {
    const paused = snapshot.runtime?.paused;
    await call(paused ? 'runtime.resume' : 'runtime.stop', {scope: {type: 'platform', id: 'all'}});
    await refresh();
    notify(
      paused
        ? isReview()
          ? '已恢复接收新任务，已取消的任务保持取消。'
          : '已恢复接收新任务；已取消任务保持取消。QQ可在接入页面重新连接。'
        : '已暂停全部；已提交的操作仍可能返回回执或产生用量。'
    );
  });
const navigationGroups = [
  ['小家', ['family', 'chat', 'roles', 'memory']],
  ['本机记录', ['runtime', 'events']],
];
const friendNavigationGroups = [
  ['小家', ['family', 'chat', 'memory', 'works']],
  ['管理', ['preferences']],
];
const friendSettingsPages = new Set(['preferences', 'settings', 'roles', 'runtime', 'backup', 'connections']);
const reviewNavigationGroups = [
  ['小家', ['family', 'chat', 'roles', 'groups', 'memory', 'works']],
  ['本机记录', ['settings', 'runtime', 'backup']],
];
const archiveReviewNavigationGroups = [['恢复副本', ['family', 'chat', 'roles', 'groups', 'memory', 'works']]];
let navigationProfile;
function drawNavigation() {
  const profile =
    isCoreEdition() && !snapshot.integration?.archive
      ? 'core-edition'
      : isStandalone() && !reviewArchive()
        ? 'standalone'
        : isFriend() && !reviewArchive()
          ? 'friend'
          : isDailyCandidate()
            ? 'candidate'
            : reviewArchive()
              ? 'archive-review'
              : isReview()
                ? 'review'
                : 'legacy';
  if (navigationProfile === profile) return;
  navigationProfile = profile;
  const target = $('#nav');
  target.replaceChildren();
  const groups =
    profile === 'core-edition'
      ? [
          ['日常', ['family', 'chat', 'memory', 'works', 'days']],
          ['管理', ['preferences']],
        ]
      : profile === 'standalone'
        ? [
            ['日常', ['family', 'chat', 'memory', 'works']],
            ['管理', ['preferences']],
          ]
        : profile === 'friend'
          ? friendNavigationGroups
          : isDailyCandidate()
            ? [
                ['小家', ['family', 'chat', 'roles', 'memory']],
                ['本机记录', ['backup', 'events']],
              ]
            : reviewArchive()
              ? archiveReviewNavigationGroups
              : isReview()
                ? reviewNavigationGroups
                : navigationGroups;
  for (const [groupLabel, ids] of groups) {
    const group = el('div', 'navigation-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', groupLabel);
    group.append(el('span', 'navigation-label', groupLabel));
    for (const id of ids) {
      const icon = nav.find(entry => entry[0] === id)[1];
      const label = isStandalone()
        ? {family: '客厅', chat: '私聊', works: '共创作品'}[id] || pageLabel(id)
        : pageLabel(id);
      const entry = button(label, () => {
        if (isStandalone()) return void friendPage(id);
        navigationGeneration++;
        if (isReview() && id === 'settings') {
          if (view === 'settings') return;
          if (role()) return void safe(() => openReviewModel(selected, view === 'chat' ? room : 'desktop'));
        }
        view = id;
        void draw();
      });
      const symbol = el('span', 'navigation-icon', icon);
      symbol.setAttribute('aria-hidden', 'true');
      entry.prepend(symbol);
      entry.dataset.view = id;
      if (id === 'days') entry.dataset.coreNav = id;
      markReview(entry, 'nav', id);
      group.append(entry);
    }
    target.append(group);
  }
}
function friendPage(id, {focusHeading = true} = {}) {
  const navigation = ++navigationGeneration;
  view = id;
  return draw().then(() => {
    if (focusHeading && view === id && navigation === navigationGeneration) {
      const heading = id === 'family' && isStandalone() ? $('#home-landing-title') : $('#page-title');
      heading?.focus();
    }
  });
}
function drawFriendPreferences(content) {
  const panel = el('section', 'friend-preferences');
  panel.setAttribute('aria-label', '设置分类');
  const rows = [
    [
      '模型设置',
      isFriend() ? '使用本机示例，或给当前角色配置模型。' : '管理当前伙伴的模型配置。',
      () => (isReview() && role()?.id ? openReviewModel(role().id) : friendPage(role() ? 'settings' : 'roles')),
    ],
    ['伙伴管理', '编辑角色、名称和别名。', () => friendPage('roles')],
    ['运行与预算', '查看用量，暂停或恢复运行。', () => friendPage('runtime')],
    ['备份与恢复', '备份本机资料，查看隔离恢复副本。', () => friendPage('backup')],
  ];
  if (isFriend() && snapshot.integration?.extensions)
    rows.push(['接入', '管理桌面伙伴、语音、世界和本机共享。', () => friendPage('connections')]);
  if (isStandalone() && !isReview()) rows.push(['活动记录', '查看本机运行与消息回执。', () => friendPage('events')]);
  for (const [label, desc, go] of rows) {
    const entry = button(label, () => safe(go), 'friend-preferences__link');
    entry.setAttribute('aria-label', label);
    entry.append(el('small', '', desc));
    panel.append(entry);
  }
  content.append(panel);
}
function drawFriendConnections(content, context) {
  const extensions = snapshot.integration?.extensions;
  if (!extensions) return;
  const list = el('div', 'friend-preferences friend-connections');
  if (extensions.pets) {
    const mode = extensions.pets;
    const card = el('section', 'card');
    card.append(
      el('h2', '', '桌面伙伴'),
      el('p', 'muted', '只切换显示方式；伙伴的身份、房间和原私聊不变。回客厅用原来的开关打开或收起。')
    );
    const names = {desktop: '经典桌面伙伴', native: '原生小鲸鱼', coop: 'Coop 动作'};
    const chooseMode = selector(
      card,
      '桌面伙伴外观',
      Object.entries(names).map(([value, label]) => ({
        value,
        label: label + (mode.available[value] ? '' : '（未就绪）'),
      })),
      mode.selected
    );
    chooseMode.dataset.friendPetMode = '';
    for (const option of chooseMode.options) option.disabled = !mode.available[option.value];
    chooseMode.disabled = !!snapshot.safe?.active;
    chooseMode.onchange = () =>
      safe(async () => {
        chooseMode.disabled = true;
        try {
          await call('friend.pets.select', {mode: chooseMode.value});
          await refresh(context.current());
        } catch (error) {
          if (chooseMode.isConnected) chooseMode.value = mode.selected;
          throw error;
        } finally {
          chooseMode.disabled = !!snapshot.safe?.active;
        }
      }, context.current);
    if (!mode.available[mode.selected]) card.append(el('p', 'muted', '所选外观暂不可用，客厅开关会打开经典桌面伙伴。'));
    if (!mode.available.coop)
      card.append(el('p', 'muted', 'Coop 动作使用已核对的本机 Coopanion 安装。安装兼容版本后重开共栖。'));
    list.append(card);
  }
  const voice = extensions.voice;
  const sound = el('section', 'card'),
    heading = el('div', 'section-head');
  heading.append(el('h2', '', '本机语音'));
  const settings = el('p', 'muted', '识别文字先放进原私聊输入框，由你检查后发送。朗读也只在手动点击时播放。');
  const describe = value => (value === 'available' ? '可用' : value === 'unavailable' ? '缺少组件' : '未检测');
  const status = el('p', 'muted', '语音转文字 ' + describe(voice.recognition) + ' · 朗读 ' + describe(voice.synthesis));
  status.setAttribute('role', 'status');
  const toggle = button(
    voice.enabled ? '关闭语音' : '启用本次语音',
    () =>
      safe(async () => {
        toggle.disabled = true;
        try {
          await call(voice.enabled ? 'friend.voice.disable' : 'friend.voice.enable');
          await refresh(context.current());
        } finally {
          toggle.disabled = false;
        }
      }, context.current),
    'quiet'
  );
  toggle.dataset.friendVoiceToggle = '';
  toggle.disabled = voice.state === 'probing' || (!voice.enabled && !!snapshot.safe?.active);
  heading.append(toggle);
  sound.append(heading, settings, status);
  if (voice.reason) sound.append(el('p', 'muted', voice.reason));
  const share = el('section', 'card');
  const shareRole = snapshot.roles.find(r => r.id === extensions.shareScope?.roleId);
  if (extensions.share && shareRole) {
    share.append(
      el('p', 'muted', '仅限本机。持有本次配对码的程序可以向' + shareRole.name + '的原私聊提交来信、核对编号回合。')
    );
    share.append(coreSharePanel(context));
  } else share.append(el('h2', '', '本机共享'), el('p', 'muted', '先恢复小鲸鱼的原私聊，再开启共享。'));
  list.append(sound, share);
  if (extensions.world) {
    const world = extensions.world,
      card = el('section', 'card'),
      head = el('div', 'section-head');
    head.append(el('h2', '', '小屋世界'));
    const toggle = button(
      world.active ? '收起小屋世界' : '打开小屋世界',
      () =>
        safe(async () => {
          toggle.disabled = true;
          try {
            await call(world.active ? 'friend.world.stop' : 'friend.world.start');
            await refresh(context.current());
          } finally {
            toggle.disabled = false;
          }
        }, context.current),
      'quiet'
    );
    toggle.dataset.friendWorldToggle = '';
    toggle.disabled =
      !world.available ||
      ['starting', 'stopping', 'closed'].includes(world.phase) ||
      (!world.active && !!snapshot.safe?.active);
    head.append(toggle);
    card.append(
      head,
      el(
        'p',
        'muted',
        world.active
          ? '正在使用这份资料里的家。'
          : world.available
            ? '已就绪 · 打开后与这个客厅共用同一份家事。'
            : '当前候选缺少世界资源。'
      )
    );
    list.append(card);
  }
  if (extensions.qq) drawFriendQqCard(list, context, extensions.qq);
  if (extensions.activities) drawFriendActivitiesCard(list, context, extensions.activities);
  content.append(list);
}
function drawFriendQqCard(list, context, qq) {
  const card = el('section', 'card friend-qq'),
    head = el('div', 'section-head');
  const labels = {
    unconfigured: '未配置',
    disconnected: '已断开',
    connecting: '正在连接',
    verifying: '正在核对身份',
    connected: '已连接',
    closed: '已关闭',
  };
  head.append(el('h2', '', 'QQ / OneBot'));
  const state = el('span', 'pill', labels[qq.state] || qq.state);
  head.append(state);
  card.append(head);
  card.append(
    el(
      'p',
      'muted',
      '只连接你自己的本机 OneBot 11 服务。只收指定对象的文字私聊；手动确认后才回一条。QQ 是独立会话，不继承桌面私聊和稿件。'
    )
  );
  if (qq.reason) card.append(el('p', 'wide-note', qq.reason));
  const form = el('div', 'friend-qq-form');
  const url = field(form, '本机 OneBot 地址', qq.wsUrl || '', 'text', 'ws://127.0.0.1:3001/');
  const self = field(form, '机器人 QQ 号', qq.selfId || '');
  const peer = field(form, '本人 QQ 号', qq.peerId || '');
  const token = field(form, '令牌（可留空；地址或账号变化需重填）', '', 'password');
  token.autocomplete = 'off';
  form.querySelectorAll('input').forEach(input => {
    input.spellcheck = false;
  });
  url.dataset.friendQqField = 'wsUrl';
  self.dataset.friendQqField = 'selfId';
  peer.dataset.friendQqField = 'peerId';
  token.dataset.friendQqField = 'token';
  card.append(form);
  const actions = el('div', 'card-footer');
  const save = button('保存配置', () =>
    safe(async () => {
      save.disabled = true;
      try {
        await call('qq.save', {
          wsUrl: url.value.trim(),
          selfId: self.value.trim(),
          peerId: peer.value.trim(),
          ...(token.value ? {token: token.value} : {}),
        });
        token.value = '';
        await refresh(context.current());
        notify('本机 QQ 配置已保存，仍未连接。');
      } finally {
        save.disabled = false;
      }
    }, context.current)
  );
  save.dataset.friendQqSave = '';
  const link = button(
    qq.connected ? '断开连接' : '连接并核对',
    () =>
      safe(async () => {
        link.disabled = true;
        try {
          await call(qq.connected ? 'qq.disconnect' : 'qq.connect');
          await refresh(context.current());
        } finally {
          link.disabled = false;
        }
      }, context.current),
    qq.connected ? 'quiet' : 'primary'
  );
  link.dataset.friendQqToggle = '';
  link.disabled = !qq.configured || !!snapshot.safe?.active;
  actions.append(save, link);
  card.append(actions);
  if (qq.connected) {
    const inbox = el('div', 'friend-qq-inbox');
    inbox.append(el('h3', '', '最近的来信'));
    const listRows = el('div', 'friend-qq-rows');
    inbox.append(listRows);
    const paintRows = rows => {
      listRows.replaceChildren();
      if (!Array.isArray(rows) || !rows.length) {
        listRows.append(el('p', 'muted', '还没有指定对象的新私聊来信。'));
        return;
      }
      for (const row of rows) {
        const line = el('article', 'friend-qq-row');
        line.append(el('small', 'muted', new Date(row.at).toLocaleString('zh-CN')), el('p', '', row.text));
        if (row.canReply) {
          const reply = button(
            '手动回复这一条',
            () =>
              safe(async () => {
                reply.disabled = true;
                try {
                  await call('qq.reply', {messageId: row.messageId});
                  await refresh(context.current());
                  notify('已受理一次回复，发送状态见本行。');
                } finally {
                  if (reply.isConnected) reply.disabled = false;
                }
              }, context.current),
            'primary'
          );
          reply.dataset.friendQqReply = '';
          line.append(reply);
        } else
          line.append(
            el(
              'small',
              'muted',
              row.state === 'observed'
                ? '已收到，等待你处理'
                : row.sendState && row.sendState !== 'not_requested'
                  ? '发送状态：' + row.sendState
                  : '这条不再可手动回复'
            )
          );
        listRows.append(line);
      }
    };
    void call('qq.inbox')
      .then(rows => {
        if (context.current()) paintRows(rows);
      })
      .catch(() => {});
    card.append(inbox);
  }
  list.append(card);
}
function drawFriendActivitiesCard(list, context, activities) {
  const card = el('section', 'card friend-activities'),
    head = el('div', 'section-head');
  head.append(el('h2', '', '小屋日记与玩法'));
  card.append(head, el('p', 'muted', '日记只显示有出处的亲历家事。更正用新版，撤回后不再显示。'));
  const body = el('div', 'friend-activities-body');
  const render = days => {
    body.replaceChildren();
    if (!Array.isArray(days) || !days.some(day => day.items?.length)) {
      body.append(el('p', 'muted', '最近还没有可核对的日记。'));
      return;
    }
    for (const day of days) {
      if (!day.items?.length) continue;
      const group = el('section', 'friend-journal-day');
      group.append(el('h3', '', day.label));
      for (const item of day.items) {
        const line = el('article', 'friend-journal-item');
        line.append(
          el('p', '', item.text),
          el('small', 'muted', new Date(item.at).toLocaleString('zh-CN') + (item.corrected ? ' · 已更正' : ''))
        );
        group.append(line);
      }
      body.append(group);
    }
  };
  card.append(body);
  void call('activities.journal', {days: 3})
    .then(days => {
      if (context.current()) render(days.days);
    })
    .catch(() => {});
  const actions = el('div', 'card-footer');
  const nudge = button(
    activities.nudgesEnabled ? '关闭家事提示' : '开启家事提示',
    () =>
      safe(async () => {
        await call('activities.nudges.set', {enabled: !activities.nudgesEnabled});
        await refresh(context.current());
      }, context.current),
    'quiet'
  );
  nudge.dataset.friendNudges = '';
  actions.append(nudge);
  const lamp = activities.plugins?.find(item => item.id === 'lamp-helper');
  if (lamp) {
    const toggle = button(
      lamp.enabled ? '停用台灯帮手' : '启用台灯帮手',
      () =>
        safe(async () => {
          await call('activities.plugin.set', {id: 'lamp-helper', enabled: !lamp.enabled});
          await refresh(context.current());
        }, context.current),
      'quiet'
    );
    toggle.dataset.friendLampToggle = '';
    actions.append(toggle);
    if (lamp.enabled) {
      const run = button(
        '让台灯帮手擦一擦台灯',
        () =>
          safe(async () => {
            await call('activities.plugin.run', {id: 'lamp-helper'});
            await refresh(context.current());
            notify('台灯帮手做完了；这次代劳不算角色亲历。');
          }, context.current),
        'quiet'
      );
      run.dataset.friendLampRun = '';
      actions.append(run);
    }
  }
  card.append(actions);
  list.append(card);
}
async function openReviewModel(roleId, backRoom = 'desktop') {
  if (!reviewWritable()) return;
  const navigation = ++navigationGeneration;
  if (!snapshot.roles.some(r => r.id === roleId)) await refresh(false);
  if (navigation !== navigationGeneration) return;
  if (!snapshot.roles.some(r => r.id === roleId)) throw Error('请先建立这位伙伴的角色。');
  choose(roleId);
  reviewModelReturn = {roleId, room: backRoom};
  view = 'settings';
  await draw();
  if (view === 'settings' && navigation === navigationGeneration) $('#page-title').focus();
}
function reviewModelButton(roleId, label = '模型设置', backRoom = 'desktop', style = 'quiet') {
  return markReview(
    button(label, () => safe(() => openReviewModel(roleId, backRoom)), style),
    'model-open',
    roleId
  );
}
function paintIntegrityWarning(content = $('#content .page-content')) {
  if (!content) return;
  content.querySelector('.integrity-warning')?.remove();
  if (snapshot.integrity?.externalBlocked) {
    const warning = el('section', 'wide-note integrity-warning');
    warning.setAttribute('role', 'alert');
    warning.append(
      el('h2', '', '旧资料需要核对'),
      el('p', '', snapshot.integrity.message || '发现旧版本会话顺序异常。模型与QQ调用已关闭，原记录仍可查看和备份。'),
      el(
        'p',
        'muted',
        '涉及 ' +
          snapshot.integrity.roleCount +
          ' 个角色、' +
          snapshot.integrity.conversationCount +
          ' 个会话。旧关联不会被自动改写；可在备份页核对可修正项。普通恢复运行不能解除此保护。'
      ),
      button(
        '查看备份与恢复',
        () => {
          view = 'backup';
          draw();
        },
        'quiet'
      )
    );
    content.prepend(warning);
  }
}
function sectionHead(box, title, action) {
  const head = el('div', 'section-head');
  head.append(el('h2', '', title));
  if (action) head.append(action);
  box.append(head);
}
function paintOfflineWarning(content = $('#content .page-content')) {
  if (!content) return;
  content.querySelector('.offline-note')?.remove();
  if (onHomeLanding() && snapshot.offline?.active) return;
  if (snapshot.offline?.profile) {
    const note = el('section', 'wide-note offline-note');
    note.append(
      el('strong', '', snapshot.offline.active ? '当前是离线演练资料' : '离线演练执行已关闭'),
      el(
        'p',
        '',
        snapshot.offline.active
          ? '所有回复来自合成器。不会使用这里填写的真实模型接口，也不会建立真实QQ连接；远程图片、转发与媒体工具关闭。'
          : '聊天、模型、QQ和工具执行已关闭。仍可查看、编辑允许的本地资料并备份；普通启动不会改接真实服务或恢复旧模拟世界。'
      )
    );
    content.prepend(note);
    if (!snapshot.offline.active) content.querySelector('.composer')?.remove();
  }
}
async function drawSimulation(content, context) {
  if (!snapshot.offline?.active || snapshot.withdrawals?.blocked) {
    content.append(el('p', 'wide-note', '当前未运行模拟群聊天；仍可查看记录和编辑允许的本地资料。'));
    return;
  }
  const data = await call('simulation.status', {sceneId: context.groupId});
  if (!context.current()) return;
  const panel = el('section', 'card simulation-panel');
  panel.append(
    el('h3', '', '离线群消息演练'),
    el(
      'p',
      'muted',
      '模拟群 ' +
        data.groupId +
        ' · 当前主接入 ' +
        data.ingressSelfId +
        ' · 已收到 ' +
        data.accepted +
        ' 条模拟回执。其他账号接到消息时只观察。'
    )
  );
  const controls = el('div', 'toolbar'),
    ingress = selector(
      controls,
      '主接入模拟账号',
      data.accounts.map(id => ({value: id, label: '模拟账号 ' + id})),
      data.ingressSelfId
    );
  controls.append(
    button('重新激活或切换接入', () =>
      safe(async () => {
        await call('simulation.ingress', {sceneId: context.groupId, selfId: ingress.value});
        await refresh(context.current());
        notify('已建立新的接收起点，旧任务和旧消息不会补发。');
      }, context.current)
    ),
    button(
      '修改模拟成员',
      () =>
        openEditor(
          '模拟群的实际成员',
          box => {
            const members = field(box, '模拟QQ号（空格分隔）', data.members.join(' '));
            box.append(el('p', 'muted', '这是本机模拟器的成员名单。移除承担接入或发送的账号，会暂停相关任务。'));
            return {members};
          },
          async (f, session) => {
            await call('simulation.members', {
              sceneId: context.groupId,
              members: f.members.value.split(/\s+/).filter(Boolean),
            });
            if (session.current()) notify('模拟成员已更新，旧介绍和分享会按新范围重新核对。');
          }
        ),
      'quiet'
    )
  );
  panel.append(controls);
  if (!data.available || !data.automatic)
    panel.append(
      el(
        'p',
        'wide-note',
        !data.available
          ? '模拟接入当前未就绪，请核对账号与成员后重新激活。'
          : '尚未开启自动回应。消息只作观察，需在运行与预算中明确选择运行限额。'
      )
    );
  const draft = simulationDrafts.get(context.groupId) || {senderId: data.senders[0], text: ''};
  const choices = data.senders.map(id => ({value: id, label: '模拟成员 ' + id}));
  if (!data.senders.includes(draft.senderId)) choices.unshift({value: '', label: '请重新选择模拟发言人'});
  const composer = el('div', 'simulation-composer');
  const sender = selector(composer, '模拟发言人', choices, data.senders.includes(draft.senderId) ? draft.senderId : '');
  const input = field(composer, '模拟群消息', draft.text, 'textarea', '例如：小鱼，你好。可以点名一位伙伴。');
  const remember = () => simulationDrafts.set(context.groupId, {senderId: sender.value, text: input.value});
  sender.onchange = remember;
  input.oninput = remember;
  composer.append(
    button(
      '投递模拟消息',
      () =>
        safe(async () => {
          const content = input.value;
          if (!content.trim()) return;
          if (!data.senders.includes(sender.value)) throw Error('请选择当前群内的模拟发言人');
          input.value = '';
          remember();
          await call('simulation.message', {sceneId: context.groupId, senderId: sender.value, content});
          if (context.current()) await refresh();
        }, context.current),
      'primary'
    )
  );
  panel.append(composer);
  content.append(panel);
}
function selectRole(box) {
  const bar = el('div', 'toolbar'),
    s = el('select');
  for (const r of snapshot.roles) {
    const o = el('option', '', r.name);
    o.value = r.id;
    s.append(o);
  }
  s.value = selected || '';
  if (isReview() || isStandalone()) {
    s.setAttribute('aria-label', '选择角色');
    markReview(s, 'role-select');
  }
  s.onchange = () => {
    choose(s.value);
    draw();
  };
  bar.append(s);
  box.append(bar);
  return bar;
}
function newConversation(r) {
  openEditor(
    '为' + r.name + '新建会话',
    box => {
      const name = field(box, '会话名称'),
        kind = selector(
          box,
          '会话性质',
          [
            {value: 'private', label: '私人主题'},
            {value: 'fiction', label: '虚构故事'},
          ],
          'private'
        ),
        label = el('label', 'check'),
        include = el('input');
      include.type = 'checkbox';
      label.append(include, document.createTextNode('将下方角色设定带入新会话'));
      box.append(label);
      const preview = field(box, '本次可带入的设定', r.personaInfo?.body || r.persona || '', 'textarea');
      preview.readOnly = true;
      box.append(el('p', 'muted', '仅你与当前角色可见。旧会话的聊天和记忆不会自动搬入。'));
      return {name, kind, include};
    },
    async (f, session) => {
      const p = r.personaInfo;
      const created = await call('conversation.create', {
        roleId: r.id,
        name: f.name.value,
        kind: f.kind.value,
        includePersona: f.include.checked,
        personaApproval: f.include.checked
          ? {sourceId: p?.id, sourceVersion: p?.version, body: p?.body || r.persona || ''}
          : undefined,
      });
      if (session.current()) {
        selected = r.id;
        room = created.room;
        selectionGeneration++;
        view = 'chat';
        notify('新会话已建立');
      }
    }
  );
}
function addConversationSelector(bar, data, activeRoom) {
  const select = el('select');
  if (isReview() || isStandalone()) {
    select.setAttribute('aria-label', '选择会话');
    markReview(select, 'conversation-select');
  }
  for (const v of [{room: 'desktop', name: '桌面对话'}, ...(data.rooms || []).filter(x => x.room !== 'desktop')]) {
    const o = el('option', '', v.name || v.room.split(':').slice(-2).join(' · '));
    o.value = v.room;
    select.append(o);
  }
  select.value = activeRoom;
  select.onchange = () => {
    room = select.value;
    selectionGeneration++;
    draw();
  };
  bar.append(select);
  return select;
}
function sceneControls(content, bar, r, data, context) {
  bar.append(button('＋ 新会话', () => newConversation(r), 'quiet'));
  const c = data.conversation;
  if (!c) {
    if (reviewArchive()) bar.lastElementChild?.remove();
    return;
  }
  if (snapshot.integration?.archive) {
    bar.lastElementChild?.remove();
    const note = el('p', 'wide-note', c.name + ' · 原会话记录');
    content.append(note);
    return;
  }
  const route = c.route_json ? JSON.parse(c.route_json) : {},
    note = el('div', 'wide-note'),
    who =
      c.channel === 'desktop'
        ? '你与' + r.name
        : c.channel === 'qq-private'
          ? route.selfId && route.userId
            ? 'QQ ' + route.selfId + ' 与 ' + route.userId + ' 的私聊（' + r.name + '）'
            : '当前QQ私聊对方与' + r.name
          : '受众尚未核对';
  note.append(el('p', '', c.name + ' · ' + who + ' · ' + (c.state === 'active' ? '使用中' : '已关闭或待核对')));
  note.append(
    el(
      'p',
      'muted',
      c.worldId ? '这是独立剧情会话，剧情不会自动成为现实记忆。' : '这里使用当前角色、当前会话允许带入的资料。'
    )
  );
  note.append(
    button(
      c.personaAllowed ? '停止带入角色设定' : '查看并批准角色设定',
      () => {
        if (c.personaAllowed)
          return safe(async () => {
            await call('conversation.persona', {roleId: r.id, sceneId: c.scene_id, enabled: false});
            await refresh(context.current());
          }, context.current);
        openEditor(
          '允许这份设定用于“' + c.name + '”',
          box => {
            box.append(el('p', 'wide-note', '可见范围：' + who + '。确认后只允许这份设定用于本会话。'));
            const p = field(box, '本次确认的角色设定', c.personaInfo?.body || '', 'textarea');
            p.readOnly = true;
            return {};
          },
          async (_f, session) => {
            await call('conversation.persona', {
              roleId: r.id,
              sceneId: c.scene_id,
              enabled: true,
              approval: {
                sourceId: c.personaInfo?.id,
                sourceVersion: c.personaInfo?.version,
                sceneVersion: c.version,
                body: c.personaInfo?.body || '',
              },
            });
            if (session.current()) notify('本会话的设定授权已保存');
          }
        );
      },
      'quiet'
    )
  );
  if (c.audience_verified)
    note.append(
      button(
        c.state === 'closed' ? '重新打开此会话' : '关闭此会话',
        () =>
          safe(async () => {
            await call('conversation.update', {
              roleId: r.id,
              sceneId: c.scene_id,
              state: c.state === 'closed' ? 'active' : 'closed',
            });
            await refresh(context.current());
          }, context.current),
        'quiet'
      )
    );
  content.append(note);
}
function showDiag(text) {
  let box = document.getElementById('diag-box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'diag-box';
    box.className = 'diag-box';
    document.body.append(box);
  }
  const area = document.createElement('textarea');
  area.className = 'diag-text';
  area.readOnly = true;
  area.value = text;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'safe-bar-exit';
  close.textContent = '关闭';
  close.onclick = () => box.remove();
  box.replaceChildren(area, close);
  area.focus();
  area.select();
}
function paintSafeBar() {
  const active = snapshot?.safe?.active === true;
  let bar = document.getElementById('safe-bar');
  if (!active) {
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'safe-bar';
    bar.className = 'safe-bar';
    document.body.prepend(bar);
  }
  if (!bar.querySelector('button')) {
    const label = document.createElement('span');
    label.className = 'safe-bar-text';
    const exit = document.createElement('button');
    exit.type = 'button';
    exit.className = 'safe-bar-exit';
    exit.textContent = '退出安全模式';
    exit.onclick = () =>
      safe(
        async () => {
          await call('safe.exit', {});
          await refresh(true);
        },
        () => true
      );
    const diag = document.createElement('button');
    diag.type = 'button';
    diag.className = 'safe-bar-exit';
    diag.textContent = '导出诊断';
    diag.onclick = () =>
      safe(
        async () => {
          const data = await call('diag.snapshot', {roleId: selected});
          showDiag(JSON.stringify(data, null, 2));
        },
        () => true
      );
    bar.replaceChildren(label, exit, diag);
  }
  const reason = snapshot.safe.reason ? '原因：' + snapshot.safe.reason : '手动进入';
  bar.querySelector('.safe-bar-text').textContent =
    '安全模式：插件与外网已关闭，数据只读。' + reason + '。看完再退出，不会丢东西。';
}
async function draw() {
  if (isCoreEdition()) coreEdition.clearEvidence();
  stopVoiceOutsideChat();
  paintSafeBar();
  if (view !== 'family') familyUI.sourceRequest++;
  if (view !== 'chat' || room !== 'desktop') {
    homeStoryIntent = null;
    homeInputIntent = null;
  }
  if (view === 'groups' && !(snapshot.groups || []).some(g => g.scene_id === selectedGroup))
    selectedGroup = snapshot.groups?.[0]?.scene_id || null;
  const generation = ++renderGeneration,
    context = {view, roleId: selected, room, groupId: selectedGroup, selection: selectionGeneration};
  context.current = () =>
    generation === renderGeneration &&
    context.view === view &&
    context.roleId === selected &&
    context.room === room &&
    context.selection === selectionGeneration &&
    (context.view !== 'groups' || context.groupId === selectedGroup);
  return safe(() => renderPage(context), context.current);
}
async function renderPage(context) {
  activeImagePainter = null;
  document.body.dataset.page = view;
  document.body.classList.toggle('home-landing-page', onHomeLanding());
  if (view !== 'settings') reviewModelReturn = null;
  drawNavigation();
  updateModelStatus();
  const privateRole = view === 'chat' && room === 'desktop' ? role() : null;
  dailyPortraits.header(view === 'chat' ? role() : null);
  $('#page-title').textContent = privateRole
    ? isStandalone()
      ? privateRole.name + ' · 私聊'
      : '和' + privateRole.name + '单独聊聊'
    : pageLabel(view);
  for (const entry of $('#nav').querySelectorAll('[data-view]')) {
    const active =
      entry.dataset.view === view ||
      ((isFriend() || isStandalone()) &&
        entry.dataset.view === 'preferences' &&
        (friendSettingsPages.has(view) || (view === 'events' && !isReview())));
    entry.classList.toggle('active', active);
    if (active) entry.setAttribute('aria-current', 'page');
    else entry.removeAttribute('aria-current');
  }
  const content = el('div', 'page-content'),
    host = $('#content');
  if (view === 'chat' && role()) {
    const scope = JSON.stringify([selected, room]);
    content.dataset.chatScope = scope;
    const sameScope = host.firstElementChild?.dataset.chatScope === scope;
    if (!sameScope) host.replaceChildren(content);
    paintIntegrityWarning(content);
    paintOfflineWarning(content);
    paintWithdrawalWarning(content);
    await drawChat(content, context);
    if (!context.current()) return;
    const old = document.activeElement,
      input = content.querySelector('.composer textarea'),
      oldLog = host.querySelector('.messages'),
      oldPage = host.firstElementChild;
    const caret = input && old?.matches('.composer textarea') ? [old.selectionStart, old.selectionEnd] : null;
    const shareFocus = old?.dataset.coreShareFocus,
      chatFocus = sameScope ? old?.dataset.chatFocus : null;
    const reading =
      sameScope && oldLog
        ? {top: oldLog.scrollTop, bottom: oldLog.scrollHeight - oldLog.scrollTop - oldLog.clientHeight < 48}
        : null;
    if (input) input.value = content.dailyDraft?.text ?? (chatDrafts.get(scope) || '');
    content.refreshMemoryChoice?.();
    host.replaceChildren(content);
    const log = content.querySelector('.messages');
    if (log)
      log.scrollTop =
        reading && (!reading.bottom || content.dailyHistoryState?.around) ? reading.top : log.scrollHeight;
    content.dailyDraftMounted?.();
    content.dailyHistoryControls?.mount(old, oldPage?.dailyHistoryState);
    const jump = dailyHistoryJump;
    dailyHistoryJump = null;
    if (
      jump?.roleId === context.roleId &&
      jump.room === context.room &&
      jump.conversationId === content.dataset.dailyConversation
    ) {
      void content.dailyHistoryControls?.locate(jump.messageId);
    }
    if (!document.querySelector('dialog[open]')) {
      if (
        homeInputIntent?.roleId === selected &&
        homeInputIntent.selection === context.selection &&
        room === 'desktop'
      ) {
        homeInputIntent = null;
        if (input) {
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }
      } else if (caret) {
        input.focus({preventScroll: true});
        input.setSelectionRange(...caret);
      } else if (chatFocus) {
        [...content.querySelectorAll('[data-chat-focus]')]
          .find(node => node.dataset.chatFocus === chatFocus)
          ?.focus({preventScroll: true});
      } else if (shareFocus) {
        const next = [...content.querySelectorAll('[data-core-share-focus]')].find(
          node => node.dataset.coreShareFocus === shareFocus
        );
        if (next && !next.closest('[hidden]') && !next.disabled) next.focus({preventScroll: true});
      }
    }
    return;
  }
  if (view === 'family') {
    content.dataset.familyView = 'true';
    const entering = !host.firstElementChild?.dataset.familyView;
    if (entering) host.replaceChildren();
    paintIntegrityWarning(content);
    paintOfflineWarning(content);
    paintWithdrawalWarning(content);
    await drawFamily(content, context);
    if (!context.current()) return;
    const old = document.activeElement,
      input = content.querySelector('.family-composer textarea');
    const caret =
      input && old?.matches('.family-composer textarea') && old.dataset.mode === input.dataset.mode
        ? [old.selectionStart, old.selectionEnd]
        : null;
    const houseFocus = old?.dataset.familyFocus;
    const previousTools = host.querySelector('.home-window-tools'),
      nextTools = content.querySelector('.home-window-tools');
    if (previousTools && nextTools) nextTools.open = familyUI.windowToolsOpen = previousTools.open;
    if (input) input.value = familyUI.drafts[input.dataset.mode] || '';
    host.replaceChildren(content);
    const log = content.querySelector('.family-log');
    if (log) log.scrollTop = log.scrollHeight;
    if (entering && onHomeLanding()) window.scrollTo(0, 0);
    if (caret) {
      input.focus({preventScroll: true});
      input.setSelectionRange(...caret);
    } else if (houseFocus)
      [...content.querySelectorAll('[data-family-focus]')]
        .find(node => node.dataset.familyFocus === houseFocus)
        ?.focus({preventScroll: true});
    return;
  }
  host.replaceChildren(content);
  paintIntegrityWarning(content);
  paintOfflineWarning(content);
  paintWithdrawalWarning(content);
  if (view === 'roles' && snapshot.integration) {
    const grid = el('div', 'role-grid');
    if (isReview())
      sectionHead(content, reviewArchive() ? '副本中的伙伴' : '住在这里的伙伴 · ' + snapshot.roles.length);
    for (const r of snapshot.roles) {
      const card = markReview(el('article', 'card'), 'role', r.id);
      if (isDailyConvergence()) {
        const head = el('div', 'daily-card-face');
        head.append(dailyPortraits.face(r.id, r.name, 'avatar'), dailyPortraits.trigger(r.id, r.name));
        card.append(head);
      } else card.append(el('div', 'avatar', r.name[0]));
      card.append(
        el('h3', '', r.name),
        el('p', 'muted', r.aliases?.length ? '也叫 ' + r.aliases.join('、') : '家庭角色记录')
      );
      if (reviewWritable())
        card.append(
          el(
            'p',
            'muted',
            r.modelConfig?.status === 'configured'
              ? '模型已设置'
              : r.modelConfig?.status === 'needs_credentials'
                ? '模型待补充密钥'
                : '尚未设置模型'
          )
        );
      const actions = el('div', 'card-footer');
      if (!isFriend())
        actions.append(
          markReview(
            button(
              '单独聊聊',
              () => {
                choose(r.id);
                view = 'chat';
                draw();
              },
              'primary'
            ),
            'role-chat',
            r.id
          ),
          button('记忆书架', () => {
            choose(r.id);
            view = 'memory';
            draw();
          })
        );
      if (reviewWritable())
        actions.append(
          markReview(
            button('编辑角色', () => editRole(r)),
            'role-edit',
            r.id
          )
        );
      if (reviewWritable() && !isFriend()) actions.append(reviewModelButton(r.id));
      card.append(actions);
      grid.append(card);
    }
    if (reviewWritable() && !snapshot.roles.length) grid.append(el('p', 'empty', '点击「新建角色」迎接第一位伙伴。'));
    content.append(grid);
    return;
  }
  if (view === 'roles') {
    const hero = el('section', 'intro'),
      copy = el('div');
    copy.append(
      el('h2', '', '每一个伙伴，都有自己的世界。'),
      el('p', '', '从一句问候开始，慢慢积累属于它的记忆。你可以创建不同的角色，让它们拥有各自的性格与聊天空间。')
    );
    hero.append(copy, el('div', 'orbit'));
    content.append(hero);
    sectionHead(
      content,
      '住在这里的伙伴 · ' + snapshot.roles.length,
      button(
        '导入已有角色',
        () =>
          safe(async () => {
            const added = await call('roles.import');
            await refresh();
            notify('已导入 ' + added.length + ' 个角色设定');
          }),
        'quiet'
      )
    );
    const grid = el('div', 'role-grid');
    for (const r of snapshot.roles) {
      const card = el('article', 'card'),
        avatar = el('div', 'avatar', r.name[0]);
      card.append(
        avatar,
        el('h3', '', r.name),
        el(
          'p',
          '',
          r.persona ? r.persona.slice(0, 85) + (r.persona.length > 85 ? '…' : '') : '还没有写下角色设定，可以先聊聊。'
        ),
        el('p', '', `今日模型调用 ${r.usage.calls} 次 · 用量 ${r.usage.charged.toLocaleString()}`)
      );
      const actions = el('div', 'card-footer');
      actions.append(
        button(
          '去聊聊',
          () => {
            choose(r.id);
            view = 'chat';
            draw();
          },
          'primary'
        ),
        button('编辑', () => editRole(r)),
        button('主动联系', () => {
          choose(r.id);
          view = 'contacts';
          draw();
        })
      );
      card.append(actions);
      grid.append(card);
    }
    const add = el('article', 'card add-card');
    add.append(el('span', 'add-mark', '＋'), el('span', '', '新建一位伙伴'));
    add.tabIndex = 0;
    add.onclick = () => editRole();
    add.onkeydown = e => {
      if (e.key === 'Enter') editRole();
    };
    grid.append(add);
    content.append(grid);
    const future = el('div', 'roadmap');
    for (const [title, description] of [
      ['愿望与作品', '把兴趣变成小计划，完成后留下真正的作品。'],
      ['一起生活', '多个角色分别做选择，再形成共同的经历。'],
      ['连接更大的世界', '逐项接入浏览、B站与经过验证的工具。'],
    ]) {
      const c = el('article'),
        h = el('h3', '', title);
      h.append(el('span', 'stage', '接入计划'));
      c.append(h, el('p', '', description));
      future.append(c);
    }
    content.append(future);
    return;
  }
  if (['chat', 'memory', 'contacts'].includes(view) && !role()) {
    content.append(el('div', 'empty', '先新建一个角色，就能开始聊天和积累记忆。'));
    return;
  }
  if (view === 'groups') return drawGroups(content, context);
  if (view === 'contacts') return drawContacts(content, context);
  if (view === 'chat') return drawChat(content, context);
  if (view === 'memory') return drawMemory(content, context);
  if (view === 'works') return drawWorks(content, context);
  if (view === 'days' && isCoreEdition() && !snapshot.integration?.archive) {
    const resident = role();
    if (!resident) {
      content.append(el('p', 'empty', '先迎接一位伙伴，再回看一起的日子。'));
      return;
    }
    selectRole(content);
    content.coreEditionRefresh = coreEdition.mountDays(content, {roleId: resident.id, context});
    return;
  }
  if (view === 'study') return drawStudy(content, context);
  if (view === 'bili') return drawBili(content, context);
  if (view === 'accounts') return drawAccounts(content);
  if (view === 'preferences' && (isFriend() || (isStandalone() && !reviewArchive())))
    return drawFriendPreferences(content);
  if (view === 'connections' && isFriend()) return drawFriendConnections(content, context);
  if (view === 'settings') return drawSettings(content, context);
  if (view === 'runtime') return drawRuntime(content, context);
  if (view === 'backup') return drawBackup(content, context);
  if (view === 'events') {
    content.append(el('p', 'muted', '记录连接、生成与消息回执。没有发送确认时，不会显示为发送成功。'));
    if (!snapshot.events.length) content.append(el('div', 'empty', '还没有活动记录。'));
    for (const event of snapshot.events) {
      const row = el('div', 'event-row');
      row.append(
        el('small', '', new Date(event.created).toLocaleString('zh-CN')),
        el('p', '', (snapshot.roles.find(r => r.id === event.role_id)?.name || '工作台') + ' · ' + event.detail)
      );
      content.append(row);
    }
  }
}
async function showStoryDraft(roleId, work, taskId, context) {
  const draft = await call('story.draft', {roleId, storyId: work.id, taskId});
  if (!context.current()) return;
  const dialog = el('dialog', 'story-draft-dialog'),
    heading = el('div', 'dialog-head'),
    close = button('关闭稿件', () => dialog.close(), 'quiet');
  heading.append(el('h2', '', draft.title + ' · 第' + draft.number + '稿'), close);
  dialog.append(
    heading,
    el(
      'p',
      'muted',
      draft.usable
        ? '实际保存的虚构作品 · ' + new Date(draft.created).toLocaleString('zh-CN')
        : '原稿保留供你核对；依据已变化，当前不用于自动接续。'
    ),
    el('p', 'story-draft-body', draft.body)
  );
  markReview(dialog, 'work-draft');
  dialog.setAttribute('aria-label', '已保存的故事稿件');
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
async function drawWorks(content, context) {
  const r = role();
  if (!r) {
    content.append(el('p', 'empty', '还没有伙伴和作品。'));
    return;
  }
  selectRole(content);
  sectionHead(content, r.name + '的共创作品');
  content.append(
    el(
      'p',
      'muted',
      reviewArchive() ? '查阅恢复副本中实际保存的故事稿件。' : '在原私聊中一起写故事，保存的稿件在这里可以重开和查阅。'
    )
  );
  const panel = markReview(el('section', 'review-works'), 'works');
  content.append(panel);
  await drawStoryCard(panel, r, context, JSON.stringify([r.id, 'desktop']), {works: true});
  if (context.current() && !panel.hasChildNodes()) panel.append(el('p', 'empty', '这位伙伴还没有保存共创记录。'));
}
function storyPreferences(r, w) {
  openEditor(
    '和' + r.name + '的共创设置',
    box => {
      const label = el('label', 'check'),
        memory = el('input');
      memory.type = 'checkbox';
      memory.checked = w.allowMemory;
      label.append(memory, document.createTextNode('允许她选择记住真实共创进展'));
      box.append(
        label,
        el(
          'p',
          'muted',
          '只记下实际表达的选择和已经保存的稿件进展。故事情节仍是虚构。关闭后不再新增这类记忆，已有记忆可在书架更正或撤回。'
        )
      );
      return {memory};
    },
    f => call('story.control', {roleId: r.id, storyId: w.id, expectedVersion: w.version, allowMemory: f.memory.checked})
  );
}
async function drawStoryCard(box, r, context, draftKey, {works = false, draftState = null} = {}) {
  if (!works && context.room !== 'desktop') return;
  const intent =
    !works && homeStoryIntent?.roleId === r.id && homeStoryIntent.selection === context.selection
      ? homeStoryIntent
      : null;
  let data;
  try {
    data = await call('story.view', {roleId: r.id, ...(intent?.token ? {resumeToken: intent.token} : {})});
  } catch (e) {
    if (context.current()) {
      if (intent) homeStoryIntent = null;
      box.append(el('p', 'wide-note', '共创记录暂不可用：' + e.message));
    }
    return;
  }
  if (!context.current()) return;
  const w = data.work,
    card = el('details', 'story-card'),
    summary = el('summary');
  const browseOnly = works && isFriend();
  if (intent) {
    homeStoryIntent = null;
    const valid = intent.token ? data.resumeValid : matchesHomeDraft(w, intent.draft);
    if (valid) {
      storyExpanded.set(draftKey, true);
      card.dataset.homeResumed = 'true';
    } else notify('上次的共创停点已变化，请在这里核对当前记录。');
  }
  card.open = works || storyExpanded.get(draftKey) || false;
  markReview(card, 'work-card');
  card.dataset.storyActive = String(!!w && !w.userPaused && !w.systemHold);
  if (w?.draftCount > 0) card.dataset.hasSavedDraft = 'true';
  summary.append(
    el('strong', '', w?.plan?.title || '一起写一个短故事'),
    el('span', 'muted', w ? (w.draftCount ? '已保存 ' + w.draftCount + ' 稿' : '还没有保存稿件') : '从这段对话开始')
  );
  card.append(summary);
  if (!works)
    card.ontoggle = () => {
      if (card.isConnected && context.current()) storyExpanded.set(draftKey, card.open);
    };
  if (data.execution?.failure) summary.append(el('span', 'error story-summary-failure', '本次回复未保存'));
  const body = el('div', 'story-card-body'),
    actions = el('div', 'story-actions');
  const openChat = () => {
    choose(r.id);
    view = 'chat';
    storyExpanded.set(draftKey, true);
    draw();
  };
  const start = async () => {
    await call('story.start', {
      roleId: r.id,
      expectedStoryId: w?.id || null,
      expectedVersion: w?.version || 0,
      allowMemory: false,
    });
    const prefill = '我们一起构思一段短故事吧。你想怎么写？也可以暂缓或换个想法。';
    if (isDailyConvergence()) {
      let draft = draftState;
      if (!draft && works) {
        const history = await call('history', {roleId: r.id, room: 'desktop'});
        const scope = dailyPrivateScope(history.conversation, r.id, 'desktop');
        if (scope) draft = await dailyDrafts.load(scope, dailyDraftAccess(history));
      }
      if (draft && !draft.text && context.current()) dailyDrafts.queue(draft, prefill);
    } else if (!chatDrafts.get(draftKey)) chatDrafts.set(draftKey, prefill);
    storyExpanded.set(draftKey, true);
    if (works && context.current()) openChat();
    await refresh(context.current());
  };
  if (!w && snapshot.integration?.archive) return;
  if (!w && browseOnly) {
    box.append(
      el('p', 'empty', '还没有保存的稿件。写作从和' + r.name + '的原私聊开始。'),
      markReview(button('去原私聊', openChat, 'quiet'), 'work-chat')
    );
    return;
  }
  if (!w && originalTrial()) return;
  if (!w) {
    body.append(
      el('p', '', '和她商量一个小计划。真正写出的稿件会保存在这里，重开后还能接着聊。'),
      el('p', 'muted', '点击开始只准备创作空间和一段可编辑的开场白；发出消息后才使用她的模型。'),
      markReview(
        button('开始共创', () => safe(start, context.current), 'primary'),
        'work-start'
      )
    );
  } else {
    if (!browseOnly) {
      body.append(
        el('p', 'story-choice', '她的选择：' + (w.lastTurnId ? storyChoice[w.lastChoice] : '还在等你们商量'))
      );
      if (w.lastReason) body.append(el('p', 'story-reason', '她表达的理由：' + w.lastReason));
      body.append(
        el(
          'p',
          'story-owner-state',
          snapshot.integration?.archive
            ? '原稿保留供查阅。'
            : w.systemHold
              ? '程序已保留旧记录，暂不继续这段创作。'
              : w.userPaused
                ? '你的控制：已暂停创作，仍可正常聊天。'
                : '你的控制：收到你的来信时，可以继续共创。'
        )
      );
      const execution = {
        queued: '正在等待回复',
        running: '正在生成，尚未保存新稿',
        completed: '本轮处理完成',
        cancelled: '本轮已停止，已有稿件保留',
        failed: '本轮未完成，未增加稿件',
        expired: '本轮已超时，未增加稿件',
        unknown: '本轮结果待核对，未增加稿件',
      };
      body.append(
        el(
          'p',
          'story-save-state',
          '实际保存：' +
            w.draftCount +
            ' 稿' +
            (data.execution ? ' · ' + (execution[data.execution.state] || '请核对本轮状态') : '')
        )
      );
      if (data.execution?.failure) {
        const failure = el('div', 'story-failure');
        failure.setAttribute('role', 'status');
        failure.append(
          el('p', 'error', '本次未保存的原因：' + data.execution.failure.message),
          el('p', 'muted', '原稿与角色已有选择保持不变。程序不会自动重试；再次手动发送会发起新的模型请求。')
        );
        body.append(failure);
      }
      if (w.plan) {
        const list = el('ol', 'story-plan');
        for (const step of w.plan.steps) list.append(el('li', '', step));
        body.append(list);
      }
      if (data.reason && !w.userPaused && !snapshot.integration?.archive) body.append(el('p', 'error', data.reason));
      if (!w.systemHold && !reviewArchive() && (!originalTrial() || originalTrial().storyId === w.id))
        actions.append(
          button(
            w.userPaused ? '恢复共创回应' : '先暂停创作',
            () =>
              safe(async () => {
                await call('story.control', {
                  roleId: r.id,
                  storyId: w.id,
                  expectedVersion: w.version,
                  userPaused: !w.userPaused,
                });
                await refresh(context.current());
              }, context.current),
            'quiet'
          )
        );
      if (!snapshot.integration?.archive && !originalTrial())
        actions.append(button('共创设置', () => storyPreferences(r, w), 'quiet'));
    }
    if (works)
      actions.append(markReview(button(reviewArchive() ? '查看这段对话' : '回原私聊', openChat, 'quiet'), 'work-chat'));
    if (data.drafts.length) {
      const versions = el('select');
      versions.setAttribute('aria-label', '已保存的稿件版本');
      for (const draft of data.drafts) {
        const option = el('option', '', '第' + draft.number + '稿 · ' + draft.title);
        option.value = draft.taskId;
        versions.append(option);
      }
      markReview(versions, 'work-version');
      actions.append(
        versions,
        markReview(
          button('查看稿件', () => safe(() => showStoryDraft(r.id, w, versions.value, context), context.current)),
          'work-read'
        )
      );
      let cursor = data.draftCursor;
      if (cursor) {
        const earlier = button(
          '更早稿件',
          () =>
            safe(async () => {
              earlier.disabled = true;
              try {
                const page = await call('story.view', {roleId: r.id, beforeDraft: cursor});
                if (!context.current()) return;
                if (page.work?.id !== w.id) throw Error('当前故事已变化，请重新打开稿件。');
                for (const draft of page.drafts) {
                  const option = el('option', '', '第' + draft.number + '稿 · ' + draft.title);
                  option.value = draft.taskId;
                  versions.append(option);
                }
                cursor = page.draftCursor;
                if (!cursor) earlier.remove();
              } finally {
                earlier.disabled = false;
              }
            }, context.current),
          'quiet'
        );
        actions.append(earlier);
      }
    }
    if (!browseOnly && !snapshot.integration?.archive && !originalTrial())
      actions.append(
        button(
          '另起一段故事',
          () =>
            openEditor(
              '另起一段故事',
              node => {
                node.append(
                  el('p', '', '当前计划与旧稿继续保留。新故事从这位伙伴原来的私人对话开始；真实进展记忆默认关闭。')
                );
                return {};
              },
              start,
              '开始新故事'
            ),
          'quiet'
        )
      );
    body.append(actions);
    if (!browseOnly && !originalTrial())
      body.append(
        el(
          'p',
          'muted',
          '进展记忆：' + (w.allowMemory ? '允许她自行选择保留真实进展' : '本段未开启；可在共创设置中允许')
        )
      );
  }
  if (!browseOnly && !data.modelReady && !snapshot.integration?.archive)
    body.append(el('p', 'muted', '她的模型尚未配置。可以先准备空间；配置后才能真实讨论和写稿。'));
  card.append(body);
  box.append(card);
}
function decisionDate(at) {
  return Number.isFinite(at) ? new Date(at).toLocaleString('zh-CN', {hour12: false}) : null;
}
async function showCandidateOriginal(r, id, context) {
  const source = await call('memory.candidate.source', {roleId: r.id, room: context.room, id});
  if (context.current()) await showMemorySource(r, {room: context.room}, source.id, context, source, {readOnly: true});
}
function candidateOriginalButton(r, id, context, label = '核对原话') {
  return button(label, () => safe(() => showCandidateOriginal(r, id, context), context.current), 'quiet');
}
function memoryCandidateCard(p, r, context, memories) {
  const card = el('section', 'memory-candidate');
  card.dataset.candidateId = p.id;
  card.dataset.candidateStatus = p.status;
  const roleChoice = p.quoteKind === 'role-choice';
  if (p.status === 'accepted' || p.status === 'rejected') {
    const accepted = p.status === 'accepted',
      date = decisionDate(p.decidedAt);
    card.append(
      el('strong', '', accepted ? '你已采纳' : '你已拒绝'),
      el('small', 'muted', date ? '决定时间 ' + date : '决定时间目前无法核对')
    );
    if (accepted) {
      const memory = memories.get(p.memoryId);
      const state =
        memory?.status === 'retracted'
          ? '已撤回'
          : !memory
            ? '无法核对'
            : [memory.version > 1 ? '已更正' : null, memory.usable ? '可引用' : '暂不可引用']
                .filter(Boolean)
                .join(' · ');
      card.append(el('small', 'muted', '当前记忆 · ' + state));
    } else card.append(el('small', 'muted', '没有据此保存记忆'));
    if (roleChoice) card.append(el('small', 'muted', r.name + '公开说出并提议保留的选择'));
    if (p.originalAvailable)
      card.append(candidateOriginalButton(r, p.id, context, roleChoice ? '核对完整回复' : '核对原话'));
    else card.append(el('small', 'muted', '原话目前无法核对'));
    return card;
  }
  if (p.status !== 'pending') {
    const label = p.status === 'processing' ? '她正在回应，本轮可选择是否提议记忆。' : '本轮记忆提议没有形成。';
    card.append(el('small', 'muted', p.notice || label));
    return card;
  }
  card.append(
    el('strong', '', r.name + (roleChoice ? '想记住自己这次的选择' : '想记住这句话')),
    el('small', 'muted', '仅这位伙伴的私人范围 · 你确认后才保存'),
    el('p', '', (roleChoice ? r.name + '的完整公开回复：' : '你的原话：') + p.content),
    el('p', 'muted', '她想记住的理由：' + p.reason)
  );
  if (p.notice) card.append(el('p', 'wide-note', p.notice));
  if (reviewArchive()) return card;
  const actions = el('div', 'actions');
  for (const [decision, label] of [
    ['accepted', '采纳这条记忆'],
    ['rejected', '不保存这条'],
  ]) {
    const b = button(
      label,
      () =>
        safe(async () => {
          for (const c of actions.querySelectorAll('button')) c.disabled = true;
          try {
            await call('memory.candidate.review', {
              roleId: r.id,
              room: context.room,
              id: p.id,
              expectedVersion: p.version,
              reviewHash: p.reviewHash,
              decision,
            });
            await refresh(context.current());
          } catch (e) {
            if (context.current()) await refresh();
            throw e;
          }
        }, context.current),
      decision === 'accepted' ? 'primary' : 'quiet'
    );
    b.disabled = decision === 'accepted' && !p.usable;
    actions.append(b);
  }
  actions.append(
    button(
      roleChoice ? '核对完整回复' : '核对原话',
      () => safe(() => showMemorySource(r, {room: context.room}, p.sourceId, context), context.current),
      'quiet'
    )
  );
  card.append(actions);
  return card;
}
function decisionTurnCard(summary, r, context) {
  if (summary.status !== 'provided') return el('small', 'muted', '本轮记忆决定回执目前无法核对');
  const card = el('details', 'memory-decision-turn');
  card.append(el('summary', '', '随本轮请求提供的决定 · ' + summary.items.length + ' 条'));
  for (const item of summary.items) {
    const line = el('div', 'memory-decision-line'),
      date = decisionDate(item.at);
    line.append(el('span', '', (item.decision === 'accepted' ? '你已采纳' : '你已拒绝') + (date ? ' · ' + date : '')));
    if (item.originalAvailable) line.append(candidateOriginalButton(r, item.proposalId, context));
    else line.append(el('small', 'muted', '原话目前无法核对'));
    card.append(line);
  }
  return card;
}
const recallModes = {classic: '原版召回', hybrid: '混合召回'};
const recallEngines = {concept: '概念匹配', embedding: '向量嵌入'};
const recallDecisions = {matched: '已匹配', clarify: '需要澄清', background: '仅供背景'};
const recallReasons = {
  matched: '找到相关材料。',
  'no-match': '没有找到与来信相关的记忆。',
  'unknown-detail': '现有材料里没有找到所问细节。',
  ambiguous: '有多个可能的指代，需要你确认。',
  recent: '带入近期记录作为背景。',
  'scoped-history': '带入当前会话范围内的历史。',
};
const recallMethods = {
  text: '文字匹配',
  concept: '概念匹配',
  embedding: '向量匹配',
  background: '背景材料',
  time: '时间线索',
};
const recallStates = {current: '当前可核对', superseded: '已更正', withdrawn: '已撤回', unavailable: '暂不可核对'};
let recallModeWrite = null;
function recallChatEnabled(context) {
  return (
    snapshot.integration?.recallLab === true &&
    !snapshot.integration.archive &&
    context.view === 'chat' &&
    context.room === 'desktop'
  );
}
function recallModeControl(context) {
  const control = el('div', 'recall-control'),
    label = el('label', '', '记忆召回'),
    select = el('select'),
    placeholder = el('option', '', '正在读取…');
  const hint = el('small', 'recall-hint');
  hint.id = 'recall-mode-hint';
  hint.setAttribute('role', 'status');
  select.dataset.recallMode = '';
  select.setAttribute('aria-describedby', hint.id);
  select.disabled = true;
  placeholder.value = '';
  placeholder.disabled = true;
  placeholder.hidden = true;
  select.append(placeholder);
  for (const [value, name] of Object.entries(recallModes)) {
    const option = el('option', '', name);
    option.value = value;
    select.append(option);
  }
  select.value = '';
  label.append(select);
  control.append(label, hint);
  const current = () => context.current() && recallChatEnabled(context);
  let confirmed = null;
  const paint = (notice = '') => {
    select.value = confirmed?.mode || '';
    select.disabled = !confirmed;
    if (confirmed) select.dataset.recallEngine = confirmed.engine;
    const engine = confirmed?.mode === 'hybrid' && recallEngines[confirmed.engine];
    hint.textContent =
      (notice ? notice + ' ' : '') + '只影响切换成功后开始的回合。' + (engine ? ' 混合引擎：' + engine + '。' : '');
  };
  const read = async () => {
    try {
      // If a previous view was still saving this profile setting, read the settled mode.
      await recallModeWrite?.catch(() => {});
      if (!current()) return;
      const result = await call('recall.mode', {});
      if (!current()) return;
      if (!Object.hasOwn(recallModes, result?.mode)) throw Error('召回模式未就绪');
      confirmed = result;
      paint();
    } catch {
      if (current()) {
        placeholder.textContent = '暂不可用';
        hint.textContent = '召回模式暂不可用，重新打开私聊可重试。';
      }
    }
  };
  select.onchange = async () => {
    const mode = select.value;
    if (!current() || !confirmed || !Object.hasOwn(recallModes, mode) || mode === confirmed.mode) return;
    select.disabled = true;
    hint.textContent = '正在切换召回模式…';
    const write = call('recall.mode', {mode});
    recallModeWrite = write;
    try {
      const result = await write;
      if (!current()) return;
      if (!Object.hasOwn(recallModes, result?.mode)) throw Error('召回模式未就绪');
      confirmed = result;
      paint();
    } catch {
      if (current()) paint('切换未完成，请重试。');
    } finally {
      if (recallModeWrite === write) recallModeWrite = null;
    }
  };
  void read();
  return control;
}
function recallDisclosure(label, panel, available, load) {
  let sequence = 0;
  const trigger = button(
    label,
    async () => {
      if (!panel.isConnected || !available()) return;
      const request = ++sequence,
        open = panel.hidden;
      if (!open && panel.contains(document.activeElement)) trigger.focus({preventScroll: true});
      panel.hidden = !open;
      panel.replaceChildren();
      trigger.setAttribute('aria-expanded', String(open));
      if (open) await load(() => request === sequence && !panel.hidden && panel.isConnected && available());
    },
    'quiet recall-toggle'
  );
  panel.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', panel.id);
  return trigger;
}
const recallVersion = version => '版本 ' + (version ?? '—');
const recallState = state => (Object.hasOwn(recallStates, state) ? state : 'unavailable');
function recallStatus(panel, text) {
  const status = el('div', 'recall-meta', text);
  status.setAttribute('role', 'status');
  panel.append(status);
  return status;
}
function retireRecallItem(row, version, state) {
  const hadFocus = row.contains(document.activeElement);
  row.dataset.recallState = state;
  row.replaceChildren(el('div', 'recall-meta', recallVersion(version) + ' · ' + recallStates[state]));
  if (hadFocus) {
    row.tabIndex = -1;
    row.focus({preventScroll: true});
  }
}
function recallItemRow(item, turn, current, key) {
  const row = el('li', 'recall-item'),
    state = recallState(item.state);
  row.dataset.recallItem = '';
  if (state !== 'current') {
    retireRecallItem(row, item.version, state);
    return row;
  }
  row.dataset.recallState = state;
  row.append(
    el('strong', '', item.label || '带入材料'),
    el(
      'div',
      'recall-meta',
      [recallVersion(item.version), recallMethods[item.method], recallStates[state]].filter(Boolean).join(' · ')
    )
  );
  if (typeof item.content === 'string' && item.content.trim()) row.append(el('div', 'recall-material', item.content));
  const sources = (Array.isArray(item.sources) ? item.sources : []).filter(
    source => source && typeof source.id === 'string' && source.id
  );
  if (!sources.length) row.append(el('div', 'recall-meta', '没有可核对的来源原文。'));
  sources.forEach((reference, index) => {
    const source = el('div', 'recall-source'),
      output = el('div', 'recall-source-output');
    output.id = key + '-source-' + index;
    const trigger = recallDisclosure(
      '核对来源' + (sources.length > 1 ? ' ' + (index + 1) : '') + ' · ' + recallVersion(reference.version),
      output,
      current,
      async live => {
        const status = recallStatus(output, '正在核对来源…');
        let result;
        try {
          result = await call('recall.source', {...turn, sourceId: reference.id});
        } catch {
          if (live()) status.textContent = '来源暂不可核对，收起后可重试。';
          return;
        }
        if (!live()) return;
        let latest = recallState(result?.state);
        if (latest === 'current' && result.version !== reference.version)
          latest = result.version == null ? 'unavailable' : 'superseded';
        if (latest !== 'current') {
          retireRecallItem(row, item.version, latest);
          return;
        }
        if (typeof result.body !== 'string' || !result.body.trim()) {
          status.textContent = '这份来源没有可显示的原文。';
          return;
        }
        status.textContent = '来源原文 · ' + recallVersion(result.version);
        const body = el('pre', 'recall-source-text', result.body);
        body.dataset.recallSourceBody = '';
        output.append(body);
      }
    );
    trigger.dataset.recallSource = reference.id;
    source.append(trigger, output);
    row.append(source);
  });
  return row;
}
function recallBasisCard(r, context, messageId) {
  const card = el('div', 'recall-turn'),
    panel = el('div', 'recall-panel');
  const turn = {roleId: r.id, room: context.room, messageId};
  panel.id = 'recall-basis-' + encodeURIComponent(messageId);
  panel.dataset.recallBasisPanel = messageId;
  const trigger = recallDisclosure(
    '本轮记忆依据',
    panel,
    () => context.current() && recallChatEnabled(context),
    async current => {
      const status = recallStatus(panel, '正在核对本轮记忆依据…');
      let basis;
      try {
        basis = await call('recall.basis', turn);
      } catch {
        if (current()) status.textContent = '本轮记忆依据暂不可核对，收起后可重试。';
        return;
      }
      if (!current()) return;
      if (!Array.isArray(basis?.items)) {
        status.textContent = '本轮没有可核对的依据记录。';
        return;
      }
      const engine = basis.mode === 'hybrid' && recallEngines[basis.engine];
      status.textContent = [recallDecisions[basis.decision] || '状态待核对', recallReasons[basis.reason]]
        .filter(Boolean)
        .join(' · ');
      panel.prepend(
        el('strong', '', '本轮 · ' + (recallModes[basis.mode] || '模式待核对') + (engine ? ' · ' + engine : ''))
      );
      panel.append(el('div', 'recall-meta', '这里只列本轮实际带入的材料。语义匹配表示材料可能相关，不代表回答原因。'));
      if (!basis.items.length) {
        panel.append(el('div', 'recall-meta', '本轮没有带入记忆材料。'));
        return;
      }
      const list = el('ul', 'recall-items');
      basis.items.forEach((item, index) =>
        list.append(recallItemRow(item, turn, current, panel.id + '-item-' + index))
      );
      panel.append(list);
    }
  );
  trigger.dataset.recallBasis = messageId;
  card.append(trigger, panel);
  return card;
}
const coreTurnWaitStates = new Set(['queued', 'running', 'ready', 'sending']);
const coreTurnLabels = {
  queued: '已受理',
  running: '处理中',
  ready: '等待完成',
  sending: '处理中',
  completed: '已保存',
  failed: '本轮未完成',
  unknown: '结果待核对',
  cancelled: '本轮已停止',
  expired: '本轮已过期',
};
const uncertainCoreSubmissions = new Map();
let coreSharePairing = null,
  coreShareBusy = false;

function coreSharePanel(context) {
  const panel = el('section', 'core-share-panel'),
    top = el('div', 'core-share-actions');
  const status = el('output', 'muted', '正在核对共享状态…');
  status.setAttribute('aria-live', 'polite');
  const pairing = el('input', 'core-share-pairing');
  pairing.readOnly = true;
  pairing.autocomplete = 'off';
  pairing.spellcheck = false;
  pairing.setAttribute('aria-label', '本机共享临时配对码');
  pairing.dataset.coreSharePairing = '';
  const select = button(
    '选中配对码',
    () => {
      pairing.focus();
      pairing.select();
    },
    'quiet'
  );
  const pairRow = el('div', 'core-share-pair-row');
  pairRow.append(pairing, select);
  pairRow.hidden = true;
  let timer,
    version = 0,
    last = null;
  const paint = state => {
    clearTimeout(timer);
    if (!context.current()) return;
    last = state;
    const active = state?.active === true && state.expiresAt > Date.now();
    if (!active || coreSharePairing?.expiresAt !== state.expiresAt) coreSharePairing = null;
    pairing.value = coreSharePairing?.pairing || '';
    pairRow.hidden = !pairing.value;
    status.textContent = active
      ? '已开启 · ' + new Date(state.expiresAt).toLocaleTimeString('zh-CN', {hour12: false}) + ' 失效'
      : '默认关闭 · 仅本机';
    open.textContent = active ? '更换配对码' : '开启本机共享';
    stop.hidden = !active;
    open.disabled = stop.disabled = coreShareBusy;
    if (active)
      timer = setTimeout(
        () => {
          if (context.current()) void refreshState();
        },
        Math.max(0, state.expiresAt - Date.now()) + 80
      );
  };
  const refreshState = async () => {
    const request = ++version;
    try {
      const state = await call('core.share.state');
      if (request === version) paint(state);
    } catch {
      if (context.current() && request === version) {
        coreSharePairing = null;
        pairing.value = '';
        pairRow.hidden = true;
        status.textContent = '暂未取得共享状态。';
        open.disabled = false;
      }
    }
  };
  const change = action =>
    safe(async () => {
      if (!context.current() || coreShareBusy) return;
      coreShareBusy = true;
      ++version;
      clearTimeout(timer);
      open.disabled = stop.disabled = true;
      pairing.value = '';
      pairRow.hidden = true;
      coreSharePairing = null;
      try {
        const state = await call(action);
        if (typeof state.pairing === 'string' && state.active)
          coreSharePairing = {pairing: state.pairing, expiresAt: state.expiresAt};
        last = state;
      } finally {
        coreShareBusy = false;
        if (context.current()) paint(last);
        else if (view === 'chat' && selected === snapshot.integration?.coreTurn?.roleId) await draw();
      }
    }, context.current);
  const open = button('开启本机共享', () => change('core.share.open'), 'quiet');
  open.dataset.coreShareOpen = '';
  open.dataset.coreShareFocus = 'open';
  open.disabled = true;
  const stop = button('停止共享', () => change('core.share.stop'), 'quiet');
  stop.dataset.coreShareStop = '';
  stop.dataset.coreShareFocus = 'stop';
  stop.hidden = true;
  select.dataset.coreShareFocus = 'select';
  pairing.dataset.coreShareFocus = 'pairing';
  top.append(el('strong', '', '本机共享'), status, open, stop);
  panel.append(top, pairRow);
  void refreshState();
  return panel;
}

function coreTurnCard(context, turnCall, onState) {
  const card = markReview(el('section', 'core-turn-card'), 'turn');
  card.dataset.coreTurnCard = '';
  const heading = el('div', 'core-turn-heading'),
    status = markReview(el('output', 'muted', '正在核对最近回合…'), 'turn-status');
  const code = el('code', 'core-turn-id'),
    result = markReview(el('div', 'core-turn-result'), 'turn-result');
  let paintVersion = 0;
  const read = markReview(
    button(
      '查看该回合保存结果',
      () =>
        safe(async () => {
          const id = card.dataset.turnId;
          const saved = await turnCall('read', {turnId: id});
          if (!context.current() || card.dataset.turnId !== id) return;
          result.replaceChildren();
          result.hidden = false;
          if (!saved) {
            result.append(el('p', 'muted', '没有找到该回合的记录。'));
            return;
          }
          function add(item, label) {
            if (item?.status === 'available') result.append(el('strong', '', label), el('pre', '', item.text));
            if (item?.status === 'withheld') result.append(el('p', 'muted', label + '的来源或可用范围已变化。'));
          }
          add(saved.reply, '本轮回复');
          add(saved.draft, '已保存的第 ' + (saved.draft?.version ?? '') + ' 稿');
          if (!result.childElementCount) result.append(el('p', 'muted', '这一轮暂无已保存的正文。'));
        }, context.current),
      'quiet'
    ),
    'turn-read'
  );
  read.dataset.coreTurnRead = '';
  result.dataset.coreTurnResult = '';
  result.hidden = true;
  const paint = receipt => {
    if (!context.current()) return;
    paintVersion++;
    if (card.dataset.turnId !== (receipt?.turnId || '')) {
      result.hidden = true;
      result.replaceChildren();
    }
    card.dataset.turnId = receipt?.turnId || '';
    card.dataset.state = receipt?.state || '';
    status.textContent = receipt ? coreTurnLabels[receipt.state] || receipt.state : '还没有通过接口提交的回合。';
    onState?.(receipt?.state || null);
    code.textContent = receipt?.turnId || '';
    read.hidden = !receipt;
    code.hidden = !receipt;
  };
  const labelExternal = () => {
    if (!context.current()) return;
    card.dataset.state = 'external';
    onState?.('external');
    status.textContent = '刚发送的一轮走普通对话，保存结果见下方聊天记录。';
  };
  heading.append(el('strong', '', '最近一次编号回合'), status, read);
  status.dataset.coreTurnStatus = '';
  card.append(heading, code, result);
  paint(null);
  const version = paintVersion;
  turnCall('status', {}).then(
    receipt => {
      if (version === paintVersion) paint(receipt);
    },
    () => {
      if (context.current() && version === paintVersion) status.textContent = '暂未取得回合记录。';
    }
  );
  return {card, paint, external: labelExternal};
}

async function submitCoreTurn(scopeKey, text, paint, turnCall, {draftRevision, onDispatch, onAccepted} = {}) {
  let draft = uncertainCoreSubmissions.get(scopeKey);
  if (!draft || draft.text !== text || draft.draftRevision !== draftRevision) {
    draft = {submissionId: crypto.randomUUID(), text, ...(draftRevision ? {draftRevision} : {})};
    uncertainCoreSubmissions.set(scopeKey, draft);
  }
  onDispatch?.(draft.submissionId);
  let receipt;
  try {
    receipt = await turnCall('submit', draft);
  } catch (error) {
    // A transport can lose the acceptance response. Resolve the original number before offering a retry.
    receipt = await turnCall('status', {submissionId: draft.submissionId}).catch(() => null);
    if (!receipt) throw error;
  }
  if (!receipt?.turnId) throw Error('本轮未收到可核对的编号。');
  uncertainCoreSubmissions.delete(scopeKey);
  onAccepted?.(receipt);
  paint(receipt);
  const deadline = Date.now() + 310000;
  while (coreTurnWaitStates.has(receipt.state) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 240));
    const next = await turnCall('status', {turnId: receipt.turnId}).catch(() => null);
    if (!next) break;
    receipt = next;
    paint(receipt);
  }
  return receipt;
}

async function checkDailySubmission(state, attempt) {
  if (attempt.submissionId) {
    const receipt = await attempt.turnCall('status', {submissionId: attempt.submissionId});
    if (receipt?.turnId) return 'accepted';
    return attempt.hostRejected ? 'unaccepted' : 'uncertain';
  }
  const [draft, page] = await Promise.all([
    call('private.draft.get', state.scope),
    call('private.history.page', state.scope),
  ]);
  const rows = page.messages || [];
  const priorTail = attempt.priorTail;
  const boundary = priorTail ? rows.findIndex(item => item.id === priorTail) : -1;
  if (priorTail && boundary < 0) return 'uncertain';
  const hasInput = rows
    .slice(boundary + 1)
    .some(item => item.speaker === 'user' && item.source === 'desktop' && item.content === attempt.historyText);
  if (hasInput && (!attempt.revision || draft.revision !== attempt.revision)) return 'accepted';
  if (attempt.hostRejected && !hasInput && draft.revision === attempt.revision && draft.text === attempt.text)
    return 'unaccepted';
  return 'uncertain';
}
function settleDailySubmission(state, attempt, outcome) {
  if (state.attempt !== attempt) return;
  if (outcome === 'accepted') {
    attempt.accepted = true;
    dailyDrafts.accepted(state, attempt.revision);
    const sent = new Set(attempt.attachments);
    imageDrafts.set(
      attempt.draftKey,
      roleImages(attempt.draftKey).filter(item => !sent.has(item.id))
    );
    memoryChoices.delete(attempt.draftKey);
    chatDrafts.delete(attempt.draftKey);
  }
  if (outcome === 'uncertain') attempt.phase = 'uncertain';
  else {
    if (attempt.submissionId && uncertainCoreSubmissions.get(attempt.turnKey)?.submissionId === attempt.submissionId)
      uncertainCoreSubmissions.delete(attempt.turnKey);
    state.attempt = null;
  }
  state.paint?.();
}
function currentDailyComposer(state) {
  const page = $('#content .page-content');
  return view === 'chat' && page?.dailyDraft === state ? page : null;
}
async function refreshDailyChat(state) {
  const page = currentDailyComposer(state);
  if (!page) {
    await refresh(false);
    return;
  }
  if (dailyChatComposing(page) || dailyPortraits.dialogOpen()) {
    deferredDailyChat = true;
    await refresh(false);
    return;
  }
  if (!(await refresh()) && currentDailyComposer(state)) await draw();
}
async function recheckDailySubmission(state) {
  const attempt = state.attempt;
  if (attempt?.phase !== 'uncertain' || attempt.checking) return;
  attempt.checking = true;
  state.paint?.();
  try {
    const outcome = await checkDailySubmission(state, attempt).catch(() => 'uncertain');
    settleDailySubmission(state, attempt, outcome);
    if (currentDailyComposer(state))
      notify(
        outcome === 'accepted'
          ? '原话已经入库，草稿已由本轮受理。'
          : outcome === 'unaccepted'
            ? '本轮未受理，草稿已保留。'
            : '结果仍待核对，保留草稿且未重发。'
      );
    if (outcome !== 'uncertain') await refreshDailyChat(state);
  } finally {
    attempt.checking = false;
    state.paint?.();
  }
}
async function sendDailyPrivate({
  state,
  draftKey,
  input,
  content,
  context,
  images,
  memoryCandidate,
  coreTurn,
  turnCall,
}) {
  const navigation = navigationGeneration;
  const matchesScope = () => {
    const {roleId, room: scopeRoom, conversationId} = state.scope;
    const live = $('#content .page-content');
    return (
      isDailyConvergence() &&
      view === 'chat' &&
      selected === roleId &&
      room === scopeRoom &&
      context.selection === selectionGeneration &&
      navigation === navigationGeneration &&
      (!live?.dataset.dailyConversation || live.dataset.dailyConversation === conversationId)
    );
  };
  const writable = () =>
    state.loaded &&
    state.editable &&
    !snapshot.safe?.active &&
    !snapshot.recovery?.isolated &&
    !snapshot.withdrawals?.blocked &&
    !snapshot.integrity?.externalBlocked &&
    !snapshot.runtime?.paused &&
    !(snapshot.offline?.profile && !snapshot.offline.active) &&
    role()?.modelConfig?.status === 'configured';
  // A refresh can replace the DOM during a flush. Only real navigation or
  // a change of the authorized draft cancels the user's pending click.
  if (!writable() || state.attempt || input.dailyComposing || !input.isConnected || !matchesScope()) return;
  const text = input.value,
    attachments = images.map(item => item.id);
  if (!text.trim() && !attachments.length) return;
  dailyDrafts.queue(state, text);
  const attempt = {
    text,
    attachments,
    draftKey,
    phase: 'sending',
    revision: null,
    priorTail: null,
    historyText: (text.trim() + (attachments.length ? '\n[本轮附图 ' + attachments.length + ' 张]' : '')).trim(),
  };
  const numbered = !!coreTurn && !memoryCandidate && !attachments.length;
  state.attempt = attempt;
  sendingRoles.add(draftKey);
  state.paint?.();
  let dispatched = false;
  try {
    attempt.revision = await dailyDrafts.flush(state, text);
    if (text && !attempt.revision) throw Error('草稿未保存，请检查输入框。');
    if (!numbered) {
      const prior = await call('private.history.page', state.scope);
      attempt.priorTail = prior.messages.at(-1)?.id || null;
    }
    if (!matchesScope()) return;
    const activePage = currentDailyComposer(state) || content;
    const currentInput = activePage.querySelector('[data-daily-chat-input]');
    if (
      !writable() ||
      state.attempt !== attempt ||
      state.text !== text ||
      state.dirty ||
      state.revision !== attempt.revision ||
      (currentInput && currentInput.value !== text) ||
      (memoryChoices.get(draftKey) || false) !== memoryCandidate ||
      roleImages(draftKey)
        .slice(0, 3)
        .map(item => item.id)
        .join() !== attachments.join()
    ) {
      notify('输入或当前权限已变化，草稿仍在，请核对后发送。', true);
      return;
    }
    const saved = activePage.querySelector('.story-card[data-story-active="true"] .story-save-state');
    if (saved) saved.textContent = saved.textContent.split(' · ')[0] + ' · 正在处理本轮，尚未保存新稿';
    dispatched = true;
    if (numbered) {
      attempt.turnKey = JSON.stringify(['review', state.scope.roleId, state.scope.room, state.scope.conversationId]);
      attempt.turnCall = turnCall;
      await submitCoreTurn(attempt.turnKey, text, coreTurn.paint, turnCall, {
        draftRevision: attempt.revision || undefined,
        onDispatch: id => {
          attempt.submissionId = id;
        },
        onAccepted: () => settleDailySubmission(state, attempt, 'accepted'),
      });
    } else {
      const {roleId, room, conversationId} = state.scope;
      await call('chat.send', {
        roleId,
        room,
        content: text,
        attachments,
        memoryCandidate,
        ...(attempt.revision ? {draftRevision: attempt.revision, draftConversationId: conversationId} : {}),
      });
      settleDailySubmission(state, attempt, 'accepted');
      coreTurn?.external();
    }
  } catch (error) {
    if (dispatched && !attempt.accepted) {
      attempt.hostRejected = error?.hostRejected === true;
      const outcome = await checkDailySubmission(state, attempt).catch(() => 'uncertain');
      settleDailySubmission(state, attempt, outcome);
      if (currentDailyComposer(state))
        notify(
          outcome === 'accepted'
            ? '本轮原话已保存，回复未完成。'
            : outcome === 'unaccepted'
              ? error.message
              : '发送结果待核对，未重发。',
          true
        );
    } else if (currentDailyComposer(state) && !attempt.accepted) notify(error.message, true);
  } finally {
    if (state.attempt === attempt && attempt.phase !== 'uncertain') state.attempt = null;
    sendingRoles.delete(draftKey);
    state.paint?.();
    if (dispatched) await refreshDailyChat(state);
  }
}

let friendVoiceTask = null;
function sameVoiceChat(task) {
  return (
    view === 'chat' && room === 'desktop' && selected === task.scope.roleId && selectionGeneration === task.selection
  );
}
function stopVoiceOutsideChat() {
  if (!friendVoiceTask || sameVoiceChat(friendVoiceTask)) return;
  friendVoiceTask = null;
  void call('friend.voice.stop').catch(() => {});
}
async function friendVoiceAction(kind, scope, messageId) {
  if (friendVoiceTask) return;
  const task = {scope, selection: selectionGeneration};
  friendVoiceTask = task;
  try {
    const result = await call('friend.voice.' + kind, {...scope, ...(messageId ? {messageId} : {})});
    if (kind !== 'listen' || friendVoiceTask !== task || !sameVoiceChat(task)) return;
    const key = JSON.stringify([scope.roleId, 'desktop']),
      page = $('#content .page-content');
    const draft = isDailyConvergence() ? page?.dailyDraft : null;
    if (
      isDailyConvergence() &&
      (!draft?.loaded || !draft.editable || draft.attempt || draft.scope.conversationId !== scope.conversationId)
    ) {
      notify('当前输入框暂不可编辑，转写未放入草稿。', true);
      return;
    }
    const before = draft?.text ?? (chatDrafts.get(key) || '');
    const text = before ? before + '\n' + result.text : result.text;
    if (draft) {
      if (text.length > 10000) {
        notify('转写超过草稿剩余空间，原草稿已保留。', true);
        return;
      }
      dailyDrafts.queue(draft, text);
    } else chatDrafts.set(key, text);
    const entry = page?.querySelector('.composer textarea');
    if (entry && page.dataset.chatScope === key) {
      entry.value = text;
      entry.focus();
      entry.setSelectionRange(text.length, text.length);
    }
    notify('转写已放入输入框，检查后再发送。');
  } catch (error) {
    if (friendVoiceTask === task && sameVoiceChat(task)) notify(error.message, true);
  } finally {
    if (friendVoiceTask === task) friendVoiceTask = null;
  }
}
const friendChatPanels = new Set();
function friendDisclosure(title, key, cls) {
  const detail = el('details', 'friend-disclosure ' + cls);
  detail.open = !!key && friendChatPanels.has(key);
  const summary = el('summary', '', title);
  detail.append(summary);
  if (key) {
    summary.dataset.chatFocus = key;
    detail.ontoggle = () => {
      if (!detail.isConnected) return;
      if (detail.open) friendChatPanels.add(key);
      else friendChatPanels.delete(key);
    };
  }
  return detail;
}
async function drawChat(content, context) {
  const r = role(),
    activeRoom = context.room,
    draftKey = JSON.stringify([r.id, activeRoom]),
    bar = selectRole(content);
  const data = await call('history', {roleId: r.id, room: activeRoom, decisionSummaries: activeRoom === 'desktop'});
  if (!context.current()) return;
  const daily = isDailyConvergence(),
    privateScope = daily ? dailyPrivateScope(data.conversation, r.id, activeRoom) : null;
  let draftState = null,
    historyState = null;
  if (privateScope) {
    historyState = dailyHistory.select(privateScope, context);
    [draftState] = await Promise.all([
      dailyDrafts.load(privateScope, dailyDraftAccess(data)),
      dailyHistory.load(privateScope, historyState, context, data.messages),
    ]);
    if (!context.current()) return;
    content.dailyDraft = draftState;
    content.dailyHistoryState = historyState;
    content.dailyChatGuard = dailyChatGuard(r);
    content.dataset.dailyConversation = privateScope.conversationId;
  }
  const friend = isFriend();
  const voice = friend ? snapshot.integration?.extensions?.voice : null;
  const voiceScope =
    voice?.enabled &&
    activeRoom === 'desktop' &&
    data.conversation?.channel === 'desktop' &&
    data.conversation?.state === 'active' &&
    !snapshot.safe?.active &&
    !snapshot.runtime?.paused
      ? {roleId: r.id, conversationId: data.conversation.id}
      : null;
  if ((!friend && !isStandalone()) || activeRoom !== 'desktop' || data.rooms?.some(item => item.room !== 'desktop'))
    addConversationSelector(bar, data, activeRoom);
  let optionBody, turnHint;
  const compactChat = friend || isStandalone();
  if (compactChat) {
    const options = friendDisclosure('对话选项', draftKey + ':conversation', 'friend-chat-options');
    optionBody = el('div', 'friend-disclosure__body');
    const optionActions = el('div', 'actions');
    optionBody.append(optionActions);
    options.append(optionBody);
    content.append(options);
    turnHint = el('p', 'friend-turn-hint');
    turnHint.setAttribute('role', 'status');
    turnHint.hidden = true;
    content.append(turnHint);
    sceneControls(optionBody, optionActions, r, data, context);
  } else sceneControls(content, bar, r, data, context);
  if (originalTrial())
    content.append(
      el(
        'p',
        'wide-note',
        privateScope?.conversationId === originalTrial().conversationId
          ? '原档试接使用本机示例。新回复和稿件只存入这份副本。'
          : '试接续写使用原来的桌面私聊。这里可查看保存的历史。'
      )
    );
  if (
    isCoreEdition() &&
    activeRoom === 'desktop' &&
    data.conversation?.channel === 'desktop' &&
    data.conversation.audience_verified === 1 &&
    !data.conversation.worldId &&
    !snapshot.integration?.archive
  ) {
    content.coreEditionRefresh = coreEdition.mountMemory(content, {roleId: r.id, surface: 'chat', context});
  }
  const layout = el('div', 'chat-layout' + (privateScope ? ' daily-chat-layout' : '')),
    box = el('div', 'chat-box' + (privateScope ? ' daily-chat-box' : '')),
    messages = el('div', 'messages');
  if (privateScope) {
    messages.dataset.dailyChatHistory = '';
    messages.tabIndex = 0;
    messages.setAttribute('role', 'region');
    messages.setAttribute('aria-label', '聊天记录');
  }
  if (isStandalone()) {
    messages.tabIndex = 0;
    messages.setAttribute('role', 'region');
    messages.setAttribute('aria-label', '聊天记录');
    if (!data.messages.some(message => message.source !== 'memory-proposal'))
      messages.append(el('div', 'empty', '还没有聊天记录。'));
  } else if (!data.messages.length)
    messages.append(el('div', 'empty', '这里是你和' + r.name + '的聊天空间。\n发一句问候，也可以给它看看图片或动图。'));
  const recallEnabled = recallChatEnabled(context),
    recallIds = new Set(recallEnabled && Array.isArray(data.recallMessageIds) ? data.recallMessageIds : []);
  if (recallEnabled) (optionBody || box).append(recallModeControl(context));
  const bound = snapshot.integration?.coreTurn;
  const reviewTurnScope =
    reviewWritable() && data.conversation?.channel === 'desktop' && data.conversation.id && !data.conversation.worldId
      ? {roleId: r.id, room: activeRoom, conversationId: data.conversation.id}
      : null;
  const turnCall = reviewTurnScope
    ? (method, args) => call('review.turn.' + method, {...args, ...reviewTurnScope})
    : bound?.roleId === r.id && bound.conversationId === data.conversation?.id && activeRoom === 'desktop'
      ? (method, args) => call('core.turn.' + method, args)
      : null;
  const turnState = compactChat
    ? state => {
        turnHint.hidden = !['unknown', 'expired', 'failed'].includes(state);
        turnHint.textContent = turnHint.hidden
          ? ''
          : state === 'unknown'
            ? '这次回复的结果待核对。请展开「对话选项」查看回合，再决定是否重发。'
            : '这次回复未完成，可展开「对话选项」查看回合。';
      }
    : undefined;
  const coreTurn = turnCall ? coreTurnCard(context, turnCall, turnState) : null;
  if (coreTurn) {
    if (!isReview() && snapshot.integration?.coreShare) coreTurn.card.append(coreSharePanel(context));
    (optionBody || box).append(coreTurn.card);
  }
  await drawStoryCard(box, r, context, draftKey, {draftState});
  if (!context.current()) return;
  const proposals =
    activeRoom === 'desktop' && !snapshot.offline?.profile
      ? await call('memory.candidates', {roleId: r.id}).catch(() => null)
      : [];
  if (!context.current()) return;
  const proposalByAnswer = new Map((proposals || []).map(p => [p.answerMessageId, p]));
  const memories = new Map(data.memories.map(m => [m.id, m]));
  const summaries = new Map((data.decisionSummaries || []).map(item => [item.messageId, item]));
  const renderMessage = m => {
    const node = markReview(
      el('article', 'message ' + (m.speaker === 'assistant' ? 'assistant' : 'user')),
      'message',
      m.id
    );
    if (privateScope) node.dataset.continuityMessage = m.id;
    const author = el(
      'small',
      '',
      m.speaker === 'assistant'
        ? r.name + (m.source === 'story-draft' ? ' · 虚构作品' : m.source === 'story-reply' ? ' · 回复与共创记录' : '')
        : data.conversation?.channel === 'desktop' || activeRoom === 'desktop'
          ? '你'
          : 'QQ来信'
    );
    if (daily && m.speaker === 'assistant') {
      author.classList.add('daily-avatar-author');
      author.prepend(dailyPortraits.face(r.id, r.name));
    }
    node.append(author, el('p', '', m.content));
    if (m.recallState && m.recallState !== 'available')
      node.append(
        el(
          'small',
          '',
          m.recallReason === 'persona_changed'
            ? '旧设定下的回复，保留供查看，不会自动用于新回复'
            : m.recallState === 'needs_review'
              ? '旧资料待整理，尚未用于自动回忆'
              : '依据或范围已变化，当前不用于自动回忆'
        )
      );
    const basis = m.speaker === 'assistant' && recallIds.has(m.id);
    const canRemember = !snapshot.integration?.archive && m.recallState !== 'unavailable';
    const canSpeak =
      voiceScope &&
      voice.synthesis === 'available' &&
      m.speaker === 'assistant' &&
      m.recallState === 'available' &&
      m.source !== 'story-draft';
    const actions =
      compactChat && (canRemember || basis || canSpeak)
        ? friendDisclosure('消息选项', null, 'friend-message-actions')
        : node;
    if (canSpeak) {
      const speak = button('朗读此回信', () => void friendVoiceAction('speak', voiceScope, m.id), 'quiet');
      speak.dataset.friendVoiceSpeak = '';
      speak.disabled = voice.state !== 'idle';
      actions.append(speak);
    }
    if (actions !== node) node.append(actions);
    if (!snapshot.integration?.archive) {
      if (m.recallState === 'unavailable') {
        if (m.recallReason !== 'persona_changed') node.append(el('small', '', '这条原话当前不能作为新记忆的来源'));
      } else
        actions.append(
          markReview(
            button('记住这件事', () =>
              editMemory({
                roleId: r.id,
                room: activeRoom,
                sourceId: m.id,
                content: m.content,
                worldId: data.conversation?.worldId,
              })
            ),
            'message-remember',
            m.id
          )
        );
    }
    const p = proposalByAnswer.get(m.id),
      summary = summaries.get(m.id);
    if (p) node.append(memoryCandidateCard(p, r, context, memories));
    if (summary) node.append(decisionTurnCard(summary, r, context));
    if (basis) actions.append(recallBasisCard(r, context, m.id));
    return node;
  };
  if (privateScope) {
    content.dailyHistoryControls = dailyHistory.controls({
      scope: privateScope,
      state: historyState,
      context,
      content,
      box,
      messages,
      renderMessage,
      roleName: r.name,
    });
  } else for (const m of data.messages) if (m.source !== 'memory-proposal') messages.append(renderMessage(m));
  box.append(messages);
  if (
    (!daily || (privateScope && !snapshot.safe?.active)) &&
    (!originalTrial() || privateScope?.conversationId === originalTrial().conversationId) &&
    !reviewArchive() &&
    (data.conversation?.channel === 'desktop' || activeRoom === 'desktop') &&
    data.conversation?.state !== 'closed' &&
    !snapshot.integrity?.externalBlocked &&
    !snapshot.recovery?.isolated &&
    !snapshot.withdrawals?.blocked &&
    !(snapshot.offline?.profile && !snapshot.offline.active)
  ) {
    const composer = el('div', 'composer'),
      input = el('textarea');
    input.placeholder =
      box.querySelector('.story-card')?.dataset.storyActive === 'true' ? '说点什么，让故事继续……' : '说点什么……';
    input.setAttribute('aria-label', '聊天内容');
    input.value = draftState?.text ?? (chatDrafts.get(draftKey) || '');
    const imageLabel = el('div', 'attachments'),
      bottom = el('div', 'composer-footer'),
      left = el('div'),
      memoryOption = el('div', 'memory-choice'),
      memoryCheck = el('input'),
      roleChoiceCheck = el('input'),
      memoryHint = el('small', 'muted');
    memoryCheck.type = roleChoiceCheck.type = 'checkbox';
    const memoryLabel = el('label', 'check'),
      roleChoiceLabel = el('label', 'check');
    memoryLabel.append(memoryCheck, document.createTextNode('让她考虑记住这句话'));
    roleChoiceLabel.append(roleChoiceCheck, document.createTextNode('让她考虑记住自己这次公开说出的选择'));
    memoryOption.append(memoryLabel, roleChoiceLabel, memoryHint);
    const choiceBlock = () =>
      activeRoom !== 'desktop' || snapshot.offline?.profile
        ? '这一版只在个人桌面对话中使用。'
        : proposals === null
          ? '记忆提议暂不可用，请刷新后再试。'
          : box.querySelector('.story-card')?.dataset.storyActive === 'true'
            ? '请先暂停故事共创；也可以取消勾选，继续当前故事。'
            : roleImages(draftKey).length
              ? '这一版只支持纯文字，请先移除附图或取消勾选。'
              : null;
    const paintMemoryChoice = () => {
      const mode = memoryChoices.get(draftKey),
        blocked = choiceBlock();
      memoryCheck.checked = mode === true;
      roleChoiceCheck.checked = mode === 'role-choice';
      memoryCheck.disabled = !!draftState?.attempt || (!!blocked && !memoryCheck.checked);
      roleChoiceCheck.disabled = !!draftState?.attempt || (!!blocked && !roleChoiceCheck.checked);
      memoryHint.textContent =
        blocked ||
        (roleChoiceCheck.checked
          ? '只对本次发送生效。她可以提议保留不超过600字的完整公开回复，你采纳后才保存。'
          : [...input.value.trim()].length > 600
            ? '这句话超过600个字符：仍可正常聊天，本版不会截断后提议记忆。'
            : '只对本次发送生效。她可以不提议；你确认后才保存。完整原话最多600个字符。');
    };
    memoryCheck.onchange = () => {
      memoryChoices.set(draftKey, memoryCheck.checked);
      paintMemoryChoice();
    };
    roleChoiceCheck.onchange = () => {
      memoryChoices.set(draftKey, roleChoiceCheck.checked ? 'role-choice' : false);
      paintMemoryChoice();
    };
    input.oninput = () => {
      if (draftState) dailyDrafts.queue(draftState, input.value);
      else chatDrafts.set(draftKey, input.value);
      paintMemoryChoice();
    };
    content.refreshMemoryChoice = paintMemoryChoice;
    paintMemoryChoice();
    if (draftState) {
      input.dataset.dailyChatInput = '';
      input.maxLength = 10000;
      input.addEventListener('compositionstart', () => {
        input.dailyComposing = true;
      });
      input.addEventListener('compositionend', () => {
        input.dailyComposing = false;
        dailyDrafts.queue(draftState, input.value);
      });
    }
    const paintImages = () => {
      imageLabel.replaceChildren();
      const list = roleImages(draftKey);
      for (const item of list) {
        const chip = el('span'),
          remove = button(
            '移除',
            () => {
              if (draftState?.attempt) return;
              imageDrafts.set(
                draftKey,
                roleImages(draftKey).filter(x => x.id !== item.id)
              );
              paintImages();
            },
            'quiet'
          );
        remove.setAttribute('aria-label', '移除 ' + item.name);
        chip.append(el('span', '', item.name), remove);
        imageLabel.append(chip);
      }
      if (list.length > 3) imageLabel.append(el('span', '', '本条发送前3张，其余保留到下一条。'));
      paintMemoryChoice();
    };
    activeImagePainter = {
      scopeKey: draftKey,
      paint: () => {
        if (context.current()) paintImages();
      },
    };
    paintImages();
    if (!originalTrial() && (!snapshot.integration || reviewWritable()))
      left.append(
        markReview(
          button(
            '＋ 图片 / 动图',
            () =>
              safe(async () => {
                if (draftState?.attempt || (draftState && !draftState.editable)) return;
                if (roleImages(draftKey).length >= 3) {
                  notify('待发送附图已有3张，请先发送或移除。');
                  return;
                }
                const list = await call('image.choose', {roleId: r.id, room: activeRoom});
                if (!context.current() || draftState?.attempt) return;
                const available = 3 - roleImages(draftKey).length;
                imageDrafts.set(draftKey, [...roleImages(draftKey), ...list.slice(0, available)]);
                paintImages();
                if (list.length > available) notify('本次保留前' + available + '张，其余图片请下一条再选择。');
              }, context.current),
            'quiet'
          ),
          'chat-attachment'
        )
      );
    markReview(input, 'chat-input');
    markReview(memoryCheck, 'chat-memory-candidate');
    markReview(roleChoiceCheck, 'chat-role-candidate');
    const modelNotReady = () =>
      reviewWritable() && snapshot.roles.find(item => item.id === r.id)?.modelConfig?.status !== 'configured';
    const sendBlocked = () =>
      modelNotReady() ||
      !!(
        draftState &&
        (!draftState.loaded ||
          !draftState.editable ||
          draftState.attempt ||
          snapshot.safe?.active ||
          snapshot.runtime?.paused ||
          snapshot.withdrawals?.blocked ||
          snapshot.integrity?.externalBlocked)
      );
    const send = markReview(
      button(
        '发送',
        () =>
          safe(async () => {
            if (sendingRoles.has(draftKey) || sendBlocked()) return;
            const value = input.value,
              images = roleImages(draftKey).slice(0, 3);
            if (reviewWritable() && !value.trim() && !images.length) return;
            const memoryCandidate = memoryChoices.get(draftKey) || false;
            if (memoryCandidate && choiceBlock()) throw Error(choiceBlock());
            if (draftState) {
              await sendDailyPrivate({
                state: draftState,
                draftKey,
                input,
                content,
                context,
                images,
                memoryCandidate,
                coreTurn,
                turnCall,
              });
              return;
            }
            memoryChoices.delete(draftKey);
            paintMemoryChoice();
            sendingRoles.add(draftKey);
            send.disabled = true;
            if (friend) stop.hidden = false;
            const savedState = box.querySelector('.story-save-state');
            if (savedState && box.querySelector('.story-card')?.dataset.storyActive === 'true')
              savedState.textContent = savedState.textContent.split(' · ')[0] + ' · 正在处理本轮，尚未保存新稿';
            const submitted = new Set(images.map(x => x.id));
            imageDrafts.set(
              draftKey,
              roleImages(draftKey).filter(x => !submitted.has(x.id))
            );
            paintImages();
            chatDrafts.delete(draftKey);
            input.value = '';
            const stillInChat = () => selected === r.id && view === 'chat' && room === activeRoom;
            try {
              if (coreTurn && !memoryCandidate && !images.length) {
                const key = reviewTurnScope
                  ? JSON.stringify(['review', r.id, activeRoom, reviewTurnScope.conversationId])
                  : draftKey;
                await submitCoreTurn(key, value, coreTurn.paint, turnCall);
              } else {
                await call('chat.send', {
                  roleId: r.id,
                  room: activeRoom,
                  content: value,
                  attachments: images.map(x => x.id),
                  memoryCandidate,
                });
                coreTurn?.external();
              }
              imageDrafts.set(
                draftKey,
                roleImages(draftKey).filter(x => !submitted.has(x.id))
              );
              if (!(await refresh(stillInChat())) && stillInChat()) await draw();
            } catch (e) {
              const combined = new Map([...images, ...roleImages(draftKey)].map(x => [x.id, x]));
              imageDrafts.set(draftKey, [...combined.values()]);
              if (activeImagePainter?.scopeKey === draftKey) activeImagePainter.paint();
              if (!chatDrafts.has(draftKey)) {
                chatDrafts.set(draftKey, value);
                if (stillInChat()) {
                  const currentInput = $('#content .composer textarea');
                  if (currentInput) currentInput.value = value;
                }
              }
              if (stillInChat()) {
                notify(e.message, true);
                await refresh();
              }
              throw e;
            } finally {
              sendingRoles.delete(draftKey);
              send.disabled = sendBlocked();
              if (friend && !snapshot.busy?.includes(r.id + '|' + activeRoom)) {
                stop.hidden = true;
                const currentStop = stillInChat() ? $('#content [data-review-chat-stop]') : null;
                if (currentStop) currentStop.hidden = true;
              }
              if (stillInChat()) {
                const currentSend = $('#content .composer button.primary');
                if (currentSend) currentSend.disabled = sendBlocked();
              }
            }
          }, context.current),
        'primary'
      ),
      'chat-send'
    );
    send.disabled = sendingRoles.has(draftKey) || sendBlocked();
    if (reviewWritable() && modelNotReady()) {
      const setup = markReview(el('div', 'wide-note review-chat-setup'), 'chat-model-setup');
      setup.append(
        el('p', '', '为' + r.name + '保存自己的模型配置后，就能在这段私聊中发送。'),
        reviewModelButton(r.id, '模型设置', activeRoom, 'primary')
      );
      composer.append(setup);
    }
    if (reviewWritable() || isStandalone())
      input.onkeydown = e => {
        if (
          e.key === 'Enter' &&
          !e.shiftKey &&
          !e.isComposing &&
          (!draftState || (!e.repeat && e.keyCode !== 229 && !input.dailyComposing))
        ) {
          e.preventDefault();
          send.click();
        }
      };
    if (isFriend() && !modelNotReady()) {
      const local = isFriendDemo(r.modelConfig);
      composer.append(
        markReview(
          el('p', 'muted friend-chat-mode', local ? friendLocalNotice : friendExternalNotice),
          'chat-model-mode',
          local ? 'local-demo' : 'external'
        )
      );
    }
    const right = el('div', 'composer-right');
    const stop = markReview(
      button(
        '停止',
        () =>
          safe(async () => {
            await call('chat.stop', {roleId: r.id, room: activeRoom});
            await refresh(context.current());
          }, context.current),
        'quiet'
      ),
      'chat-stop'
    );
    if (friend) stop.hidden = !sendingRoles.has(draftKey) && !snapshot.busy?.includes(r.id + '|' + activeRoom);
    right.append(stop, send);
    bottom.append(left, right);
    if (compactChat) {
      const more = friendDisclosure('本条选项', draftKey + ':message', 'friend-composer-options');
      if (memoryChoices.get(draftKey)) more.open = true;
      more.append(...left.childNodes);
      if (!originalTrial()) more.append(memoryOption);
      if (voiceScope && voice.recognition === 'available') {
        const listen = button('语音转文字', () => void friendVoiceAction('listen', voiceScope), 'quiet');
        listen.dataset.friendVoiceListen = '';
        listen.disabled = voice.state !== 'idle';
        more.append(listen);
      }
      if (voiceScope && ['listening', 'speaking'].includes(voice.state)) {
        const halt = button(
          '停止语音',
          () =>
            safe(async () => {
              friendVoiceTask = null;
              await call('friend.voice.stop');
            }),
          'quiet'
        );
        halt.dataset.friendVoiceStop = '';
        right.prepend(halt);
      }
      left.append(more);
      composer.append(input, imageLabel, bottom);
    } else composer.append(input, imageLabel, memoryOption, bottom);
    if (draftState)
      content.dailyDraftMounted = dailyDrafts.installStatus(composer, draftState, {
        input,
        reread: () => safe(() => draw(), context.current),
        check: () =>
          safe(
            () => recheckDailySubmission(draftState),
            () => !!currentDailyComposer(draftState)
          ),
        update: () => {
          if (!input.dailyComposing && input.value !== draftState.text) input.value = draftState.text;
          send.disabled = sendingRoles.has(draftKey) || sendBlocked();
          if (friend) stop.hidden = !sendingRoles.has(draftKey) && !snapshot.busy?.includes(r.id + '|' + activeRoom);
          paintMemoryChoice();
        },
      });
    box.append(composer);
    box.querySelector('.story-card[data-has-saved-draft] .story-card-body')?.prepend(
      button(
        '去聊天输入框',
        () => {
          if (!context.current() || !input.isConnected || input.disabled || input.readOnly) return;
          composer.scrollIntoView({block: 'nearest'});
          input.focus({preventScroll: true});
        },
        'quiet story-input-jump'
      )
    );
  } else
    box.append(
      el(
        'p',
        'wide-note',
        data.conversation?.channel === 'desktop' || activeRoom === 'desktop'
          ? '当前会话不能生成回复，仍可查看已有聊天。'
          : isReview()
            ? '这里只显示保存的外部会话记录。'
            : '这里展示QQ会话记录。自动回复的开启与停止请到“Snow 接入”管理。'
      )
    );
  if (draftState && !box.querySelector('.composer') && draftState.text) {
    const preview = el('div', 'wide-note');
    const draft = el('p', '', draftState.text);
    draft.dataset.continuityDraftPreview = '';
    const status = el('small', 'muted', '本机草稿 · 只读');
    status.dataset.continuityDraftState = 'readonly';
    preview.append(status, draft);
    box.append(preview);
  }
  const recap =
    privateScope && !data.conversation?.worldId
      ? dailyHistory.recap({
          scope: privateScope,
          context,
          roleName: r.name,
          locate: content.dailyHistoryControls.locate,
        })
      : null;
  if (recap) content.dailyRecapRefresh = recap.refresh;
  if (isStandalone() && !friend) {
    const usage = r.usage;
    optionBody.append(
      el(
        'p',
        'muted',
        '今日用量 ' +
          usage.charged.toLocaleString() +
          ' / ' +
          r.daily_limit.toLocaleString() +
          ' token' +
          (usage.unknown ? '，含未确认用量的预留额度。' : '。') +
          ' 用量不是扣费金额。'
      )
    );
  }
  if (compactChat) {
    layout.classList.add('friend-chat-layout');
    layout.append(box);
    if (privateScope) {
      const side = el('aside', 'daily-chat-side'),
        shelf = el('article', 'card');
      shelf.append(
        el('h3', '', '记忆书架'),
        el('p', 'muted', '核对这段私聊里允许使用的记忆和出处。'),
        button(
          '查看这段对话的记忆',
          () => {
            view = 'memory';
            draw();
          },
          'quiet'
        )
      );
      side.append(shelf);
      layout.append(side);
    }
    content.append(layout);
    if (recap) {
      recap.panel.classList.add('daily-chat-recap');
      content.append(recap.panel);
    }
    messages.scrollTop = messages.scrollHeight;
    return;
  }
  const side = el('aside', 'notes-side'),
    usage = el('article', 'card');
  usage.append(
    el('h3', '', '今天的用量'),
    el('strong', '', r.usage.charged.toLocaleString()),
    el('p', '', `每日上限 ${r.daily_limit.toLocaleString()} token`),
    el('p', '', r.usage.unknown ? '含未确认用量的预留额度。' : '按模型返回的用量记录。'),
    el('p', '', '用量不是扣费金额，实际费用以模型服务商账单为准。')
  );
  const memory = el('article', 'card');
  memory.append(
    el('h3', '', '她的记忆'),
    el('p', 'muted', snapshot.integration?.archive ? '书架保留她原来的记忆与出处。' : '在书架核对记忆的原话和出处。'),
    button(
      '看她的记忆',
      () => {
        view = 'memory';
        draw();
      },
      'quiet'
    )
  );
  side.append(usage, memory);
  layout.append(box, side);
  content.append(layout);
  if (recap) {
    recap.panel.classList.add('daily-chat-recap');
    content.append(recap.panel);
  }
  messages.scrollTop = messages.scrollHeight;
}
async function drawContacts(content, context) {
  const r = role();
  selectRole(content);
  const data = await call('contact.status', {roleId: r.id});
  if (!context.current()) return;
  const p = data.policy,
    card = el('section', 'card');
  card.append(
    el('h2', '', r.name + '的主动联系'),
    el(
      'p',
      '',
      p.enabled
        ? (data.authorizationCurrent ? '已启用 · ' : '等待重新核对 · ') + (data.reason || '条件已就绪')
        : '已关闭'
    ),
    el('p', 'muted', '允许她在指定时段考虑是否联系你；她也可以选择本次不联系。你主动发来消息时，自动联系会让位。')
  );
  if (data.warning) card.append(el('p', 'wide-note', data.warning));
  card.append(
    el(
      'p',
      '',
      p.start +
        '—' +
        p.end +
        ' · ' +
        p.timeZone +
        ' · 至少间隔' +
        p.minIntervalMinutes +
        '分钟 · 每周期最多' +
        p.dailyLimit +
        '次'
    ),
    el(
      'p',
      'muted',
      '本周期已用' +
        data.used +
        '次联系机会。生成、跳过或未完成都保留本次机会；不因重启或改时区清零。模型用量另按“运行与预算”的北京时间计量。'
    )
  );
  if (p.enabled && data.clock.eligibleAfter > data.now)
    card.append(
      el(
        'p',
        'muted',
        '最早于 ' +
          new Date(data.clock.eligibleAfter).toLocaleString('zh-CN', {timeZone: p.timeZone}) +
          '（' +
          p.timeZone +
          '）重新考虑，届时仍须满足允许时段与额度。'
      )
    );
  if (p.dndUntil > data.now)
    card.append(
      el(
        'p',
        'wide-note',
        '勿扰至 ' + new Date(p.dndUntil).toLocaleString('zh-CN', {timeZone: p.timeZone}) + '（' + p.timeZone + '）'
      )
    );
  const actions = el('div', 'card-footer');
  actions.append(
    button('编辑联系设置', () => safe(() => editContact(r.id))),
    button(
      '模型设置',
      () => {
        choose(r.id);
        view = 'settings';
        draw();
      },
      'quiet'
    ),
    button(
      '运行限额',
      () => {
        view = 'runtime';
        draw();
      },
      'quiet'
    )
  );
  if (p.version) {
    if (p.enabled)
      actions.append(
        button('关闭主动联系', () =>
          safe(async () => {
            await call('contact.save', {
              roleId: r.id,
              expectedVersion: p.version,
              enabled: false,
              rules: contactRules(p),
            });
            await refresh();
          })
        )
      );
    actions.append(
      button('今天先不提醒', () =>
        safe(async () => {
          await call('contact.dnd', {roleId: r.id, expectedVersion: p.version, today: true});
          await refresh();
        })
      )
    );
    if (p.dndUntil > data.now)
      actions.append(
        button('结束勿扰', () =>
          safe(async () => {
            await call('contact.dnd', {roleId: r.id, expectedVersion: p.version, until: 0});
            await refresh();
          })
        )
      );
  }
  card.append(actions);
  content.append(card);
  const list = el('section', 'card');
  list.append(
    el('h2', '', '这位伙伴的联系记录'),
    el(
      'p',
      'muted',
      '来源是共栖联系规则，不是你的来信。提议保存在原个人对话，不会自动写入长期记忆或共同纪事。桌面提示只含名字和入口，系统可能不显示提示。'
    )
  );
  if (!data.events.length) list.append(el('p', 'empty', '还没有主动联系事件。'));
  const labels = {
    queued: '已排队',
    preparing: '正在准备本次联系',
    ready: '有一条联系提议',
    declined: '本次没有提出联系',
    cancelled: '本次联系已取消',
    failed: '本次联系未完成',
    expired: '本次机会已过期',
    unknown: '结果待核对，暂不重复请求',
  };
  const reasons = {
    BUDGET_EXCEEDED: '本次实际所需额度超出了运行限额。',
    ROLE_BUDGET_EXCEEDED: '这位伙伴今天的用量额度不足。',
    BUDGET_QUOTE: '当前模型的费用上界尚未核对。',
    CONTACT_CHANGED: '本次联系的授权或条件发生了变化。',
    CONTEXT_INVALIDATED: '本次依据或私人范围已变化，结果没有采用。',
    CONTACT_USER_ACTIVITY: '你的新来信优先，本次自动联系已让位。',
    CONTACT_DND: '你设置了勿扰，本次联系已停止。',
    CONTACT_STOPPED: '本机联系调度已停止。',
    CONTACT_RESTARTED: '上次未开始的联系已取消，不在重开后补发。',
    CONTACT_RECORD_MISMATCH: '联系与任务记录需要核对，暂不继续执行。',
    MODEL_RESULT_DISCARDED: '本次模型结果未能按联系规则采用。',
  };
  for (const event of data.events) {
    const row = el('article', 'wide-note');
    row.dataset.contactEventId = event.id;
    row.append(
      el('strong', '', labels[event.state] || '记录待核对'),
      el(
        'p',
        'muted',
        new Date(event.created).toLocaleString('zh-CN', {timeZone: p.timeZone}) +
          ' · 规则触发' +
          (event.decision === 'seen'
            ? ' · 已查看'
            : event.decision === 'ignored'
              ? ' · 已忽略'
              : event.decision === 'abandoned'
                ? ' · 已放弃本次'
                : '')
      )
    );
    if (reasons[event.reason]) row.append(el('p', 'muted', reasons[event.reason]));
    if (event.state === 'ready' && !event.usable)
      row.append(el('p', 'muted', '这条提议的依据或私人范围已变化，当前不显示正文；你仍可忽略这一次。'));
    if (event.usable) {
      const body = el('p', '', event.body);
      body.dataset.contactBody = 'true';
      row.append(body);
      row.append(
        button('到个人对话回应', () =>
          safe(async () => {
            await call('contact.review', {roleId: r.id, id: event.id, decision: 'seen'});
            choose(r.id);
            view = 'chat';
            await refresh();
          })
        )
      );
    }
    if (event.state === 'ready' && event.decision === 'pending')
      row.append(
        button(
          '忽略这一次',
          () =>
            safe(async () => {
              await call('contact.review', {roleId: r.id, id: event.id, decision: 'ignored'});
              await refresh();
            }),
          'quiet'
        )
      );
    if (event.state === 'unknown' && event.decision === 'pending')
      row.append(
        button('核对并放弃本次', () =>
          openEditor(
            '放弃本次未确认联系',
            box => {
              box.append(
                el('p', 'wide-note', '放弃不会重试，也不会撤销已经发生的模型请求或释放未知用量。请留下你核对到的情况。')
              );
              return {note: field(box, '核对说明', '', 'textarea')};
            },
            async f => {
              await call('contact.review', {roleId: r.id, id: event.id, decision: 'abandoned', note: f.note.value});
            }
          )
        )
      );
    list.append(row);
  }
  content.append(list);
}
function contactRules(p) {
  return Object.fromEntries(['timeZone', 'start', 'end', 'minIntervalMinutes', 'dailyLimit'].map(k => [k, p[k]]));
}
async function editContact(roleId) {
  const data = await call('contact.status', {roleId}),
    p = data.policy,
    r = snapshot.roles.find(r => r.id === roleId);
  if (!r) return;
  openEditor(
    r.name + '的联系设置',
    box => {
      box.append(
        el('p', 'muted', '保存偏好不等于授权。只有你明确勾选启用，且模型、限额与当前资料就绪，才安排下一次机会。')
      );
      const f = {
        timeZone: field(box, '时区', p.timeZone),
        start: field(box, '允许开始', p.start, 'time'),
        end: field(box, '允许结束', p.end, 'time'),
        minIntervalMinutes: field(box, '最短间隔（分钟）', p.minIntervalMinutes, 'number'),
        dailyLimit: field(box, '每周期最多机会数', p.dailyLimit, 'number'),
      };
      f.minIntervalMinutes.min = 30;
      f.minIntervalMinutes.max = 10080;
      f.dailyLimit.min = 1;
      f.dailyLimit.max = 6;
      const enable = el('input');
      enable.type = 'checkbox';
      enable.checked = !!data.authorizationCurrent && !data.enableReason;
      enable.disabled = !!data.enableReason;
      const label = el('label', 'check');
      label.append(enable, document.createTextNode('启用这位伙伴的主动联系'));
      box.append(label);
      f.enabled = enable;
      box.append(el('p', 'wide-note', data.enableReason || '模型与运行限额已配置，实际连接与生活体验仍需使用验证。'));
      if (data.model?.settings)
        box.append(
          el(
            'p',
            'muted',
            '本次核对模型：' +
              (data.model.settings.model || '未配置') +
              '；服务：' +
              (data.model.settings.baseUrl || '未配置')
          )
        );
      box.append(
        el(
          'p',
          'muted',
          '保存后至少等待一个所设间隔再考虑联系，不补发离线期间的提醒。更换时区保留当前次数周期。你随时可以关闭、勿扰或暂停全部。'
        )
      );
      return f;
    },
    async f => {
      await call('contact.save', {
        roleId,
        expectedVersion: p.version,
        expectedConfigId: data.modelId,
        expectedBudgetId: data.budgetId,
        enabled: f.enabled.checked,
        rules: {
          timeZone: f.timeZone.value,
          start: f.start.value,
          end: f.end.value,
          minIntervalMinutes: Number(f.minIntervalMinutes.value),
          dailyLimit: Number(f.dailyLimit.value),
        },
      });
      notify(f.enabled.checked ? '联系设置已启用；不会立即补发提醒。' : '联系偏好已保存，主动联系保持关闭。');
    }
  );
}
function editMemory(data) {
  openEditor(
    data.id ? '修正记忆' : '记下一件事',
    box => {
      const f = {
        kind: selector(
          box,
          '这条记录的性质',
          [
            {value: 'inference', label: '待确认判断 / 未核实说法'},
            {value: 'observation', label: '交流观察：只确认说过或记过'},
            {value: 'external', label: '外部资料 / 转述'},
            {value: 'fiction', label: '虚构剧情'},
          ],
          data.claim?.kind || 'inference'
        ),
        content: field(box, '记忆内容', data.content || '', 'textarea'),
        time: field(
          box,
          '事件时间（不确定可留空）',
          data.claim?.eventTimeText === '不详' ? '' : data.claim?.eventTimeText || ''
        ),
        origin: field(box, '外部出处（没有可留空）', data.claim?.origin || ''),
      };
      f.world = field(
        box,
        '所属剧情',
        data.worldId || data.claim?.worldId ? '当前或原记录的剧情实例' : '尚未选择剧情会话'
      );
      f.world.readOnly = true;
      f.content.maxLength = 1600;
      box.append(
        el(
          'p',
          'muted',
          '保存不等于证明事实。修正会保留版本和原来源关系；来源未核对的旧资料继续待整理。单条最多 1600 字。'
        )
      );
      return f;
    },
    async (f, session) => {
      if (f.kind.value === 'fiction' && !data.worldId && !data.claim?.worldId)
        throw new Error('请先创建或选择剧情会话，再记录虚构内容');
      await call(data.id ? 'memory.revise' : 'memory.save', {
        id: data.id,
        roleId: data.roleId,
        room: data.room,
        sourceId: data.sourceId,
        expectedVersionId: data.versionId,
        content: f.content.value,
        kind: f.kind.value,
        eventTimeText: f.time.value,
        origin: f.origin.value,
        worldId: f.kind.value === 'fiction' ? data.worldId || data.claim?.worldId : null,
      });
      if (session.current()) notify('记忆已保存');
    }
  );
}
async function showMemorySource(r, m, id, context, providedSource = null, {readOnly = false} = {}) {
  const source = providedSource || (await call('memory.source', {roleId: r.id, room: m.room, id}));
  if (!context.current()) return;
  const dialog = markReview(el('dialog'), 'memory-source-dialog'),
    body = markReview(el('pre', 'wide-note', source.body), 'memory-source-body');
  if (isReview()) dialog.setAttribute('aria-label', '来源原文');
  body.style.whiteSpace = 'pre-wrap';
  dialog.append(
    el('h2', '', '来源原文'),
    el(
      'p',
      'muted',
      (source.noteVersion ? '第' + source.noteVersion + '版记事的来源 · ' : '') +
        '版本 ' +
        source.version +
        ' · ' +
        ({active: '可核对', retracted: '已撤回', needs_review: '待整理'}[source.status] || '状态待核对')
    ),
    body,
    button('关闭', () => dialog.close())
  );
  if (!readOnly && !snapshot.integration?.archive && source.status !== 'retracted')
    dialog.append(
      markReview(
        button('停用这个来源', () =>
          safe(async () => {
            await call('memory.source.retract', {roleId: r.id, room: m.room, id});
            dialog.close();
            await refresh(context.current());
          }, context.current)
        ),
        'memory-source-retract'
      )
    );
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
async function drawMemory(content, context) {
  const r = role(),
    bar = selectRole(content),
    activeRoom = context.room,
    data = await call('history', {roleId: r.id, room: activeRoom});
  if (!context.current()) return;
  if (!isFriend() || activeRoom !== 'desktop' || data.rooms?.some(item => item.room !== 'desktop'))
    addConversationSelector(bar, data, activeRoom);
  if (!isFriend()) sceneControls(content, bar, r, data, context);
  const exportButton = button(
    '导出可用记忆',
    () =>
      safe(async () => {
        const result = await call('memory.export', {roleId: r.id, room: activeRoom});
        if (context.current() && !result.cancelled)
          notify('已导出' + result.count + '条；另有' + result.excluded + '条待整理、已撤回或当前不可用记录未导出。');
      }, context.current),
    'quiet'
  );
  exportButton.disabled = !!snapshot.withdrawals?.blocked;
  if (!snapshot.integration || reviewWritable()) bar.append(exportButton);
  const add = snapshot.integration?.archive
    ? null
    : markReview(
        button('＋ 记下一件事', () =>
          editMemory({roleId: r.id, room: activeRoom, worldId: data.conversation?.worldId})
        ),
        'memory-add'
      );
  sectionHead(content, snapshot.integration?.archive ? '原有记忆' : '可查看、可修正的记忆', add);
  content.append(
    el(
      'p',
      'muted',
      reviewArchive()
        ? '在这里查阅副本保留的记忆和来源。'
        : isReview()
          ? '性质、来源与可见范围分别记录。撤回会停止后续使用，并让依赖这条记忆的在途内容失效。'
          : '性质、来源与可见范围分别记录。撤回会停止后续使用并使相关在途内容失效；已发到QQ的内容不会因此自动收回。本轮不做物理删除或旧备份清理。'
    )
  );
  if (!snapshot.integration?.archive)
    content.append(
      el(
        'p',
        'muted',
        '撤回某条记忆不会连带停用同一条原聊天。若希望原话也不再带入新请求，请在「查看来源」里选择停用来源。'
      )
    );
  if (
    isCoreEdition() &&
    activeRoom === 'desktop' &&
    data.conversation?.channel === 'desktop' &&
    data.conversation.audience_verified === 1 &&
    !data.conversation.worldId &&
    !snapshot.integration?.archive
  ) {
    content.coreEditionRefresh = coreEdition.mountMemory(content, {roleId: r.id, surface: 'shelf', context});
  }
  const recapScope =
    isDailyConvergence() && !data.conversation?.worldId ? dailyPrivateScope(data.conversation, r.id, activeRoom) : null;
  if (recapScope) {
    const recap = dailyHistory.recap({
      scope: recapScope,
      context,
      roleName: r.name,
      locate: messageId => {
        if (!context.current()) return;
        navigationGeneration++;
        dailyHistoryJump = {...recapScope, messageId};
        view = 'chat';
        return draw();
      },
    });
    content.dailyRecapRefresh = recap.refresh;
    content.append(recap.panel);
  }
  const list = el('div', 'memory-list');
  if (!data.memories.length) list.append(el('div', 'empty', '记忆书架还是空的。可以从一件重要的小事开始。'));
  for (const m of data.memories) {
    const item = markReview(
        el('article', 'memory-item ' + (m.status === 'retracted' ? 'retracted' : '')),
        'memory',
        m.id
      ),
      label =
        m.claim?.kind === 'fiction'
          ? '虚构剧情 · ' + (data.conversation?.worldId === m.claim.worldId ? data.conversation.name : '其他剧情实例')
          : m.label || '性质待整理';
    item.append(
      el('small', '', label + ' · 版本 ' + (m.version || '—') + (m.status === 'retracted' ? ' · 已撤回' : '')),
      el('p', '', memoryDisplayContent(m))
    );
    const roleChoice = m.claim?.proposal?.format === 2;
    if (m.claim?.creationMethod === 'role_proposal_owner_accepted')
      item.append(
        el(
          'p',
          'muted',
          roleChoice
            ? '原话陈述者：' + r.name + ' · 由' + r.name + '提议 · 你已采纳并保存'
            : '由' + r.name + '提议 · 你已采纳并保存 · 原话陈述者：你；只确认说过，不证明内容属实'
        )
      );
    if (m.claim?.creationMethod === 'story_progress_choice')
      item.append(el('p', 'muted', '由' + r.name + '选择保留 · 真实共创进展，附对应交流与保存记录'));
    if (m.claim?.sourceKind === 'home_event') {
      const when =
        m.claim?.eventTimeText && m.claim.eventTimeText !== '不详'
          ? m.claim.eventTimeText
          : m.claim?.occurredAt
            ? new Date(m.claim.occurredAt).toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai'})
            : '';
      item.append(
        el(
          'p',
          'muted',
          '家里发生的事' +
            (when ? ' · ' + when : '') +
            ' · 世界端记录，可查看来源；撤回后停止用于回忆，原事件保留并标为已停用。'
        )
      );
    }
    if (m.withdrawalRecorded) item.append(el('p', 'muted', '这个旧版本已停止自动引用，原记录保留供核对。'));
    else if (m.usable === false && m.status !== 'retracted')
      item.append(el('p', 'muted', '来源或范围尚未满足，本条当前不用于自动回忆。'));
    if (m.claim?.reviewState === 'needs_review') item.append(el('p', 'muted', '旧资料尚未核对，不会自动带入模型。'));
    const actions = el('div', 'actions');
    if (m.claim?.proposal?.id && m.usable)
      actions.append(
        candidateOriginalButton(r, m.claim.proposal.id, context, roleChoice ? '查看她的完整回复' : '查看你的原话')
      );
    if (m.sourceIds?.length)
      actions.append(
        markReview(
          button('查看来源', () => safe(() => showMemorySource(r, m, m.sourceIds[0], context), context.current)),
          'memory-source',
          m.sourceIds[0]
        )
      );
    if (!isReview() && m.claim?.reading?.readId) {
      const reading = m.claim.reading;
      item.append(el('p', 'muted', '网页笔记 · ' + reading.paragraphIds.join('、') + ' · ' + (m.claim.origin || '')));
      actions.append(
        button(
          '查看阅读原文',
          () => {
            const key = JSON.stringify({roleId: r.id, room: m.room}),
              session = studySessions.get(key) || {url: '', busy: false, error: ''};
            session.id = reading.readId;
            studySessions.set(key, session);
            view = 'study';
            draw();
          },
          'quiet'
        )
      );
    }
    if (!snapshot.integration?.archive && m.status === 'active')
      actions.append(
        markReview(
          button('修正', () =>
            editMemory({
              id: m.id,
              roleId: r.id,
              room: m.room,
              content: m.content,
              claim: m.claim,
              versionId: m.version_id,
              worldId: data.conversation?.worldId,
            })
          ),
          'memory-edit',
          m.id
        ),
        markReview(
          button('撤回', () =>
            safe(async () => {
              await call('memory.revise', {
                id: m.id,
                roleId: r.id,
                expectedVersionId: m.version_id,
                status: 'retracted',
              });
              await refresh(context.current());
            }, context.current)
          ),
          'memory-retract',
          m.id
        )
      );
    if ((!snapshot.integration || reviewWritable()) && m.status === 'active' && m.usable !== false)
      actions.append(button('分享摘要', () => prepareShare(r, m)));
    item.append(actions);
    list.append(item);
  }
  content.append(list);
  if (activeRoom === 'desktop' && !snapshot.offline?.profile) {
    const memories = new Map(data.memories.map(m => [m.id, m]));
    const history = el('details', 'card memory-candidate-history'),
      rows = el('div'),
      summary = el('summary', '', '她提议过的记忆'),
      more = button('更早的提议', () => safe(() => loadMore(), context.current), 'quiet');
    let before;
    const loadMore = async () => {
      more.disabled = true;
      try {
        const page = await call('memory.candidates', {roleId: r.id, ...(before ? {before} : {})});
        if (!context.current()) return;
        for (const p of page) rows.append(memoryCandidateCard(p, r, context, memories));
        if (!before && !page.length) rows.append(el('p', 'muted', '还没有记忆提议。可在普通对话发送前让她考虑一次。'));
        before = page.at(-1)?.sequence;
        more.hidden = page.length < 60;
      } finally {
        more.disabled = false;
      }
    };
    history.append(summary, el('p', 'muted', '提议和采纳分别记录；只有采纳的有效记录才进入长期记忆。'), rows, more);
    content.append(history);
    await loadMore();
  }
}
function editGroup(existing) {
  if (!snapshot.roles.length) {
    notify('先创建一位伙伴，再邀请他们加入共同空间。');
    return;
  }
  openEditor(
    existing ? '管理共同空间成员' : '创建共同空间',
    box => {
      const name = existing ? null : field(box, '空间名称', '我们的客厅'),
        choices = [];
      box.append(
        el(
          'p',
          'wide-note',
          '只有你和选中的伙伴参与。新成员不会自动看到以前的受限资料；成员变化会停止旧任务，并让原有分享重新等待核对。'
        )
      );
      for (const r of snapshot.roles) {
        const label = el('label', 'check'),
          check = el('input');
        check.type = 'checkbox';
        check.checked = existing ? existing.participants.some(p => p.roleId === r.id) : false;
        label.append(check, document.createTextNode(r.name));
        box.append(label);
        choices.push({id: r.id, check});
      }
      return {name, choices};
    },
    async (f, session) => {
      const ids = f.choices.filter(x => x.check.checked).map(x => x.id);
      if (!ids.length) throw Error('至少选择一位伙伴');
      const result = await call(existing ? 'group.update' : 'group.create', {
        sceneId: existing?.scene_id,
        name: f.name?.value,
        roleIds: ids,
      });
      if (session.current()) {
        selectedGroup = result.scene_id;
        view = 'groups';
        notify(existing ? '成员范围已更新，旧分享需要重新核对。' : '共同空间已创建。每个伙伴仍使用自己的模型。');
      }
    }
  );
}
function approvalEditor(proposal) {
  const space = snapshot.groups?.find(g => g.scene_id === proposal.target.id),
    names = proposal.target.audience.map(p =>
      p === 'human:local-owner'
        ? '你'
        : p.startsWith('human:qq:')
          ? '模拟QQ ' + p.slice(9)
          : snapshot.roles.find(r => 'role:' + r.id === p)?.name || '未识别成员'
    );
  openEditor(
    '确认分享这份摘要',
    box => {
      box.append(
        el(
          'p',
          'wide-note',
          '分享给“' +
            (space?.name || '指定共同空间') +
            '”：' +
            names.join('、') +
            '。只批准下方这份文字；原私聊和附件保持原范围。'
        )
      );
      const summary = field(box, '本次批准的摘要', proposal.summary, 'textarea');
      summary.readOnly = true;
      box.append(el('p', 'muted', '允许分享不代表内容已被证实。内容、来源或成员变化后，旧批准会失效。'));
      return {};
    },
    async (_f, session) => {
      await call('group.share.approve', {
        id: proposal.id,
        revision: proposal.revision,
        reviewHash: proposal.reviewHash,
      });
      if (session.current()) notify('摘要已批准。接收角色只能使用这份摘要。');
    },
    '批准这份摘要'
  );
}
function prepareShare(r, m) {
  const groups = (snapshot.groups || []).filter(g => g.state === 'active');
  if (!groups.length) {
    notify('先在“共同空间”创建一个空间，再选择要分享的摘要。');
    return;
  }
  openEditor(
    '整理一份可以分享的摘要',
    box => {
      const source = field(box, '原记忆（仅供你核对）', m.content, 'textarea');
      source.readOnly = true;
      const scene = selector(
          box,
          '分享目标',
          groups.map(g => ({value: g.scene_id, label: g.name})),
          groups[0].scene_id
        ),
        summary = field(box, '愿意分享的摘要', '', 'textarea', '只写愿意让这些伙伴知道的部分。');
      summary.maxLength = 4000;
      box.append(el('p', 'muted', '下一步会显示确切接收人和摘要，确认后才生效。本步不会调用模型。'));
      return {scene, summary};
    },
    async (f, session) => {
      const p = await call('group.share.propose', {
        roleId: r.id,
        memoryId: m.id,
        memoryVersionId: m.version_id,
        sceneId: f.scene.value,
        summary: f.summary.value,
      });
      if (session.current()) approvalEditor(p);
    },
    '下一步：核对摘要'
  );
}
async function editGroupParticipant(sceneId, p, context) {
  const info = await call('group.participant.ownerInfo', {sceneId, roleId: p.roleId});
  if (!context.current()) return;
  openEditor(
    p.name + '在这里的参与方式',
    box => {
      const label = el('label', 'check'),
        active = el('input');
      active.type = 'checkbox';
      active.checked = info.participating;
      label.append(active, document.createTextNode('参与这个空间的对话'));
      box.append(label);
      const topics = field(box, '关注话题（逗号分隔）', info.topics.join('，')),
        intro = field(box, '现有介绍（仅供查看）', info.publicIntro, 'textarea');
      intro.readOnly = true;
      box.append(
        el(
          'p',
          'muted',
          '保存参与方式和话题不会修改介绍或扩大接收范围。需要修改或重新公开介绍，请使用伙伴旁的“公开介绍”。'
        )
      );
      if (info.needsIntroApproval || (info.publicIntro && !info.introAvailable))
        box.append(el('p', 'wide-note', '这份介绍尚未获准对当前全部成员使用，需要单独核对正文和成员。'));
      return {active, topics};
    },
    async (f, session) => {
      await call('group.participant', {
        sceneId,
        roleId: p.roleId,
        participating: f.active.checked,
        topics: f.topics.value
          .split(/[,，]/)
          .map(s => s.trim())
          .filter(Boolean),
      });
      if (session.current()) notify('参与方式已保存，介绍授权保持原状');
    }
  );
}
async function editGroupIntro(sceneId, p, context) {
  const info = await call('group.participant.ownerInfo', {sceneId, roleId: p.roleId});
  if (!context.current()) return;
  openEditor(
    p.name + '的公开介绍',
    box => {
      const intro = field(box, '介绍正文', info.publicIntro, 'textarea');
      intro.maxLength = 3000;
      box.append(
        el(
          'p',
          'wide-note',
          info.introAvailable
            ? '修改或重新公开之前，下一步会展示确切正文和成员。'
            : '这份介绍当前没有对全部成员生效。只有单独核对并批准后，才能用于当前成员。'
        )
      );
      box.append(el('p', 'muted', '私人设定不会自动复制到这里。正文留空表示不再带入原介绍。'));
      return {intro};
    },
    async (f, session) => {
      const preview = await call('group.intro.preview', {
        sceneId,
        roleId: p.roleId,
        body: f.intro.value,
        expected: info.introBinding,
      });
      if (session.current()) approveIntroEditor(preview);
    },
    '下一步：核对成员与正文'
  );
}
function approveIntroEditor(preview) {
  openEditor(
    '核对这份公开介绍',
    box => {
      box.append(
        el(
          'p',
          'wide-note',
          '把' +
            preview.roleName +
            '的这份介绍用于“' +
            preview.sceneName +
            '”。确切接收人：' +
            preview.binding.members.map(m => m.label).join('、') +
            '。'
        )
      );
      const body = field(box, '这次公开的介绍', preview.body, 'textarea');
      body.readOnly = true;
      box.append(
        el(
          'p',
          'muted',
          '介绍、来源或成员变化后，旧确认不能继续使用。' + (!preview.body ? '本次确认将停止带入原介绍。' : '')
        )
      );
      return {};
    },
    async (_f, session) => {
      const result = await call('group.intro.publish', {id: preview.id, reviewHash: preview.reviewHash});
      if (session.current()) notify(result.changed ? '介绍已按本次核对的成员公开' : '当前介绍和范围未变，保留原授权');
    },
    '批准这份公开介绍'
  );
}

const groupDecisionLabels = {
  DIRECTED: '已交给指定伙伴',
  ORDINARY: '已选择一位伙伴',
  TARGET_UNAVAILABLE: '指定伙伴本轮未参与，请检查暂停、冷却或模型设置',
  NO_ELIGIBLE_ROLE: '目前没有可以回应的伙伴',
  ADDRESSEE_AMBIGUOUS: '点名有歧义，本轮没有代答',
  OTHER_ADDRESSEE: '本轮没有点名空间里的伙伴',
  ADDRESSEE_UNRESOLVED: '未识别到明确的点名对象',
  MULTI_NOT_ENABLED: '多人依次讨论尚未开放',
  UNADDRESSED_DISABLED: '普通消息暂不自动选择回应者',
};
async function drawGroups(content, context) {
  const groups = snapshot.groups || [],
    bar = el('div', 'toolbar'),
    readOnly = reviewArchive();
  content.append(
    el(
      'p',
      'muted',
      readOnly
        ? '查阅副本中保存的共同空间记录。'
        : isReview()
          ? '共同空间供你与选中的伙伴交流。私人记忆需先批准具体摘要。'
          : snapshot.offline?.profile
            ? '离线群演练：消息、账号和回执均为模拟，不连接真实QQ或模型服务。'
            : '本机共同空间：你与选中的伙伴在这里交流。QQ家庭群尚未接入；私人记忆需要先批准具体摘要。'
    )
  );
  if (!readOnly)
    bar.append(
      markReview(
        button('＋ 创建共同空间', () => editGroup(null), 'primary'),
        'group-create'
      )
    );
  content.append(bar);
  if (!groups.length) {
    content.append(
      el('div', 'empty', readOnly ? '副本中没有共同空间记录。' : '邀请几位伙伴，给他们一个一起说话的地方。')
    );
    return;
  }
  const spaceSelect = el('select');
  spaceSelect.setAttribute('aria-label', '共同空间');
  markReview(spaceSelect, 'group-select');
  for (const g of groups) {
    const option = el('option', '', g.name + (g.state === 'closed' ? ' · 已关闭' : ''));
    option.value = g.scene_id;
    spaceSelect.append(option);
  }
  spaceSelect.value = context.groupId;
  spaceSelect.onchange = () => {
    selectedGroup = spaceSelect.value;
    selectionGeneration++;
    draw();
  };
  bar.prepend(spaceSelect);
  const data = await call('group.view', {sceneId: context.groupId});
  if (!context.current()) return;
  const g = groups.find(g => g.scene_id === context.groupId);
  if (!readOnly && data.space.channel === 'desktop-group')
    bar.append(
      button('管理成员', () => editGroup(g), 'quiet'),
      button(
        data.space.state === 'closed' ? '重新打开空间' : '关闭空间',
        () =>
          safe(async () => {
            await call('group.update', {
              sceneId: context.groupId,
              state: data.space.state === 'closed' ? 'active' : 'closed',
            });
            await refresh(context.current());
          }, context.current),
        'quiet'
      )
    );
  if (data.space.channel === 'onebot-simulation') await drawSimulation(content, context);
  if (!context.current()) return;
  const layout = el('div', 'group-layout'),
    main = el('section', 'card group-conversation'),
    side = el('aside', 'group-side'),
    members = el('article', 'card');
  members.append(el('h3', '', '在这里的伙伴'));
  for (const p of data.participants) {
    const row = el('div', 'group-member');
    if (isDailyConvergence()) row.append(dailyPortraits.face(p.roleId, p.name));
    row.append(
      el('strong', '', p.name),
      el(
        'small',
        'muted',
        p.participating
          ? snapshot.roles.find(r => r.id === p.roleId)?.modelConfig?.status === 'configured'
            ? '参与中'
            : '待设置模型'
          : '暂不参与'
      )
    );
    if (!readOnly)
      row.append(
        isReview()
          ? reviewModelButton(p.roleId, '模型')
          : button(
              '模型',
              () => {
                choose(p.roleId);
                view = 'settings';
                draw();
              },
              'quiet'
            ),
        button('设置', () => safe(() => editGroupParticipant(context.groupId, p, context), context.current), 'quiet'),
        button('公开介绍', () => safe(() => editGroupIntro(context.groupId, p, context), context.current), 'quiet')
      );
    if (isDailyConvergence() && !readOnly) row.append(dailyPortraits.trigger(p.roleId, p.name));
    members.append(row);
  }
  side.append(members);
  const history = el('div', 'group-history');
  if (!data.posts.length) history.append(el('p', 'empty', '还没有共同的对话，从一句问候开始。'));
  for (const post of data.posts) {
    const item = el('article', 'group-post ' + post.kind);
    const actor = el('strong', '', post.actorLabel);
    if (isDailyConvergence() && post.kind === 'role' && post.actor?.startsWith('role:')) {
      actor.classList.add('daily-avatar-author');
      actor.prepend(dailyPortraits.face(post.actor.slice(5), post.actorLabel));
    }
    item.append(actor, el('small', 'muted', new Date(post.created).toLocaleString('zh-CN')), el('p', '', post.body));
    if (post.status === 'retracted' || post.withdrawalRecorded)
      item.append(el('small', 'muted', '已停止后续使用 · 保留发生过的记录'));
    else if (!readOnly)
      item.append(
        button(
          '停止后续引用',
          () =>
            safe(async () => {
              await call('group.post.withdraw', {sceneId: context.groupId, id: post.id});
              await refresh(context.current());
            }, context.current),
          'quiet'
        )
      );
    if (post.kind === 'human') {
      const state = {
        queued: '等待前面的对话',
        running: '正在思考',
        completed: '本轮已结束',
        failed: '本轮未完成',
        cancelled: '本轮已停止',
        expired: '等待过久，本轮已结束',
        unknown: '生成结果未确认，未自动重试',
      }[post.taskState];
      item.append(el('small', 'group-turn-note', state || groupDecisionLabels[post.decision] || '仅记录'));
    }
    history.append(item);
  }
  main.append(history);
  if (
    !readOnly &&
    data.space.channel === 'desktop-group' &&
    data.space.state === 'active' &&
    !snapshot.integrity?.externalBlocked &&
    !snapshot.recovery?.isolated &&
    !snapshot.withdrawals?.blocked &&
    !(snapshot.offline?.profile && !snapshot.offline.active)
  ) {
    const composer = el('div', 'group-composer'),
      input = el('textarea'),
      target = selector(
        composer,
        '这次请谁回应',
        [
          {value: '', label: '由空间选择一位伙伴'},
          ...data.participants.map(p => ({value: p.roleId, label: p.name})),
          ...(groupTargets.get(context.groupId) &&
          !data.participants.some(p => p.roleId === groupTargets.get(context.groupId))
            ? [{value: groupTargets.get(context.groupId), label: '原点名对象已离开，请重新选择'}]
            : []),
        ],
        groupTargets.get(context.groupId) || ''
      );
    target.onchange = () => groupTargets.set(context.groupId, target.value);
    input.setAttribute('aria-label', '共同空间聊天内容');
    markReview(input, 'group-input');
    input.placeholder = '说点什么，也可以在上方明确点名。';
    input.value = groupDrafts.get(context.groupId) || '';
    input.oninput = () => groupDrafts.set(context.groupId, input.value);
    const send = button(
      '发送到共同空间',
      () =>
        safe(async () => {
          const value = input.value;
          if (!value.trim()) return;
          input.value = '';
          groupDrafts.delete(context.groupId);
          try {
            await call('group.send', {sceneId: context.groupId, content: value, targetRoleId: target.value || null});
            if (context.current()) await refresh();
          } catch (e) {
            if (!groupDrafts.has(context.groupId)) groupDrafts.set(context.groupId, value);
            throw e;
          }
        }, context.current),
      'primary'
    );
    composer.append(input, markReview(send, 'group-send'));
    main.append(composer);
  } else
    main.append(
      el(
        'p',
        'wide-note',
        data.space.channel === 'onebot-simulation'
          ? '模拟消息通过上方演练入口接收；得到回执后，回复会显示在这里。'
          : '当前空间或资料处于停止状态，仍可查看已有记录。'
      )
    );
  layout.append(main, side);
  content.append(layout);
  if (readOnly) return;
  const shares = await call('group.share.ownerList', {sceneId: context.groupId});
  if (!context.current()) return;
  const shelf = el('article', 'card group-shares');
  shelf.append(
    el('h3', '', '由你管理的分享'),
    el('p', 'muted', '去记忆书架选择一条记忆，再整理愿意分享的摘要。只有批准后的有效版本进入角色上下文。')
  );
  for (const sh of shares) {
    const row = el('div', 'group-share');
    row.append(
      el(
        'small',
        'muted',
        sh.withdrawalRecorded
          ? '已撤回'
          : {
              pending: '待你确认',
              approved: sh.currentUsable === true ? '已批准 · 当前可引用' : '已批准 · 当前不可引用',
              revoked: '已撤回',
              rejected: '未批准',
            }[sh.state]
      ),
      el('p', '', sh.proposal.summary)
    );
    if (sh.state === 'pending' && !sh.withdrawalRecorded)
      row.append(button('核对并批准', () => approvalEditor(sh.proposal)));
    if (['pending', 'approved'].includes(sh.state) && !sh.withdrawalRecorded)
      row.append(
        button(
          sh.state === 'pending' ? '不分享' : '撤回分享',
          () =>
            safe(async () => {
              await call('group.share.revoke', {id: sh.id});
              await refresh(context.current());
            }, context.current),
          'quiet'
        )
      );
    shelf.append(row);
  }
  side.append(shelf);
}
function editAccount(a) {
  if (!snapshot.roles.length) {
    notify('先创建一个角色，再为它接入QQ');
    return;
  }
  openEditor(
    a ? '编辑 Snow 接入' : '连接一个QQ账号',
    box => {
      const f = {
        name: field(box, '接入名称', a?.name || 'Snow 接入'),
        role: selector(
          box,
          '交给哪个角色',
          snapshot.roles.map(r => ({value: r.id, label: r.name})),
          a?.role_id || selected
        ),
        url: field(box, 'Snow 的 WebSocket 地址', a?.ws_url || 'ws://127.0.0.1:3001'),
        token: field(box, '连接令牌（留空保留原值）', '', 'password'),
        self: field(box, 'QQ账号（用于核对，建议填写）', a?.self_id || ''),
        owners: field(box, '允许自动回复的主人QQ号', a?.owners?.join(' ') || '', 'text', '多个号码用空格分开'),
      };
      const label = el('label', 'check'),
        check = el('input');
      check.type = 'checkbox';
      check.checked = a?.reply_enabled || false;
      label.append(check, document.createTextNode('启用主人私聊自动回复（初始关闭）'));
      box.append(label, el('p', 'muted', '先用仅接收模式核对消息。准备切换时，停用旧程序对同一账号的自动回复。'));
      f.reply = check;
      return f;
    },
    async (f, session) => {
      await call('account.save', {
        id: a?.id,
        name: f.name.value,
        roleId: f.role.value,
        wsUrl: f.url.value,
        token: f.token.value,
        selfId: f.self.value,
        owners: f.owners.value,
        replyEnabled: f.reply.checked,
      });
      if (session.current()) notify('接入配置已保存，点击连接即可开始');
    }
  );
}
function drawAccounts(content) {
  if (snapshot.offline?.profile) {
    sectionHead(content, '离线模拟账号');
    content.append(el('p', 'wide-note', '这些号码只用于本机群聊演练。真实 Snow 接入在这份演练资料中关闭。'));
    for (const a of snapshot.accounts) {
      const card = el('article', 'card');
      card.append(
        el('h3', '', a.self_id || a.name),
        el(
          'p',
          'muted',
          (snapshot.roles.find(r => r.id === a.role_id)?.name || '角色') +
            ' · ' +
            (snapshot.offline.active ? '模拟账号' : '演练记录')
        )
      );
      content.append(card);
    }
    return;
  }
  const intro = el('div', 'intro'),
    copy = el('div');
  copy.append(
    el('h2', '', 'QQ是入口，角色有自己的家。'),
    el(
      'p',
      '',
      '连接你已经登录的SnowLuma。每个账号绑定一个角色，消息和记忆分别保存。初始只接收，确认后再开启主人私聊回复。'
    )
  );
  intro.append(copy);
  content.append(intro);
  sectionHead(
    content,
    '账号与连接',
    button('＋ 添加 Snow 接入', () => editAccount(), 'primary')
  );
  for (const a of snapshot.accounts) {
    const card = el('article', 'card account-card'),
      desc = el('div', 'description'),
      title = el('h3', '', a.name),
      dot = el('span', 'status-dot ' + (a.status === 'connected' ? 'online' : ''));
    title.prepend(dot);
    desc.append(
      title,
      el(
        'p',
        '',
        (snapshot.roles.find(r => r.id === a.role_id)?.name || '角色') +
          ' · ' +
          (a.status === 'connected' ? 'Snow已连接' : a.status === 'connecting' ? '正在连接' : '尚未连接') +
          ' · ' +
          (a.login ? 'QQ登录已核对' : 'QQ登录未确认')
      ),
      el(
        'p',
        '',
        a.reply_enabled
          ? snapshot.runtime?.automatic
            ? '主人私聊自动回复已启用'
            : '已允许主人回复 · 尚需在运行与预算中开启自动模式'
          : '仅接收观察 · 不会自动发消息'
      )
    );
    const actions = el('div', 'account-actions');
    const toggle = button(!['connected', 'connecting'].includes(a.status) ? '连接' : '断开', () =>
      safe(async () => {
        await call(!['connected', 'connecting'].includes(a.status) ? 'account.connect' : 'account.disconnect', {
          id: a.id,
        });
        await refresh();
      })
    );
    toggle.disabled = !!snapshot.withdrawals?.blocked && !['connected', 'connecting'].includes(a.status);
    actions.append(
      button('编辑', () => editAccount(a)),
      toggle
    );
    card.append(desc, actions);
    content.append(card);
  }
  if (!snapshot.accounts.length) content.append(el('div', 'empty', '还没有接入账号。本地桌面对话可以独立使用。'));
}
const modelPresets = [
  {
    id: 'openai',
    label: 'OpenAI',
    base: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    base: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'qwen',
    label: '通义千问（DashScope）',
    base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    base: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-flash', 'glm-4-air', 'glm-4-plus'],
  },
  {
    id: 'moonshot',
    label: 'Moonshot（Kimi）',
    base: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    base: 'https://api.siliconflow.cn/v1',
    models: ['Qwen/Qwen2.5-7B-Instruct', 'deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    models: ['openai/gpt-4o-mini', 'google/gemini-2.0-flash-001', 'anthropic/claude-3.5-sonnet'],
  },
  {
    id: 'groq',
    label: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  {
    id: 'gemini',
    label: 'Google Gemini（OpenAI 兼容）',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    models: ['gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-flash'],
  },
  {
    id: 'ollama',
    label: '本机 Ollama',
    base: 'http://127.0.0.1:11434/v1',
    models: [],
    authMode: 'none',
    placeholder: '例如 qwen2.5:7b（先用 ollama list 查看已安装模型）',
  },
  {
    id: 'lmstudio',
    label: '本机 LM Studio',
    base: 'http://127.0.0.1:1234/v1',
    models: [],
    authMode: 'none',
    placeholder: '填写 LM Studio 已加载的模型名',
  },
  {id: 'custom', label: '自定义（OpenAI 兼容）', base: '', models: [], placeholder: '填写服务商提供的模型 ID'},
];
function modelPresetFor(base) {
  const clean = String(base || '')
    .replace(/\/+$/, '')
    .toLowerCase();
  return (
    modelPresets.find(item => item.base && item.base.replace(/\/+$/, '').toLowerCase() === clean) || modelPresets.at(-1)
  );
}
async function drawSettings(content, context) {
  if (originalTrial()) {
    content.append(el('article', 'card', '原档试接固定使用本机示例。可在原私聊核对回复和续稿。'));
    return;
  }
  if (!role()) {
    content.append(el('div', 'empty', '先创建一个角色，再为它连接模型。'));
    return;
  }
  selectRole(content);
  const r = role(),
    binding = r.modelConfig,
    c = binding?.settings || {},
    grid = el('div', 'settings-grid'),
    form = el('form', 'card'),
    guide = el('article', 'card');
  const friend = isFriend(),
    savedDemo = isFriendDemo(binding),
    presets = savedDemo ? [FRIEND_DEMO, ...modelPresets] : modelPresets;
  const initialPreset = savedDemo ? FRIEND_DEMO : modelPresetFor(c.baseUrl);
  form.append(
    el('h2', '', r.name + '的模型设置'),
    el(
      'p',
      'muted',
      reviewWritable()
        ? '只修改当前角色。请填写你自己的 OpenAI 兼容服务地址和模型名称。远程使用 HTTPS；本机回环可使用 HTTP。'
        : '只修改当前角色。使用OpenAI兼容接口；已保存配置版本 ' + (binding?.version || '—') + '。'
    )
  );
  if (reviewWritable())
    form.append(
      markReview(
        el(
          'p',
          'muted',
          savedDemo
            ? '本机示例 · 已保存'
            : binding?.status === 'configured'
              ? '已保存配置 v' + binding.version
              : binding?.status === 'needs_credentials'
                ? '已保存模型地址，等待补充密钥'
                : '尚未保存配置'
        ),
        'model-config-state'
      )
    );
  if (friend) {
    const mode = el('div', 'wide-note friend-model-mode');
    mode.append(
      el('strong', '', savedDemo ? '当前：本机示例' : '当前：自设模型'),
      el('p', 'muted', savedDemo ? friendLocalNotice : '你可以在原私聊中继续使用这份模型配置。')
    );
    form.classList.add('friend-settings-form');
    form.append(markReview(mode, 'model-mode', savedDemo ? 'local-demo' : 'external'));
    form.append(
      markReview(el('p', 'muted friend-model-privacy', '改用自设模型后，' + friendExternalNotice), 'model-privacy')
    );
  }
  const preset = selector(
      form,
      '常用服务商',
      presets.map(item => ({value: item.id, label: item.label})),
      initialPreset.id
    ),
    provider = field(form, '服务商备注', c.provider || 'custom'),
    base = field(
      form,
      '接口地址',
      c.baseUrl || '',
      'url',
      reviewWritable() ? '选择服务商后自动填写，也可手改' : 'https://你的服务商/v1'
    ),
    model = field(
      form,
      '文字模型',
      c.model || '',
      'text',
      reviewWritable() ? '选择服务商后自动填写，也可手动输入' : ''
    ),
    vision = field(form, '识图模型（留空使用同一模型）', c.visionModel || '');
  if (friend) markReview(preset, 'model-preset');
  const modelChoices = el('datalist');
  modelChoices.id = 'model-choices-' + r.id.replace(/[^a-zA-Z0-9_-]/g, '');
  model.setAttribute('list', modelChoices.id);
  form.append(modelChoices);
  const modelPick = markReview(el('select'), 'model-pick');
  modelPick.setAttribute('aria-label', '可用模型');
  const modelPickRow = el('div', 'form-row'),
    modelPickLabel = el('label', '', '可用模型');
  modelPickLabel.style.display = 'contents';
  modelPickLabel.append(modelPick);
  modelPickRow.append(modelPickLabel);
  modelPickRow.hidden = true;
  form.append(modelPickRow);
  const fillModelChoices = p => {
    modelChoices.replaceChildren();
    for (const id of p.models) {
      const option = el('option');
      option.value = id;
      modelChoices.append(option);
    }
    model.placeholder = p.placeholder || '填写服务商提供的模型 ID';
  };
  fillModelChoices(initialPreset);
  const auth = selector(
      form,
      '认证方式',
      [
        {value: 'bearer', label: '使用API密钥'},
        {value: 'none', label: '无需密钥的本地或匿名服务'},
      ],
      binding?.status === 'unconfigured' ? 'bearer' : c.authMode || 'bearer'
    ),
    key = field(
      form,
      binding?.hasCredential ? (friend ? 'API密钥（原地址留空时保留）' : 'API密钥（留空保留当前角色原值）') : 'API密钥',
      '',
      'password'
    );
  const output = field(form, '每次回复上限（token）', c.maxOutputTokens || 1200, 'number'),
    history = field(form, '历史对话文字上限', c.maxHistoryChars || 10000, 'number'),
    timeout = field(form, '等待上限（秒，5–180）', (c.timeoutMs || 45000) / 1000, 'number'),
    temperature = field(form, '生成温度（留空由服务商决定）', c.temperature ?? '', 'number');
  temperature.step = '0.1';
  const temperaturePreset = isDailyConvergence()
    ? selector(
        form,
        '发挥度',
        [
          {value: '', label: '跟随自定温度'},
          {value: 'steady', label: '稳'},
          {value: 'natural', label: '自然'},
          {value: 'lively', label: '活泼'},
        ],
        c.temperaturePreset || ''
      )
    : null;
  const presetHint = temperaturePreset ? el('p', 'muted') : null;
  if (temperaturePreset) {
    temperaturePreset.dataset.generationPreset = '';
    temperature.step = 'any';
    temperature.min = '0';
    temperature.max = '2';
    const paint = () => {
      presetHint.textContent = temperaturePreset.value
        ? '当前档位覆盖自定温度，原数值仍保留。'
        : '数值留空时沿用服务商默认值。';
    };
    temperaturePreset.onchange = paint;
    paint();
    form.append(presetHint);
  }
  const ffmpeg = field(
    form,
    '本角色的FFmpeg程序路径',
    reviewWritable() ? (c.ffmpeg === 'ffmpeg' ? '' : c.ffmpeg || '') : c.ffmpeg || 'ffmpeg',
    'text',
    reviewWritable() ? '选填，留空使用系统 PATH' : ''
  );
  if (reviewWritable()) {
    markReview(form, 'model-form');
    for (const [name, input] of Object.entries({
      provider,
      baseUrl: base,
      model,
      visionModel: vision,
      authMode: auth,
      key,
      ffmpeg,
      maxOutputTokens: output,
      maxHistoryChars: history,
      timeout,
      temperature,
    }))
      markReview(input, 'model-field', name);
    base.required = model.required = true;
    key.setAttribute('aria-label', 'API密钥');
    key.autocomplete = 'off';
    base.spellcheck = model.spellcheck = false;
  }
  if (friend) {
    const advanced = friendDisclosure('高级参数', 'model:' + r.id, 'friend-model-advanced');
    const fields = el('div', 'friend-disclosure__body');
    for (const input of [provider, vision, output, history, timeout, temperature, ffmpeg])
      fields.append(input.closest('.form-row'));
    if (temperaturePreset) fields.append(temperaturePreset.closest('.form-row'), presetHint);
    advanced.append(fields);
    form.append(advanced);
  }
  const updateAuth = () => {
    key.disabled = auth.value === 'none';
    if (key.disabled) key.value = '';
  };
  updateAuth();
  const listStatus = markReview(el('p', 'muted'), 'model-list-status');
  const showModels = models => {
    const makeOptions = () =>
      models.map(id => {
        const option = el('option');
        option.value = id;
        option.textContent = id;
        return option;
      });
    modelChoices.replaceChildren(...makeOptions());
    modelPick.replaceChildren(...makeOptions());
    modelPickRow.hidden = !models.length;
    if (models.length && !model.value.trim()) model.value = models[0];
  };
  let modelFetch = 0,
    autoTimer,
    draftEndpoint = base.value.trim(),
    listButton;
  const savedEndpoint = friend ? modelBaseForUi(c.baseUrl) : null;
  const friendListAllowed = () =>
    !savedDemo && !!savedEndpoint && !isDemoEndpoint(savedEndpoint) && modelBaseForUi(base.value) === savedEndpoint;
  const paintFriendList = () => {
    if (!friend || !listButton) return;
    listButton.disabled = !friendListAllowed();
    if (listButton.disabled)
      listStatus.textContent = isDemoEndpoint(base.value)
        ? '本机示例没有服务商模型列表。'
        : '请先手填模型名并保存新地址，再读取服务商模型列表。';
    else listStatus.textContent = '只从当前角色已保存的地址读取列表。';
  };
  const dropDemoFields = () => {
    if (!friend || isDemoEndpoint(base.value)) return;
    if (provider.value.trim() === FRIEND_DEMO.id) provider.value = 'custom';
    if (model.value.trim() === FRIEND_DEMO.model) model.value = '';
    if (vision.value.trim() === FRIEND_DEMO.model) vision.value = '';
    if (preset.value === FRIEND_DEMO.id) preset.value = 'custom';
  };
  const forgetKeyOnEndpointChange = () => {
    const next = base.value.trim();
    if (next === draftEndpoint) return;
    const leavingDemo = friend && isDemoEndpoint(draftEndpoint) && !isDemoEndpoint(next);
    draftEndpoint = next;
    key.value = '';
    modelFetch++;
    clearTimeout(autoTimer);
    modelPick.replaceChildren();
    modelPickRow.hidden = true;
    if (friend) {
      dropDemoFields();
      if (leavingDemo) {
        auth.value = 'bearer';
        updateAuth();
      }
      paintFriendList();
    } else listStatus.textContent = '地址已变更；如需密钥，请填写新地址对应的密钥。';
  };
  const fetchModels = async ({quiet = true} = {}) => {
    if (!context.current()) return;
    forgetKeyOnEndpointChange();
    // In the friend build the address and credential must already be saved.
    if (friend && !friendListAllowed()) {
      paintFriendList();
      return;
    }
    const token = ++modelFetch,
      url = friend ? c.baseUrl : base.value.trim(),
      authMode = friend ? c.authMode : auth.value,
      keyValue = friend ? '' : key.value.trim();
    if (!url) {
      if (!quiet) listStatus.textContent = '请先选择服务商或填写接口地址。';
      return;
    }
    if (authMode !== 'none' && !keyValue && !binding?.hasCredential) {
      if (!quiet) listStatus.textContent = friend ? '请为已保存的地址填写并保存 API 密钥。' : '请先填写 API 密钥。';
      return;
    }
    if (!quiet) listStatus.textContent = '正在读取模型列表…';
    try {
      const result = await call('model.list', {roleId: r.id, baseUrl: url, authMode, key: keyValue});
      if (token !== modelFetch || !context.current()) return;
      showModels(result.models);
      listStatus.textContent = '已读取 ' + result.models.length + ' 个模型，可在「可用模型」里选择。';
      if (!quiet) notify('已读取 ' + result.models.length + ' 个模型');
    } catch (error) {
      if (token !== modelFetch || !context.current()) return;
      listStatus.textContent = quiet ? '未能自动读取模型列表，可点下方按钮重试或手填模型名。' : error.message;
      if (!quiet) notify(error.message, true);
    }
  };
  const scheduleFetch = () => {
    clearTimeout(autoTimer);
    if (!friend)
      autoTimer = setTimeout(() => {
        void fetchModels({quiet: true});
      }, 650);
  };
  const applyPreset = () => {
    const p = presets.find(item => item.id === preset.value) || modelPresets.at(-1);
    if (!friend) {
      if (p.base) {
        base.value = p.base;
        provider.value = p.id;
      }
      if (p.authMode) {
        auth.value = p.authMode;
        updateAuth();
      }
      if (p.models.length) model.value = p.models[0];
      fillModelChoices(p);
      return;
    }
    const old = base.value.trim(),
      previousModel = model.value;
    base.value = p.base || (isDemoEndpoint(old) ? '' : old);
    forgetKeyOnEndpointChange();
    provider.value = p.id;
    auth.value = p.id === FRIEND_DEMO.id ? 'none' : p.authMode || 'bearer';
    updateAuth();
    if (p.id === FRIEND_DEMO.id) {
      model.value = FRIEND_DEMO.model;
      vision.value = '';
    } else if (p.models.length) model.value = p.models[0];
    else model.value = old === base.value && previousModel !== FRIEND_DEMO.model ? previousModel : '';
    if (old !== base.value) vision.value = '';
    fillModelChoices(p);
    paintFriendList();
  };
  preset.onchange = () => {
    applyPreset();
    forgetKeyOnEndpointChange();
    scheduleFetch();
  };
  auth.onchange = () => {
    updateAuth();
    scheduleFetch();
  };
  base.addEventListener('input', forgetKeyOnEndpointChange);
  base.addEventListener('change', () => {
    forgetKeyOnEndpointChange();
    scheduleFetch();
  });
  key.addEventListener('change', scheduleFetch);
  key.addEventListener('blur', scheduleFetch);
  modelPick.onchange = () => {
    if (modelPick.value) model.value = modelPick.value;
  };
  if (reviewWritable()) {
    listButton = markReview(
      button(
        friend ? '读取已保存服务的模型列表' : '重新读取服务商模型列表',
        () => safe(() => fetchModels({quiet: false}), context.current),
        'quiet'
      ),
      'model-list'
    );
    const row = el('div', 'card-footer');
    row.append(listButton);
    form.append(row, listStatus);
    if (friend) {
      listStatus.setAttribute('role', 'status');
      paintFriendList();
      form.append(el('p', 'muted', '填好模型名和所需密钥后再保存。'));
    } else
      form.append(
        el('p', 'muted', '选中服务商并填写密钥后会自动读取可用模型；也可以点按钮重试。模型名会随服务商更新。')
      );
  }
  const save = markReview(el('button', 'primary', '保存 ' + r.name + ' 的设置'), 'model-save');
  save.type = 'submit';
  if (reviewWritable()) {
    const back = reviewModelReturn?.roleId === r.id ? reviewModelReturn.room : 'desktop';
    const actions = el('div', 'card-footer');
    actions.append(
      save,
      markReview(
        button(
          '回到私聊',
          () => {
            choose(r.id);
            room = back;
            if (isStandalone() && back === 'desktop') homeInputIntent = {roleId: r.id, selection: selectionGeneration};
            void friendPage('chat', {focusHeading: !isStandalone() || back !== 'desktop'});
          },
          'quiet'
        ),
        'model-return'
      )
    );
    form.append(actions);
  } else form.append(save);
  form.onsubmit = e => {
    e.preventDefault();
    safe(async () => {
      forgetKeyOnEndpointChange();
      dropDemoFields();
      clearTimeout(autoTimer);
      modelFetch++;
      if (friend && isDemoEndpoint(base.value)) {
        if (
          savedDemo &&
          provider.value.trim() === FRIEND_DEMO.id &&
          model.value.trim() === FRIEND_DEMO.model &&
          auth.value === 'none' &&
          !key.value
        ) {
          notify('当前已在使用本机示例。选择服务商或填写新地址可切换模型。');
          return;
        }
        throw Error('本机示例用固定配置。要切回，请使用「切回本机示例」；要使用服务商，请填写它的地址。');
      }
      if (friend && (!base.value.trim() || !model.value.trim())) throw Error('请填写要使用的服务地址和模型名。');
      save.disabled = true;
      try {
        const result = await call('model.save', {
          roleId: r.id,
          expectedConfigId: binding?.id || null,
          provider: provider.value,
          baseUrl: base.value,
          model: model.value,
          visionModel: vision.value,
          authMode: auth.value,
          key: key.value,
          ffmpeg: ffmpeg.value,
          maxOutputTokens: Number(output.value),
          maxHistoryChars: Number(history.value),
          timeoutMs: Number(timeout.value) * 1000,
          temperature: temperature.value === '' ? null : Number(temperature.value),
          ...(temperaturePreset ? {temperaturePreset: temperaturePreset.value} : {}),
        });
        key.value = '';
        if (await refresh(context.current()))
          notify(
            r.name +
              '的模型配置已保存' +
              (reviewWritable() && result?.status === 'needs_credentials' ? '，还需要填写 API 密钥。' : '')
          );
      } finally {
        save.disabled = false;
      }
    }, context.current);
  };
  guide.append(
    el('h2', '', '各自独立，也能沿用模板'),
    el(
      'p',
      'muted',
      '修改这里不会改变其他角色。已排队或正在生成的任务继续使用当时的配置；新提问采用新版本。需要取消旧任务时，可在运行管理中暂停该角色。'
    ),
    el(
      'div',
      'wide-note',
      '密钥由Windows保护保存，界面只显示是否已设置。角色名称、别名和家庭身份不会替你决定模型，也不会授予管理权限。'
    ),
    el(
      'div',
      'wide-note',
      '你可以把当前角色已保存的配置设成创建模板。以后新角色会获得自己的配置与凭证引用，现有角色不会跟着模板改变。'
    ),
    button('把已保存配置设为新角色模板', () =>
      safe(async () => {
        await call('model.template', {roleId: r.id});
        if (await refresh(context.current())) notify('已设置创建模板，现有角色未改变');
      }, context.current)
    )
  );
  if (friend && reviewWritable() && !savedDemo)
    guide.append(
      markReview(
        button(
          '切回本机示例',
          () =>
            openEditor(
              '切回本机示例',
              box => {
                box.append(
                  el('p', '', '这会把' + r.name + '当前使用的模型切回本机示例。角色、私聊、记忆和稿件原样保留。'),
                  el('p', 'muted', '以后改用自设模型时，请重新核对地址、模型名及所需密钥。')
                );
                return {};
              },
              async (_fields, session) => {
                await call('friend.demo.enable', {roleId: r.id});
                if (session.current()) notify(r.name + '已切回本机示例');
              },
              '确认切回本机示例'
            ),
          'quiet'
        ),
        'demo-enable'
      )
    );
  guide.append(
    button('检查当前角色的本机凭证', () =>
      safe(async () => {
        const check = await call('model.checkCredential', {roleId: r.id});
        if (context.current())
          notify(
            check.readable
              ? '本机凭证可读取；尚未验证服务商认证。'
              : savedDemo
                ? '本机示例不使用服务商凭据。'
                : '当前角色使用无需密钥模式。'
          );
      }, context.current)
    ),
    button('重新载入已保存设置', () => safe(() => refresh(), context.current))
  );
  const requests = await call('model.requests', {roleId: r.id});
  if (!context.current()) return;
  const log = el('div', 'wide-note');
  log.append(el('h3', '', '当前角色最近的模型调用'));
  if (!requests.length) log.append(el('p', 'muted', '还没有调用记录。模型配置保存成功不代表服务商已经验证通过。'));
  for (const q of requests.slice(0, 8)) {
    log.append(
      el(
        'p',
        'muted',
        'v' +
          q.config_version +
          ' · ' +
          q.requested_model +
          ' · ' +
          (q.outcome?.externalOutcome === 'unknown'
            ? '外部结果未知'
            : q.outcome?.externalOutcome === 'not_submitted'
              ? '尚未提交外部请求'
              : q.outcome?.externalOutcome === 'rejected'
                ? '服务明确拒绝'
                : q.outcome?.externalOutcome === 'response_received' && q.status !== 'completed'
                  ? '已收到响应，但本地未采用'
                  : {
                      completed: '已完成',
                      failed: '失败',
                      cancelled: '已停止',
                      interrupted: '中断待核对',
                      preparing: '准备中',
                      submitted: '已提交',
                    }[q.status] || q.status)
      )
    );
    if (q.id && ['completed', 'failed', 'cancelled', 'interrupted'].includes(q.status))
      log.append(
        button(
          '记下这次请求状态',
          () =>
            safe(async () => {
              await call('memory.operation', {roleId: r.id, room: q.room, requestId: q.id});
              if (context.current()) notify('状态记录已保存到该请求所在会话');
            }, context.current),
          'quiet'
        )
      );
  }
  guide.append(
    log,
    el('div', 'wide-note', '每日额度按角色分别记录。token用量不等于服务商扣费金额；未知请求仍保留额度。')
  );
  if (friend) {
    grid.classList.add('friend-settings-grid');
    const tools = friendDisclosure('模板、凭据与调用记录', 'model-tools:' + r.id, 'friend-model-advanced');
    const demo = guide.querySelector('[data-review-demo-enable]');
    if (demo) form.append(demo);
    tools.append(guide);
    grid.append(form, tools);
  } else grid.append(form, guide);
  content.append(grid);
}
function editBudget(budget) {
  openEditor(
    '安排运行限额',
    box => {
      box.append(
        el(
          'p',
          'muted',
          isReview()
            ? '手动对话受限额约束，未知用量继续占用额度。'
            : '先选择限额，再决定是否自动回复。手动对话也受限额约束；未知用量继续占用额度。'
        )
      );
      const mode = selector(
          box,
          '计量方式',
          [
            {value: 'limited', label: '只限制用量与次数 · 不承诺金额封顶'},
            {value: 'amount', label: '金额预留 · 按已核对的单次费用上界'},
          ],
          budget.policy.mode
        ),
        automatic = el('input');
      automatic.type = 'checkbox';
      automatic.checked = !isReview() && budget.configured && budget.policy.automatic;
      const label = el('label', 'check');
      label.append(automatic, document.createTextNode('允许已启用的QQ主人私聊自动回复'));
      if (!isReview()) box.append(label);
      const currency = field(box, '币种（例如 CNY 或 USD）', budget.policy.currency || 'CNY'),
        details = el('details', 'budget-details');
      details.append(el('summary', '', '详细限额 · 五个范围共同生效'));
      const caps = {};
      for (const [level, title] of [
        ['request', '单次调用'],
        ['root', '同一轮触发（含后续尝试）'],
        ['role', '每个角色每天'],
        ['scene', '每个会话每天'],
        ['global', '全部角色每天'],
      ]) {
        const section = el('section', 'budget-section');
        section.append(el('h3', '', title));
        caps[level] = {};
        for (const [key, name] of [
          ['requests', '模型调用次数'],
          ['tokens', '模型用量 token'],
          ['images', '模型附图数量'],
          ['tools', '工具操作次数'],
          ['costMicros', '金额预留上限'],
        ]) {
          const value = budget.policy.limits[level][key];
          caps[level][key] = field(section, title + ' · ' + name, key === 'costMicros' ? value / 1e6 : value, 'number');
        }
        details.append(section);
      }
      box.append(details);
      const pricing = el('div', 'budget-pricing');
      pricing.append(
        el(
          'p',
          'muted',
          '填写当前配置（含图片模型）每次调用的保守最高费用。程序按此值占用额度，不把token回报当作真实账单；未核对计价时请使用用量模式。不同币种分别记录。'
        )
      );
      const quotes = {};
      for (const r of snapshot.roles.filter(r => r.modelConfig?.status === 'configured')) {
        const q = budget.policy.quotes?.[r.modelConfig.id];
        pricing.append(el('h3', '', r.name + ' · 配置 v' + r.modelConfig.version));
        quotes[r.modelConfig.id] = {
          upper: field(pricing, r.name + ' · 单次最高费用', q ? q.maxCostMicros / 1e6 : '', 'number'),
          source: field(pricing, r.name + ' · 计价依据', q?.source || ''),
          date: field(pricing, r.name + ' · 核对日期', q?.checkedAt || '', 'date'),
        };
      }
      box.append(pricing);
      const update = () => {
        pricing.hidden = mode.value !== 'amount';
        currency.closest('.form-row').style.display = mode.value === 'amount' ? 'flex' : 'none';
        for (const fields of Object.values(caps))
          fields.costMicros.closest('.form-row').style.display = mode.value === 'amount' ? 'flex' : 'none';
      };
      mode.onchange = update;
      update();
      return {mode, automatic, currency, caps, quotes};
    },
    async (f, session) => {
      const limits = {};
      for (const [level, fields] of Object.entries(f.caps)) {
        limits[level] = {};
        for (const [key, input] of Object.entries(fields))
          limits[level][key] = key === 'costMicros' ? Math.floor(Number(input.value) * 1e6) : Number(input.value);
      }
      const quotes = {};
      if (f.mode.value === 'amount')
        for (const [id, q] of Object.entries(f.quotes))
          if (q.upper.value)
            quotes[id] = {
              maxCostMicros: Math.ceil(Number(q.upper.value) * 1e6),
              source: q.source.value,
              checkedAt: q.date.value,
            };
      await call('runtime.budget', {
        policy: {
          mode: f.mode.value,
          automatic: f.automatic.checked,
          currency: f.currency.value.toUpperCase(),
          limits,
          quotes,
          maxDurationMs: budget.policy.maxDurationMs,
        },
      });
      if (session.current()) notify('运行限额已保存；各角色原有的每日上限也继续生效。');
    }
  );
}
const taskLabels = {
  queued: '排队中',
  running: '处理中',
  ready: '等待发送',
  sending: '已提交，等待回执',
  completed: '已完成',
  failed: '未完成',
  unknown: '结果待核对',
  cancelled: '已停止',
  expired: '已过期',
};
function inspectTask(task) {
  openEditor(
    '核对这次操作',
    box => {
      box.append(
        el(
          'p',
          'wide-note',
          '目标：' +
            (task.route.userId ? 'QQ ' + task.route.selfId + ' → ' + task.route.userId : '当前本机对话') +
            '。这里只记录你的核对意见，不会自动发送。'
        )
      );
      for (const p of task.parts) {
        const label =
          taskLabels[p.state] || {confirmed: '收到平台回执', not_submitted: '明确未提交'}[p.state] || p.state;
        box.append(el('p', 'muted', '部分 ' + (p.ordinal + 1) + ' · ' + label));
        const preview = field(
          box,
          '冻结内容 ' + (p.ordinal + 1),
          p.kind === 'text'
            ? JSON.parse(p.payload_json).text
            : '[图片附件，内容指纹 ' + p.payload_hash.slice(0, 12) + ']',
          'textarea'
        );
        preview.readOnly = true;
      }
      const part = selector(
          box,
          '这次核对的范围',
          [{value: '', label: '整次操作'}, ...task.parts.map(p => ({value: p.id, label: '部分 ' + (p.ordinal + 1)}))],
          ''
        ),
        outcome = selector(
          box,
          '核对结果',
          [
            {value: 'still_unknown', label: '仍然未知'},
            {value: 'verified_sent', label: '我已核实发送'},
            {value: 'verified_not_sent', label: '我已核实未发送'},
            {value: 'abandoned', label: '放弃后续尝试'},
          ],
          'still_unknown'
        ),
        note = field(box, '核对依据与说明', '', 'textarea');
      box.append(el('p', 'muted', '人工核对会单独保留，不会改写原始平台回执或未知状态。'));
      return {part, outcome, note};
    },
    async (f, session) => {
      await call('runtime.review', {
        taskId: task.id,
        partId: f.part.value || null,
        outcome: f.outcome.value,
        note: f.note.value,
      });
      if (session.current()) notify('核对意见已保存，没有发出新消息。');
    }
  );
}
function retryTask(task) {
  openEditor(
    '建立新的发送尝试',
    box => {
      box.append(
        el(
          'p',
          'wide-note',
          '将向原QQ目标 ' +
            task.route.userId +
            ' 重新发送下面选中的原内容。已经确认的部分不会重复发送；未知部分再次发送可能重复。原触发的限额和有效期继续生效。'
        )
      );
      const selected = [];
      for (const part of task.parts.filter(p => p.state !== 'confirmed')) {
        const line = el('label', 'check'),
          check = el('input');
        check.type = 'checkbox';
        line.append(
          check,
          document.createTextNode(
            '部分 ' +
              (part.ordinal + 1) +
              ' · ' +
              (part.kind === 'text' ? JSON.parse(part.payload_json).text : '[图片]').slice(0, 180)
          )
        );
        box.append(line);
        selected.push({id: part.id, check});
      }
      return {selected};
    },
    async (f, session) => {
      await call('runtime.retry', {
        taskId: task.id,
        partIds: f.selected.filter(x => x.check.checked).map(x => x.id),
        acknowledgeUnknown: true,
      });
      if (session.current()) notify('已建立关联原操作的新尝试，可以在队列中跟踪。');
    },
    '确认建立新尝试'
  );
}
function reviewTaskKind(task) {
  const action = task.input.action;
  if (action === 'family_reply') return '家庭客厅';
  if (action === 'story_turn') return '故事共创';
  if (action === 'chat_memory_candidate') return '记忆提议';
  if (task.route.kind === 'desktop-group') return '共同空间';
  return task.route.kind === 'desktop' ? '本机私聊' : null;
}
async function drawRuntime(content, context) {
  const bar = el('div', 'toolbar');
  if (snapshot.roles.length) {
    const select = el('select');
    select.setAttribute('aria-label', '运行管理角色');
    markReview(select, 'role-select');
    for (const r of snapshot.roles) {
      const o = el('option', '', r.name);
      o.value = r.id;
      select.append(o);
    }
    select.value = selected || snapshot.roles[0].id;
    select.onchange = () => {
      choose(select.value);
      draw();
    };
    bar.append(select);
  }
  content.append(bar);
  const data = await call('runtime.status', {roleId: context.roleId || null});
  if (!context.current()) return;
  const budget = data.budget,
    hero = el('section', 'intro'),
    copy = el('div');
  copy.append(
    el('h2', '', snapshot.runtime?.paused ? '运行已暂停' : '让每一次行动都有着落。'),
    el(
      'p',
      '',
      isReview()
        ? '查看真实模型调用、用量和暂停状态，手动对话也受运行限额约束。'
        : budget.policy.automatic && budget.configured
          ? '已设置自动运行限额。消息依次处理，未知发送保留待核对。'
          : '自动回复尚未开启。手动对话可用，QQ先接收观察。'
    )
  );
  hero.append(
    copy,
    markReview(
      button('设置运行限额', () => editBudget(budget), 'primary'),
      'runtime-budget'
    )
  );
  content.append(hero);
  const summary = el('div', 'runtime-summary');
  for (const [label, value] of [
    ['今日模型请求（含预留）', budget.global.requests],
    ['今日用量（含预留）', budget.global.tokens],
    ['今日工具操作', budget.global.tools],
    ['待核对调用', budget.unknownReservations],
  ]) {
    const card = el('article', 'card');
    card.append(el('small', '', label), el('strong', '', Number(value).toLocaleString()));
    summary.append(card);
  }
  content.append(
    summary,
    el('p', 'muted', '日期按北京时间计算。用量模式不保证金额封顶；金额数据是按配置上界计算的预留，不是供应商账单。')
  );
  for (const money of budget.money || [])
    content.append(
      el(
        'p',
        'muted',
        money.currency + ' 已占用金额预留：' + (money.global / 1e6).toLocaleString('zh-CN', {maximumFractionDigits: 6})
      )
    );
  if (role()) {
    const paused = data.controls.some(c => c.scope_type === 'role' && c.scope_id === role().id && c.paused);
    bar.append(
      markReview(
        button(paused ? '恢复这个角色' : '暂停这个角色', () =>
          safe(async () => {
            await call(paused ? 'runtime.resume' : 'runtime.stop', {scope: {type: 'role', id: context.roleId}});
            await refresh(context.current());
          }, context.current)
        ),
        'runtime-role-stop'
      )
    );
  }
  for (const c of data.circuits.filter(c => c.paused)) {
    const card = el('div', 'wide-note');
    card.append(
      el('p', '', '有连续未完成的调用，相关模型或接入已暂停。解除后只允许新尝试，未知操作不会自动重发。'),
      button('已检查，解除这项暂停', () =>
        safe(async () => {
          await call('runtime.circuit.reset', {key: c.circuit_key});
          await refresh(context.current());
        }, context.current)
      )
    );
    content.append(card);
  }
  if (!isReview())
    for (const b of data.bindings.filter(
      b => !context.roleId || b.role_id === context.roleId || b.state === 'conflict'
    )) {
      const card = el('div', 'wide-note');
      card.append(
        el('strong', '', 'QQ ' + b.self_id + ' · ' + (b.state === 'conflict' ? '角色归属冲突' : '主接入已指定'))
      );
      for (const a of snapshot.accounts.filter(a => a.login?.id === b.self_id)) {
        const current = a.id === b.active_account_id && b.state === 'active';
        card.append(
          button(current ? a.name + '（当前主接入）' : '使用 ' + a.name + ' 作为主接入', () =>
            safe(async () => {
              await call('runtime.primary', {bindingId: b.id, accountId: a.id});
              await refresh(context.current());
            }, context.current)
          )
        );
      }
      content.append(card);
    }
  sectionHead(
    content,
    '最近的处理记录',
    markReview(
      button('刷新记录', () => safe(() => refresh(), context.current)),
      'runtime-refresh'
    )
  );
  const visibleActions = isReview()
    ? ['family_reply', 'story_turn', 'chat_memory_candidate']
    : ['web_read', 'web_summary', 'web_auto_draft', 'bili_feedback', 'bili_public_write'];
  const tasks = data.tasks.filter(
    t =>
      !t.input.maintenance ||
      (visibleActions.includes(t.input.action) && (!isReview() || t.input.family?.mode !== 'preview'))
  );
  if (!tasks.length)
    content.append(el('div', 'empty', '还没有处理记录。发起对话后，可以在这里查看排队、用量和发送结果。'));
  for (const task of tasks) {
    const card = markReview(el('article', 'card runtime-task'), 'runtime-task', task.id);
    const kind = isReview() ? reviewTaskKind(task) : null;
    card.append(
      el(
        'h3',
        '',
        (kind ||
          (task.input.action === 'web_read'
            ? '网页读取'
            : task.input.action === 'web_summary'
              ? '网页摘要'
              : task.input.action === 'web_auto_draft'
                ? '自动整理草稿'
                : task.input.action === 'bili_feedback'
                  ? '视频片段反馈'
                  : task.input.action === 'bili_public_write'
                    ? 'B 站公开互动'
                    : task.route.kind === 'onebot-simulation'
                      ? '离线群模拟'
                      : task.source === 'observe'
                        ? '仅观察'
                        : task.source === 'desktop'
                          ? '本机对话'
                          : task.source === 'retry_send'
                            ? '人工新尝试'
                            : 'QQ消息')) +
          ' · ' +
          (taskLabels[task.state] || task.state)
      ),
      el(
        'p',
        'muted',
        new Date(task.created).toLocaleString('zh-CN') +
          ' · ' +
          (task.route.kind === 'onebot-simulation'
            ? '模拟群 ' + task.route.groupId
            : task.route.userId
              ? '目标QQ ' + task.route.userId
              : task.route.kind === 'desktop-group' && isReview()
                ? '本机共同空间'
                : '本机私人会话')
      )
    );
    if (task.input.text) card.append(el('p', 'task-preview', task.input.text.slice(0, 240)));
    card.append(
      el(
        'p',
        'muted',
        '模型：' +
          ({
            pending: '尚未开始',
            preparing: '准备中',
            submitted: '已提交',
            completed: '得到可用回复',
            failed: '本地未完成',
            unknown: '结果未知',
            cancelled: '已停止',
            not_requested: '未调用',
          }[task.model_state] || task.model_state) +
          ' · 发送：' +
          ({
            not_requested: '未请求',
            pending: '未开始',
            ready: '待提交',
            submitted: '等待回执',
            confirmed: '已收到回执',
            unknown: '结果未知',
            cancelled: '已停止',
          }[task.send_state] || task.send_state)
      )
    );
    const actions = el('div', 'card-footer');
    if (['queued', 'running', 'ready', 'sending'].includes(task.state))
      actions.append(
        button('暂停这个会话', () =>
          safe(async () => {
            await call('runtime.stop', {scope: {type: 'scene', id: task.scene_id}});
            await refresh(context.current());
          }, context.current)
        )
      );
    const paused = data.controls.some(c => c.scope_type === 'scene' && c.scope_id === task.scene_id && c.paused);
    if (paused)
      actions.append(
        button('恢复这个会话', () =>
          safe(async () => {
            await call('runtime.resume', {scope: {type: 'scene', id: task.scene_id}});
            await refresh(context.current());
          }, context.current)
        )
      );
    if (task.parts.length && ['unknown', 'failed', 'cancelled', 'completed'].includes(task.state))
      actions.append(button('查看内容与核对', () => inspectTask(task, context)));
    if (
      !isReview() &&
      task.parts.length &&
      ['unknown', 'failed', 'cancelled'].includes(task.state) &&
      task.deadline > data.now
    )
      actions.append(button('建立新的发送尝试', () => retryTask(task)));
    if (task.deadline <= data.now && ['unknown', 'failed', 'cancelled', 'expired'].includes(task.state))
      card.append(el('p', 'muted', '原触发已结束，不再从这里重新发送；可以重新提问。'));
    if (task.reviews.length)
      card.append(el('p', 'muted', '已有 ' + task.reviews.length + ' 条人工核对记录（不替代平台回执）'));
    card.append(actions);
    const details = el('details', 'runtime-details');
    details.append(el('summary', '', '查看关联与依据'));
    details.append(
      el(
        'p',
        'muted',
        '触发 ' +
          task.root_id +
          ' · 模型配置 ' +
          task.config_id +
          (task.parent_id ? ' · 关联前次 ' + task.parent_id : '')
      )
    );
    for (const a of task.attempts)
      details.append(
        el(
          'p',
          'muted',
          (JSON.parse(a.transport_json || '{}').action === 'web_read'
            ? '网页读取'
            : {model: '模型', send: '发送', media: '图片读取', qq_read: 'QQ读取'}[a.kind] || a.kind) +
            ' · ' +
            ({
              prepared: '准备中',
              submitted: '已提交',
              succeeded: '已收到响应',
              rejected: '明确拒绝',
              unknown: '外部结果未知',
              not_submitted: '明确未提交',
              cancelled: '已取消',
            }[a.state] || a.state)
        )
      );
    if (task.reason) details.append(el('p', 'muted', '记录原因：' + task.reason));
    card.append(details);
    content.append(card);
  }
}
function paintWithdrawalWarning(content = $('#content .page-content')) {
  if (!content) return;
  content.querySelector('.withdrawal-warning')?.remove();
  const state = snapshot.withdrawals;
  if (!state?.blocked) return;
  if (snapshot.integration?.archive) {
    if (onHomeLanding()) return;
    const brief = el(
      'p',
      'wide-note withdrawal-warning integration-archive-note',
      reviewArchive()
        ? '这是独立的隔离恢复副本，可查阅对话、稿件及记忆来源。'
        : '这是原家庭资料的副本。可以查看原对话、稿件及出处。'
    );
    content.prepend(brief);
    return;
  }
  const note = el('section', 'wide-note withdrawal-warning');
  note.setAttribute('role', 'alert');
  note.append(
    el('h2', '', '更正与撤回记录待核对'),
    el(
      'p',
      '',
      snapshot.recovery?.isolated
        ? '这份恢复副本保留了历史记录，但没有当前原资料库的权威核对能力。'
        : '当前资料与独立记录的进度或位置尚未核对。'
    ),
    el('p', 'muted', '自动回忆、可用记忆导出与外部调用保持关闭；原始记录仍可查看和备份。'),
    button(
      '查看独立记录状态',
      () => {
        view = 'backup';
        draw();
      },
      'quiet'
    )
  );
  content.prepend(note);
  for (const composer of content.querySelectorAll('.composer,.group-composer,.simulation-composer')) composer.remove();
}
function drawWithdrawalPanel(content, data, context) {
  const panel = el('section', 'card withdrawal-panel');
  panel.append(el('h2', '', '独立保存更正与撤回记录'));
  if (data.state === 'active')
    panel.append(
      el(
        'p',
        '',
        '已启用 · 已核对至第 ' + data.verifiedSequence + ' 次记录，当前保留 ' + data.effectCount + ' 项停用标记。'
      ),
      el(
        'p',
        'muted',
        '更正记忆、撤回来源、群消息或分享后，程序会在资料库外保存停用对象的编号。恢复旧备份时可以从当前原资料库重新核对。'
      )
    );
  else if (data.blocked)
    panel.append(
      el('p', '', '当前无法核对权威记录。' + (data.reason || '')),
      el(
        'p',
        'muted',
        '资料内已有 ' +
          data.effectCount +
          ' 项停用标记' +
          (data.appliedSequence !== null ? '，保存到第 ' + data.appliedSequence + ' 次记录' : '') +
          '；这不是当前最新性的证明。'
      )
    );
  else
    panel.append(
      el('p', '', '这份资料尚未启用独立记录。启用时会同时登记目前可以识别的旧停用对象，以后的更正与撤回另外保存。')
    );
  panel.append(
    el(
      'p',
      'muted',
      '普通备份只包含快照当时的进度和停用标记。当前在原资料位置核对；跨目录迁移权威记录、完整权限核对、物理删除与恢复解锁尚未开放。'
    )
  );
  if (data.canEnroll && !isReview())
    panel.append(
      button(
        data.managed ? '继续完成原登记' : '为此资料启用独立记录',
        () =>
          safe(async () => {
            await call('maintenance.withdrawals.enable');
            if (context.current()) await refresh();
            notify('已完成独立记录登记。');
          }, context.current),
        'primary'
      )
    );
  if (data.state === 'active') {
    panel.append(
      button(
        '重新核对一个隔离副本',
        () =>
          safe(async () => {
            const r = await call('maintenance.withdrawals.recheck');
            if (!r.cancelled && context.current())
              notify('已核对至第 ' + r.withdrawals.sequence + ' 次记录，副本继续保持隔离。');
          }, context.current),
        'quiet'
      ),
      el('p', 'muted', '独立账本：' + data.recordDirectory),
      el('p', 'muted', '进度见证：' + data.witnessFile)
    );
  }
  for (const item of data.recent.slice(0, 3)) {
    const label =
        {
          memory_revision: '记忆版本停用',
          source_withdrawal: '来源撤回',
          group_post_withdrawal: '群消息撤回',
          share_withdrawal: '分享撤回',
        }[item.purpose] || '停用记录',
      outcome =
        {
          new_version_present: ' · 新版本已在本资料中找到',
          new_version_not_found: ' · 旧版本已停用，新版本尚未在本资料中找到',
          new_version_conflict: ' · 新版本内容需要核对',
        }[item.localOutcome] || '';
    panel.append(el('p', 'muted', '第 ' + item.sequence + ' 次 · ' + label + ' · ' + item.effects + ' 项' + outcome));
  }
  content.append(panel);
}
function drawTurnRepair(content, data, context) {
  if (!data.status.rawIssueCount && !data.status.invalidCorrectionCount && !data.audits.length) return;
  const card = el('section', 'card turn-repair-card'),
    state = data.status;
  card.append(
    el('h2', '', '旧聊天顺序核对'),
    el(
      'p',
      'muted',
      '原始异常 ' +
        (state.rawIssueCount || 0) +
        ' 条 · 有效修正 ' +
        (state.resolvedIssueCount || 0) +
        ' 条 · 待核对 ' +
        state.issueCount +
        ' 条' +
        (state.invalidCorrectionCount ? ' · 修正审计异常 ' + state.invalidCorrectionCount + ' 项' : '')
    )
  );
  if (data.canPrepare)
    card.append(
      el(
        'p',
        '',
        '可以核对已识别的旧版本输入关联。修正会保留原聊天、原错误关联和发送事实，并停止自动引用受影响的旧生成内容。'
      ),
      button(
        '核对旧输入顺序',
        () =>
          safe(async () => {
            const preview = await call('maintenance.turnRepair.preview');
            if (context.current()) openTurnRepairPreview(preview);
          }, context.current),
        'primary'
      )
    );
  else card.append(el('p', 'muted', data.reason || '当前没有待处理关联。'));
  for (const audit of data.audits) {
    const row = el('div', 'wide-note');
    row.append(
      el(
        'strong',
        '',
        new Date(audit.approvedAt).toLocaleString('zh-CN') +
          ' · ' +
          (audit.valid ? '已记录 ' + audit.inputCount + ' 条有效修正' : '修正审计待核对')
      ),
      el(
        'p',
        '',
        audit.valid
          ? audit.retiredContexts + ' 份旧生成记录停止自动引用，原聊天和发送事实继续保留。'
          : '审计与来源尚未通过核对，外部执行保持关闭。'
      ),
      el('p', 'muted', '修正前备份：' + audit.backupDirectory)
    );
    card.append(row);
  }
  if (data.audits.length)
    card.append(
      el(
        'p',
        'muted',
        data.platformPaused
          ? '平台保持暂停。修正不会自动连接账号或恢复旧任务。'
          : '旧任务保持原有终态；修正记录不会解除恢复副本或其他执行限制。'
      )
    );
  content.append(card);
}
function openTurnRepairPreview(preview) {
  openEditor(
    '核对旧聊天顺序修正',
    box => {
      box.append(
        el(
          'p',
          'wide-note',
          '本次修正 ' +
            preview.repairCount +
            ' 条旧输入关联；' +
            preview.retiredContextCount +
            ' 份旧生成记录及其派生内容停止自动引用，' +
            preview.pendingTaskCount +
            ' 个待执行任务将保持停止。'
        )
      );
      for (const m of preview.messages) {
        box.append(el('h3', '', m.roleName + ' · ' + m.conversationName));
        const body = field(box, '待核对的原始消息', m.body, 'textarea');
        body.readOnly = true;
        box.append(el('p', 'muted', '将这条发言放回原有的消息顺序，不按后来重发的时间重新排列。'));
      }
      const consequences = el('ul');
      for (const item of preview.consequences) consequences.append(el('li', '', item));
      box.append(
        consequences,
        el('p', 'muted', '下一步选择备份位置。备份和再次核对通过后才写入修正；资料变化会要求重新核对。')
      );
      return {};
    },
    async (_fields, session) => {
      const result = await call('maintenance.turnRepair.apply', {id: preview.id, reviewHash: preview.reviewHash});
      if (session.current())
        notify(
          result.cancelled
            ? '已取消，未写入修正。'
            : '已记录 ' + result.repairedInputs + ' 条修正，原证据保留，平台保持暂停。'
        );
    },
    '确认方案，先备份再修正'
  );
}
let maintenanceResult = '',
  maintenanceBusy = false;
function showMaintenanceResult(message, label) {
  maintenanceResult = message;
  if (view === 'backup') {
    const result = $('#content .maintenance-result');
    if (result) result.textContent = message;
    notify(label);
  }
}
function setMaintenanceBusy(value) {
  maintenanceBusy = value;
  for (const btn of document.querySelectorAll('#content [data-maintenance-action]')) btn.disabled = value;
}
const studySessions = new Map();
const biliLocations = new Map();
const familyUI = {
  mode: null,
  choices: {},
  target: '',
  limits: {},
  drafts: {},
  pages: {},
  sending: false,
  switching: false,
  notesBefore: null,
  notesOpen: true,
  sourceRequest: 0,
  houseRoleId: null,
  houseCollapsed: false,
  windowToolsOpen: false,
};
async function openFamilyNote(id = null, removing = false) {
  const request = ++familyUI.sourceRequest;
  const {book, note} = await call('family.note.view', {id});
  if (view !== 'family' || request !== familyUI.sourceRequest) return;
  if (note?.status === 'retracted') {
    await refresh();
    notify('这条记事已经停用。');
    return;
  }
  if (!removing) {
    editFamilyNote(book, note);
    return;
  }
  openEditor(
    '停用这条家里的记事',
    box => {
      box.append(el('p', '', note.content), el('p', 'muted', '确认后，伙伴将停止在以后的回答中引用这条记事。'));
      return {};
    },
    async () => {
      await call('family.note.remove', {id: note.id, expectedVersionId: note.versionId});
    },
    '确认停用'
  );
}
function editFamilyNote(book, note = null) {
  const requestId = crypto.randomUUID();
  openEditor(
    note ? '更正家里的记事' : '记下家里的一件事',
    box => {
      box.append(
        el('p', 'wide-note', '这条记事给' + book.names.join('、') + '看。接入模型后，伙伴可以在家庭客厅里回忆它。')
      );
      const content = field(box, '想一起记住的事', note?.content || '', 'textarea');
      content.maxLength = 1600;
      const time = field(box, '事情发生的时间（可留空）', note?.eventTime === '不详' ? '' : note?.eventTime || '');
      time.maxLength = 120;
      box.append(el('p', 'muted', '来源会记为你的手记。请写下你确认要留下的内容，试聊中的合成对白另存于体验记录。'));
      return {content, time};
    },
    async (f, session) => {
      await call('family.note.save', {
        id: note?.id || null,
        expectedVersionId: note?.versionId || null,
        content: f.content.value,
        eventTime: f.time.value,
        binding: book.binding,
        requestId,
      });
      if (session.current()) {
        familyUI.notesBefore = null;
        notify('已写进我们家的记事本。');
      }
    },
    note ? '保存更正，供家里使用' : '记下来，供家里使用'
  );
}
async function drawFamilyNotes(content, ctx, restricted) {
  const book = await call('family.notes', {before: familyUI.notesBefore});
  if (!ctx.current()) return;
  const panel = el('details', 'family-notebook');
  panel.open = familyUI.notesOpen;
  panel.ontoggle = () => {
    if (panel.isConnected) familyUI.notesOpen = panel.open;
  };
  panel.append(el('summary', '', '我们家的记事本'));
  panel.append(el('p', 'muted', '你记下的小事，可以慢慢积累成家的故事。无需接模型就能记录，保存时模型用量为零。'));
  const actions = el('div', 'actions');
  if (!restricted) actions.append(button('＋ 记一件事', () => safe(() => openFamilyNote()), 'quiet'));
  if (familyUI.notesBefore)
    actions.append(
      button(
        '回到最新记事',
        () => {
          familyUI.notesBefore = null;
          draw();
        },
        'quiet'
      )
    );
  if (book.nextBefore)
    actions.append(
      button(
        '更早的记事',
        () => {
          familyUI.notesBefore = book.nextBefore;
          draw();
        },
        'quiet'
      )
    );
  panel.append(actions);
  const list = el('div', 'family-notes-list');
  if (!book.notes.length) list.append(el('p', 'muted', '还没有记事。可以先写下小家的名字，或一件想一起记住的小事。'));
  for (const note of book.notes) {
    const card = el('article', 'family-note'),
      status = note.status === 'retracted' ? '已停用' : note.usable ? '可在家庭客厅回忆' : '当前不可回忆，请核对来源';
    card.append(
      el('small', 'muted', '你的手记 · ' + status + ' · 第' + note.version + '版'),
      el('p', '', note.content)
    );
    card.append(
      el(
        'small',
        'muted',
        '记录于 ' +
          new Date(note.created).toLocaleString('zh-CN', {timeZone: 'Asia/Shanghai'}) +
          ' · 事情时间 ' +
          note.eventTime
      )
    );
    const buttons = el('div', 'actions');
    buttons.append(
      button(
        '查看来源',
        () =>
          safe(async () => {
            const request = ++familyUI.sourceRequest,
              current = () => view === 'family' && familyUI.sourceRequest === request;
            const latest = await call('family.note.source', {id: note.id});
            if (!current()) return;
            await showMemorySource({id: latest.note.roleId}, latest.note, latest.source.id, {current}, latest.source);
          }, ctx.current),
        'quiet'
      )
    );
    if (!restricted && note.status === 'active') {
      buttons.append(button('更正', () => safe(() => openFamilyNote(note.id)), 'quiet'));
      buttons.append(button('停用', () => safe(() => openFamilyNote(note.id, true)), 'quiet'));
    }
    card.append(buttons);
    list.append(card);
  }
  panel.append(list);
  content.append(panel);
}
function homeBackdrop() {
  const art = el('div', 'home-backdrop');
  art.setAttribute('aria-hidden', 'true');
  art.innerHTML = `<svg viewBox="0 0 1000 330" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="home-wall" x2="0" y2="1"><stop stop-color="#f5ead6"/><stop offset="1" stop-color="#efe0c6"/></linearGradient>
      <linearGradient id="home-window" x2="0" y2="1"><stop stop-color="#b7ced0"/><stop offset="1" stop-color="#f4e5bd"/></linearGradient>
    </defs>
    <path fill="url(#home-wall)" d="M0 0h1000v330H0z"/>
    <path fill="#cfb89b" d="M0 224h1000v106H0z"/>
    <path stroke="#b39a7f" stroke-width="2" opacity=".45" d="M0 254h1000M0 290h1000M100 224l-30 106m230-106-10 106m210-106v106m200-106 10 106m190-106 30 106"/>
    <path stroke="#9e8067" stroke-width="7" d="M0 224h1000"/>
    <rect x="40" y="28" width="138" height="172" rx="6" fill="#bea487"/>
    <rect x="50" y="38" width="118" height="153" rx="3" fill="url(#home-window)"/>
    <path stroke="#fff9e7" stroke-width="6" d="M109 38v154M50 106h118"/>
    <path fill="#8b9f84" d="M44 29h25l-9 174H34zm109 0h25l10 174h-26z"/>
    <rect x="810" y="36" width="146" height="183" rx="5" fill="#b99570"/>
    <path stroke="#f1d5ab" stroke-width="7" d="M818 90h130M818 151h130M818 210h130"/>
    <path fill="#506e64" d="M827 52h14v35h-14zm68 50h14v46h-14zm25 57h14v48h-14z"/>
    <path fill="#a76f58" d="M846 47h12v40h-12zm-15 58h16v43h-16zm33 57h14v45h-14z"/>
    <path fill="#e5c78d" d="M865 54h17v33h-17zm-12 46h12v48h-12zm34 59h13v48h-13z"/>
    <rect x="204" y="24" width="70" height="58" rx="4" fill="#b28e68"/>
    <rect x="211" y="31" width="56" height="44" fill="#fff9e8"/>
    <path stroke="#69866a" stroke-width="3" fill="#9aaf83" d="M239 68V42m0 13q-23-25-18-3 7 7 18 3m0 6q22-28 20-8-7 10-20 8"/>
    <path stroke="#9e8067" stroke-width="3" d="M500 0v34"/>
    <path fill="#cb9e62" d="M466 34h68l14 27h-96z"/><ellipse cx="500" cy="62" rx="44" ry="5" fill="#fff1b9"/>
    <ellipse cx="500" cy="285" rx="300" ry="32" fill="#b58268" opacity=".45"/>
    <ellipse cx="500" cy="282" rx="276" ry="27" fill="#e5c6a4"/>
    <path stroke="#c49274" fill="none" stroke-width="2" d="M250 281c100-30 400-30 500 0-100 29-400 29-500 0z"/>
    <rect x="268" y="142" width="464" height="105" rx="27" fill="#bfa68d"/>
    <rect x="278" y="151" width="444" height="74" rx="20" fill="#e8d7c3"/>
    <path stroke="#d0bca4" stroke-width="2" d="M426 155v64m147-64v64"/>
    <rect x="250" y="192" width="42" height="69" rx="15" fill="#ddc9b2"/>
    <rect x="708" y="192" width="42" height="69" rx="15" fill="#ddc9b2"/>
    <path stroke="#876b55" stroke-width="8" d="M279 250v19m442-19v19"/>
    <ellipse cx="504" cy="282" rx="102" ry="17" fill="#a47a54"/>
    <path stroke="#896547" stroke-width="7" d="m445 286-8 29m131-29 8 29"/>
    <ellipse cx="504" cy="278" rx="102" ry="16" fill="#e8cda6"/>
    <path fill="#82966d" d="M491 263h24l-4 16h-16z"/><path stroke="#5b785f" stroke-width="3" d="M503 265v-23"/>
    <ellipse cx="495" cy="249" rx="10" ry="5" fill="#7b986f" transform="rotate(30 495 249)"/>
    <ellipse cx="511" cy="242" rx="10" ry="5" fill="#779568" transform="rotate(-30 511 242)"/>
    <path fill="#a77155" d="M67 230h39l-6 34H73z"/>
    <path stroke="#50725c" stroke-width="5" fill="none" d="M86 232v-58m0 28-18-12m18 25 21-14"/>
    <ellipse cx="73" cy="181" rx="18" ry="9" fill="#6f9276" transform="rotate(32 73 181)"/>
    <ellipse cx="99" cy="173" rx="18" ry="9" fill="#8ca47b" transform="rotate(-35 99 173)"/>
    <ellipse cx="111" cy="199" rx="16" ry="8" fill="#63886d" transform="rotate(-25 111 199)"/>
    <path fill="#e7d5bf" stroke="#bca58b" stroke-width="3" d="M832 248q0-31 28-31h48q25 0 25 31v44H832z"/>
    <rect x="823" y="259" width="19" height="41" rx="8" fill="#d7bfa5"/><rect x="923" y="259" width="19" height="41" rx="8" fill="#d7bfa5"/>
  </svg>`;
  return art;
}
function homeMemberState(data, member, restricted) {
  if (!member.id) return {key: 'unbound', label: '等待选择身份', canSpeak: false};
  if (restricted)
    return {key: 'paused', label: snapshot.runtime?.paused ? '全家已暂停' : '当前仅可查看', canSpeak: false};
  if (data.roomStopped) return {key: 'paused', label: '客厅已暂停', canSpeak: false};
  if (member.paused) return {key: 'paused', label: '已暂停', canSpeak: false};
  if (data.mode === 'model' && !member.ready) return {key: 'unconfigured', label: '等待配置模型', canSpeak: false};
  if (data.busy && data.speakerId === member.id)
    return {key: 'speaking', label: data.mode === 'preview' ? '合成试聊中' : '正在接话', canSpeak: true};
  if ((snapshot.busy || []).some(k => k.startsWith(member.id + '|')))
    return {key: 'busy', label: '正在处理对话', canSpeak: true};
  return {key: 'idle', label: data.mode === 'preview' ? '在客厅 · 可试聊' : '在客厅 · 空闲', canSpeak: true};
}
const householdPortraits = {
  mom: './art/home-mom.webp',
  dragon: './art/home-dragon.webp',
  fish: './art/home-fish.webp',
};
function householdPortrait(key, useWhale = false) {
  const figure = homeFigure(key);
  const source = useWhale ? './integration-pet-art/blue-whale-pet.png' : householdPortraits[key];
  if (useWhale) figure.classList.add('integration-whale-portrait');
  if (!source) return figure;
  const portrait = el('img', 'home-character-art');
  portrait.alt = '';
  portrait.decoding = 'async';
  portrait.onload = () => figure.classList.add('portrait-loaded');
  portrait.onerror = () => portrait.remove();
  portrait.src = source;
  figure.append(portrait);
  return figure;
}
async function openCorePrivateRecord(roleId, item, context) {
  if (
    !isCoreEdition() ||
    !context.current() ||
    !snapshot.roles.some(resident => resident.id === roleId) ||
    (item.roleId && item.roleId !== roleId) ||
    item.room !== 'desktop'
  )
    return;
  const navigation = ++navigationGeneration;
  const scope = {roleId, room: 'desktop', conversationId: item.conversationId};
  const result = await call('private.history.around', {...scope, messageId: item.messageId});
  if (!context.current() || navigation !== navigationGeneration) return;
  if (!result?.messages?.some(message => message.id === item.messageId && message.recallState === 'available'))
    throw Error('这条原话的出处已变化，请重新核对。');
  choose(roleId);
  dailyHistoryJump = {...scope, messageId: item.messageId};
  view = 'chat';
  await draw();
}
const matchesHomeDraft = (work, draft) =>
  !!work &&
  !!draft &&
  work.id === draft.id &&
  work.version === draft.version &&
  work.latestDraftTaskId === draft.taskId;
async function openHomePrivate(roleId, resume = null, {focusInput = false, draft = null} = {}) {
  if (view !== 'family') return;
  // A background redraw may replace the clicked button while its check is
  // pending. Only a different navigation or selection supersedes the click.
  const navigation = ++navigationGeneration;
  const current = () => view === 'family' && navigation === navigationGeneration;
  if (resume) {
    const checked = await call('story.homeResume', {expected: resume.token});
    if (!current()) return;
    if (checked?.roleId !== roleId) {
      await draw();
      if (view === 'family' && navigation === navigationGeneration) notify('上次的共创停点已变化，小屋已重新核对。');
      return;
    }
  } else if (draft) {
    const {work} = await call('story.view', {roleId});
    if (!current()) return;
    if (!matchesHomeDraft(work, draft)) {
      await draw();
      if (current()) notify('稿件停点已变化，首页已重新核对。');
      return;
    }
  }
  if (!snapshot.roles.some(role => role.id === roleId)) await refresh(false);
  if (!current()) return;
  if (!snapshot.roles.some(role => role.id === roleId)) throw Error('这位伙伴的对话暂不可用。');
  choose(roleId);
  view = 'chat';
  if (focusInput) homeInputIntent = {roleId, selection: selectionGeneration};
  if (resume || draft) {
    storyExpanded.set(JSON.stringify([roleId, 'desktop']), false);
    homeStoryIntent = {roleId, token: resume?.token, draft, selection: selectionGeneration};
  }
  const rendering = draw(),
    expectedRender = renderGeneration;
  $('#page-title').focus();
  await rendering;
  if (
    (resume || draft) &&
    view === 'chat' &&
    selected === roleId &&
    room === 'desktop' &&
    navigation === navigationGeneration &&
    renderGeneration === expectedRender
  )
    $('#content .story-card[data-home-resumed] summary')?.focus();
}
const homeSavedDate = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'long'});
function homeResumeDate(savedAt) {
  const date = homeSavedDate.format(savedAt),
    now = Date.now();
  if (date === homeSavedDate.format(now)) return '今天保存';
  if (date === homeSavedDate.format(now - 86400000)) return '昨天保存';
  return date + '保存';
}
function drawHomeResume(entry) {
  const panel = el('section', 'home-resume');
  panel.setAttribute('aria-label', '上次的共创');
  const copy = el('div', 'home-resume-copy');
  copy.append(
    el('strong', '', '上次和' + entry.roleName + '共创'),
    el(
      'small',
      'muted',
      homeResumeDate(entry.savedAt) +
        ' · 第 ' +
        entry.draftCount +
        ' 稿' +
        (entry.paused ? ' · 你已暂停' : '') +
        (entry.rolePaused ? ' · 她选择暂缓' : '') +
        (entry.archived ? ' · 原稿查阅' : '')
    )
  );
  const open = button(
    '回到这段共创',
    () => {
      if (open.isConnected)
        void safe(
          () => openHomePrivate(entry.roleId, entry),
          () => view === 'family'
        );
    },
    'primary'
  );
  open.dataset.familyFocus = 'home-story-resume';
  panel.append(copy, open);
  return panel;
}
function homeLandingNotice(member) {
  if (snapshot.integration?.archive) return '原档查阅副本 · 可看原私聊和旧稿。';
  if (snapshot.safe?.active) return '安全模式 · 只查看已保存的资料。';
  if (snapshot.withdrawals?.blocked || snapshot.integrity?.externalBlocked) return '资料待核对 · 原私聊仍可查看。';
  if (snapshot.runtime?.paused || member.paused) return '当前已暂停发言，仍可查看原私聊。';
  if (snapshot.offline?.profile && !snapshot.offline.active) return '当前离线资料未启用回复。';
  if (!member.ready) return '当前角色未配置模型，仍可查看原私聊。';
  return '';
}
async function fillHomeLandingStory(slot, member, notice, ctx) {
  const entry = await call('story.homeResume').catch(() => null);
  if (!ctx.current()) return;
  let count,
    viewOnly,
    resume = null,
    draft = null;
  if (entry?.roleId === member.id && Number.isSafeInteger(entry.draftCount) && entry.draftCount > 0) {
    resume = entry;
    count = entry.draftCount;
    viewOnly = !!(notice || entry.paused || entry.rolePaused || entry.archived);
  } else {
    // The household checkpoint may belong to another companion. Only use
    // this companion's saved draft metadata for their own home screen.
    const plan = await call('story.view', {roleId: member.id}).catch(() => null);
    if (!ctx.current()) return;
    const work = plan?.work,
      latest = plan?.drafts?.find(item => item.taskId === work?.latestDraftTaskId);
    if (
      work?.roleId !== member.id ||
      work.lastChoice === 'abandon' ||
      !latest ||
      !Number.isSafeInteger(latest.number) ||
      latest.number < 1
    )
      return;
    draft = {id: work.id, version: work.version, taskId: latest.taskId};
    count = latest.number;
    viewOnly = !!(
      notice ||
      !plan.usable ||
      !plan.modelReady ||
      work.userPaused ||
      work.systemHold ||
      work.lastChoice === 'pause'
    );
  }
  const open = button(
    viewOnly ? '看看上次写到哪儿' : '接着写',
    () => {
      if (open.isConnected)
        void safe(
          () => openHomePrivate(member.id, resume, {draft}),
          () => view === 'family'
        );
    },
    'home-landing-secondary'
  );
  open.dataset.familyFocus = 'home-story-resume';
  open.dataset.homeLandingStory = '';
  const state = el('small', 'home-landing-checkpoint', '上次停在第 ' + count + ' 稿');
  open.setAttribute('aria-describedby', 'home-landing-checkpoint');
  state.id = 'home-landing-checkpoint';
  slot.replaceChildren(open, state);
  const host = document.querySelector('#content');
  if (slot.isConnected && document.activeElement === document.body && ctx.restoreHomeStopFocus && host.contains(slot))
    open.focus({preventScroll: true});
}
async function fillHomeLandingActivity(slot, member, ctx) {
  // Use the same current-version household records as the private chat. Raw
  // activity and simulated away intervals do not become another diary here.
  const days = await call('home.digest', {roleId: member.id, days: 2, perDay: 1}).catch(() => null);
  if (!ctx.current() || !Array.isArray(days)) return;
  for (const day of days) {
    const text = day.items?.[0]?.text?.replace(/\s+/gu, ' ').trim();
    if (!text) continue;
    const characters = [...text];
    const brief = characters.length > 64 ? characters.slice(0, 64).join('') + '…' : text;
    slot.append(el('strong', '', '小屋此刻'), el('span', '', day.label + ' · ' + brief));
    slot.hidden = false;
    return;
  }
}
function drawHomeLanding(content, data, ctx, scene) {
  const member =
    data.members.find(item => item.key === 'fish' && item.id) ||
    (isStandalone() ? data.members.find(item => item.id) : null);
  const location = member && scene?.residents?.find(person => person.roleId === member.id)?.location;
  const page = el('section', 'home-room home-landing');
  page.setAttribute('aria-labelledby', 'home-landing-title');
  const stage = el('div', 'home-stage'),
    backdrop = homeBackdrop(),
    art = el('img', 'home-room-art');
  art.alt = '';
  art.onload = () => backdrop.remove();
  art.onerror = () => art.remove();
  art.src = './art/home-doorway.webp';
  stage.append(backdrop, art);
  if (location === '客厅' && (!isStandalone() || member.key === 'fish')) {
    const resident = el('div', 'home-landing-whale');
    resident.setAttribute('aria-hidden', 'true');
    const whale = el('img');
    whale.alt = '';
    whale.decoding = 'async';
    whale.src = './integration-pet-art/blue-whale-pet.png';
    resident.append(whale);
    stage.append(resident);
    void whale.decode().then(
      () => resident.classList.add('is-ready'),
      () => resident.remove()
    );
  }
  const copy = el('div', 'home-hero-copy'),
    title = el('h1', '', '回家啦。');
  title.id = 'home-landing-title';
  const presence = member
    ? location
      ? member.name + '在' + location + '。'
      : member.name + '的位置暂未确认。'
    : '小屋还在等你确认要见的伙伴。';
  copy.append(
    el('span', 'home-hero-kicker', isStandalone() ? '共栖 / 客厅' : '共栖 · 我们的小家'),
    title,
    el('p', 'home-landing-presence', presence)
  );
  if (isStandalone()) title.tabIndex = -1;
  if (member) {
    const notice = homeLandingNotice(member),
      actions = el('div', 'home-landing-actions');
    if (
      isFriend() &&
      !snapshot.recovery?.isolated &&
      !snapshot.withdrawals?.blocked &&
      !snapshot.integrity?.externalBlocked
    ) {
      const latest = el('p', 'home-landing-news');
      latest.hidden = true;
      copy.append(latest);
      void fillHomeLandingActivity(latest, member, ctx).catch(() => {});
    }
    const talk = button(
      notice ? '查看原私聊' : isStandalone() ? '进入私聊' : '跟他说话',
      () => {
        if (talk.isConnected)
          void safe(
            () => openHomePrivate(member.id, null, {focusInput: !notice}),
            () => view === 'family'
          );
      },
      'primary'
    );
    talk.dataset.homeLandingTalk = '';
    talk.dataset.familyFocus = 'home-landing-talk';
    actions.append(talk);
    if (isStandalone() && !notice) {
      void call('history', {roleId: member.id, room: 'desktop'})
        .then(history => {
          if (ctx.current() && history.messages?.some(message => message.source !== 'memory-proposal'))
            talk.textContent = '继续聊天';
        })
        .catch(() => {});
    }
    const slot = el('div', 'home-landing-story');
    actions.append(slot);
    copy.append(actions);
    if (notice) {
      const detail = el('p', 'home-landing-notice', notice);
      detail.id = 'home-landing-notice';
      talk.setAttribute('aria-describedby', detail.id);
      copy.append(detail);
    }
    ctx.restoreHomeStopFocus = document.activeElement?.dataset.familyFocus === 'home-story-resume';
    void fillHomeLandingStory(slot, member, notice, ctx).catch(() => {});
  } else if (isStandalone()) {
    const fallback = button(
      '查看家庭伙伴',
      () => content.querySelector('.home-heading h2')?.focus(),
      'home-landing-secondary'
    );
    fallback.dataset.familyFocus = 'home-landing-members';
    copy.append(fallback);
  }
  stage.append(copy);
  page.append(stage);
  content.append(page);
}
function drawReviewOnboarding(house, data) {
  if (!reviewWritable() || !data.sceneId || snapshot.integrity?.externalBlocked || snapshot.withdrawals?.blocked)
    return;
  const target = data.members.find(m => m.key === 'fish' && m.id) || data.members.find(m => m.id);
  if (!target || data.members.some(m => m.ready)) return;
  const panel = markReview(el('section', 'home-resume review-onboarding'), 'onboarding');
  const copy = el('div', 'home-resume-copy');
  copy.append(
    el('strong', '', '先为' + target.name + '设置模型'),
    el('small', 'muted', '请使用自己的 OpenAI 兼容服务。远程用 HTTPS，本机回环也可用 HTTP。API 密钥受本机保护。')
  );
  const setup = reviewModelButton(target.id, '模型设置', 'desktop', 'primary');
  setup.dataset.familyFocus = 'review-model-open';
  panel.append(copy, setup);
  house.append(panel);
}
function drawFamilyHome(content, data, restricted, ctx, scene) {
  const landing = usesHomeLanding();
  const house = markReview(
    el('section', 'home-room' + (!landing && familyUI.houseCollapsed ? ' compact' : '')),
    'home'
  );
  house.setAttribute('aria-label', '共栖小屋');
  const heading = el('div', 'home-heading');
  if (landing) {
    const title = el('h2', 'home-caption', '家里的伙伴和房间');
    title.tabIndex = -1;
    heading.append(title);
    if (isStandalone() && !isFriend() && !reviewArchive())
      heading.append(button('共同空间', () => void friendPage('groups'), 'quiet'));
  } else {
    heading.append(
      el('span', 'home-caption', 'CONEST · 我们的小家'),
      el(
        'span',
        'pill',
        reviewArchive()
          ? '恢复副本 · 隔离查阅'
          : snapshot.integration?.archive
            ? '原家庭资料副本'
            : data.mode === 'preview'
              ? '本地合成体验'
              : '角色模型模式'
      )
    );
    const toggle = button(
      familyUI.houseCollapsed ? '展开小屋' : '收起小屋',
      () => {
        familyUI.houseCollapsed = !familyUI.houseCollapsed;
        draw();
      },
      'quiet'
    );
    toggle.dataset.familyFocus = 'home-toggle';
    toggle.setAttribute('aria-expanded', String(!familyUI.houseCollapsed));
    heading.append(toggle);
  }
  house.append(heading);
  const away = snapshot.integration?.homeAway;
  if (away)
    house.append(
      renderHomeAway({
        call,
        current: ctx.current,
        status: away,
        onChange: () => safe(() => refresh()),
        roleLabel: data.members.find(member => member.key === 'fish')?.name,
      })
    );
  drawReviewOnboarding(house, data);
  if (!landing && !familyUI.houseCollapsed) {
    const stage = el('div', 'home-stage');
    const backdrop = homeBackdrop();
    const roomArt = el('img', 'home-room-art');
    roomArt.alt = '';
    roomArt.onload = () => backdrop.remove();
    roomArt.onerror = () => roomArt.remove();
    roomArt.src = './art/home-doorway.webp';
    const copy = el('div', 'home-hero-copy');
    copy.append(
      el('span', 'home-hero-kicker', '共栖 · 家庭客厅'),
      el('h2', '', '回家啦。'),
      el('p', '', '你的位子一直留着。')
    );
    if (
      data.sceneId &&
      !restricted &&
      !data.roomStopped &&
      (!isReview() || data.members.some(m => m.ready && !m.paused))
    ) {
      const speak = button(
        '在客厅说句话',
        () => content.querySelector('.family-composer textarea')?.focus(),
        'primary home-jump'
      );
      speak.dataset.familyFocus = 'home-jump';
      copy.append(speak);
    }
    stage.append(backdrop, roomArt, copy);
    house.append(stage);
  }
  const roster = el('div', 'family-roster home-cast');
  roster.setAttribute('aria-label', '客厅里的伙伴');
  for (const member of data.members) {
    const seat = el('div', 'home-seat');
    const state = homeMemberState(data, member, restricted),
      selected = !!member.id && familyUI.houseRoleId === member.id;
    const personClass = 'family-person home-person ' + member.key;
    const actor = isFriend()
      ? el('div', personClass)
      : button(
          '',
          () =>
            safe(async () => {
              navigationGeneration++;
              familyUI.houseRoleId = member.id;
              if (state.canSpeak) familyUI.target = member.key;
              await draw();
              if (view === 'family' && familyUI.houseRoleId === member.id && state.canSpeak)
                document.querySelector('.family-composer textarea')?.focus();
            }),
          personClass
        );
    actor.dataset.roleId = member.id || '';
    actor.dataset.state = state.key;
    if (!isFriend()) {
      actor.disabled = !member.id;
      actor.dataset.familyFocus = 'home-person-' + member.id;
      actor.setAttribute('aria-pressed', String(selected));
      actor.setAttribute(
        'aria-label',
        state.canSpeak
          ? '请' + member.name + '在客厅先说，' + state.label
          : '查看' + member.name + '的客厅状态，' + state.label
      );
    }
    const position = scene?.residents.find(person => person.roleId === member.id)?.location;
    const status = position
      ? position +
        (restricted
          ? ' · 可查阅'
          : state.canSpeak
            ? isReview()
              ? ' · 可接话'
              : ' · 可试聊'
            : isReview()
              ? ' · ' + state.label
              : '')
      : state.label;
    const label = el('span', 'home-person-label');
    label.append(el('strong', '', member.name), el('small', '', status));
    markReview(actor, 'home-member', member.key);
    const figure = householdPortrait(
      member.key,
      scene?.whale === true && !!data.sceneId && member.key === 'fish' && !!member.id
    );
    if (isDailyConvergence() && member.id) {
      figure.classList.add('daily-card-portrait');
      dailyPortraits.mount(figure, {kind: 'role', roleId: member.id});
    }
    actor.append(figure, label);
    seat.append(actor);
    if (isDailyConvergence() && member.id)
      seat.append(dailyPortraits.trigger(member.id, member.name, 'daily-house-avatar-edit'));
    if (member.id && !isFriend() && (!isStandalone() || member.key !== 'fish')) {
      const privateChat = markReview(
        button(
          isStandalone() ? '私聊' : '单独聊聊',
          () => {
            if (privateChat.isConnected)
              void safe(
                () => openHomePrivate(member.id),
                () => view === 'family'
              );
          },
          'home-private'
        ),
        'home-private',
        member.id
      );
      privateChat.setAttribute('aria-label', '和' + member.name + '单独聊聊');
      privateChat.dataset.familyFocus = 'home-private-' + member.id;
      privateChat.dataset.roleId = member.id;
      seat.append(privateChat);
    }
    roster.append(seat);
  }
  house.append(roster);
  const recallRole = data.members.find(member => member.key === 'fish' && member.id);
  if (snapshot.integration?.recallLab === true && !isDailyCandidate() && !isFriend() && !restricted && recallRole) {
    const panel = el('section', 'home-resume'),
      copy = el('div', 'home-resume-copy');
    copy.append(el('strong', '', '记忆召回演练'), el('small', 'muted', '用同一句问题比较两种召回，点开回复核对原话。'));
    const open = button(
      '开始召回对照',
      () => {
        if (open.isConnected)
          void safe(
            () => openHomePrivate(recallRole.id),
            () => view === 'family'
          );
      },
      'primary'
    );
    open.dataset.recallLabOpen = '';
    open.dataset.familyFocus = 'recall-lab-open';
    panel.append(copy, open);
    house.insertBefore(panel, roster);
  }
  if (
    !landing &&
    snapshot.integration?.coreTurn &&
    (!restricted || isDailyCandidate()) &&
    recallRole?.id === snapshot.integration.coreTurn.roleId
  ) {
    const panel = el('section', 'home-resume'),
      copy = el('div', 'home-resume-copy');
    copy.append(
      el(
        'strong',
        '',
        isDailyCandidate()
          ? '回到' + recallRole.name + '的原私聊'
          : snapshot.integration.coreShare
            ? '本机共享演练'
            : '核心接口演练'
      ),
      el(
        'small',
        'muted',
        isDailyCandidate()
          ? '只使用独立的本机合成资料。聊天、记忆和稿件都会接在同一段对话。'
          : snapshot.integration.coreShare
            ? '小女儿的合成私聊 · 共享默认关闭'
            : '在原私聊发送后，可查看回合编号和保存结果。'
      )
    );
    const open = button(
      isDailyCandidate() ? '去聊天' : '打开回合演练',
      () => {
        if (open.isConnected)
          void safe(
            () => openHomePrivate(recallRole.id),
            () => view === 'family'
          );
      },
      'primary'
    );
    open.dataset.coreTurnOpen = '';
    open.dataset.familyFocus = 'core-turn-open';
    panel.append(copy, open);
    house.insertBefore(panel, roster);
  }
  if (
    !landing &&
    data.sceneId &&
    (isDailyCandidate() || ((!restricted || snapshot.integration?.archive) && !snapshot.offline?.profile))
  ) {
    const restoreFocus = document.activeElement?.dataset.familyFocus === 'home-story-resume';
    void call('story.homeResume')
      .then(entry => {
        if (!entry || !ctx.current()) return;
        const panel = drawHomeResume(entry);
        house.insertBefore(panel, roster);
        if (restoreFocus && house.isConnected && document.activeElement === document.body)
          panel.querySelector('button').focus({preventScroll: true});
      })
      .catch(() => {});
  }
  const actions = el('div', 'home-actions'),
    member = familyUI.houseRoleId ? data.members.find(m => m.id === familyUI.houseRoleId) : null;
  const selectedState = member ? homeMemberState(data, member, restricted) : null;
  const hint = selectedState?.canSpeak
    ? '已选为先说的伙伴，发送时生效。'
    : selectedState?.key === 'unconfigured'
      ? '配置模型后可在这里接话，也可查看个人对话。'
      : '可以查看个人对话，恢复后再点名。';
  actions.append(
    el(
      'p',
      'muted',
      member
        ? member.name + ' · ' + hint
        : isStandalone()
          ? '选择立绘，指定在客厅先接话的伙伴。'
          : '点立绘选客厅里先说的人，点「单独聊聊」进入私聊。'
    )
  );
  if (data.busy && !isStandalone()) {
    const stop = button(
      '暂停这轮接话',
      () =>
        safe(async () => {
          await call('family.stop');
          await refresh();
        }),
      'quiet'
    );
    stop.dataset.familyFocus = 'home-stop';
    actions.append(stop);
  }
  if (!isFriend()) house.append(actions);
  if (scene) {
    const canMove = !!data.sceneId && !reviewArchive();
    const panel = markReview(
      roomPanel(
        data,
        scene,
        canMove
          ? async target => {
              await call('integration.move', target);
              if (view === 'family') await draw();
            }
          : undefined
      ),
      'rooms'
    );
    if (isReview()) {
      markReview(panel.querySelector('summary'), 'rooms-toggle');
      for (const item of panel.querySelectorAll('.integration-room__choice'))
        markReview(item, 'room', item.querySelector('.integration-room__choice-name').textContent);
    }
    if (data.sceneId && !reviewArchive() && data.members.some(m => m.key === 'fish' && m.id)) {
      const options = el('div', 'integration-room__options');
      const appearance = button(
        scene.whale ? '换回原来的立绘' : '试用小鲸鱼立绘',
        () =>
          safe(
            async () => {
              await call('integration.appearance', {whale: !scene.whale, revision: scene.revision});
              if (view === 'family') await draw();
            },
            () => view === 'family'
          ),
        'quiet'
      );
      appearance.dataset.familyFocus = 'integration-appearance';
      options.append(appearance, el('small', 'muted', '客厅角色卡与旧三伙伴共用外观'));
      panel.querySelector('.integration-room__body')?.append(options);
    }
    house.append(panel);
  }
  content.append(house);
}
function drawWindowTools(content, petStatus = null) {
  if (isReview() && !portablePets()) return;
  const tools = markReview(el('details', 'home-window-tools'), 'pets-tools');
  tools.open = familyUI.windowToolsOpen;
  tools.ontoggle = () => {
    if (tools.isConnected) familyUI.windowToolsOpen = tools.open;
  };
  const summary = el(
    'summary',
    '',
    usesHomeLanding() ? '桌宠与工具' : portablePets() ? '桌面伙伴与窗口' : '桌宠与窗口'
  );
  summary.dataset.familyFocus = 'window-tools';
  tools.append(summary);
  const actions = el('div', 'home-actions');
  if (isFriend()) {
    const visible = !!petStatus?.visible;
    const action = visible ? 'pets.close' : 'pets.open';
    const toggle = markReview(
      button(
        visible ? '收起桌面伙伴' : '打开桌面伙伴',
        () =>
          safe(async () => {
            toggle.disabled = true;
            try {
              await call(action);
              if (view === 'family') await draw();
            } finally {
              toggle.disabled = false;
            }
          }),
        'quiet'
      ),
      visible ? 'pets-close' : 'pets-open-in-tools'
    );
    if (!visible) markReview(toggle, 'pets-open');
    toggle.dataset.familyFocus = 'friends-pets-toggle';
    actions.append(toggle);
    if (isDailyConvergence()) {
      const native = button(
        '打开原生小鲸鱼',
        () =>
          safe(async () => {
            await call('pets.native');
            if (view === 'family') await draw();
          }),
        'quiet'
      );
      native.dataset.dailyNativePet = '';
      native.dataset.familyFocus = 'daily-native-pet';
      native.disabled = petStatus?.available?.native !== true;
      const classic = button(
        '打开旧三伙伴窗口',
        () =>
          safe(async () => {
            await call('pets.legacy');
            if (view === 'family') await draw();
          }),
        'quiet'
      );
      classic.dataset.dailyLegacyPet = '';
      classic.dataset.familyFocus = 'daily-legacy-pet';
      actions.append(native, classic);
    }
    tools.append(actions);
    content.append(tools);
    return;
  }
  const choices = portablePets()
    ? [
        ['pets.open', '打开桌面伙伴', 'pets-open-in-tools'],
        ['pets.hideMain', '隐藏小屋，保留桌面伙伴', 'pets-hide-main'],
        ['pets.restore', '找回桌面伙伴', 'pets-restore'],
        ['pets.close', '收起桌面伙伴', 'pets-close'],
      ]
    : [
        ['pets.open', '打开原生小鲸鱼'],
        ['pets.hideMain', '隐藏小屋，保留桌宠'],
        ['pets.close', '收起桌宠'],
        ['pets.legacy', '打开旧三伙伴窗口'],
        ...(usesHomeLanding() ? [['pets.coop', '试用 Coop 动作版']] : []),
      ];
  for (const [action, label, part] of choices) {
    const item = button(label, () => safe(() => call(action)), 'quiet');
    if (part) markReview(item, part);
    item.dataset.familyFocus = action;
    actions.append(item);
  }
  if (usesHomeLanding()) {
    const stop = $('#global-stop');
    if (!stop.hidden) {
      const pause = button(stop.textContent, () => stop.click(), 'quiet');
      pause.disabled = stop.disabled;
      pause.dataset.familyFocus = 'home-tools-stop';
      actions.append(pause);
    }
    const mode = el('p', 'home-tool-mode', $('#model-status').textContent);
    if (isFriend()) markReview(mode, 'model-status');
    tools.append(mode);
  }
  actions.append(
    el(
      'small',
      'muted',
      portablePets()
        ? '在桌面窗口选中伙伴，再点「单独聊聊」回原私聊；也可从托盘显示小屋。'
        : '小鲸鱼可拖拽，轻点会回应，双击回原私聊。关闭小屋窗口会全部退出。'
    )
  );
  tools.append(actions);
  content.append(tools);
}
function familyViewArgs() {
  const mode = isReview() ? 'model' : familyUI.mode;
  return mode ? {mode, before: familyUI.pages[mode] ?? null} : {};
}
async function drawFamily(content, ctx) {
  let data = await call('family.view', familyViewArgs());
  if (!ctx.current()) return;
  const restricted =
    reviewArchive() ||
    data.isolated ||
    snapshot.integrity?.externalBlocked ||
    snapshot.withdrawals?.blocked ||
    snapshot.runtime?.paused;
  const duplicates = data.members.filter(m => m.candidates.length > 1);
  if (!data.sceneId && !restricted && !duplicates.length) {
    data = await call('family.setup', {mode: data.mode});
    if (!ctx.current()) return;
  }
  const demo = !isReview() && data.mode === 'preview';
  const [scene, petStatus] = await Promise.all([
    call('integration.view').catch(() => null),
    isFriend() ? call('pets.status').catch(() => null) : null,
  ]);
  if (!ctx.current()) return;
  const landing = usesHomeLanding();
  if (landing) drawHomeLanding(content, data, ctx, scene);
  if (isCoreEdition() && !snapshot.integration?.archive) {
    const resident = data.members.find(item => item.key === 'fish' && item.id) || data.members.find(item => item.id);
    if (resident)
      content.coreEditionRefresh = coreEdition.mountNow(content, {
        roleId: resident.id,
        roleName: resident.name,
        context: ctx,
      });
  }
  if (landing) drawWindowTools(content, petStatus);
  const housePanels = isDailyConvergence() ? el('div', 'daily-house-panels') : content;
  if (housePanels !== content) content.append(housePanels);
  drawFamilyHome(housePanels, data, restricted, ctx, scene);
  for (const m of data.members)
    if (m.otherCandidates?.length)
      content.append(
        el(
          'p',
          'wide-note',
          '当前客厅使用 ' +
            m.name +
            '（' +
            m.id.slice(0, 8) +
            '）。另有同名或别名候选：' +
            m.otherCandidates.map(r => r.name + '（' + r.id.slice(0, 8) + '）').join('、') +
            '。现有绑定和各自记忆均已保留；如需换人，请先核对归属，不会自动合并。'
        )
      );
  if (!data.sceneId && duplicates.length && !restricted) {
    const card = el('section', 'card');
    card.append(el('h3', '', '先认一下同名的伙伴'));
    for (const m of duplicates) {
      const picker = selector(
        card,
        m.name,
        [
          {value: '', label: '选择已有角色'},
          ...m.candidates.map(c => ({value: c.id, label: c.name + ' · ' + c.id.slice(0, 8)})),
        ],
        familyUI.choices[m.key] || ''
      );
      picker.onchange = () => (familyUI.choices[m.key] = picker.value);
    }
    card.append(
      button(
        '布置家庭客厅',
        () =>
          safe(async () => {
            await call('family.setup', {choices: familyUI.choices, mode: data.mode});
            await refresh();
          }),
        'primary'
      )
    );
    content.append(card);
    if (!landing) drawWindowTools(content);
    return;
  }
  const conversation = el('section', 'home-conversation');
  conversation.setAttribute('aria-label', '客厅对话');
  housePanels.append(conversation);
  const controls = el('div', 'family-toolbar');
  controls.append(el('h2', '', '客厅对话'));
  if (isFriend())
    controls.append(button('共同空间', () => safe(() => friendPage('groups')), 'quiet friend-group-link'));
  if (!isReview()) {
    const modes = el('div', 'actions');
    for (const [id, name] of [
      ['preview', '本地试聊'],
      ['model', '角色模型'],
    ]) {
      const b = button(
        name,
        () =>
          safe(async () => {
            if (familyUI.switching) return;
            familyUI.switching = true;
            try {
              await call('family.mode', {mode: id});
              familyUI.mode = id;
              familyUI.pages[id] = null;
              familyUI.target = '';
              familyUI.houseRoleId = null;
            } finally {
              familyUI.switching = false;
            }
            await refresh();
          }),
        'quiet'
      );
      b.disabled = restricted || data.mode === id || (!!snapshot.integration && id === 'model');
      modes.append(b);
    }
    controls.append(modes);
  }
  controls.append(
    el(
      'p',
      'muted',
      reviewArchive()
        ? '查阅这份副本中保存的客厅发言。'
        : isFriend()
          ? '本机示例无需账号。设为自设模型的伙伴接话时，只向各自配置的模型服务发送本轮内容和获准资料。'
          : demo
            ? '免配置体验使用本机合成回应，模型用量为零。两种模式分别保留聊天。'
            : '每位伙伴用自己的模型。只使用本客厅获准的发言和资料，按实际请求计量。'
    )
  );
  conversation.append(controls);
  if ((!isReview() || !restricted) && !demo && data.rootCap < (familyUI.limits[data.mode] ?? data.limit)) {
    const cap = el('p', 'wide-note', '你已保存的运行预算允许同一话头最多 ' + data.rootCap + ' 次模型请求。');
    cap.append(
      button(
        '查看运行预算',
        () => {
          view = 'runtime';
          draw();
        },
        'quiet'
      )
    );
    conversation.append(cap);
  }
  if (!isFriend() && (!isReview() || !restricted) && !demo && data.members.some(m => !m.ready)) {
    const card = el('section', 'wide-note review-family-model-options');
    card.append(el('p', '', '还没配置模型的伙伴可以留在房间里，配置好后才能用模型回应。'));
    for (const m of data.members.filter(m => !m.ready && m.id)) {
      const label = '配置' + m.name + '的模型';
      card.append(
        isReview()
          ? reviewModelButton(m.id, label)
          : button(
              label,
              () => {
                choose(m.id);
                view = 'settings';
                draw();
              },
              'quiet'
            )
      );
    }
    conversation.append(card);
  }
  const log = el('section', 'family-log');
  log.setAttribute('aria-label', '客厅聊天记录');
  if (!data.posts.length)
    log.append(el('div', 'family-empty', '客厅里还没有人开口。你可以说：“外面下雨了，周末还要不要去散步？”'));
  for (const post of data.posts) {
    const member = data.members.find(m => 'role:' + m.id === post.actor),
      row = el('article', 'family-line ' + (post.kind === 'human' ? 'owner' : member?.key || ''));
    const who = el('div', 'family-speaker');
    if (isDailyConvergence() && member?.id) who.append(dailyPortraits.face(member.id, member.name));
    who.append(el('strong', '', post.kind === 'human' ? '你' : post.actorLabel));
    if (post.replyTo && post.replyTo !== '你') who.append(el('small', 'muted', '接 ' + post.replyTo + ' 的话'));
    row.append(who, el('p', 'family-bubble', post.body));
    log.append(row);
  }
  conversation.append(log);
  log.scrollTop = log.scrollHeight;
  if (data.nextBefore)
    conversation.append(
      button(
        '更早的发言',
        () => {
          familyUI.mode = data.mode;
          familyUI.pages[data.mode] = data.nextBefore;
          draw();
        },
        'quiet'
      )
    );
  if (familyUI.pages[data.mode])
    conversation.append(
      button(
        '回到最新',
        () => {
          familyUI.pages[data.mode] = null;
          draw();
        },
        'quiet'
      )
    );
  const live = el('div', 'family-status');
  live.setAttribute('role', 'status');
  live.append(
    el('span', '', data.busy ? (data.speaker || '伙伴') + '正在接话…' : data.outcome || '大家都在，等你开口。')
  );
  if (data.busy)
    live.append(
      button(
        '先停一下',
        () =>
          safe(async () => {
            await call('family.stop');
            await refresh();
          }),
        'quiet'
      )
    );
  conversation.append(live);
  if (restricted || data.roomStopped || !data.sceneId) {
    conversation.append(
      el(
        'p',
        'wide-note',
        data.roomStopped
          ? '客厅已关闭或暂停，可在共同空间或运行与预算中恢复。'
          : '当前资料或运行状态限制了发言，可以查看已保存的记录。'
      )
    );
    if (data.sceneId) await drawFamilyNotes(content, ctx, restricted);
    if (ctx.current() && !landing) drawWindowTools(content);
    return;
  }
  const reviewCanSpeak = !isReview() || (data.mode === 'model' && data.members.some(m => m.ready && !m.paused));
  const composer = el('section', 'family-composer'),
    input = markReview(el('textarea'), 'family-input');
  input.setAttribute('aria-label', '对客厅说点什么');
  input.dataset.mode = data.mode;
  input.placeholder = '说件今天的事，或者直接 @龙娘。';
  input.maxLength = 4000;
  input.value = familyUI.drafts[data.mode] || '';
  input.oninput = () => {
    familyUI.drafts[data.mode] = input.value;
  };
  composer.append(input);
  const bottom = el('div', 'family-options');
  const pick = selector(
    bottom,
    '谁先说',
    [
      {value: '', label: '让伙伴自己接话'},
      ...data.members.map(m => ({
        value: m.key,
        label: m.name + (m.paused ? '（已暂停）' : !demo && !m.ready ? '（待配置）' : ''),
      })),
    ],
    familyUI.target
  );
  for (const option of pick.options) {
    const member = data.members.find(m => m.key === option.value);
    if (member) option.disabled = member.paused || (!demo && !member.ready);
  }
  pick.dataset.familyFocus = 'home-next-speaker';
  pick.onchange = () => {
    familyUI.target = pick.value;
    familyUI.houseRoleId = data.members.find(m => m.key === pick.value)?.id || null;
    void draw();
  };
  const limit = selector(
    bottom,
    '本轮最多',
    [
      {value: '1', label: '1 句'},
      {value: '2', label: '2 句'},
      {value: '3', label: '3 句'},
    ],
    String(familyUI.limits[data.mode] ?? data.limit)
  );
  limit.onchange = () => (familyUI.limits[data.mode] = Number(limit.value));
  const send = async () => {
    const value = input.value.trim();
    if (
      !value ||
      !reviewCanSpeak ||
      familyUI.sending ||
      familyUI.switching ||
      view !== 'family' ||
      (!isReview() && familyUI.mode && familyUI.mode !== data.mode)
    )
      return;
    familyUI.sending = true;
    familyUI.pages[data.mode] = null;
    submit.disabled = true;
    try {
      await call('family.send', {
        content: value,
        mode: data.mode,
        targetKey: pick.value || null,
        limit: Number(limit.value),
        requestId: crypto.randomUUID(),
        expectedModels: demo ? null : Object.fromEntries(data.members.map(m => [m.id, m.configId])),
      });
      if ((familyUI.drafts[data.mode] || '').trim() === value) familyUI.drafts[data.mode] = '';
    } catch (e) {
      notify(e.message, true);
    } finally {
      familyUI.sending = false;
      if (view === 'family') await refresh();
    }
  };
  const submit = markReview(button(data.busy ? '插一句，换我说' : '发送到客厅', send, 'primary'), 'family-send');
  submit.disabled = familyUI.sending || !reviewCanSpeak;
  input.onkeydown = e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  bottom.append(submit);
  composer.append(bottom);
  conversation.append(composer);
  await drawFamilyNotes(content, ctx, restricted);
  if (ctx.current() && !landing) drawWindowTools(content);
}
const biliSessions = new Map();
function clipTime(ms) {
  return (ms / 1000).toFixed(3) + ' 秒';
}
function clipScope(meta) {
  return meta.bvid + ' · 第 ' + meta.part + ' 集 · ' + clipTime(meta.fromMs) + ' 至 ' + clipTime(meta.toMs);
}
function biliClipPanel(content, r, state, ctx, session, locked) {
  const panel = el('section', 'card');
  content.append(panel);
  panel.append(el('h2', '', '片段画面与角色反馈'));
  const meta = state.clip,
    config = r.modelConfig,
    scope = {roleId: r.id, windowId: state.windowId, epoch: state.epoch, evidenceId: meta?.id};
  if (!meta) {
    panel.append(
      el('p', 'muted', '在仅观看模式下播放视频，再点「本地取六帧」。取样使用视频本身的画面，单独确认后才会调用模型。')
    );
    return;
  }
  panel.append(
    el('p', '', clipScope(meta)),
    el('p', 'muted', '六格画面均有原始时间。这个临时预览最多保留两分钟，切页、换号或接管后失效。')
  );
  panel.append(
    button(
      '查看六格预览',
      () =>
        safe(async () => {
          const data = await call('bili.preview', scope);
          if (ctx.current()) {
            session.preview = {id: meta.id, url: data.url};
            await draw();
          }
        }, ctx.current),
      'quiet'
    )
  );
  if (session.preview?.id === meta.id) {
    const img = el('img');
    img.className = 'bili-board';
    img.alt = '按 F1 到 F6 排列的本地采样';
    img.src = session.preview.url;
    panel.append(img);
  }
  const review = button(
    '请伙伴看这段',
    () =>
      openEditor(
        '核对一次片段反馈',
        box => {
          box.append(
            el('p', '', r.name + ' · ' + clipScope(meta)),
            el(
              'p',
              '',
              String(config?.settings?.visionModel || config?.settings?.model || '尚未配置模型') +
                ' · ' +
                (config?.settings?.baseUrl || '')
            ),
            el(
              'p',
              'muted',
              '将发送一张六格采样图和分集、时间编号。只分析画面，按模型服务商计费。本地私人对话会保存本次取样和处理记录。'
            )
          );
          return {};
        },
        async () => {
          const result = await call('bili.feedback', {...scope, expectedConfigId: config?.id, approved: true});
          session.selected = result.id;
        },
        '确认调用一次模型'
      ),
    'primary'
  );
  review.disabled = locked || state.busy || config?.status !== 'configured';
  panel.append(review);
}
async function biliFeedbackHistory(content, r, ctx, session) {
  const h = await call('bili.feedback.list', {roleId: r.id, before: session.feedbackCursors.at(-1) ?? null});
  if (!ctx.current()) return;
  const panel = el('section', 'card');
  content.append(panel);
  panel.append(el('h2', '', '已请求的片段反馈'));
  if (!h.items.length) panel.append(el('p', 'muted', '这里会保留已请求的反馈及其用量状态。'));
  for (const item of h.items)
    panel.append(
      button(
        item.bvid + ' · 第 ' + item.part + ' 集 · ' + (taskLabels[item.state] || item.state),
        () => {
          session.selected = item.id;
          session.frame = null;
          draw();
        },
        'quiet'
      )
    );
  if (session.feedbackCursors.length)
    panel.append(
      button(
        '上一页反馈',
        () => {
          session.feedbackCursors.pop();
          session.selected = null;
          draw();
        },
        'quiet'
      )
    );
  if (h.nextBefore)
    panel.append(
      button(
        '下一页反馈',
        () => {
          session.feedbackCursors.push(h.nextBefore);
          session.selected = null;
          draw();
        },
        'quiet'
      )
    );
  if (!session.selected) return;
  let selected;
  try {
    selected = await call('bili.feedback.view', {roleId: r.id, taskId: session.selected});
  } catch {
    if (ctx.current()) panel.append(el('p', 'muted', '这份来源暂不可用。'));
    return;
  }
  if (!ctx.current()) return;
  panel.append(
    el('p', '', clipScope(selected.clip)),
    el('p', '', selected.answer || (selected.unknown ? '前次模型结果或用量待核对。' : '尚无已采用的反馈。'))
  );
  for (const f of selected.clip.frames)
    panel.append(
      button(
        f.id + ' · ' + clipTime(f.atMs),
        () =>
          safe(async () => {
            const frame = await call('bili.feedback.frame', {roleId: r.id, taskId: selected.id, frameId: f.id});
            if (ctx.current()) {
              session.frame = {...frame, taskId: selected.id};
              await draw();
            }
          }, ctx.current),
        'quiet'
      )
    );
  if (session.frame?.taskId === selected.id) {
    const img = el('img', 'bili-board');
    img.src = session.frame.url;
    img.alt = session.frame.id + ' · ' + clipTime(session.frame.atMs);
    panel.append(img);
  }
  if (selected.answer && selected.clip.id === session.currentClip)
    panel.append(
      button(
        '用这段反馈起草公开文字',
        () => {
          session.text = selected.answer.replace(/^\[F\d+ · [^\]]+\]\s*/gm, '');
          session.editVersion++;
          session.prepared = null;
          draw();
        },
        'quiet'
      )
    );
}
async function biliPublishPanel(content, r, state, ctx, session, locked) {
  const panel = el('section', 'card');
  content.append(panel);
  panel.append(el('h2', '', '评论与弹幕'));
  const meta = state.clip;
  session.currentClip = meta?.id || null;
  panel.append(
    el(
      'p',
      'muted',
      '先准备具体文字并核对账号和目标，最后才可单次确认公开发送。评论发到该 BV 的顶层评论区；弹幕绑定分集和毫秒。'
    )
  );
  const kind = selector(
    panel,
    '互动种类',
    [
      {value: 'comment', label: '顶层评论'},
      {value: 'danmaku', label: '弹幕'},
    ],
    session.kind
  );
  kind.onchange = () => {
    session.kind = kind.value;
    session.editVersion++;
    session.prepared = null;
    draw();
  };
  const words = field(panel, '准备公开的精确文字', session.text, 'textarea');
  words.oninput = () => {
    session.text = words.value;
    session.editVersion++;
    session.prepared = null;
    if (confirmButton) confirmButton.disabled = true;
  };
  let moment = null,
    confirmButton = null;
  if (meta && session.kind === 'danmaku') {
    if (!meta.frames.some(f => f.atMs === session.atMs)) session.atMs = meta.frames[0].atMs;
    moment = selector(
      panel,
      '弹幕发送位置',
      meta.frames.map(f => ({value: String(f.atMs), label: f.id + ' · ' + clipTime(f.atMs)})),
      String(session.atMs ?? meta.frames[0].atMs)
    );
    moment.onchange = () => {
      session.atMs = Number(moment.value);
      session.editVersion++;
      session.prepared = null;
      if (confirmButton) confirmButton.disabled = true;
    };
  }
  const scope = {roleId: r.id, windowId: state.windowId, epoch: state.epoch};
  const matches = d =>
    !!d &&
    view === 'bili' &&
    selected === r.id &&
    ctx.selection === selectionGeneration &&
    session.binding === JSON.stringify([r.id, d.windowId, d.epoch, d.evidenceId]) &&
    d.roleId === r.id &&
    d.kind === session.kind &&
    d.text === session.text &&
    d.atMs === (session.kind === 'danmaku' ? session.atMs : null);
  const prepare = button(
    '准备本次' + (session.kind === 'comment' ? '评论' : '弹幕'),
    () =>
      safe(
        async () => {
          const revision = ++session.editVersion;
          session.prepared = null;
          if (confirmButton) confirmButton.disabled = true;
          const submitted = {
            ...scope,
            evidenceId: meta.id,
            kind: session.kind,
            text: words.value,
            atMs: moment ? Number(moment.value) : null,
          };
          const preview = await call('bili.publish.prepare', submitted);
          if (session.editVersion === revision && matches(preview)) {
            session.prepared = {...preview, revision};
            await draw();
          }
        },
        () => view === 'bili' && selected === r.id
      ),
    'quiet'
  );
  prepare.disabled = locked || !meta || state.mode !== 'watch';
  panel.append(prepare);
  const d = session.prepared;
  if (matches(d) && d.revision === session.editVersion) {
    panel.append(
      el('h3', '', '请核对这一次公开动作'),
      el('p', '', '角色 ' + r.name + ' · B 站 UID ' + d.accountId + ' · ' + clipScope(d)),
      el(
        'p',
        '',
        d.kind === 'comment'
          ? 'BV 顶层评论区，视频目标 ' + d.aid
          : '弹幕位置 ' + clipTime(d.atMs) + ' · 分集目标 ' + d.cid
      ),
      el('p', '', d.text),
      el('p', 'muted', '预览有效至 ' + new Date(d.expiresAt).toLocaleTimeString('zh-CN') + '。确认后可能立即公开发表。')
    );
    confirmButton = button(
      '确认公开发送这条' + (d.kind === 'comment' ? '评论' : '弹幕'),
      () =>
        safe(
          async () => {
            confirmButton.disabled = true;
            if (
              session.prepared !== d ||
              !matches(d) ||
              d.revision !== session.editVersion ||
              words.value !== d.text ||
              kind.value !== d.kind ||
              (moment ? Number(moment.value) : null) !== d.atMs
            ) {
              session.prepared = null;
              notify('文字、时刻或窗口已变化，请重新准备。', true);
              await draw();
              return;
            }
            const sent = await call('bili.publish.confirm', {
              ...scope,
              id: d.id,
              previewHash: d.previewHash,
              ownerConfirmed: true,
            });
            session.prepared = null;
            if (view === 'bili' && selected === r.id) {
              notify(sent.detail);
              await draw();
            }
          },
          () => view === 'bili' && selected === r.id
        ),
      'primary'
    );
    confirmButton.disabled = locked || state.mode !== 'watch' || Date.now() >= d.expiresAt;
    panel.append(confirmButton);
  }
  const history = await call('bili.publish.status', {roleId: r.id, before: session.publishCursors.at(-1) ?? null});
  if (!ctx.current()) return;
  const details = el('details', 'runtime-details');
  details.append(el('summary', '', '公开动作核对记录（本页 ' + history.items.length + '）'));
  panel.append(details);
  for (const a of history.items)
    details.append(
      el(
        'p',
        '',
        (a.kind === 'comment' ? '评论' : '弹幕') +
          ' · UID ' +
          a.accountId +
          ' · ' +
          a.bvid +
          ' P' +
          a.part +
          ' · ' +
          a.text +
          ' · ' +
          a.detail +
          (a.receiptId ? ' · 平台回执 ' + a.receiptId : '')
      )
    );
  if (session.publishCursors.length)
    panel.append(
      button(
        '上一页公开动作',
        () => {
          session.publishCursors.pop();
          draw();
        },
        'quiet'
      )
    );
  if (history.nextBefore)
    panel.append(
      button(
        '下一页公开动作',
        () => {
          session.publishCursors.push(history.nextBefore);
          draw();
        },
        'quiet'
      )
    );
}
async function drawBili(content, context) {
  const r = role();
  if (!r) {
    content.append(el('p', 'empty', '先创建一位伙伴，再打开它自己的 B 站窗口。'));
    return;
  }
  selectRole(content);
  const state = await call('bili.status', {roleId: r.id});
  if (!context.current()) return;
  if (!biliSessions.has(r.id))
    biliSessions.set(r.id, {kind: 'comment', text: '', editVersion: 0, feedbackCursors: [], publishCursors: []});
  const session = biliSessions.get(r.id);
  session.currentClip = state.clip?.id || null;
  if (session.preview?.id !== session.currentClip) session.preview = null;
  const binding = JSON.stringify([r.id, state.windowId, state.epoch, session.currentClip]);
  if (binding !== session.binding) {
    session.binding = binding;
    session.editVersion++;
    session.prepared = null;
    session.atMs = null;
  }
  const locked = !!(
    snapshot.offline?.profile ||
    snapshot.recovery?.isolated ||
    snapshot.withdrawals?.blocked ||
    snapshot.integrity?.externalBlocked ||
    snapshot.runtime?.paused
  );
  const top = el('section', 'intro');
  top.append(
    el('h2', '', r.name + '的 B 站窗口'),
    el('p', '', '这个伙伴单独保存登录状态。开窗后由你操作，可在官网页面完成登录。')
  );
  content.append(top);
  const card = el('section', 'card'),
    actions = el('div', 'actions');
  const address = field(card, 'B 站页面地址', biliLocations.get(r.id) || '', 'url', 'https://www.bilibili.com/video/…');
  address.oninput = () => biliLocations.set(r.id, address.value);
  const invoke = async (name, extra = {}) => {
    try {
      await call('bili.' + name, {roleId: r.id, windowId: state.windowId, epoch: state.epoch, ...extra});
    } catch (e) {
      if (view === 'bili' && selected === r.id) notify(e.message, true);
    }
    if (view === 'bili' && selected === r.id) await draw();
  };
  const control = (label, fn, disabled = false, style = 'quiet') => {
    const b = button(label, fn, style);
    b.disabled = disabled;
    actions.append(b);
  };
  control(
    state.open ? '显示角色窗口' : '打开角色窗口',
    () => invoke('open', {url: state.open ? '' : address.value.trim()}),
    locked,
    'primary'
  );
  if (state.open) {
    control('前往填写的地址', () => invoke('navigate', {url: address.value.trim()}), locked);
    control(
      state.mode === 'owner' ? '切到仅观看' : '由我操作',
      () => invoke('mode', {mode: state.mode === 'owner' ? 'watch' : 'owner'}),
      locked || (state.mode === 'owner' && !state.video)
    );
    control(
      state.busy ? '正在核对播放' : '记录播放片段',
      () => invoke('observe'),
      locked || state.busy || state.mode !== 'watch' || !state.video
    );
    control('本地取六帧', () => invoke('capture'), locked || state.busy || state.mode !== 'watch' || !state.video);
    control('关闭角色窗口', () => invoke('close'));
  }
  card.append(
    actions,
    el(
      'p',
      'muted',
      locked
        ? '当前资料或运行状态禁止打开外部窗口。'
        : state.open
          ? state.mode === 'watch'
            ? '仅观看 · 阻止站点写入请求'
            : '主人操作 · 请在角色窗口中操作'
          : '窗口未打开'
    )
  );
  if (state.notice) card.append(el('p', 'muted', state.notice));
  content.append(card);
  const feedback = el('section', 'card');
  feedback.append(
    el('h2', '', '播放反馈'),
    el('p', 'muted', '在仅观看模式下播放视频，再点「记录播放片段」。只记录视频编号、分集和实际播放进度，模型费用为零。')
  );
  if (!state.history.length) feedback.append(el('p', 'muted', '这个伙伴还没有播放记录。'));
  for (const item of state.history)
    feedback.append(
      el(
        'p',
        '',
        item.bvid +
          ' · 第 ' +
          item.part +
          ' 集 · ' +
          item.from.toFixed(1) +
          ' 秒至 ' +
          item.to.toFixed(1) +
          ' 秒 · ' +
          new Date(item.at).toLocaleString('zh-CN')
      )
    );
  content.append(feedback);
  biliClipPanel(content, r, state, context, session, locked);
  await biliFeedbackHistory(content, r, context, session);
  if (context.current()) await biliPublishPanel(content, r, state, context, session, locked);
}
function editReadingPlan(scope, state, initialUrl = '', seed = null) {
  const plan = state.plan;
  openEditor(
    plan ? '编辑阅读计划' : '建立阅读计划',
    box => {
      const urls = [...new Set([...(plan?.sources || []).map(s => s.url), ...(initialUrl ? [initialUrl] : [])])];
      const sources = field(box, '公开来源（每行一个 HTTPS 地址）', urls.join('\n'), 'textarea');
      const times = field(box, '北京时间（用逗号分开）', (plan?.times || ['09:00', '18:00']).join(', '));
      const limit = field(box, '本角色每天最多计划阅读几次', plan?.dailyLimit || 2, 'number');
      limit.min = 1;
      limit.max = 6;
      const label = el('label', 'check'),
        enable = el('input');
      enable.type = 'checkbox';
      enable.checked = !!plan?.enabled;
      label.append(enable, document.createTextNode('启用定时读页'));
      box.append(label);
      box.append(
        el(
          'p',
          'muted',
          '每个时段轮流检查一个来源。程序打开时才运行，错过的时段会跳过。默认只取得原文。需要自动整理时，请另行设置整理授权。'
        )
      );
      return {sources, times, limit, enable};
    },
    async f => {
      const urls = f.sources.value
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
      await call('plan.save', {
        ...scope,
        expectedVersion: plan?.version || 0,
        enabled: f.enable.checked,
        dailyLimit: Number(f.limit.value),
        times: f.times.value.split(/[,，、\s]+/).filter(Boolean),
        orderedSources: urls.map(url => (url === seed?.requestedUrl ? {readId: seed.readId} : {url})),
      });
      notify('阅读计划已保存，从后续时段生效。');
    },
    '保存阅读计划'
  );
}
function studyDraftPanel(content, scope, p, state, session, context, editable) {
  const card = el('section', 'card');
  content.append(card);
  card.append(
    el('h2', '', '待审学习草稿'),
    el(
      'p',
      'muted',
      (state.enabled ? '自动整理已启用' : '自动整理已关闭') +
        ' · 今日模型整理名额 ' +
        state.used +
        ' / ' +
        state.dailyLimit
    )
  );
  if (editable && p)
    card.append(
      button(
        '设置自动整理',
        () =>
          openEditor(
            '设置自动整理',
            box => {
              const config = role()?.modelConfig;
              box.append(
                el(
                  'p',
                  '',
                  config?.settings?.model
                    ? '模型 ' + config.settings.model + ' · 配置 v' + config.version + ' · ' + config.settings.baseUrl
                    : '请先为当前角色配置模型。'
                )
              );
              const limit = field(box, '每天最多自动整理几次', state.dailyLimit, 'number');
              limit.min = 1;
              limit.max = 6;
              const label = el('label', 'check'),
                enable = el('input');
              enable.type = 'checkbox';
              enable.checked = state.enabled;
              label.append(enable, document.createTextNode('允许这个角色自动调用当前模型生成草稿'));
              box.append(label);
              box.append(
                el(
                  'p',
                  'muted',
                  '后续时段读到新正文才整理，可能产生模型费用。普通聊天和角色用量上限仍然生效。编辑阅读计划或更换模型后需要重新授权。'
                )
              );
              return {limit, enable, configId: config?.id};
            },
            async f => {
              await call('draft.grant', {
                ...scope,
                expectedPlanVersion: p.version,
                expectedVersion: state.version,
                expectedConfigId: f.configId,
                enabled: f.enable.checked,
                dailyLimit: Number(f.limit.value),
              });
            },
            '保存整理授权'
          ),
        'quiet'
      )
    );
  const tabs = el('div', 'actions');
  card.append(tabs);
  for (const [filter, label] of [
    ['pending', '待审草稿（' + state.pendingCount + '）'],
    ['all', '全部整理记录'],
  ]) {
    const tab = button(
      label,
      () => {
        session.draftFilter = filter;
        session.draftCursors = [];
        draw();
      },
      'quiet'
    );
    tab.disabled = state.filter === filter;
    tabs.append(tab);
  }
  if (!state.drafts.length)
    card.append(
      el(
        'p',
        'muted',
        state.filter === 'pending'
          ? '本页没有待处理的草稿。已采纳、放弃和未完成的尝试可在全部整理记录中查看。'
          : '本页没有整理记录。'
      )
    );
  for (const d of state.drafts) {
    const item = el('details', 'runtime-details');
    const status =
      d.decision === 'discarded'
        ? '已放弃'
        : d.unknown
          ? '用量待核对'
          : d.state === 'completed'
            ? d.usable
              ? d.decision === 'approved'
                ? '已采纳'
                : '待审阅'
              : '原文或笔记已停用'
            : ['queued', 'running'].includes(d.state)
              ? '整理中'
              : '未生成草稿';
    item.append(el('summary', '', d.day + ' · ' + status + ' · ' + d.url));
    if (d.body) item.append(el('p', '', d.body));
    for (const c of d.citations) item.append(el('p', 'muted', '[' + c.id + '] ' + c.text));
    item.append(
      button(
        '打开这版原文',
        () => {
          session.id = d.readId;
          draw();
        },
        'quiet'
      )
    );
    if (d.state === 'completed' && d.decision === 'pending' && editable)
      for (const [decision, label] of [
        ['approved', '采纳到聊天和记忆书架'],
        ['discarded', '放弃草稿'],
      ]) {
        if (decision === 'approved' && !d.usable) continue;
        item.append(
          button(
            label,
            () =>
              safe(async () => {
                await call('draft.review', {...scope, taskId: d.id, expectedHash: d.hash, decision});
                if (context.current()) await refresh();
              }, context.current),
            'quiet'
          )
        );
      }
    card.append(item);
  }
  if (session.draftCursors?.length)
    card.append(
      button(
        '上一页草稿',
        () => {
          session.draftCursors.pop();
          draw();
        },
        'quiet'
      )
    );
  if (state.nextBefore)
    card.append(
      button(
        '下一页草稿',
        () => {
          (session.draftCursors ??= []).push(state.nextBefore);
          draw();
        },
        'quiet'
      )
    );
}
function readingPlanPanel(content, scope, state, session, context) {
  const card = el('section', 'card reading-plan-panel');
  card.append(el('h2', '', '这个角色的阅读计划'));
  content.append(card);
  if (state.elsewhere) {
    card.append(el('p', 'muted', '这个角色的计划在另一个私人主题中管理。'));
    return;
  }
  const p = state.plan;
  card.append(
    el(
      'p',
      '',
      p
        ? (p.enabled ? '已启用' : '已暂停') +
            ' · 北京时间 ' +
            p.times.join('、') +
            ' · 今日名额 ' +
            state.used +
            ' / ' +
            p.dailyLimit
        : '尚未建立计划。可以为这个角色选几个公开网页和每天的阅读时间。'
    )
  );
  for (const s of p?.sources || []) card.append(el('p', 'muted', s.url));
  const editable = !snapshot.recovery?.isolated && !snapshot.offline?.profile && !snapshot.withdrawals?.blocked;
  if (editable)
    card.append(
      button(p ? '编辑阅读计划' : '建立阅读计划', () => editReadingPlan(scope, state, p ? '' : session.url), 'quiet')
    );
  if (p?.enabled && !snapshot.recovery?.isolated && !snapshot.offline?.profile)
    card.append(
      button(
        '暂停阅读计划',
        () =>
          safe(async () => {
            await call('plan.pause', {...scope, expectedVersion: p.version});
            if (context.current()) await refresh();
          }, context.current),
        'quiet'
      )
    );
  if (state.slots.length) {
    const labels = {
      claimed: '正在检查',
      new: '首次读到',
      changed: '有新版待整理',
      unchanged: '正文未变',
      skipped: '已跳过',
      failed: '未取得正文',
      unknown: '请求结果未知',
    };
    const history = el('details', 'runtime-details');
    history.append(el('summary', '', '最近的计划检查（' + state.slots.length + '）'));
    for (const slot of state.slots) {
      const row = el(
        'p',
        '',
        slot.day + ' ' + slot.time + ' · ' + labels[slot.state] + ' · ' + slot.source_url + ' · ' + (slot.detail || '')
      );
      if (slot.read_id)
        row.append(
          button(
            '打开对应原文',
            () => {
              session.id = slot.read_id;
              draw();
            },
            'quiet'
          )
        );
      history.append(row);
    }
    card.append(history);
  }
}
async function drawStudy(content, context) {
  const r = role();
  if (!r) {
    content.append(el('p', 'empty', '先创建一位伙伴，再一起阅读。'));
    return;
  }
  const bar = selectRole(content);
  const topics = await call('web.topics', {roleId: r.id});
  if (!context.current()) return;
  if (!topics.length) {
    content.append(el('p', 'wide-note', '请先创建本机私人主题。'));
    return;
  }
  if (!topics.some(t => t.room === context.room)) {
    room = topics[0].room;
    selectionGeneration++;
    return draw();
  }
  const topic = selector(
    bar,
    '阅读主题',
    topics.map(t => ({value: t.room, label: t.name})),
    context.room
  );
  topic.onchange = () => {
    room = topic.value;
    selectionGeneration++;
    draw();
  };
  const scope = {roleId: r.id, room: context.room},
    key = JSON.stringify(scope);
  if (!studySessions.has(key)) studySessions.set(key, {url: '', id: null, busy: false, error: ''});
  const session = studySessions.get(key),
    inScope = () => view === 'study' && selected === r.id && room === scope.room;
  const stopped =
    snapshot.offline?.profile ||
    snapshot.withdrawals?.blocked ||
    snapshot.integrity?.externalBlocked ||
    snapshot.recovery?.isolated ||
    snapshot.runtime?.paused ||
    topics.find(t => t.room === scope.room)?.state !== 'active';
  const run = async (action, args = {}) => {
    if (session.busy) return;
    session.busy = true;
    session.error = '';
    if (inScope()) void draw();
    try {
      const result = await call(action, {...scope, ...args});
      if (result.readId) session.id = result.readId;
    } catch (error) {
      session.error = error.message;
    } finally {
      session.busy = false;
      if (inScope()) await draw();
    }
  };
  const [list, planState, drafts] = await Promise.all([
    call('web.list', scope),
    call('plan.status', scope),
    call('draft.status', {
      ...scope,
      filter: session.draftFilter || 'pending',
      before: session.draftCursors?.at(-1) ?? null,
    }),
  ]);
  if (!context.current()) return;
  const top = el('section', 'intro'),
    copy = el('div');
  copy.append(
    el('h2', '', '和' + r.name + '一起读一页'),
    el('p', '', '先看网页原文，再让伙伴写下理解。原文和笔记归当前角色及主题所有。')
  );
  top.append(copy);
  content.append(top);
  const inputCard = el('section', 'card'),
    input = field(inputCard, '公开网页地址', session.url, 'url', 'https://…');
  input.oninput = () => {
    session.url = input.value;
  };
  const read = button('读取网页', () => run('web.read', {url: input.value}), 'primary');
  read.disabled = !!stopped || session.busy;
  inputCard.append(
    el(
      'p',
      'muted',
      stopped
        ? '当前资料或主题已停止外部读取。'
        : '读取公开 HTTPS 静态正文，每次请求计一次工具额度。手动生成摘要或单独启用自动整理会调用模型。'
    ),
    read
  );
  if (session.busy) inputCard.append(el('p', 'wide-note', '正在处理本次操作…'));
  if (session.error) {
    const e = el('p', 'wide-note', session.error);
    e.setAttribute('role', 'alert');
    inputCard.append(e);
  }
  content.append(inputCard);
  readingPlanPanel(content, scope, planState, session, context);
  if (!planState.elsewhere) studyDraftPanel(content, scope, planState.plan, drafts, session, context, !stopped);
  if (!list.length) {
    content.append(el('p', 'empty', '还没有阅读记录。'));
    return;
  }
  const shelf = el('section', 'card');
  shelf.append(el('h3', '', '本主题的阅读记录'));
  for (const t of list) {
    const entry = el('p');
    const desc =
      t.state === 'completed'
        ? '已取得原文'
        : t.status
          ? 'HTTP ' + t.status + ' · 未完成读取'
          : t.reason === 'BUDGET_EXCEEDED'
            ? '网页工具额度已达限额'
            : ['queued', 'running'].includes(t.state)
              ? '正在读取'
              : '未完成读取';
    entry.append(el('span', '', desc + ' · ' + new Date(t.created).toLocaleString() + ' · ' + t.url + ' '));
    if (t.state === 'completed')
      entry.append(
        button(
          '查看原文',
          () => {
            session.id = t.id;
            draw();
          },
          'quiet'
        )
      );
    shelf.append(entry);
  }
  content.append(shelf);
  const id = session.id || list.find(x => x.state === 'completed')?.id;
  if (!id) return;
  const page = await call('web.view', {...scope, readId: id});
  if (!context.current()) return;
  const args = {readId: id, expectedHash: page.textHash};
  const article = el('section', 'card');
  article.append(
    el('h2', '', page.title),
    el(
      'p',
      'muted',
      '来源 ' + page.finalUrl + (page.finalUrl !== page.requestedUrl ? ' · 原地址 ' + page.requestedUrl : '')
    ),
    el(
      'p',
      'muted',
      (page.author ? '作者 ' + page.author : '网页未提供作者信息') + ' · ' + new Date(page.readAt).toLocaleString()
    ),
    el('h3', '', '实际读到的原文')
  );
  for (const para of page.paragraphs) article.append(el('p', '', '[' + para.id + '] ' + para.text));
  if (page.truncated) article.append(el('p', 'wide-note', '只保留了读取范围内的段落或节选。'));
  if (!page.usable) article.append(el('p', 'wide-note', '原资料保留供核对，已停止自动引用。'));
  const active = !stopped && page.usable && !session.busy;
  const actions = el('div', 'card-footer');
  if (active && !planState.elsewhere)
    actions.append(
      button('用这份原文设置计划', () => editReadingPlan(scope, planState, page.requestedUrl, page), 'quiet')
    );
  const replace = button(
    '重新读取并替代这版',
    () => run('web.read', {replaces: id, expectedHash: page.textHash}),
    'quiet'
  );
  const withdraw = button('撤回这份原文', () => run('web.withdraw', args), 'quiet');
  replace.disabled = !active;
  withdraw.disabled = session.busy || !!snapshot.recovery?.isolated || !!snapshot.withdrawals?.blocked || !page.usable;
  actions.append(replace, withdraw);
  article.append(actions);
  content.append(article);
  const panel = el('section', 'card');
  panel.append(el('h2', '', r.name + '的学习笔记'));
  const unknown = !!page.summary?.retry?.requiresAcknowledgement;
  const retryArgs = {
    ...args,
    retryOf: page.summary?.retry?.taskId || page.summary?.taskId || null,
    acknowledgeUnknown: unknown,
  };
  if (page.summary?.state === 'completed' && page.summary.content) {
    panel.append(
      el('p', '', page.summary.content),
      el(
        'p',
        'muted',
        page.note
          ? page.note.usable
            ? '已保存到记忆书架。'
            : '记忆书架中已有历史记录，现已停止自动引用。'
          : '摘要已生成，尚未保存到记忆书架。'
      )
    );
    const save = button(
      '保存到记忆书架',
      () => run('web.save', {...args, summaryTaskId: page.summary.taskId}),
      'primary'
    );
    save.disabled = !active || !!page.note || !page.summary.usable;
    panel.append(save);
    if (active && !page.summary.usable)
      panel.append(
        button(
          unknown ? '接受可能的重复费用，另起一次摘要' : '重新整理当前原文',
          () => run('web.summarize', retryArgs),
          'quiet'
        )
      );
  } else {
    const summarize = button(
      unknown ? '接受可能的重复费用，另起一次摘要' : page.summary ? '另起一次摘要' : '生成带引用的摘要',
      () => run('web.summarize', retryArgs),
      'primary'
    );
    summarize.disabled = !active || page.summary?.retry?.pending || ['queued', 'running'].includes(page.summary?.state);
    panel.append(
      el(
        'p',
        'muted',
        unknown
          ? '上次模型提交结果未知，用量预留仍在。再次生成会使用一份新的调用预算。'
          : page.summary
            ? '上一次摘要仍在处理或未完成。原文已单独保存。'
            : '请伙伴根据这份原文整理自己的理解，并标明段落编号。'
      ),
      summarize
    );
  }
  content.append(panel);
}
async function drawBackup(content, context) {
  const status = await call('maintenance.status');
  if (!context.current()) return;
  const hero = el('section', 'intro'),
    copy = el('div');
  copy.append(
    el('h2', '', '把已经留下的生活，好好保存。'),
    el('p', '', '备份会核对记录和文件。恢复时创建独立副本，当前资料继续保留。')
  );
  hero.append(copy);
  content.append(hero);
  const grid = el('div', 'settings-grid');
  grid.style.marginTop = '22px';
  const save = el('article', 'card'),
    restore = el('article', 'card');
  save.append(
    el('h2', '', '保存一份备份'),
    el(
      'p',
      'muted',
      isReview()
        ? '保存当前角色、对话、记忆、作品及本机记录；未缓存的图片不会自动下载。'
        : '包含当前已有的角色、聊天、记忆、接入配置、用量和发送状态。远程图片保存的是链接，尚未缓存的图片不会自动下载。'
    )
  );
  restore.append(
    el('h2', '', '恢复到新目录'),
    el(
      'p',
      'muted',
      isReview()
        ? '选择备份清单和新位置。恢复副本始终隔离，只供单独查阅。'
        : '恢复副本默认关闭模型与QQ连接，发送开关全部关闭，密钥需要重新提供。未知发送和未确认用量会保留，历史消息不会自动重发。'
    )
  );
  const result = markReview(
    el(
      'div',
      'wide-note maintenance-result',
      maintenanceResult ||
        '程序版本 ' +
          status.appVersion +
          ' · 资料库版本 ' +
          status.schemaVersion +
          (status.recovery?.isolated ? ' · 当前为隔离恢复副本' : '')
    ),
    'backup-result'
  );
  if (isReview()) result.setAttribute('role', 'status');
  const backupButton = markReview(
    button(
      '选择位置并备份',
      () =>
        safe(
          async () => {
            if (maintenanceBusy) return;
            setMaintenanceBusy(true);
            try {
              const r = await call('maintenance.backup');
              if (!r.cancelled)
                showMaintenanceResult(
                  '备份已校验并保存到：' +
                    r.directory +
                    '。保留了 ' +
                    r.externalAttachments +
                    ' 条外部或未包含内容的附件索引。',
                  '备份已经完成'
                );
            } finally {
              setMaintenanceBusy(false);
            }
          },
          () => view === 'backup'
        ),
      'primary'
    ),
    'backup-create'
  );
  const restoreButton = markReview(
    button('选择备份并恢复', () =>
      safe(
        async () => {
          if (maintenanceBusy) return;
          setMaintenanceBusy(true);
          try {
            const r = await call('maintenance.restore');
            if (!r.cancelled)
              showMaintenanceResult(
                '独立恢复副本：' +
                  r.directory +
                  '。记录核对' +
                  (r.verified ? '通过' : '未通过') +
                  '，保持隔离状态；当前资料没有切换。' +
                  (r.withdrawals?.applied
                    ? ' 已应用可核对的停用记录至第 ' + r.withdrawals.sequence + ' 次。'
                    : ' 未核对到匹配的独立停用记录。'),
                '恢复副本已生成'
              );
          } finally {
            setMaintenanceBusy(false);
          }
        },
        () => view === 'backup'
      )
    ),
    'backup-restore'
  );
  const maintenanceActions = [backupButton, restoreButton];
  const saveActions = el('div', 'card-footer'),
    restoreActions = el('div', 'card-footer');
  saveActions.append(backupButton);
  restoreActions.append(restoreButton);
  if (reviewWritable()) {
    const open = markReview(
      button(
        '打开已恢复的副本',
        () =>
          safe(
            async () => {
              if (maintenanceBusy) return;
              setMaintenanceBusy(true);
              try {
                const opened = await call('review.backup.open', {});
                if (opened?.opened && view === 'backup') notify('恢复副本已在另一个窗口打开。');
              } finally {
                setMaintenanceBusy(false);
              }
            },
            () => view === 'backup'
          ),
        'quiet'
      ),
      'backup-open'
    );
    restore.append(
      el('p', 'muted', '选择当前评审档生成的恢复副本中的 life.sqlite，在独立窗口查看原对话、记忆和稿件。')
    );
    restoreActions.append(open);
    maintenanceActions.push(open);
  }
  for (const b of maintenanceActions) {
    b.dataset.maintenanceAction = 'true';
    b.disabled = maintenanceBusy;
  }
  save.append(saveActions);
  restore.append(restoreActions);
  grid.append(save, restore);
  content.append(
    grid,
    result,
    el(
      'div',
      'wide-note',
      '本阶段恢复用于本地核对。旧备份可能早于后来的删除或撤销，尚未完成这些核对前不会开放外部调用。跨电脑恢复时，本机保护的凭证不保证可用。'
    )
  );
  if (status.withdrawals) drawWithdrawalPanel(content, status.withdrawals, context);
  if (status.turnRepair) drawTurnRepair(content, status.turnRepair, context);
}
let navigationGeneration = 0;
for (const type of ['pointerdown', 'keydown'])
  document.addEventListener(
    type,
    event => {
      if (event.isTrusted) navigationGeneration++;
    },
    {capture: true}
  );
api.onNavigate?.(
  navigation =>
    void safe(async () => {
      const generation = ++navigationGeneration;
      if (navigation?.kind === 'contact') {
        if (document.querySelector('dialog[open]')) return;
        const before = {view, selected, selectionGeneration};
        const unchanged = () =>
          !document.querySelector('dialog[open]') &&
          generation === navigationGeneration &&
          view === before.view &&
          selected === before.selected &&
          selectionGeneration === before.selectionGeneration;
        const data = await call('contact.status', {roleId: navigation.roleId});
        if (!unchanged()) return;
        const event = data.events.find(e => e.id === navigation.eventId);
        if (!event?.usable) return;
        await refresh(false);
        if (!unchanged()) return;
        choose(navigation.roleId);
        view = 'contacts';
        const expectedRender = renderGeneration + 1,
          expectedSelection = selectionGeneration;
        await draw();
        const current = () =>
          !document.querySelector('dialog[open]') &&
          generation === navigationGeneration &&
          view === 'contacts' &&
          selected === navigation.roleId &&
          renderGeneration === expectedRender &&
          selectionGeneration === expectedSelection;
        if (!current()) return;
        const target = [...document.querySelectorAll('[data-contact-event-id]')].find(
            n => n.dataset.contactEventId === event.id
          ),
          body = target?.querySelector('[data-contact-body]');
        if (!body) return;
        target.scrollIntoView({block: 'center'});
        await new Promise(resolve => requestAnimationFrame(resolve));
        const rect = body.getBoundingClientRect();
        if (
          current() &&
          body.isConnected &&
          document.visibilityState === 'visible' &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.bottom > 0 &&
          rect.top < innerHeight
        ) {
          await call('contact.review', {roleId: navigation.roleId, id: event.id, decision: 'seen'});
          if (current()) notify('已打开这位伙伴的联系提议。');
        }
        return;
      }
      if (!['select', 'private', 'home'].includes(navigation?.kind)) return;
      if (navigation.kind === 'home') {
        if (generation !== navigationGeneration) return;
        view = 'family';
        await draw();
        return;
      }
      const family = await call('family.view', isReview() ? {mode: 'model'} : {});
      const member = family.members.find(m => m.id === navigation.roleId);
      if (!member || generation !== navigationGeneration) return;
      await refresh(false);
      if (generation !== navigationGeneration) return;
      if (navigation.kind === 'private') {
        choose(member.id);
        view = 'chat';
      } else {
        view = 'family';
        familyUI.mode = family.mode;
        familyUI.target = member.key;
        familyUI.houseRoleId = member.id;
      }
      await draw();
      if (generation === navigationGeneration && view === 'family')
        document.querySelector('.family-composer textarea')?.focus();
    })
);
if ($('#open-pets')) $('#open-pets').onclick = () => safe(() => call('pets.open'));
if ($('#open-motion-pet')) $('#open-motion-pet').onclick = () => safe(() => call('pets.coop'));
const sharedChatSelected = () =>
  view === 'chat' &&
  room === 'desktop' &&
  snapshot.integration?.coreShare &&
  selected === snapshot.integration.coreTurn?.roleId;
const composingInputs = new WeakSet();
let deferredSharedRedraw = false;
function dailyChatComposing(page = $('#content .page-content')) {
  return !!(
    (page?.contains(document.activeElement) && document.activeElement?.dailyComposing) ||
    page?.dailyHistoryControls?.composing()
  );
}
document.addEventListener('keydown', event => {
  if (
    !isDailyConvergence() ||
    view !== 'chat' ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    !event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.metaKey ||
    event.key.toLowerCase() !== 'f' ||
    $('dialog[open]')
  )
    return;
  const page = $('#content .page-content');
  if (!page?.dailyHistoryControls || dailyChatComposing(page)) return;
  event.preventDefault();
  page.dailyHistoryControls.openSearch();
});
document.addEventListener('compositionstart', event => {
  if (event.target?.matches('.composer textarea') && sharedChatSelected()) composingInputs.add(event.target);
});
document.addEventListener('compositionend', event => {
  if (isDailyConvergence() && view === 'chat' && deferredDailyChat && !dailyChatComposing() && !$('dialog[open]')) {
    deferredDailyChat = false;
    void draw();
  }
  if (!composingInputs.delete(event.target)) return;
  if (deferredSharedRedraw) {
    deferredSharedRedraw = false;
    if (sharedChatSelected() && !$('#editor').open) void safe(() => draw());
  }
});
api.onChange(() => {
  if (isCoreEdition()) coreEdition.clearEvidence();
  if (refreshQueued) return;
  refreshQueued = true;
  setTimeout(async () => {
    refreshQueued = false;
    try {
      const focused = document.activeElement,
        editingGroup = view === 'groups' && !!focused?.closest('.group-composer');
      if (isDailyConvergence() && view === 'chat') {
        await refresh(false);
        if (view !== 'chat') return;
        paintSafeBar();
        const page = $('#content .page-content');
        void page?.coreEditionRefresh?.();
        if (page?.dailyDraft && page.dailyChatGuard !== dailyChatGuard(role())) {
          if (dailyChatComposing(page) || $('dialog[open]')) deferredDailyChat = true;
          else {
            deferredDailyChat = false;
            await draw();
          }
        } else {
          void page?.dailyRecapRefresh?.();
          page?.dailyDraft?.paint?.();
          if (deferredDailyChat && !dailyChatComposing(page) && !$('dialog[open]')) {
            deferredDailyChat = false;
            await draw();
          }
        }
        return;
      }
      const sharedChat = sharedChatSelected(),
        composing = sharedChat && composingInputs.has(focused);
      if (composing) deferredSharedRedraw = true;
      await refresh(
        !$('#editor').open &&
          !dailyPortraits.dialogOpen() &&
          view !== 'settings' &&
          !editingGroup &&
          (view !== 'chat' || (sharedChat && !composing && !coreShareBusy))
      );
    } catch (e) {
      notify(e.message, true);
    }
  }, 400);
});
await safe(() => refresh());
