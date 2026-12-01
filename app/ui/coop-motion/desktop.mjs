import * as kit from '/kit/body.js';
import {createWhaleFigure} from './whale-figure.mjs';

const native = window.motionPet;
const stage = document.getElementById('stage');
const status = document.getElementById('status');
const roundtripButton = document.getElementById('roundtrip');
const lookButton = document.getElementById('look');
const closeButton = document.getElementById('close');
const buttons = [roundtripButton, lookButton, closeButton];
const testing = native?.testing === true;
const events = [];
const bounds = () => {
  const W = stage.clientWidth || 390,
    H = stage.clientHeight || 258;
  return {W, H, floorY: H - 42, S: Math.min(110 / 236, (H - 44) / 270)};
};
const labels = {idle: '在桌面', walk: '迈步中', run: '跑动中', drag: '被轻轻拎起', air: '正在落下', land: '落地'};
const alignTolerance = 0.08;
const alignHold = 0.06;
const turnTimeout = 1.2;
const turnPause = 0.19;
const inspectTime = 1.75;
const ipcInterval = 30;

let body,
  figure,
  roster = null,
  ready = false,
  stopped = false,
  firstDraw = false;
let previousFrame = 0,
  frameRequest = 0,
  world = 0,
  frames = 0,
  walkSequence = 0,
  route = null;
let listening = false,
  listenUntil = 0;
let press = null,
  lastCursor = null,
  hover = null,
  recentTap = null;
let buttonZones = [],
  lastGeometry = '',
  lastGeometryAt = -Infinity;

function note(kind, detail = {}) {
  if (!testing) return;
  events.push({kind, detail, t: Math.round(world * 1000)});
  if (events.length > 96) events.shift();
}

function action(kind) {
  note('action', {kind});
  try {
    Promise.resolve(native?.action(kind)).catch(error => console.error('[coop-motion] 宿主操作失败', kind, error));
  } catch (error) {
    console.error('[coop-motion] 宿主操作失败', kind, error);
  }
}

