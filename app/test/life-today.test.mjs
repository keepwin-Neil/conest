import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Studio} from '../core/service.mjs';
import {createLifeDays} from '../core/life-days.mjs';
import {createLifeToday, dayPeriod} from '../core/life-today.mjs';
import {fakeVault} from './fake-vault.mjs';

const local = timestamp => Date.parse(timestamp + '+08:00');

function fixture(t, start) {
  t.mock.timers.enable({apis: ['Date'], now: local(start)});
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conest-life-today-'));
  const vault = fakeVault();
  const studio = new Studio({
    directory: path.join(root, 'library'),
    vault,
    autoEnrollNewWithdrawals: true,
    now: () => Date.now(),
    async model() {
      assert.fail('今天视图不应调用模型');
    },
    connectorFactory() {
      assert.fail('Unexpected connector');
    },
  });
  vault.bind(studio.db);
  t.after(() => {
    studio.shutdown();
    studio.db.close();
    studio.db.executionLock.close();
    fs.rmSync(root, {recursive: true, force: true});
  });
  const stateCalls = [];
  const state = {
    view(args) {
      stateCalls.push(args);
      return {goal: null, mood: null, summary: '此刻没有可核对的惦记。', canControl: false, habit: null};
    },
  };
  const days = createLifeDays(studio);
  let awayStatus = {active: null};
  const homeAway = {status: () => awayStatus};
  const today = createLifeToday(studio, {state, days, homeAway});
  return {
    studio,
    today,
    stateCalls,
    setAway: value => (awayStatus = value),
    role: (name = '合成伙伴') => studio.saveRole({name, persona: '合成验收。'}).id,
    add: (roleId, content) => studio.db.addMessage(roleId, 'desktop', 'user', content, 'desktop'),
    advance: timestamp => t.mock.timers.setTime(local(timestamp)),
    changes: () => studio.db.db.prepare('SELECT total_changes() AS n').get().n,
  };
}

test('时段按北京时间划分，只是界面称呼', () => {
  const cases = [
    ['2026-12-09T00:30:00', 'night'],
    ['2026-12-09T05:00:00', 'morning'],
    ['2026-12-09T09:00:00', 'forenoon'],
    ['2026-12-09T12:00:00', 'noon'],
    ['2026-12-09T14:00:00', 'afternoon'],
    ['2026-12-09T18:00:00', 'evening'],
    ['2026-12-09T23:30:00', 'night'],
  ];
  for (const [at, id] of cases) assert.equal(dayPeriod(local(at)).id, id, at);
});

test('今天只收今天已核对的记录，带上住处、离家和生活状态，且只读', t => {
  const f = fixture(t, '2026-12-08T22:00:00');
  const roleId = f.role();
  f.add(roleId, '昨天晚上的话');
  f.advance('2026-12-09T08:00:00');
  const todayMessage = f.add(roleId, '今天早上的话');
  f.advance('2026-12-09T15:00:00');
  const before = f.changes();
  const view = f.today.view({roleId});
  assert.equal(view.date, '2026-12-09');
  assert.equal(view.period.id, 'afternoon');
  assert.deepEqual(
    view.items.map(item => item.messageId),
    [todayMessage]
  );
  assert.equal(view.empty, false);
  assert.deepEqual(view.whereabouts, {place: 'home', placeName: '小屋', room: 'living', roomName: '客厅'});
  assert.equal(view.away, null);
  assert.equal(view.state.goal, null);
  assert.deepEqual(f.stateCalls.at(-1), {roleId});
  assert.equal(f.changes(), before);

  f.setAway({active: {id: 'visit-1', roleId, startedAt: '2026-12-09T06:00:00.000Z', days: 0}});
  assert.deepEqual(f.today.view({roleId}).away, {id: 'visit-1', startedAt: '2026-12-09T06:00:00.000Z', days: 0});
  f.setAway({active: {id: 'visit-2', roleId: 'someone-else', startedAt: '2026-12-09T06:00:00.000Z', days: 0}});
  assert.equal(f.today.view({roleId}).away, null);
});

test('今天视图严格校验参数', t => {
  const f = fixture(t, '2026-12-09T10:00:00');
  const roleId = f.role();
  for (const bad of [null, {}, {roleId: ''}, {roleId, extra: 1}, {roleId: 'a b'}]) {
    assert.throws(() => f.today.view(bad), {code: 'LIFE_TODAY_ARGUMENTS'});
  }
  assert.throws(() => createLifeToday(f.studio, {}), TypeError);
});
