import path from 'node:path';
import {createCommandDispatcher} from './commands.mjs';
import {assertSafeModeCommand, safeModeStatus} from '../core/safe-mode.mjs';
import {createCoreTurnApi} from '../core/core-turn-api.mjs';
import {isHomeAwayCommand} from './home-away-host.mjs';
import {FRIEND_DEMO_ID, friendDemoSettings, isFriendDemoAddress} from './friend-model.mjs';
import {modelBase} from '../core/model.mjs';
import {createContinuityService, isDraftRevision, PRIVATE_READ_METHODS} from './continuity-service.mjs';
import {createPortraitService} from './portrait-service.mjs';

const FALLTHROUGH = Symbol('fallthrough');
const dailyMethods = new Map([...Object.entries(PRIVATE_READ_METHODS), ['private.draft.put', 'putDraft']]);
const originalTrialReads = new Set(
  `
  snapshot history family.view family.notes family.note.view family.note.source
  group.list group.view group.participant.ownerInfo group.share.ownerList
  story.view story.homeResume story.draft memory.source memory.candidates memory.candidate.source
  home.snapshot home.events home.memory home.digest home.away.status home.away.read
  life.state.view life.memory.view life.days.view
  integration.view pets.status portraits.read model.requests recall.mode recall.basis recall.source
  runtime.status maintenance.status maintenance.withdrawals.status safe.status
`
    .trim()
    .split(/\s+/u)
);
const originalTrialControls = new Set([
  'home.away.leave',
  'home.away.return',
  'integration.move',
  'pets.native',
  'pets.open',
  'pets.legacy',
  'pets.close',
  'pets.restore',
  'pets.hideMain',
  'safe.enter',
  'safe.exit',
]);
const originalTrialEdits = new Set([
  'private.draft.put',
  'review.turn.submit',
  'review.turn.read',
  'review.turn.status',
  'memory.save',
  'memory.revise',
  'memory.source.retract',
  'chat.stop',
  'story.control',
  'life.state.change',
  'life.memory.configure',
  'life.memory.review',
  'life.memory.forget',
]);

function allowedOriginalTrial(action, args, binding) {
  if (action === 'recall.mode') return empty(args);
  if (originalTrialReads.has(action) || Object.hasOwn(PRIVATE_READ_METHODS, action)) return true;
  if (action === 'integration.move') return args.roleId === binding.roleId;
  if (originalTrialControls.has(action)) return true;
  if (
    !originalTrialEdits.has(action) ||
    args.roleId !== binding.roleId ||
    (args.room !== undefined && args.room !== 'desktop') ||
    (args.conversationId !== undefined && args.conversationId !== binding.conversationId)
  )
    return false;
  if (action === 'story.control') return args.storyId === binding.storyId && args.allowMemory !== true;
  return true;
}

const portraitMethods = new Map(
  ['read', 'pick', 'save', 'restore', 'discard'].map(method => ['portraits.' + method, method])
);

// The renderer can invoke only the owner-facing surfaces present in this build.
const supported = new Set(
  `
  snapshot history role.save roles.import
  conversation.create conversation.update conversation.persona
  chat.send chat.stop image.choose
  model.save model.list model.template model.requests model.checkCredential
  home.snapshot home.apply home.events home.memory home.digest
  plugins.list plugins.enable plugins.disable plugins.status plugins.run
  safe.status safe.enter safe.exit diag.snapshot home.audit
  memory.save memory.revise memory.source memory.source.retract memory.export memory.operation
  memory.candidates memory.candidate.source memory.candidate.review
  story.start story.view story.homeResume story.control story.draft
  family.view family.setup family.mode family.send family.stop
  family.notes family.note.view family.note.source family.note.save family.note.remove
  group.list group.create group.view group.send group.update group.participant.ownerInfo
  group.intro.preview group.intro.publish group.participant group.post.withdraw
  group.share.propose group.share.approve group.share.revoke group.share.ownerList
  runtime.status runtime.stop runtime.resume runtime.budget runtime.review runtime.circuit.reset
  maintenance.status maintenance.backup maintenance.restore maintenance.withdrawals.status
  maintenance.withdrawals.recheck maintenance.turnRepair.status maintenance.turnRepair.preview maintenance.turnRepair.apply
`
    .trim()
    .split(/\s+/u)
);
const lifeMethods = new Map([
  ['life.state.view', ['state', 'view']],
  ['life.state.change', ['state', 'change']],
  ['life.memory.view', ['memory', 'view']],
  ['life.memory.configure', ['memory', 'configure']],
  ['life.memory.review', ['memory', 'review']],
  ['life.memory.forget', ['memory', 'forget']],
  ['life.days.view', ['days', 'view']],
]);
const turnMethods = new Map([
  ['review.turn.submit', 'submit'],
  ['review.turn.status', 'status'],
  ['review.turn.read', 'read'],
]);
const ok = value => ({ok: true, value});
const fail = (code, message) => ({ok: false, code, error: message});
const unlabeled = () => fail('REVIEW_COMMAND', '评审版入口未开放此命令。');
const argumentError = () => fail('REVIEW_ARGUMENTS', '请求参数有误，请刷新后再试。');