function refreshLabel() {
  if (!ready) return;
  const name = roster?.name || '小鲸鱼';
  const identity = [
    name,
    roster?.location,
    roster?.archive ? '只读归档' : '',
    roster?.paused ? '已暂停' : roster?.busy ? '正在忙' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const motion = listening
    ? '停下看你'
    : route?.phase === 'align'
      ? '转身后迈步'
      : route?.phase === 'settle' && route.index + 1 < route.targets.length
        ? '站稳再折返'
        : labels[body.layout().mode] || '在桌面';
  const description = `${identity} · ${motion}`;
  if (status.textContent !== description) status.textContent = description;
  stage.title = `${identity} · 双击打开私聊，右键查看更多`;
  stage.setAttribute('aria-label', `${name} · 打开私聊`);
  lookButton.dataset.active = String(listening);
  roundtripButton.dataset.active = String(route?.command === 'roundtrip');
}

function applyProjection(projection) {
  if (stopped || !projection || typeof projection !== 'object') return;
  const prior = roster;
  roster = {
    roleId: projection.roleId ?? null,
    name: projection.name ?? null,
    location: projection.location ?? null,
    revision: projection.revision ?? null,
    paused: projection.paused === true,
    busy: projection.busy === true,
    archive: projection.archive === true,
  };
  if (roster.paused && !prior?.paused) {
    cancelRoute('paused');
    endLook();
    clearHover();
  }
  // 同库状态只改变表情和标签。显式试走仍是本地预览，不写房间或对话。
  projectBody();
  refreshLabel();
}

function projectBody() {
  const busy = !!(roster?.busy && !roster.paused);
  body?.set({thinking: busy, thoughtShown: true, status: busy ? 'thinking' : null});
}

function endLook() {
  if (!listening) return;
  listening = false;
  body?.set({listening: false});
  refreshLabel();
}

function cancelRoute(by) {
  if (!route) return;
  const {activeWalk, command} = route;
  route = null; // stopWalk 同步发 interrupted；不会把旧路线接回去。
  if (activeWalk) body.stopWalk(activeWalk);
  note('route-cancelled', {command, by});
  refreshLabel();
}

function onBodyEvent(kind, detail) {
  note(kind, detail);
  if (route?.activeWalk && detail.walkId === route.activeWalk) {
    if (kind === 'arrived') {
      route.activeWalk = 0;
      route.phase = 'settle';
      route.nextAt = world + turnPause;
    } else if (kind === 'interrupted') {
      route = null;
    }
  }
  if (kind === 'mode' || kind === 'touch' || kind === 'arrived' || kind === 'interrupted') refreshLabel();
}

function prepareLeg() {
  const layout = body.layout();
  const target = route.targets[route.index];
  if (Math.abs(target - layout.x) < 2) {
    finishLeg();
    return;
  }
  route.target = target;
  route.direction = Math.sign(target - layout.x);
  route.phase = 'align';
  route.alignSince = world;
  route.stableSince = null;
  if (layout.facing !== route.direction) body.do('turn');
  note('prepare', {command: route.command, leg: route.index + 1, direction: route.direction, target});
  refreshLabel();
}

function finishLeg() {
  if (route.index + 1 < route.targets.length) {
    route.index++;
    prepareLeg();
    return;
  }
  note('route-done', {command: route.command, x: body.layout().x});
  route = null;
  refreshLabel();
}

function advanceRoute() {
  if (!route || route.activeWalk) return;
  if (route.phase === 'settle') {
    if (world >= route.nextAt) finishLeg();
    return;
  }
  const layout = body.layout();
  if (layout.busy || layout.pressing) return;
  const frame = figure.diagnostics?.lastFrame;
  if (
    frame?.heading === route.direction &&
    layout.facing === route.direction &&
    Number.isFinite(frame.yaw) &&
    Math.abs(frame.yaw - route.direction) <= alignTolerance
  ) {
    route.stableSince ??= world;
    if (world - route.stableSince >= alignHold) {
      const id = ++walkSequence;
      route.activeWalk = id;
      route.phase = 'walk';
      note('depart', {walkId: id, leg: route.index + 1, x: layout.x, yaw: frame.yaw, target: route.target});
      if (!body.walk(route.target, false, id)) cancelRoute('body-busy');
      refreshLabel();
    }
  } else {
    route.stableSince = null;
    if (world - route.alignSince > turnTimeout) cancelRoute('heading-not-settled');
  }
}

function walk(command) {
  if (command !== 'left' && command !== 'right' && command !== 'roundtrip') return false;
  if (!ready) return false;
  const layout = body.layout();
  if (layout.busy || layout.pressing) return false;
  cancelRoute('new-walk');
  endLook();
  clearHover(); // 候转、步行、折返期间，静止的鼠标不改变路线朝向。
  const {W} = bounds();
  const left = Math.round(W * 0.205),
    right = W - left;
  const targets =
    command === 'roundtrip' ? [layout.x <= W / 2 ? right : left, layout.x] : [command === 'left' ? left : right];
  route = {command, targets, index: 0, activeWalk: 0};
  prepareLeg();
  return true;
}

function look(by = 'look') {
  if (!ready || body.layout().pressing || body.layout().busy) return false;
  cancelRoute(by);
  listening = true;
  listenUntil = world + inspectTime;
  body.set({listening: true});
  note('listen', {by, x: body.layout().x});
  refreshLabel();
  return true;
}

function turn() {
  if (!ready || body.layout().pressing || body.layout().busy) return false;
  cancelRoute('turn');
  endLook();
  clearHover();
  return body.do('turn');
}

function onCue(value) {
  const cue = typeof value === 'string' ? value : value?.cue;
  if (cue === 'look') look();
  else if (cue === 'turn') turn();
  else walk(cue);
}

const point = (x, y) => ({x, y, t: performance.now()});
const localPoint = event => point(event.clientX, event.clientY);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const hitWhale = p => body?.layout().hit?.some(circle => distance(p, circle) < circle.r) === true;
const fromRecentTap = p => recentTap && p.t <= recentTap.until && distance(p, recentTap) <= 10;

function clearHover() {
  if (!hover) return;
  body?.pointer('leave', hover);
  hover = null;
  if (!press) stage.dataset.pointer = '';
}

function onPointer({x, y, near} = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const p = point(x, y),
    moved = lastCursor && distance(p, lastCursor) > 0.25;
  lastCursor = p;
  if (!ready || press || document.hidden) return;
  if (!near || roster?.paused) {
    clearHover();
    return;
  }
  const over = hitWhale(p);
  if (route && !(over && moved && look('pointer'))) return;
  if (moved || !hover) {
    hover = p;
    body.pointer('move', p);
  }
  const cursor = over ? 'grab' : '';
  if (stage.dataset.pointer !== cursor) stage.dataset.pointer = cursor;
}

stage.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || !ready || press) return;
  const p = localPoint(event);
  if (!hitWhale(p)) return;
  cancelRoute('press');
  endLook();
  clearHover();
  body.pointer('down', p);
  press = {id: event.pointerId, start: p, latest: p, moved: false};
  try {
    stage.setPointerCapture(event.pointerId);
  } catch {}
  stage.dataset.pointer = 'grabbing';
  publishGeometry(p.t, true);
});

