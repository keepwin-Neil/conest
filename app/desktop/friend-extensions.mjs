import {prepareRead} from '../core/read-statement.mjs';
import {createFriendCoreShare} from './friend-core-share.mjs';
import {createVoiceAdapter, FRIEND_VOICE_MAX_TEXT} from './adapters/voice-adapter.mjs';

const actions = new Set([
  'friend.voice.enable',
  'friend.voice.stop',
  'friend.voice.disable',
  'friend.voice.listen',
  'friend.voice.speak',
  'core.share.state',
  'core.share.open',
  'core.share.stop',
  'friend.world.start',
  'friend.world.stop',
]);
const petActions = new Set(['pets.status', 'pets.open', 'pets.legacy', 'pets.restore', 'pets.hideMain', 'pets.close']);
const qqActions = new Map([
  ['qq.status', 'status'],
  ['qq.inbox', 'inbox'],
  ['qq.save', 'save'],
  ['qq.connect', 'connect'],
  ['qq.disconnect', 'disconnect'],
  ['qq.reply', 'reply'],
]);
const id = value => typeof value === 'string' && /^[a-f\d-]{36}$/iu.test(value);
const failure = (code, message) => Object.assign(Error(message), {code});
const wrongScope = () => failure('VOICE_SCOPE', '请在伙伴自己的原私聊里使用语音。');
const wrongArgs = () => failure('EXTENSION_ARGUMENTS', '接入操作的参数无效。');

function exact(args, fields) {
  if (!args || ![Object.prototype, null].includes(Object.getPrototypeOf(args))) throw wrongArgs();
  const keys = Reflect.ownKeys(args);
  if (
    keys.length !== fields.length ||
    !fields.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(args, key) ?? {}, 'value'))
  ) {
    throw wrongArgs();
  }
}

