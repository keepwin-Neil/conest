import {createHash, randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {assertExecutionLock} from './executor-lock.mjs';
import {transaction} from './role-models.mjs';
import {isPrivateCandidate} from './offline-environment.mjs';

const KEY = 'home.away.v1';
const DAY = 86_400_000;
// The original home's Asia/Shanghai clock uses China Standard Time (UTC+08:00).
const SHANGHAI = 8 * 3_600_000;
const WINDOW = 14 * DAY;
const SLOTS = [8 * 60 + 30, 14 * 60 + 30, 21 * 60].map(minutes => minutes * 60_000);
const RECENT_LIMIT = 5;
const MAX_BYTES = 48 * 1024;
const LIVE_GAP = 45_000; // A 30-second heartbeat, with limited scheduling jitter.
const LIVE_DRIFT = 2_000;
const MAX_WALL = Date.UTC(9999, 11, 31) - DAY;
const ROOMS = ['厨房', '客厅', '走廊', '女儿房', '主卧', '门廊', '浴室'];
const DEFAULT_ROOM = '客厅';
const BOOK = '窗边小事';
const BOOK_PAGES = 120;
const ISO = time => new Date(time).toISOString();
const count = n => Number.isSafeInteger(n) && n >= 0;
const wallTime = n => count(n) && n <= MAX_WALL;
const boundedText = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;
const identifier = value => boundedText(value, 160) && !/[\s\x00-\x1f\x7f]/u.test(value);
const visitUUID = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const keys = (value, fields) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const error = (code, message) => Object.assign(new Error(message), {code});
const stateError = () => error('HOME_AWAY_STATE', '离家日常的存档格式有异常，原记录已保留。');
const empty = () => ({format: 1, revision: 0, active: null, recent: []});
const visitFields = ['id', 'roleId', 'roleName', 'sceneId', 'room', 'startedAt', 'cursor', 'endedAt', 'hadClockIssue', 'gate', 'paused', 'events'];
const continuingVisitFields = [...visitFields, 'startPage'];

function validGate(gate) {
  return gate === null || (Array.isArray(gate) && gate.length === 4 && gate.every(count) && gate[0] > 0);
}

function validVisit(visit, completed) {
  const shape = keys(visit, continuingVisitFields) ? count(visit.startPage) && visit.startPage <= BOOK_PAGES : keys(visit, visitFields);
  if (!shape || !visitUUID(visit.id) || !identifier(visit.roleId) || !identifier(visit.sceneId) ||
      !boundedText(visit.roleName, 60) || !visit.roleName.trim() || !ROOMS.includes(visit.room) ||
      !wallTime(visit.startedAt) || !wallTime(visit.cursor) || visit.cursor < visit.startedAt ||
      visit.endedAt !== (completed ? visit.cursor : null) || typeof visit.hadClockIssue !== 'boolean' ||
      !validGate(visit.gate) || typeof visit.paused !== 'boolean' || (visit.gate === null && !visit.paused) ||
      !Array.isArray(visit.events) || visit.events.length > 14 * SLOTS.length) return false;
  let lastSlot = visit.startedAt;
  let lastFill = visit.startedAt;
  const through = Math.min(visit.cursor, visit.startedAt + WINDOW);
  return visit.events.every(event => {
    if (!keys(event, ['at', 'filledAt', 'source']) || !wallTime(event.at) || !wallTime(event.filledAt) ||
        event.at <= lastSlot || event.at > through || !SLOTS.includes((event.at + SHANGHAI) % DAY) ||
        event.filledAt < event.at || event.filledAt < lastFill || event.filledAt > visit.cursor ||
        (event.source !== 'catchup' && (event.source !== 'live' || event.filledAt - event.at > LIVE_GAP))) return false;
    lastSlot = event.at;
    lastFill = event.filledAt;
    return true;
  });
}

function load(db) {
  const row = db.prepare('SELECT CASE WHEN length(CAST(value AS BLOB)) <= ? THEN value END AS value FROM settings WHERE key=?').get(MAX_BYTES, KEY);
  if (!row) return empty();
  if (typeof row.value !== 'string') return null;
  let state;
  try { state = JSON.parse(row.value); } catch { return null; }
  if (!keys(state, ['format', 'revision', 'active', 'recent']) || state.format !== 1 || !count(state.revision) ||
      state.revision >= Number.MAX_SAFE_INTEGER || !Array.isArray(state.recent) || state.revision % 2 !== Number(state.active !== null) ||
      state.recent.length !== Math.min(RECENT_LIMIT, Math.floor(state.revision / 2)) ||
      (state.active !== null && !validVisit(state.active, false))) return null;
  const ids = new Set(state.active ? [state.active.id] : []);
  let newerStart = state.active?.startedAt ?? Infinity;
  for (const visit of state.recent) {
    if (!validVisit(visit, true) || ids.has(visit.id) || visit.endedAt > newerStart) return null;
    ids.add(visit.id);
    newerStart = visit.startedAt;
  }
  return state;
}

function save(db, state) {
  const value = JSON.stringify(state);
  if (Buffer.byteLength(value) > MAX_BYTES) throw stateError();
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY, value);
}