stage.addEventListener('pointermove', event => {
  if (event.pointerId !== press?.id) return;
  const p = localPoint(event);
  press.latest = p;
  if (distance(p, press.start) > 6) press.moved = true;
  body.pointer('move', p);
});

function finishPress(cancel, p = press?.latest) {
  if (!press) return;
  const old = press;
  press = null;
  if (!cancel && !old.moved && distance(p, old.start) <= 6 && p.t - old.start.t < 400) {
    // Kit 的轻点可能触发小跳。保留刚才指尖的狭小区域，供系统双击时限内的第二下。
    recentTap = {...p, until: p.t + 540};
  } else {
    recentTap = null;
  }
  if (cancel)
    body.drop(p); // 失去捕获时放下，不按结束速度甩出，也不当作一次轻点。
  else body.pointer('up', p);
  body.pointer('leave', p);
  if (stage.hasPointerCapture(old.id)) stage.releasePointerCapture(old.id);
  stage.dataset.pointer = '';
  publishGeometry(performance.now(), true);
}

stage.addEventListener('pointerup', event => {
  if (event.pointerId === press?.id) finishPress(false, localPoint(event));
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  stage.addEventListener(type, event => {
    if (event.pointerId === press?.id) finishPress(true);
  });
}

stage.addEventListener('dblclick', event => {
  const p = localPoint(event);
  if (event.button !== 0 || !ready || !(hitWhale(p) || fromRecentTap(p))) return;
  recentTap = null;
  publishGeometry(p.t, true);
  action('private');
});

document.addEventListener('contextmenu', event => {
  event.preventDefault();
  const p = localPoint(event);
  if (buttons.includes(event.target.closest?.('button')) || hitWhale(p) || fromRecentTap(p)) action('menu');
});

document.addEventListener('keydown', event => {
  if (event.repeat) return;
  const menu = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
  if (menu) {
    event.preventDefault();
    action('menu');
  } else if (event.key === 'Escape') {
    if (press) finishPress(true);
    else action('close');
  } else if (event.target === stage && ready && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    action('private');
  }
});
window.addEventListener('blur', () => finishPress(true));
roundtripButton.addEventListener('click', () => walk('roundtrip'));
lookButton.addEventListener('click', () => look());
closeButton.addEventListener('click', () => action('close'));

function measureButtons() {
  buttonZones = buttons.map(button => {
    const r = button.getBoundingClientRect();
    return {kind: 'rect', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)};
  });
}

function circleZone(x, y, r) {
  return {kind: 'circle', x: Math.round(x - r), y: Math.round(y - r), w: Math.round(2 * r), h: Math.round(2 * r)};
}

function publishGeometry(now, urgent = false) {
  if (!native || (!urgent && now - lastGeometryAt < ipcInterval)) return;
  lastGeometryAt = now;
  if (recentTap && recentTap.until < now) recentTap = null;
  const circles = (body?.layout().hit ?? []).filter(hit => hit.r >= 1).map(hit => circleZone(hit.x, hit.y, hit.r));
  if (recentTap && !hitWhale(recentTap)) circles.push(circleZone(recentTap.x, recentTap.y, 10));
  const packet = {zones: [...circles, ...buttonZones], capturing: !!press};
  const key = JSON.stringify(packet);
  if (key === lastGeometry) return;
  lastGeometry = key;
  native.geometry(packet);
}