/** All services borrow Studio's existing execution lock and conversation identities. */
export function createFriendExtensions({
  studio,
  voiceFactory,
  worldFactory = null,
  resourcesPath = process.resourcesPath,
  profileDirectory,
  pets = null,
  activitiesFactory,
  qqFactory,
  recallWorker,
  adapters = null,
} = {}) {
  const store = studio.db;
  let closed = false,
    enabled = false,
    epoch = 0,
    activity = null;
  const notify = () => {
    if (!closed && !studio.closed) studio.update();
  };
  const voice = createVoiceAdapter({
    ...(voiceFactory ? {voiceFactory} : {}),
    onChange: notify,
  });
  const world = worldFactory?.(studio, {resourcesPath, profileDirectory});
  const activities = activitiesFactory?.(studio),
    qq = qqFactory?.(studio);
  if (adapters) {
    adapters.register(voice);
    if (world && typeof world.health === 'function') adapters.register(world);
    if (qq && typeof qq.health === 'function') adapters.register(qq);
    if (recallWorker && typeof recallWorker.health === 'function') adapters.register(recallWorker);
  }
  // A previously closed primary conversation must not prevent the app from starting.
  let share;
  try {
    share = createFriendCoreShare(studio);
  } catch (error) {
    if (!['CORE_SHARE_SCOPE', 'TURN_SCOPE'].includes(error.code)) throw error;
  }

  const conversation = prepareRead(
    store.db,
    `SELECT c.id, c.scene_id, s.state
    FROM conversations c JOIN scenes s ON s.id=c.scene_id
    WHERE c.role_id=? AND c.id=? AND c.channel='desktop' AND c.room='desktop' AND s.kind='private'`
  );
  const messageSource = prepareRead(
    store.db,
    `SELECT s.id FROM messages m JOIN content_sources s
    ON s.ref_id=m.id AND s.kind='message' AND s.role_id=m.role_id
    WHERE m.id=? AND m.role_id=? AND m.room='desktop' AND m.speaker='assistant'
      AND m.source NOT IN ('memory-proposal', 'story-draft') AND s.conversation_id=?`
  );

  function scopeFor(args) {
    if (!id(args.roleId) || !id(args.conversationId)) throw wrongScope();
    const scope = conversation.get(args.roleId, args.conversationId);
    if (!scope || scope.state !== 'active') throw wrongScope();
    try {
      studio.turns.bind({roleId: args.roleId, conversationId: args.conversationId});
    } catch (error) {
      if (error.code === 'TURN_SCOPE') throw wrongScope();
      throw error;
    }
    return scope;
  }

  function assertAllowed(job) {
    if (closed || studio.closed) throw failure('EXTENSION_CLOSED', '当前接入已经停止。');
    store.assertExternalAllowed();
    if (!job.scope) return;
    const scope = scopeFor(job.scope);
    const runtime = store.runtime;
    if (
      runtime.control('platform', 'all').paused ||
      runtime.control('role', job.scope.roleId).paused ||
      runtime.control('scene', scope.scene_id).paused
    ) {
      throw failure('VOICE_PAUSED', '先恢复当前会话的运行，再使用语音。');
    }
    if (job.kind === 'speak') {
      const found = messageSource.get(job.messageId, job.scope.roleId, job.scope.conversationId);
      if (!found) throw wrongScope();
      const line = store.memory.readSourceForContext(job.scope.roleId, 'desktop', found.id);
      if (line.kind !== 'message' || line.speaker !== 'role:' + job.scope.roleId) throw wrongScope();
      const text = [...line.body.trim()].slice(0, FRIEND_VOICE_MAX_TEXT).join('');
      if (!text) throw wrongScope();
      return text;
    }
  }

  async function stop(disable = false) {
    epoch++;
    if (disable) enabled = false;
    try {
      await voice.stop();
    } finally {
      notify();
    }
  }

  // Source changes, safe mode and global/role pauses stop this owned child.
  const onChange = () => {
    if (!activity || activity.invalidated || closed) return;
    try {
      assertAllowed(activity);
    } catch {
      activity.invalidated = true;
      void stop().catch(() => {});
    }
  };
  studio.on('change', onChange);

  function petState() {
    if (!pets) return null;
    const status = pets.status();
    return {
      ...status,
      selected: 'desktop',
      active: status.visible ? 'desktop' : null,
      available: {desktop: true},
    };
  }

  function state() {
    return {
      voice: {...voice.status(), enabled},
      share: share?.state() ?? null,
      shareScope: share?.scope ?? null,
      world: world?.status() ?? null,
      pets: petState(),
      activities: activities?.status() ?? null,
      qq: qq?.status() ?? null,
      recall: recallWorker ? {available: recallWorker.available} : null,
    };
  }

  async function useVoice(kind, args) {
    const scope = kind === 'enable' ? null : {roleId: args.roleId, conversationId: args.conversationId};
    exact(
      args,
      scope ? (kind === 'speak' ? ['roleId', 'conversationId', 'messageId'] : ['roleId', 'conversationId']) : []
    );
    if (kind !== 'enable' && !enabled) throw failure('VOICE_DISABLED', '先在设置的「接入」里启用本次语音。');
    if (kind === 'speak' && !id(args.messageId)) throw wrongScope();
    if (activity) throw failure('VOICE_BUSY', '请等本次语音结束，或先停止。');
    const job = {scope, kind, messageId: args.messageId};
    const text = assertAllowed(job);
    const started = epoch;
    activity = job;
    try {
      const value =
        kind === 'enable' ? await voice.probe() : kind === 'listen' ? await voice.listen() : await voice.speak({text});
      if (started !== epoch || closed) throw failure('VOICE_STOPPED', '本次语音已停止。');
      assertAllowed(job);
      if (kind === 'enable') enabled = value.recognition === 'available' || value.synthesis === 'available';
      return kind === 'listen' ? value : state().voice;
    } finally {
      activity = null;
      notify();
    }
  }

  return Object.freeze({
    handles: action =>
      actions.has(action) ||
      (!!pets && petActions.has(action)) ||
      (!!qq && qqActions.has(action)) ||
      !!activities?.handles(action),
    state,
    async invoke(action, args) {
      if (closed) throw failure('EXTENSION_CLOSED', '当前接入已经停止。');
      if (activities?.handles(action)) return activities.invoke(action, args);
      if (qq && qqActions.has(action)) {
        const method = qqActions.get(action);
        if (method === 'save') return qq.save(args);
        exact(args, method === 'reply' ? ['messageId'] : []);
        return method === 'reply' ? qq.reply(args) : qq[method]();
      }
      if (pets && petActions.has(action)) {
        exact(args, []);
        if (action === 'pets.status') return petState();
        if (action === 'pets.close') return pets.close();
        if (action === 'pets.restore') return pets.restore();
        if (action === 'pets.hideMain') return pets.hideMain();
        return pets.open();
      }
      switch (action) {
        case 'friend.voice.enable':
          return useVoice('enable', args);
        case 'friend.voice.listen':
          return useVoice('listen', args);
        case 'friend.voice.speak':
          return useVoice('speak', args);
        case 'friend.voice.stop':
          exact(args, []);
          await stop();
          return state().voice;
        case 'friend.voice.disable':
          exact(args, []);
          await stop(true);
          return state().voice;
        case 'core.share.state':
          exact(args, []);
          if (share) return share.state();
          break;
        case 'core.share.open':
          exact(args, []);
          if (share) return share.open();
          break;
        case 'core.share.stop':
          exact(args, []);
          if (share) return share.stop();
          break;
        case 'friend.world.start':
          exact(args, []);
          if (world) return world.start();
          break;
        case 'friend.world.stop':
          exact(args, []);
          if (world) return world.stop();
          break;
      }
      throw failure('EXTENSION_UNAVAILABLE', '当前资料没有可共享的原私聊。');
    },
    stopVoice: () => (activity ? stop() : Promise.resolve()),
    async close() {
      closed = true;
      enabled = false;
      epoch++;
      studio.off('change', onChange);
      const results = await Promise.allSettled(
        [voice, share, world, activities, qq, recallWorker].map(service =>
          Promise.resolve().then(() => service?.close())
        )
      );
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    },
  });
}