export function reviewArguments(args) {
  return (
    args !== null &&
    typeof args === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(args)) &&
    Reflect.ownKeys(args).every(
      key => typeof key === 'string' && Object.hasOwn(Object.getOwnPropertyDescriptor(args, key), 'value')
    )
  );
}

function empty(args) {
  return Reflect.ownKeys(args).length === 0;
}

function boundReviewTurn(studio, raw, method, continuity) {
  const {roleId, room, conversationId, ...args} = raw;
  if (
    ![roleId, room, conversationId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 160)
  ) {
    throw Object.assign(Error('请先打开对应角色的私人对话。'), {code: 'TURN_SCOPE'});
  }
  const match = studio.db.db
    .prepare(
      `SELECT id FROM conversations
    WHERE id=? AND role_id=? AND room=? AND channel='desktop'`
    )
    .get(conversationId, roleId, room);
  if (!match) throw Object.assign(Error('角色或对话已变化，请重新打开。'), {code: 'TURN_SCOPE'});
  let beforeCommit;
  if (Object.hasOwn(args, 'draftRevision')) {
    const revision = args.draftRevision;
    if (!continuity || method !== 'submit' || !isDraftRevision(revision)) {
      throw Object.assign(Error('回合参数格式无效。'), {code: 'TURN_ARGUMENTS'});
    }
    delete args.draftRevision;
    beforeCommit = accepted => continuity.consumeTurnDraft(accepted, revision);
  }
  return {api: createCoreTurnApi(studio, {roleId, conversationId}, {beforeCommit}), args};
}

function checkReviewAccess(action, args, {originalBinding, previewScene, friend, extensions}) {
  if (originalBinding && !allowedOriginalTrial(action, args, originalBinding)) {
    return fail('ORIGINAL_TRIAL_COMMAND', '原档试接仅在绑定的原私聊和原作品中使用本机示例。');
  }
  if (args.sceneId && args.sceneId === previewScene()) return unlabeled();
  if ((action === 'family.mode' || action === 'family.send') && args.mode !== 'model') return unlabeled();
  if (friend && action.startsWith('plugins.')) return unlabeled();
  // Household events shown as real have a trusted desktop/world source.
  // Full-candidate renderer writes go through room controls or bundled activities.
  if (friend && extensions && action === 'home.apply') return unlabeled();
  return null;
}

function buildReviewSnapshot(
  args,
  {studio, portraits, previewScene, friend, standalone, daily, coreEdition, originalBinding, extensions, homeAway}
) {
  if (!empty(args)) return argumentError();
  const value = studio.snapshot();
  const connected = friend ? extensions?.state() : null;
  return ok({
    ...value,
    ...(portraits ? {portraits: portraits.summary()} : {}),
    groups: value.groups.filter(group => group.scene_id !== previewScene()),
    integration: {
      review: true,
      portablePets: true,
      archive: false,
      ...(daily ? {daily: true} : {}),
      ...(coreEdition ? {coreEdition: true} : {}),
      ...(originalBinding
        ? {
            originalTrial: {
              roleId: originalBinding.roleId,
              conversationId: originalBinding.conversationId,
              storyId: originalBinding.storyId,
              draftCount: originalBinding.draftCount,
            },
          }
        : {}),
      coreTurn: connected?.shareScope ?? null,
      coreShare: !!connected?.share,
      ...(connected ? {extensions: connected} : {}),
      ...(friend ? {friend: true, recallLab: !!studio.recallLab} : {}),
      ...(standalone ? {standalone: true} : {}),
      homeAway: homeAway?.status() ?? null,
    },
  });
}

function handleHomeAwayAction(action, args, {studio, homeAway, life}) {
  if (!homeAway) return unlabeled();
  const returning = life && action === 'home.away.return' ? homeAway.status()?.active?.id : null;
  const result = homeAway.invoke(action, args);
  if (returning && !result.active && result.recent?.some(visit => visit.id === returning)) {
    life.afterReturn(returning);
    studio.update();
  }
  return ok(result);
}