function summary(visit) {
  const {id, roleId, roleName, startedAt, endedAt, cursor, events, hadClockIssue} = visit;
  const liveCount = events.filter(event => event.source === 'live').length;
  const elapsed = cursor - startedAt;
  return {id, roleId, roleName, startedAt: ISO(startedAt), endedAt: endedAt === null ? null : ISO(endedAt),
    days: Math.floor(elapsed / DAY), elapsedMinutes: Math.floor(elapsed / 60_000),
    liveCount, catchupCount: events.length - liveCount, truncated: elapsed > WINDOW, hadClockIssue};
}

// Format 1 stores event facts, not prose. Keep this projection (including
// variants and page progression) frozen; new rules require a new format or
// an explicit activity version so existing visits keep their original prose.
const tea = [
  '烧了一壶水，泡好茶，把茶杯放到窗边。',
  '给自己泡了杯淡茶，等热气散一点再喝。',
  '温过茶杯，泡了一小壶茶，把茶叶罐收回原处。',
];
const evening = [
  {room: '客厅', title: '晚间收拾', text: '把桌上的杯垫摆齐，留了一盏小灯。'},
  {room: '女儿房', title: '晚间休息', text: '拍平枕头，把灯调暗，歇了一会儿。'},
  {room: '厨房', title: '晚间收拾', text: '把茶杯洗净放回架上，顺手擦干了台面。'},
];

function detail(visit) {
  let page = visit.startPage ?? 0;
  const events = visit.events.map(({at, filledAt, source}) => {
    const slot = ISO(at + SHANGHAI).slice(0, 16);
    const id = `${visit.id}:${slot}`;
    const seed = createHash('sha256').update(id).digest().readUInt32BE(0);
    let activity;
    switch ((at + SHANGHAI) % DAY) {
      case SLOTS[0]:
        activity = {room: '厨房', title: '早间泡茶', text: tea[seed % tea.length]};
        break;
      case SLOTS[1]: {
        const room = ['客厅', '女儿房', '门廊'].includes(visit.room) ? visit.room : (seed % 2 ? '客厅' : '女儿房');
        if (page === BOOK_PAGES) {
          activity = {room, title: `午后翻看《${BOOK}》`, text: `翻了翻已经读完的《${BOOK}》，合上书，歇了一会儿。`};
        } else {
          const first = page + 1;
          page = Math.min(BOOK_PAGES, page + 2 + seed % 3);
          activity = {room, title: `午后读《${BOOK}》`, text: `把小屋里的《${BOOK}》翻到第 ${first} 页，读到第 ${page} 页，把书签夹了进去。`};
        }
        break;
      }
      default:
        activity = evening.find(entry => entry.room === visit.room) ?? evening[seed % evening.length];
    }
    return {id, slot, at: ISO(at), filledAt: ISO(filledAt), ...activity, source};
  });
  const bookmark = page === 0 ? null : {title: BOOK, page, text: page === BOOK_PAGES ?
    `《${BOOK}》读到了最后一页，书签夹在第 ${page} 页。` : `《${BOOK}》的书签夹在第 ${page} 页。`};
  return {...summary(visit), events, bookmark};
}

