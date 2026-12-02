import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Studio} from '../core/service.mjs';
import {createCoreTurnApi} from '../core/core-turn-api.mjs';
import {enterSafeMode} from '../core/safe-mode.mjs';
import {createCommandDispatcher} from '../desktop/commands.mjs';
import {createReviewDispatcher} from '../desktop/review-policy.mjs';
import {fakeVault} from './fake-vault.mjs';
import {makeTestTempDir} from './test-temp.mjs';

async function createFixture(t, {answer = '统一回合服务回复'} = {}) {
  const root = makeTestTempDir('conest-turn-service-');
  const calls = [];
  const vault = fakeVault();
  const studio = new Studio({
    directory: path.join(root, 'library'),
    vault,
    autoEnrollNewWithdrawals: true,
    model: async input => {
      assert.equal(input.beforeSubmit(), true);
      calls.push(input.requestContext.taskId);
      return {answer, usage: {prompt_tokens: 10, completion_tokens: 12}};
    },
    connectorFactory() {
      assert.fail('synthetic test must not connect QQ');
    },
  });
  vault.bind(studio.db);
  t.after(() => {
    studio.shutdown();
    studio.db.close();
    studio.db.executionLock.close();
  });

  const role = studio.saveRole({name: '小鲸鱼', persona: '使用合成测试数据。', dailyLimit: 500000});
  await studio.saveModel({
    roleId: role.id,
    baseUrl: 'https://synthetic.invalid/v1',
    model: 'synthetic-v1',
    authMode: 'none',
  });
  const conversation = studio.db.memory.conversation(role.id, 'desktop');
  const scope = {roleId: role.id, room: 'desktop', conversationId: conversation.id};

  const dispatchCore = createCommandDispatcher({studio, window: null, dialog: null});
  const dispatchReview = createReviewDispatcher({
    studio,
    window: null,
    dialog: null,
    integration: {view: () => ({}), appearance: () => ({whale: false})},
    friend: true,
    standalone: true,
    daily: true,
  });

  return {studio, calls, role, scope, dispatchCore, dispatchReview};
}

test('turn.* IPC, review.turn.* aliases, and createCoreTurnApi share one idempotent TurnService engine', async t => {
  const {studio, calls, scope, dispatchCore, dispatchReview} = await createFixture(t);
  const submissionId = 'sub-' + randomUUID();
  const text = '你好，这是通过统一 TurnService 提交的回合。';

  const submitted = await dispatchCore('turn.submit', {...scope, submissionId, text});
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.equal(submitted.value.reused, false);
  assert.equal(submitted.value.submissionId, submissionId);

  // Re-submitting the same submissionId through review.turn.submit alias replays without duplicate work.
  const replayed = await dispatchReview('review.turn.submit', {...scope, submissionId, text});
  assert.equal(replayed.ok, true, JSON.stringify(replayed));
  assert.equal(replayed.value.turnId, submitted.value.turnId);
  assert.equal(replayed.value.submissionId, submissionId);
  assert.equal(replayed.value.reused, true);
  assert.ok(['queued', 'running', 'completed'].includes(replayed.value.state));

  // Conflicting text on the same submissionId is rejected consistently across surfaces.
  const conflict = await dispatchCore('turn.submit', {...scope, submissionId, text: '另一段冲突文本'});
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'SUBMISSION_CONFLICT');

  await studio.runner.pending.get(submitted.value.turnId);
  assert.equal(calls.length, 1);

  const statusCore = await dispatchCore('turn.status', {...scope, submissionId});
  const statusReview = await dispatchReview('review.turn.status', {...scope, turnId: submitted.value.turnId});
  const coreHandle = createCoreTurnApi(studio, {roleId: scope.roleId, conversationId: scope.conversationId});
  assert.equal(statusCore.ok, true);
  assert.equal(statusReview.ok, true);
  assert.equal(statusCore.value.state, 'completed');
  assert.deepEqual(statusCore.value, statusReview.value);
  assert.deepEqual(coreHandle.status({submissionId}), statusCore.value);

  const readCore = await dispatchCore('turn.read', {...scope, turnId: submitted.value.turnId});
  const readReview = await dispatchReview('review.turn.read', {...scope, turnId: submitted.value.turnId});
  assert.equal(readCore.ok, true);
  assert.equal(readCore.value.reply.status, 'available');
  assert.equal(readCore.value.reply.text, '统一回合服务回复');
  assert.deepEqual(readReview.value, readCore.value);
  assert.deepEqual(coreHandle.read({turnId: submitted.value.turnId}), readCore.value);
});

test('turn.submit consumes private draft atomically and rejects stale draft revisions', async t => {
  const {studio, calls, scope, dispatchReview} = await createFixture(t);

  const draft = await dispatchReview('private.draft.put', {...scope, text: '先记在输入框里的草稿'});
  assert.equal(draft.ok, true, JSON.stringify(draft));
  assert.ok(draft.value.revision);

  const stale = await dispatchReview('turn.submit', {
    ...scope,
    submissionId: 'stale-' + randomUUID(),
    text: '和草稿不一致的正文',
    draftRevision: draft.value.revision,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'DRAFT_CHANGED');
  assert.equal(calls.length, 0);

  const accepted = await dispatchReview('turn.submit', {
    ...scope,
    submissionId: 'draft-' + randomUUID(),
    text: '先记在输入框里的草稿',
    draftRevision: draft.value.revision,
  });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  await studio.runner.pending.get(accepted.value.turnId);
  assert.equal(calls.length, 1);

  const after = await dispatchReview('private.draft.get', scope);
  assert.equal(after.ok, true);
  assert.equal(after.value.text, '');
  assert.equal(after.value.revision, null);
});

test('TurnService enforces safe mode and recalculates reply availability on source withdrawal', async t => {
  const {studio, scope, dispatchCore} = await createFixture(t);

  const accepted = await dispatchCore('turn.submit', {
    ...scope,
    submissionId: 'withdraw-' + randomUUID(),
    text: '测试撤回重算与安全模式。',
  });
  assert.equal(accepted.ok, true);
  await studio.runner.pending.get(accepted.value.turnId);

  const beforeWithdraw = await dispatchCore('turn.read', {...scope, turnId: accepted.value.turnId});
  assert.equal(beforeWithdraw.ok, true);
  assert.equal(beforeWithdraw.value.reply.status, 'available');

  const sourceRow = studio.db.db
    .prepare("SELECT id FROM content_sources WHERE kind='message' AND ref_id=?")
    .get(beforeWithdraw.value.reply.messageId);
  studio.db.memory.retractSource(scope.roleId, 'desktop', sourceRow.id);

  const afterWithdraw = await dispatchCore('turn.read', {...scope, turnId: accepted.value.turnId});
  assert.equal(afterWithdraw.ok, true);
  assert.equal(afterWithdraw.value.reply.status, 'withheld');
  assert.equal(afterWithdraw.value.reply.text, undefined);

  enterSafeMode(studio.db, 'CONSOL-02安全模式测试');
  const blocked = await dispatchCore('turn.submit', {
    ...scope,
    submissionId: 'safe-blocked-' + randomUUID(),
    text: '安全模式不可提交',
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'SAFE_MODE');

  const readInSafe = await dispatchCore('turn.read', {...scope, turnId: accepted.value.turnId});
  assert.equal(readInSafe.ok, true);
  assert.equal(readInSafe.value.reply.status, 'withheld');

  const stopInSafe = await dispatchCore('turn.stop', {roleId: scope.roleId, room: 'desktop'});
  assert.equal(stopInSafe.ok, true);
});