async function handleModelList(args, {studio, friend, dispatch}) {
  if (!friend) return FALLTHROUGH;
  const {settings} = studio.db.modelConfig(args.roleId) ?? {};
  if (!settings?.baseUrl || isFriendDemoAddress(settings.baseUrl)) {
    return fail('FRIEND_MODEL_LOCAL', '本机示例不读取服务商的模型列表。请先手填模型名并保存新的服务配置。');
  }
  if (
    args.baseUrl !== undefined &&
    (typeof args.baseUrl !== 'string' || modelBase(args.baseUrl.trim()) !== modelBase(settings.baseUrl))
  ) {
    return fail('FRIEND_MODEL_ADDRESS', '请先保存当前服务地址和模型，再读取可用模型。');
  }
  return await dispatch('model.list', {roleId: args.roleId});
}

async function handleModelSave(args, {friend, dispatch}) {
  const settings = args.settings ?? args;
  if (!reviewArguments(settings) || typeof settings.baseUrl !== 'string' || settings.baseUrl.length > 500) {
    return argumentError();
  }
  if (
    friend &&
    (isFriendDemoAddress(settings.baseUrl.trim()) ||
      settings.provider === FRIEND_DEMO_ID ||
      settings.model === FRIEND_DEMO_ID)
  ) {
    return fail('FRIEND_MODEL_LOCAL', '本机示例可通过「切回本机示例」按钮启用。接入服务商时请填写实际地址和模型名。');
  }
  return await dispatch('model.save', args);
}

async function selectPetMode(mode, args, {pets, daily, dailyPets}) {
  if (!empty(args)) return argumentError();
  if (daily && dailyPets) {
    await dailyPets.select(mode);
    return ok(await dailyPets.open());
  }
  return mode === 'desktop' ? ok(await pets.open()) : unlabeled();
}

async function openReviewBackupDialog(args, state, {window, dialog, openRestore}) {
  if (!empty(args)) return argumentError();
  if (state.openingRestore) return fail('RESTORE_BUSY', '恢复副本选择窗口已打开。');
  state.openingRestore = true;
  try {
    const selected = await dialog.showOpenDialog(window, {
      title: '打开本评审版已生成的隔离恢复副本',
      properties: ['openFile'],
      filters: [{name: '共栖资料库 life.sqlite', extensions: ['sqlite']}],
    });
    if (selected.canceled) return ok({cancelled: true});
    const file = selected.filePaths?.[0];
    if (typeof file !== 'string' || path.basename(file) !== 'life.sqlite') {
      return fail('RESTORE_FILE', '请选择已恢复目录中的 life.sqlite。');
    }
    await openRestore(file);
    return ok({opened: true});
  } finally {
    state.openingRestore = false;
  }
}

function createReviewSpecialHandlers(env, state) {
  const {studio, pets, integration, friend, daily, dailyPets} = env;
  const useDailyPets = () => Boolean(daily && dailyPets);
  const emptyPetCall = fn => async args => (empty(args) ? ok(await fn()) : argumentError());

  return Object.assign(Object.create(null), {
    snapshot: args => buildReviewSnapshot(args, env),
    'integration.view': args => (empty(args) ? ok(env.projection()) : argumentError()),
    'integration.move': args => ok(integration.move(args)),
    'integration.appearance': args => ok(integration.appearance(args)),
    'friend.demo.enable': async args => {
      if (!friend || Reflect.ownKeys(args).length !== 1 || typeof args.roleId !== 'string') return unlabeled();
      return ok(await studio.saveModel(friendDemoSettings(args.roleId)));
    },
    'persona.revision': args => (friend ? ok(studio.db.personaRevision(args.roleId, args.version)) : unlabeled()),
    'recall.mode': args => (friend && studio.recallLab ? ok(studio.recallLab.mode(args.mode)) : unlabeled()),
    'recall.basis': args => (friend && studio.recallLab ? ok(studio.recallLab.basis(args)) : unlabeled()),
    'recall.source': args => (friend && studio.recallLab ? ok(studio.recallLab.source(args)) : unlabeled()),
    'model.list': args => handleModelList(args, env),
    'model.save': args => handleModelSave(args, env),
    'runtime.budget': args => (args.policy?.automatic !== false ? argumentError() : FALLTHROUGH),
    'pets.status': args => (empty(args) ? ok(useDailyPets() ? dailyPets.status() : pets.status()) : argumentError()),
    'pets.open': emptyPetCall(() => (useDailyPets() ? dailyPets.open() : pets.open())),
    'pets.legacy': args => selectPetMode('desktop', args, env),
    'pets.native': args => selectPetMode('native', args, env),
    'pets.restore': emptyPetCall(() => (useDailyPets() ? dailyPets.open({restore: true}) : pets.restore())),
    'pets.hideMain': emptyPetCall(() => (useDailyPets() ? dailyPets.open({hideMain: true}) : pets.hideMain())),
    'pets.close': emptyPetCall(() => (useDailyPets() ? dailyPets.stop() : pets.close())),
    'review.backup.open': args => openReviewBackupDialog(args, state, env),
  });
}