// Read the settings row on its existing connection. No writable Store or
// executor is opened here; recovery copies never expose an unfinished visit.
export function readHomeAwayArchive(db) {
  const recent = load(db.db ?? db)?.recent ?? [];
  return {recent: recent.map(summary), latest: recent.length ? detail(recent[0]) : null};
}

function slotsAfter(visit, wall, source) {
  const through = Math.min(wall, visit.startedAt + WINDOW);
  if (through <= visit.cursor) return [];
  const events = [];
  let day = Math.floor((visit.cursor + SHANGHAI) / DAY) * DAY - SHANGHAI;
  for (; day <= through; day += DAY) {
    for (const offset of SLOTS) {
      const at = day + offset;
      if (at > visit.cursor && at <= through) events.push({at, filledAt: wall, source});
    }
  }
  return events;
}

const sameGate = (a, b) => a === b || (a !== null && b !== null && a.every((epoch, index) => epoch === b[index]));

function settle(visit, context, wall, source) {
  const {gate, paused} = context;
  const stable = !paused && !visit.paused && sameGate(visit.gate, gate);
  const clockIssue = wall === null || wall < visit.cursor;
  const hadClockIssue = visit.hadClockIssue || clockIssue;
  const cursor = clockIssue ? visit.cursor : wall;
  if (cursor === visit.cursor && hadClockIssue === visit.hadClockIssue && paused === visit.paused && sameGate(visit.gate, gate)) return visit;
  // Epoch changes fence the interval even if both toggles happened between
  // ticks. The hosts bracket each toggle, so usually only its boundary is lost.
  const added = stable && !clockIssue ? slotsAfter(visit, cursor, source) : [];
  const events = added.length ? [...visit.events, ...added] : visit.events;
  return {...visit, cursor, hadClockIssue, gate, paused, events};
}

