import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {prepareReviewPaths, openReviewProfile} from '../desktop/review-profile.mjs';
import {createReviewDispatcher} from '../desktop/review-policy.mjs';
import {IntegrationState} from '../desktop/integration-state.mjs';

const draftsEnd = fileURLToPath(new URL('../../profiles/verify', import.meta.url));
const fixtureKey = 'local-synthetic-review-key';
const storage = {
  async isAsyncEncryptionAvailable() { return true; },
  async encryptStringAsync(value) {
    assert.equal(value, fixtureKey);
    return Buffer.from('synthetic sealed credential');
  },
  async decryptStringAsync(bytes) {
    assert.equal(bytes.toString(), 'synthetic sealed credential');
    return {result: fixtureKey};
  }
};

function fixture(t) {
  fs.mkdirSync(draftsEnd, {recursive: true});
  const sandbox = fs.mkdtempSync(path.join(draftsEnd, 'review-policy-'));
  const local = openReviewProfile(prepareReviewPaths(sandbox), {
    storage,
    async model({messages}) {
      assert.ok(messages.some(message => message.role === 'user'));
      return {answer: '独立测试的合成回执。', usage: {prompt_tokens: 10, completion_tokens: 8}};
    }
  });
  t.after(() => { local.close(); fs.rmSync(sandbox, {recursive: true, force: true}); });
  const {studio} = local;
  const invoke = createReviewDispatcher({studio, integration: new IntegrationState(studio)});
  const roleId = studio.family.record().members.find(member => member.key === 'fish').id;
  const model = {roleId, model: 'synthetic-review', authMode: 'bearer', provider: 'review-test'};
  return {studio, invoke, roleId, model};
}

function success(response) {
  assert.equal(response.ok, true, response.error);
  return response.value;
}

test('the review facade keeps a saved key at its configured model endpoint', async t => {
  const {studio, invoke, roleId, model} = fixture(t);
  const first = success(await invoke('model.save', {...model, baseUrl: 'https://first.review.invalid/v1', key: fixtureKey}));
  assert.equal(first.hasCredential, true);
  assert.equal(Object.hasOwn(first, 'credentialRef'), false);
  const firstRef = studio.db.modelConfig(roleId).credentialRef;
  assert.ok(firstRef);
  const same = success(await invoke('model.save', {...model, baseUrl: 'https://first.review.invalid/v1/chat/completions', model: 'other-review-model'}));
  assert.equal(same.hasCredential, true);
  assert.equal(studio.db.modelConfig(roleId).credentialRef, firstRef);
  const changed = success(await invoke('model.save', {...model, baseUrl: 'https://second.review.invalid/v1'}));
  assert.equal(changed.status, 'needs_credentials');
  assert.equal(changed.hasCredential, false);
  assert.equal(studio.db.modelConfig(roleId).credentialRef, null);
  const explicit = success(await invoke('model.save', {...model, baseUrl: 'https://third.review.invalid/v1', key: fixtureKey}));
  assert.equal(explicit.hasCredential, true);
  assert.notEqual(studio.db.modelConfig(roleId).credentialRef, firstRef);
  assert.equal(JSON.stringify(await invoke('snapshot', {})).includes(fixtureKey), false);
});

test('the review facade routes text turns only through their verified personal conversation', async t => {
  const {studio, invoke, roleId, model} = fixture(t);
  success(await invoke('model.save', {...model, baseUrl: 'http://127.0.0.1:38471/v1', authMode: 'none'}));
  const room = 'desktop';
  const first = success(await invoke('history', {roleId, room}));
  const scope = {roleId, room, conversationId: first.conversation.id};
  assert.equal(first.messages.length, 0);
  const input = {...scope, submissionId: 'review-text-once', text: '这封测试来信只保存一次。'};
  assert.equal((await invoke('review.turn.submit', {...input, conversationId: 'other-private-chat'})).code, 'TURN_SCOPE');
  const a = success(await invoke('review.turn.submit', input));
  const b = success(await invoke('review.turn.submit', input));
  assert.equal(a.turnId, b.turnId);
  assert.equal(b.reused, true);
  assert.equal((await invoke('review.turn.submit', {...input, text: '另一个正文'})).code, 'SUBMISSION_CONFLICT');
  await studio.runner.pending.get(a.turnId);
  const result = success(await invoke('review.turn.read', {...scope, turnId: a.turnId}));
  assert.equal(result.state, 'completed');
  assert.equal(result.reply.text, '独立测试的合成回执。');
  assert.equal(success(await invoke('history', {roleId, room})).messages.length, 2);
  assert.equal(studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n, 1);
  assert.equal((await invoke('family.mode', {mode: 'preview'})).code, 'REVIEW_COMMAND');
  assert.equal(success(await invoke('family.view', {mode: 'preview'})).mode, 'model');
  assert.equal((await invoke('account.connect', {})).code, 'REVIEW_COMMAND');
  assert.equal((await invoke('runtime.budget', {policy: {automatic: true}})).code, 'REVIEW_ARGUMENTS');
});

test('safe mode protects direct review facade operations and retains bounded reads', async t => {
  const {studio, roleId, model} = fixture(t);
  const integration = new IntegrationState(studio);
  const direct = [];
  const invoke = createReviewDispatcher({studio, integration,
    homeAway: {status: () => ({revision: 8}), invoke(action) { direct.push(action); return {records: []}; }},
    pets: {status: () => ({open: false}), close() { direct.push('pets.close'); return {open: false}; }},
    dialog: {showOpenDialog: async () => ({canceled: true})},
  });
  await invoke('model.save', {...model, baseUrl: 'https://review.invalid/v1', authMode: 'none'});
  const scope = {roleId, room: 'desktop', conversationId: success(await invoke('history', {roleId})).conversation.id};
  const turn = success(await invoke('review.turn.submit', {...scope, submissionId: 'before-safe-mode', text: '合成来信'}));
  await studio.runner.pending.get(turn.turnId);
  assert.equal(success(await invoke('safe.enter', {reason: '合成测试'})).active, true);
  for (const [action, args] of [
    ['integration.move', {roleId, location: '女儿房'}], ['integration.appearance', {whale: true}],
    ['home.away.leave', {}], ['home.away.return', {}], ['pets.open', {}],
    ['review.turn.submit', {...scope, submissionId: 'blocked-safe-mode', text: '不应提交'}],
    ['group.intro.preview', {}], ['maintenance.restore', {}],
  ]) assert.equal((await invoke(action, args)).code, 'SAFE_MODE', action);
  assert.deepEqual(direct, []);
  assert.equal(success(await invoke('integration.view', {})).revision, 0);
  assert.equal(success(await invoke('snapshot', {})).safe.active, true);
  assert.equal(success(await invoke('review.turn.status', {...scope, turnId: turn.turnId})).state, 'completed');
  assert.equal(success(await invoke('review.turn.read', {...scope, turnId: turn.turnId})).reply.status, 'available');
  assert.deepEqual(success(await invoke('home.away.read', {})), {records: []});
  assert.equal(success(await invoke('pets.close', {})).open, false);
  assert.deepEqual(success(await invoke('review.backup.open', {})), {cancelled: true});
  assert.deepEqual(direct, ['home.away.read', 'pets.close']);
  assert.equal(studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n, 1);
  assert.equal(success(await invoke('safe.exit', {})).active, false);
  assert.equal(success(await invoke('integration.move', {roleId, location: '女儿房'})).revision, 1);
});
