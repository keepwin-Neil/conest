import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {Studio} from '../core/service.mjs';
import {IntegrationState} from '../desktop/integration-state.mjs';
import {mountHomeAway} from '../desktop/home-away-host.mjs';
import {createReviewDispatcher} from '../desktop/review-policy.mjs';

const directory = fileURLToPath(new URL('../../profiles/verify/', import.meta.url));
const settingKey = 'home.away.v1';
const platform = {type: 'platform', id: 'all'};

function fixture(t) {
  fs.mkdirSync(directory, {recursive: true});
  const library = fs.mkdtempSync(path.join(directory, 'away-host-'));
  const studio = new Studio({directory: library, vault: {async get() { throw Error('unexpected credential read'); }},
    autoEnrollNewWithdrawals: true, async model() { throw Error('unexpected model call'); }});
  let host;
  t.after(() => { host?.close(); studio.shutdown(); studio.db.close(); fs.rmSync(library, {recursive: true, force: true}); });
  const {members} = studio.family.ensure();
  const first = members.find(row => row.key === 'fish').id;
  const integration = new IntegrationState(studio);
  integration.move({roleId: first, location: '门廊'});
  const power = new EventEmitter();
  let wall = Date.parse('2026-11-24T08:29:45+08:00'), mono = 0;
  const clock = {now: () => wall, monotonic: () => mono};
  host = mountHomeAway(studio, integration, {power, clock, period: 3600000});
  const invoke = createReviewDispatcher({studio, integration, homeAway: host});
  const request = async (method, args = {}) => {
    const result = await invoke('home.away.' + method, args);
    assert.equal(result.ok, true, result.error);
    return result.value;
  };
  return {studio, integration, power, host, first, invoke, request,
    move(milliseconds, elapsed = milliseconds) { wall += milliseconds; mono += elapsed; }};
}

test('trusted review facade mounts one local heartbeat and fences sleep from live activity', async t => {
  const {studio, power, host, first, invoke, request, move} = fixture(t);
  const fresh = await request('status');
  assert.equal(fresh.active, null);
  assert(fresh.canLeave);
  assert.deepEqual((await invoke('snapshot', {})).value.integration.homeAway, fresh);
  assert.equal((await invoke('home.away.leave', {expectedRevision: fresh.revision, roleId: 'elsewhere'})).ok, false);
  const visit = (await request('leave', {expectedRevision: fresh.revision})).active;
  assert.equal(visit.roleId, first);
  assert.equal((await request('leave', {expectedRevision: fresh.revision})).active.id, visit.id);
  move(30000);
  assert.equal(host.tick(), true);
  assert.equal((await request('status')).active.liveCount, 1);
  power.emit('suspend');
  move(30_000, 0);
  assert.equal(host.tick(), false);
  move(6 * 3600_000, 0);
  power.emit('resume');
  const diary = await request('read', {visitId: visit.id});
  assert.deepEqual(diary.events.map(row => row.source), ['live', 'catchup']);
  assert.equal(diary.events[1].room, '门廊');
  assert.equal(diary.events[1].title.includes('午后'), true);
  const counts = ['messages', 'memories', 'runtime_tasks', 'model_requests', 'group_posts'];
  for (const table of counts) assert.equal(studio.db.db.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
  host.close();
  assert.equal(power.listenerCount('resume'), 0);
  assert.equal(studio.listenerCount('scope:changed'), 0);
  assert.equal((await invoke('home.away.status', {})).ok, false);
  assert.equal(studio.db.setting(settingKey).active.id, visit.id);
});

test('existing platform pause and resume skip away slots and preserve the trip', async t => {
  const {studio, power, first, request, move} = fixture(t);
  const visit = (await request('leave', {expectedRevision: 0})).active;
  studio.stopScope(platform);
  assert.equal((await request('status')).paused, true);
  move(6 * 3600_000 + 60_000);
  studio.resumeScope(platform);
  assert.equal((await request('status')).paused, false);
  assert.deepEqual((await request('read', {visitId: visit.id})).events, []);
  move(7 * 3600_000);
  power.emit('resume');
  const returned = await request('return', {visitId: visit.id});
  assert.equal(returned.active, null);
  assert.equal(returned.recent[0].roleId, first);
  assert.equal(returned.recent[0].catchupCount, 1);
  assert.equal(returned.recent[0].liveCount, 0);
  assert.deepEqual(await request('return', {visitId: visit.id}), returned);
});