function draw(now) {
  frameRequest = 0;
  if (stopped || (ready && document.hidden)) return;
  try {
    const dt = previousFrame ? Math.min(0.05, Math.max(0.001, (now - previousFrame) / 1000)) : 1 / 60;
    previousFrame = now;
    world += dt;
    if (listening && world >= listenUntil) endLook();
    const steps = Math.ceil(dt / 0.014);
    for (let i = 0; i < steps; i++) body.step(dt / steps, i === steps - 1);
    frames++;
    advanceRoute();
    publishGeometry(now);
    if (firstDraw && !ready) {
      // 第一帧已交给 Chromium 绘制，宿主此时才显示透明窗。
      ready = true;
      status.dataset.mode = 'quiet';
      roundtripButton.disabled = lookButton.disabled = false;
      refreshLabel();
      action('ready');
    }
    firstDraw = true;
    frameRequest = requestAnimationFrame(draw);
  } catch (error) {
    fail(error);
  }
}

function ensureFrame() {
  if (!frameRequest && body && !stopped) frameRequest = requestAnimationFrame(draw);
}

window.addEventListener('resize', () => {
  if (stopped) return;
  body?.resize();
  measureButtons();
  ensureFrame();
});

document.addEventListener('visibilitychange', () => {
  if (stopped || !ready) return;
  if (document.hidden) {
    finishPress(true);
    cancelRoute('hidden');
    endLook();
    clearHover();
    lastCursor = null;
  } else {
    previousFrame = 0;
    ensureFrame();
  }
});

function dispose() {
  stopped = true;
  ready = false;
  cancelAnimationFrame(frameRequest);
  if (body) body.dispose();
  else figure?.dispose();
  body = figure = null;
}
window.addEventListener('pagehide', dispose, {once: true});

function fail(error) {
  console.error('[coop-motion] 角色载入或绘制失败', error);
  dispose();
  status.dataset.mode = 'error';
  status.textContent = '小鲸鱼载入失败';
  roundtripButton.disabled = lookButton.disabled = true;
  action('error');
}

function sample(withImage = false) {
  const layout = body?.layout();
  const d = figure?.diagnostics;
  if (!layout || !d?.lastFrame) return null;
  const {yaw, heading, scaleX, feet} = d.lastFrame;
  const canvas = stage.querySelector('canvas');
  const holder = canvas?.closest('foreignObject');
  const group = holder?.parentNode;
  const matrix = group?.getCTM();
  const result = {
    x: layout.x,
    facing: layout.facing,
    mode: layout.mode,
    yaw,
    heading,
    scaleX,
    feet,
    listening,
    rigFrames: d.rigFrames,
    backend: d.backend,
    xScale: matrix ? Math.hypot(matrix.a, matrix.b) : null,
    xSign: matrix ? Math.sign(matrix.a * matrix.d - matrix.b * matrix.c) : null,
  };
  if (withImage === true && matrix && canvas) {
    const target = document.createElement('canvas');
    target.width = stage.clientWidth;
    target.height = stage.clientHeight;
    const ctx = target.getContext('2d');
    ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    ctx.drawImage(
      canvas,
      holder.x.baseVal.value,
      holder.y.baseVal.value,
      holder.width.baseVal.value,
      holder.height.baseVal.value
    );
    result.png = target.toDataURL('image/png');
  }
  return result;
}

if (testing)
  window.motionCheck = Object.freeze({
    state: () => ({
      ready,
      frames,
      layout: body?.layout() ?? null,
      diagnostics: figure?.diagnostics ?? null,
      roster,
      listening,
      route: route ? {...route, targets: route.targets.slice()} : null,
      events: events.slice(),
    }),
    walk,
    look: () => look(),
    turn,
    sample,
  });

async function init() {
  if (!native) throw new Error('找不到 motionPet 宿主桥');
  let liveUpdates = 0;
  native.onState(next => {
    liveUpdates++;
    applyProjection(next);
  });
  native.onPointer(onPointer);
  native.onCue(onCue);
  const readAt = liveUpdates;
  const initial = await native.read();
  if (readAt === liveUpdates) applyProjection(initial);
  if (stopped) return;
  figure = await createWhaleFigure({
    kit,
    assetBase: new URL('./art/', location.href).href,
    getFacing: () => body?.layout().facing || 1,
    getInspecting: () => listening,
  });
  if (stopped) {
    figure.dispose();
    figure = null;
    return;
  }
  body = kit.createBody(
    {root: stage, bounds, start: {x: Math.round(bounds().W * 0.295), facing: 1}, emit: onBodyEvent, sound: () => {}},
    {figure}
  );
  body.set({roam: 'off'});
  projectBody();
  measureButtons();
  ensureFrame();
}

void init().catch(error => {
  if (!stopped) fail(error);
});