async function dispatchSupportedAction(action, args, {studio, friend, dispatch, registerRestore}) {
  if (!supported.has(action)) return unlabeled();
  const payload = action === 'family.view' || action === 'family.setup' ? {...args, mode: 'model'} : args;
  const result = await dispatch(action, payload);
  if (friend && studio.recallLab && action === 'history' && result.ok && (!args.room || args.room === 'desktop')) {
    result.value.recallMessageIds = studio.recallLab.ids(args.roleId, 'desktop', result.value.messages);
  }
  if (result.ok && action === 'maintenance.restore' && result.value.verified && !result.value.cancelled) {
    if (safeModeStatus(studio.db).active) {
      return fail(
        'SAFE_MODE',
        ('隔离副本已生成，但安全模式未登记到当前评审档：' + result.value.directory).slice(0, 260)
      );
    }
    await registerRestore(result.value.directory);
  }
  return result;
}

export function createReviewDispatcher({
  studio,
  window,
  dialog,
  pets,
  integration,
  homeAway,
  registerRestore,
  openRestore,
  extensions,
  friend = false,
  standalone = false,
  daily = false,
  coreEdition = false,
  dailyPets = null,
  originalBinding = null,
}) {
  const continuity = daily ? createContinuityService(studio) : null;
  const portraits = daily ? createPortraitService({studio, window, dialog}) : null;
  const dispatch = createCommandDispatcher({studio, window, dialog, bili: null, continuity});
  const env = {
    studio,
    window,
    dialog,
    pets,
    integration,
    homeAway,
    registerRestore,
    openRestore,
    extensions,
    friend,
    standalone,
    daily,
    coreEdition,
    dailyPets,
    originalBinding,
    continuity,
    portraits,
    dispatch,
    previewScene: () => studio.family.record()?.preview,
    projection: () => ({...integration.view(), whale: integration.appearance().whale}),
  };
  const state = {openingRestore: false};
  const specialHandlers = createReviewSpecialHandlers(env, state);

  return async (action, args) => {
    if (studio.closed || typeof action !== 'string' || !reviewArguments(args)) return argumentError();
    try {
      if (JSON.stringify(args).length > 52000) return argumentError();
      const denied = checkReviewAccess(action, args, env);
      if (denied) return denied;
      assertSafeModeCommand(studio.db, action, args);
      if (friend && extensions?.handles(action)) return ok(await extensions.invoke(action, args));

      const life = coreEdition ? studio.coreLife : null;
      const lifeMethod = lifeMethods.get(action);
      if (lifeMethod) {
        if (!life) return unlabeled();
        const [service, method] = lifeMethod;
        return ok(life[service][method](args));
      }
      if (isHomeAwayCommand(action)) return handleHomeAwayAction(action, args, {studio, homeAway, life});
      const turnMethod = turnMethods.get(action);
      if (turnMethod) {
        const {api, args: boundArgs} = boundReviewTurn(studio, args, turnMethod, continuity);
        return ok(api[turnMethod](boundArgs));
      }
      if (dailyMethods.has(action)) return continuity ? ok(continuity[dailyMethods.get(action)](args)) : unlabeled();
      if (portraitMethods.has(action)) {
        return portraits ? ok(await portraits[portraitMethods.get(action)](args)) : unlabeled();
      }
      if (action in specialHandlers) {
        const result = await specialHandlers[action](args);
        if (result !== FALLTHROUGH) return result;
      }
      return await dispatchSupportedAction(action, args, env);
    } catch (error) {
      const code = typeof error.code === 'string' ? error.code : 'REVIEW_ACTION_FAILED';
      return fail(code, String(error.message || '操作未完成').slice(0, 260));
    }
  };
}