export function createHomeAway(studio, {roomFor = () => null, now = () => studio.db.now(), monotonic = () => performance.now()} = {}) {
  const store = studio.db;
  const db = store.db;
  let previousTick = null;
  const readWall = () => { const value = now(); return wallTime(value) ? value : null; };
  const readMono = () => { const value = monotonic(); return Number.isFinite(value) && value >= 0 ? value : null; };
  const isolated = () => !!(store.recoveryStatus()?.isolated || store.setting('offline.profile', null) && !isPrivateCandidate(store));
  const readOnly = () => store.setting('safe.mode',null)?.active===true;
  // Do not recreate activity in the protected interval when the user exits it.
  let resumeNeedsFence = readOnly();
  const own = () => {
    if (studio.closed) throw error('HOME_AWAY_CLOSED', '程序正在退出。');
    assertExecutionLock(store.executionLock, store.directory);
    if (db.isTransaction) throw error('HOME_AWAY_BUSY', '正在提交其他资料，请稍后再试。');
  };

  function context(state) {
    if (studio.closed) return {binding: null, isolated: true, paused: true, gate: null};
    const profile = isolated();
    const home = studio.family.record();
    const roleId = home?.members.find(member => member.key === 'fish')?.id;
    const sceneId = home?.model;
    const bound = identifier(roleId) && identifier(sceneId) && sceneId !== home.preview ? db.prepare(`
      SELECT r.name, s.version, s.state FROM roles r
      JOIN scenes s ON s.id=? AND s.kind='family'
      JOIN group_spaces g ON g.scene_id=s.id AND g.channel='desktop-group'
      JOIN scene_members m ON m.scene_id=s.id AND m.principal='role:'||r.id AND m.state='active'
      WHERE r.id=? AND NOT EXISTS(SELECT 1 FROM simulation_groups x WHERE x.scene_id=s.id)
    `).get(sceneId, roleId) : null;
    const binding = bound && boundedText(bound.name, 60) && bound.name.trim() ? {roleId, roleName: bound.name, sceneId} : null;
    const matched = binding && (!state?.active || state.active.roleId === roleId && state.active.sceneId === sceneId);
    const platform = store.runtime.control('platform', 'all');
    const role = matched ? store.runtime.control('role', roleId) : null;
    const scene = matched ? store.runtime.control('scene', sceneId) : null;
    const gate = matched ? [bound.version, platform.epoch, role.epoch, scene.epoch] : null;
    const barred = profile || readOnly() || (matched && (store.turnOrderStatus().externalBlocked || store.withdrawals.status({refresh: false}).blocked));
    const paused = !!(barred || platform.paused || role?.paused || scene?.paused ||
      (matched && (bound.state !== 'active' || !validGate(gate))) || (state?.active && !matched));
    return {binding, isolated: profile, paused, gate: validGate(gate) ? gate : null};
  }

  function show(state, policy, wall) {
    const active = policy.isolated ? null : state?.active;
    const watermark = active?.cursor ?? state?.recent[0]?.endedAt;
    const clockIssue = !policy.isolated && (wall === null || watermark !== undefined && wall < watermark);
    const available = !!(state && policy.binding && !policy.isolated);
    const warning = !state ? stateError().message : policy.isolated ? '这份资料只保留已结束的离家片段。' :
      !policy.binding ? '请先在小屋确认小鲸鱼的家庭席位。' : null;
    return {revision: state?.revision ?? 0, active: active ? summary(active) : null,
      recent: state?.recent.map(summary) ?? [], paused: !state || policy.paused, clockIssue,
      canLeave: available && !policy.paused && !active && !clockIssue, roleName: policy.binding?.roleName ?? null,
      available, warning};
  }

  function status() {
    const state = studio.closed ? empty() : load(db);
    return show(state, context(state), readWall());
  }

  let lastVisible = JSON.stringify(status());
  function announce(view) {
    const signature = JSON.stringify(view);
    const changed = signature !== lastVisible;
    lastVisible = signature;
    return changed;
  }

  function request(input, key, allowed) {
    if (!keys(input, [key]) || !allowed(input[key])) throw error('HOME_AWAY_ARGUMENTS', '离家日常请求参数无效，请刷新后重试。');
    return input[key];
  }

  function mutate(op) {
    own();
    store.assertWritable('推进离家日常');
    const result = transaction(db, () => {
      const state = load(db);
      if (!state) throw stateError();
      const wall = readWall();
      const policy = context(state);
      const next = op(state, policy, wall);
      if (!next) return {changed: false, view: show(state, policy, wall)};
      save(db, next);
      return {changed: true, view: show(next, context(next), wall)};
    });
    if (result.changed) {
      previousTick = null;
      resumeNeedsFence = false;
      announce(result.view);
    }
    return result.view;
  }

  function leave(input) {
    const revision = request(input, 'expectedRevision', count);
    return mutate((state, policy, wall) => {
      if (state.active || revision !== state.revision) return null;
      if (policy.isolated) throw error('HOME_AWAY_PROFILE', '请在普通共栖资料中开启离家日常。');
      if (!policy.binding) throw error('HOME_AWAY_BINDING', '请先在小屋确认小鲸鱼的家庭席位。');
      if (policy.paused) throw error('HOME_AWAY_PAUSED', '小屋日常已暂停，请检查当前运行范围。');
      if (wall === null || wall < (state.recent[0]?.endedAt ?? 0)) throw error('HOME_AWAY_CLOCK', '本机时钟有异常，请校准后再开启离家日常。');
      if (state.revision > Number.MAX_SAFE_INTEGER - 2) throw stateError();
      const {roleId, sceneId} = policy.binding;
      const previous = state.recent.find(visit => visit.roleId === roleId && visit.sceneId === sceneId);
      const startPage = previous ? detail(previous).bookmark?.page ?? 0 : 0;
      // The host may relay the location or the original IntegrationState.view().
      const snapshot = roomFor(roleId);
      const location = typeof snapshot === 'string' ? snapshot : Array.isArray(snapshot?.residents) ?
        snapshot.residents.find(resident => resident?.roleId === roleId)?.location : null;
      const active = {id: randomUUID(), ...policy.binding, room: ROOMS.includes(location) ? location : DEFAULT_ROOM,
        startedAt: wall, cursor: wall, endedAt: null, hadClockIssue: false, gate: policy.gate, paused: false, startPage, events: []};
      return {...state, revision: state.revision + 1, active};
    });
  }

  function returnHome(input) {
    const id = request(input, 'visitId', identifier);
    return mutate((state, policy, wall) => {
      if (state.active?.id !== id) return null;
      if (policy.isolated) throw error('HOME_AWAY_PROFILE', '这份资料只保留已结束的离家片段。');
      // A return action is not a heartbeat. Any slot this call settles is a supplement.
      const visit = settle(resumeNeedsFence?{...state.active,paused:true}:state.active, policy, wall, 'catchup');
      return {...state, revision: state.revision + 1, active: null,
        recent: [{...visit, endedAt: visit.cursor}, ...state.recent].slice(0, RECENT_LIMIT)};
    });
  }

  function read(input) {
    const id = request(input, 'visitId', identifier);
    if (studio.closed) return null;
    const state = load(db);
    const visit = state?.active?.id === id && !isolated() ? state.active : state?.recent.find(entry => entry.id === id);
    return visit ? detail(visit) : null;
  }

  function tick() {
    if (studio.closed || db.isTransaction) { previousTick = null; return false; }
    const wall = readWall();
    const state = load(db);
    if (!state?.active || isolated() || readOnly()) {
      previousTick = null;
      if(readOnly())resumeNeedsFence=true;
      return announce(show(state, context(state), wall));
    }
    own();
    const mono = readMono();
    const {nextTick, view} = transaction(db, () => {
      const current = load(db);
      const policy = context(current);
      const visit = current?.active;
      if (!visit || policy.isolated) return {nextTick: null, view: show(current, policy, wall)};
      const running = !policy.paused && wall !== null && wall >= visit.cursor && mono !== null;
      let source = 'catchup';
      if (running && previousTick?.id === visit.id && previousTick.wall === visit.cursor && sameGate(previousTick.gate, policy.gate)) {
        const dw = wall - previousTick.wall;
        const dm = mono - previousTick.mono;
        if (dw > 0 && dm > 0 && dw <= LIVE_GAP && dm <= LIVE_GAP && Math.abs(dw - dm) <= LIVE_DRIFT) source = 'live';
      }
      const active = settle(resumeNeedsFence?{...visit,paused:true}:visit, policy, wall, source);
      const updated = active === visit ? current : {...current, active};
      if (updated !== current) save(db, updated);
      return {nextTick: running ? {id: visit.id, wall, mono, gate: policy.gate} : null, view: show(updated, policy, wall)};
    });
    resumeNeedsFence=false;
    previousTick = nextTick;
    return announce(view);
  }

  // An OS suspend/resume notice interrupts only the local execution evidence.
  const interrupt = () => { previousTick = null; };
  const fence = () => { resumeNeedsFence=true;interrupt(); };
  return Object.freeze({status, leave, returnHome, read, tick, interrupt, fence});
}
