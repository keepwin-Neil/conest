import {prepareRead} from './read-statement.mjs';
import {ownerMemoryDecisionProof} from './owner-memory-decisions.mjs';
import {rankMemories, selectMemories} from './memory-recall.mjs';
import {hybridRecall, isRecallQuestion} from './recall-hybrid.mjs';
import {timeClarificationCandidate} from './time-clarification.mjs';
import {storyProgressEvidence} from './story-evidence.mjs';
import {
  completedCandidate,
  acceptedCandidate,
  candidateOrigin,
  proposalClaim,
  PUBLIC_CHOICE_SOURCE,
} from './memory-candidate-evidence.mjs';
import {randomUUID} from 'node:crypto';
import {transaction} from './role-models.mjs';
import {historyForTurn, historyForContactTask, assertTurnOrderHealthy} from './turn-order.mjs';
import {
  ensureConversation,
  ensurePersonaSource,
  insertSource,
  sourceBody,
  modelOperationEvidence,
} from './memory-schema.mjs';
import {
  canUseMemory,
  classifyMemory,
  contentHash,
  memoryLabel,
  principalList,
  operationObservation,
} from './memory-policy.mjs';
import {withdrawsSourceWithMemory} from './withdrawal-schema.mjs';

const text = (v, n = 1600) =>
  String(v ?? '')
    .trim()
    .slice(0, n);
const memoryText = value => {
  const content = String(value ?? '').trim();
  if (content.length > 1600) throw new Error('记忆内容最多 1600 字，请分成多条保存');
  return content;
};
const json = value => {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('来源或权限记录格式无效');
  }
};
const digest = value => contentHash(JSON.stringify(value));
const invalid = () => Object.assign(new Error('来源或授权已变化，本轮内容已停止使用'), {code: 'CONTEXT_INVALIDATED'});
const proofDigest = rows => digest([...rows].sort((a, b) => a.source_key.localeCompare(b.source_key)));
const sameProof = (a, b) =>
  !!a && !!b && a.source_key === b.source_key && a.version === b.version && a.fingerprint === b.fingerprint;
// 家庭事件用北京时间口语描述时间，正文本身不写死日期。
function homeEventTime(at) {
  const local = new Date(Number(at || Date.now()) + 8 * 3600000);
  const hour = local.getUTCHours();
  const period = hour < 5 ? '凌晨' : hour < 12 ? '上午' : hour < 14 ? '中午' : hour < 18 ? '下午' : '晚上';
  const clock = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${local.getUTCFullYear()}年${local.getUTCMonth() + 1}月${local.getUTCDate()}日${period}${clock}点`;
}
const MAX_PROOFS = 256,
  MAX_CONTEXT_GRAPH = 10000;
const contextStamp = c =>
  digest([
    c.id,
    c.role_id,
    c.conversation_id,
    c.scene_id,
    c.scene_version,
    c.audience_json,
    c.route_json,
    c.dependencies_hash,
    c.status,
  ]);
const personaArchivePrefix = roleId => 'persona.history.v1:' + roleId + ':';
const isVersion = version => Number.isSafeInteger(version) && version > 0;
const personaEditConflict = () =>
  Object.assign(new Error('原私聊的设定、受众或授权已经变化，请刷新后重新确认。'), {code: 'PERSONA_APPROVAL_STALE'});
const personaArchiveInvalid = () =>
  Object.assign(new Error('设定历史与当前来源不一致，请保留资料并核对。'), {code: 'PERSONA_HISTORY_INVALID'});
const personaTime = (source, metadata) =>
  Number.isSafeInteger(metadata.personaUpdatedAt)
    ? metadata.personaUpdatedAt
    : source.version === 1
      ? source.created
      : null;
const personaRevisionHash = r => digest([r.roleId, r.sourceId, r.version, r.name, r.body, r.at]);

/** Trusted local service only. No instance or low-level methods are exposed to a model. */
export class MemoryStore {
  constructor(db) {
    this.db = db;
  }
  conversation(roleId, room = 'desktop', options) {
    return ensureConversation(this.db, roleId, room, options);
  }
  scope(roleId, room = 'desktop') {
    const c = this.conversation(roleId, room),
      scene = prepareRead(this.db, 'SELECT * FROM scenes WHERE id=?').get(c.scene_id),
      members = prepareRead(this.db, "SELECT * FROM scene_members WHERE scene_id=? AND state='active'").all(c.scene_id);
    const route = json(c.route_json),
      audience = principalList(json(c.audience_json)),
      local =
        ['desktop', 'management'].includes(c.channel) &&
        route.kind === 'desktop' &&
        route.room === c.room &&
        route.owner === 'human:local-owner',
      qq =
        c.channel === 'qq-private' &&
        route.kind === 'qq-private' &&
        route.room === c.room &&
        typeof route.accountId === 'string' &&
        /^[1-9]\d{4,14}$/.test(route.selfId) &&
        /^[1-9]\d{4,14}$/.test(route.userId);
    const grouped = this.groups?.scopeAudience(c, scene, route);
    const expected =
      grouped ||
      (local || qq
        ? principalList([local ? 'human:local-owner' : 'human:qq:' + route.userId, 'role:' + roleId])
        : null);
    return {
      conversation: c,
      scene,
      roleId,
      sceneId: scene.id,
      sceneState: scene.state,
      verifiedAudience:
        c.audience_verified === 1 && !!expected && JSON.stringify(audience) === JSON.stringify(expected),
      audience,
      activeMembers: members.map(x => x.principal),
      members,
      worldId: scene.world_id,
      now: Date.now(),
      route,
    };
  }
  createLocal(roleId, {name, kind = 'private', worldId = null, includePersona = false, personaApproval} = {}) {
    return transaction(this.db, () => {
      if (!['private', 'fiction'].includes(kind)) throw new Error('本阶段只创建私人或剧情会话');
      const room = 'local:' + randomUUID(),
        conversation = this.conversation(roleId, room, {
          name: text(name, 80) || '私人主题',
          kind,
          worldId: kind === 'fiction' ? text(worldId, 100) || randomUUID() : null,
          binding: {kind: 'desktop', room},
        });
      if (includePersona) this.setPersonaPermission(roleId, conversation.scene_id, true, personaApproval);
      return conversation;
    });
  }
  bindQq(roleId, room, binding) {
    return transaction(this.db, () => {
      const existing = this.db.prepare('SELECT * FROM conversations WHERE role_id=? AND room=?').get(roleId, room);
      if (existing) {
        const route = json(existing.route_json);
        if (JSON.stringify(route) !== JSON.stringify(binding))
          throw new Error('会话实际账号或目标已变化，需要新的会话范围');
        return existing;
      }
      return this.conversation(roleId, room, {name: 'QQ私聊 ' + binding.userId, binding});
    });
  }
  invalidateKey(key, reason = 'source_changed') {
    this.db
      .prepare(
        "WITH RECURSIVE keys(k) AS (SELECT ? UNION SELECT 'G:'||d.proposal_id FROM share_dependencies d JOIN keys k ON d.source_key=k.k), affected(id) AS (SELECT context_id FROM context_sources WHERE source_key IN (SELECT k FROM keys) UNION SELECT d.context_id FROM context_sources d JOIN affected p ON d.source_key IN ('D:'||p.id,'X:'||p.id)) UPDATE scoped_contexts SET status='invalidated',reason=? WHERE status='valid' AND id IN (SELECT id FROM affected)"
      )
      .run(key, reason);
  }
  invalidateContext(id, reason) {
    return transaction(this.db, () => {
      this.db
        .prepare("UPDATE scoped_contexts SET status='invalidated',reason=? WHERE id=? AND status='valid'")
        .run(reason, id);
      this.invalidateKey('D:' + id, reason);
    });
  }
  initializeRole(role) {
    return ensurePersonaSource(this.db, role);
  }
  _personaHead(roleId) {
    return (
      prepareRead(
        this.db,
        "SELECT s.*,r.name AS role_name,r.persona AS role_body FROM content_sources s JOIN roles r ON r.id=s.role_id WHERE s.kind='persona' AND s.ref_id=? AND s.role_id=?"
      ).get(roleId, roleId) || null
    );
  }
  _desktopPersonaGrant(source) {
    if (source.status !== 'active' || !isVersion(source.version) || json(source.metadata_json).reviewState !== 'ready')
      return null;
    const recovery = prepareRead(this.db, "SELECT value FROM settings WHERE key='p0.restoreIsolation'").get();
    if (recovery && json(recovery.value)?.isolated) return null;
    const scopeRow = prepareRead(
      this.db,
      `SELECT c.id AS conversationId,c.scene_id AS sceneId,c.audience_json,c.route_json,
      s.version AS sceneVersion,p.version AS permissionVersion,p.source_version AS grantedVersion,
      p.scene_version AS grantedSceneVersion,p.audience_json AS grantedAudience
      FROM conversations c JOIN scenes s ON s.id=c.scene_id
      JOIN persona_permissions p ON p.role_id=c.role_id AND p.scene_id=c.scene_id
      WHERE c.role_id=? AND c.id=? AND c.room='desktop' AND c.channel='desktop' AND c.audience_verified=1
        AND s.kind='private' AND s.world_id IS NULL AND s.state='active' AND p.enabled=1 AND p.source_id=?`
    ).get(source.role_id, source.conversation_id, source.id);
    if (
      !scopeRow ||
      !isVersion(scopeRow.permissionVersion) ||
      !isVersion(scopeRow.grantedVersion) ||
      scopeRow.grantedVersion > source.version ||
      scopeRow.grantedSceneVersion !== scopeRow.sceneVersion ||
      scopeRow.grantedAudience !== scopeRow.audience_json ||
      source.audience_json !== scopeRow.audience_json
    )
      return null;
    const expected = principalList(['human:local-owner', 'role:' + source.role_id]);
    const route = json(scopeRow.route_json);
    if (
      route.kind !== 'desktop' ||
      route.room !== 'desktop' ||
      route.owner !== 'human:local-owner' ||
      scopeRow.audience_json !== JSON.stringify(expected)
    )
      return null;
    const members = prepareRead(
      this.db,
      "SELECT principal,joined_version FROM scene_members WHERE scene_id=? AND state='active' ORDER BY principal"
    ).all(scopeRow.sceneId);
    if (
      members.length !== expected.length ||
      !expected.every(principal =>
        members.some(
          m => m.principal === principal && isVersion(m.joined_version) && m.joined_version <= scopeRow.sceneVersion
        )
      )
    )
      return null;
    return scopeRow;
  }
  _desktopPersonaTicket(source, grant) {
    return {
      conversationId: grant.conversationId,
      sceneVersion: grant.sceneVersion,
      permissionVersion: grant.permissionVersion,
      sourceId: source.id,
      sourceVersion: source.version,
    };
  }
  personaInfo(roleId, {continuity = true} = {}) {
    const source = this._personaHead(roleId);
    if (!source) return null;
    const info = {id: source.id, version: source.version, body: source.role_body};
    if (!continuity) return info;
    const metadata = json(source.metadata_json),
      prefix = personaArchivePrefix(roleId);
    const revisions = prepareRead(
      this.db,
      `SELECT key,json_extract(value,'$.roleId') AS roleId,json_extract(value,'$.sourceId') AS sourceId,
      json_extract(value,'$.version') AS version,json_extract(value,'$.name') AS name,json_extract(value,'$.at') AS at
      FROM settings WHERE key>=? AND key<? AND json_valid(value) ORDER BY version DESC`
    )
      .all(prefix, prefix.slice(0, -1) + ';')
      .filter(
        row =>
          row.roleId === roleId &&
          row.sourceId === source.id &&
          isVersion(row.version) &&
          row.version < source.version &&
          row.key === prefix + row.version &&
          typeof row.name === 'string' &&
          (row.at === null || Number.isSafeInteger(row.at))
      )
      .map(({version, name, at}) => ({version, name, at}));
    const consistent = source.body_hash === contentHash(source.role_body) && metadata.roleName === source.role_name;
    const grant = consistent ? this._desktopPersonaGrant(source) : null;
    return {
      ...info,
      desktopApproval: grant ? this._desktopPersonaTicket(source, grant) : null,
      revisions: [{version: source.version, name: source.role_name, at: personaTime(source, metadata)}, ...revisions],
    };
  }
  personaRevision(roleId, version) {
    if (!isVersion(version)) throw new Error('请指定有效的设定版本。');
    const source = this._personaHead(roleId);
    if (!source || version > source.version) return null;
    if (version === source.version) {
      if (source.body_hash !== contentHash(source.role_body)) throw personaArchiveInvalid();
      return {
        version,
        name: source.role_name,
        body: source.role_body,
        at: personaTime(source, json(source.metadata_json)),
      };
    }
    const row = prepareRead(this.db, 'SELECT value FROM settings WHERE key=?').get(
      personaArchivePrefix(roleId) + version
    );
    if (!row) return null; // Versions replaced before history support cannot be inferred.
    const r = json(row.value);
    if (
      r?.format !== 1 ||
      r.roleId !== roleId ||
      r.sourceId !== source.id ||
      r.version !== version ||
      typeof r.name !== 'string' ||
      typeof r.body !== 'string' ||
      (r.at !== null && !Number.isSafeInteger(r.at)) ||
      r.hash !== personaRevisionHash(r)
    )
      throw personaArchiveInvalid();
    const {name, body, at} = r;
    return {version, name, body, at};
  }
  personaChanged(role, {previous, approval} = {}) {
    return transaction(this.db, () => {
      if (approval !== undefined && (!previous || previous.id !== role.id)) throw personaEditConflict();
      const source = ensurePersonaSource(this.db, role),
        metadata = json(source.metadata_json);
      const bodyHash = contentHash(role.persona),
        changed = source.body_hash !== bodyHash || metadata.roleName !== role.name;
      const matchesPrevious =
        previous?.id === role.id &&
        metadata.roleName === previous.name &&
        source.body_hash === contentHash(previous.persona);
      let grant = null;
      if (approval !== undefined) {
        grant = matchesPrevious ? this._desktopPersonaGrant(source) : null;
        const expected = grant ? this._desktopPersonaTicket(source, grant) : null;
        if (
          !expected ||
          !approval ||
          typeof approval !== 'object' ||
          Array.isArray(approval) ||
          !Object.hasOwn(approval, 'name') ||
          !Object.hasOwn(approval, 'body') ||
          approval.name !== role.name ||
          approval.body !== role.persona ||
          !Object.keys(expected).every(key => Object.hasOwn(approval, key) && approval[key] === expected[key])
        )
          throw personaEditConflict();
      }
      let version = source.version;
      if (changed) {
        if (!matchesPrevious || !isVersion(version + 1)) throw personaArchiveInvalid();
        const archive = {
          format: 1,
          roleId: role.id,
          sourceId: source.id,
          version,
          name: previous.name,
          body: previous.persona,
          at: personaTime(source, metadata),
        };
        archive.hash = personaRevisionHash(archive);
        // This per-role archive is only for owner review. It is preserved by schema12's settings backup.
        this.db
          .prepare('INSERT INTO settings (key,value) VALUES (?,?)')
          .run(personaArchivePrefix(role.id) + version, JSON.stringify(archive));
        version++;
        this.db
          .prepare('UPDATE content_sources SET body_hash=?,version=?,metadata_json=? WHERE id=?')
          .run(
            bodyHash,
            version,
            JSON.stringify({...metadata, roleName: role.name, personaUpdatedAt: Date.now()}),
            source.id
          );
        // Old generated replies remain in the user's history. Their proof graph still retires.
        this.invalidateKey('S:' + source.id, 'persona_changed');
      }
      if (grant && grant.grantedVersion !== version) {
        const result = this.db
          .prepare(
            `UPDATE persona_permissions SET source_version=?,version=version+1
        WHERE role_id=? AND scene_id=? AND source_id=? AND source_version=? AND scene_version=? AND audience_json=? AND version=? AND enabled=1`
          )
          .run(
            version,
            role.id,
            grant.sceneId,
            source.id,
            grant.grantedVersion,
            grant.sceneVersion,
            grant.audience_json,
            grant.permissionVersion
          );
        if (result.changes !== 1) throw personaEditConflict();
      }
    });
  }
  registerMessage(id, {contextId = null} = {}) {
    const m = this.db.prepare('SELECT * FROM messages WHERE id=?').get(id);
    if (!m) throw new Error('消息不存在');
    const conversation = this.conversation(m.role_id, m.room),
      scene = this.db.prepare('SELECT version FROM scenes WHERE id=?').get(conversation.scene_id);
    const sourceId = insertSource(this.db, {
      roleId: m.role_id,
      conversation,
      kind: 'message',
      refId: id,
      status: m.speaker === 'assistant' && !contextId ? 'needs_review' : 'active',
      metadata: {
        speaker:
          m.speaker === 'assistant'
            ? 'role:' + m.role_id
            : json(conversation.audience_json).find(x => x.startsWith('human:')) || '未核对',
        messageSpeaker: m.speaker,
        transport: m.source,
        reviewState: m.speaker === 'assistant' && !contextId ? 'needs_review' : 'ready',
        sceneVersion: scene.version,
      },
      created: m.created,
    });
    if (contextId) {
      this.assertContext(contextId, {roleId: m.role_id, room: m.room});
      this.db.prepare('INSERT INTO message_derivations VALUES(?,?,?)').run(id, contextId, m.role_id);
    }
    return sourceId;
  }
  replaceMessage(id, content) {
    return transaction(this.db, () => {
      const source = this.db.prepare("SELECT * FROM content_sources WHERE kind='message' AND ref_id=?").get(id);
      if (!source) throw new Error('消息缺少来源登记');
      if (source.body_hash === contentHash(text(content, 24000))) return;
      this.db.prepare('UPDATE messages SET content=? WHERE id=?').run(text(content, 24000), id);
      this.db
        .prepare('UPDATE content_sources SET body_hash=?,version=version+1 WHERE id=?')
        .run(contentHash(text(content, 24000)), source.id);
      this.invalidateKey('S:' + source.id);
    });
  }
  annotateMedia(roleId, room, messageId, media) {
    return transaction(this.db, () => {
      const source = this.db
        .prepare(
          "SELECT s.* FROM content_sources s JOIN conversations c ON c.id=s.conversation_id WHERE s.kind='message' AND s.ref_id=? AND s.role_id=? AND c.room=?"
        )
        .get(messageId, roleId, room);
      if (!source) throw new Error('附图来源与当前会话不符');
      const metadata = {...json(source.metadata_json), media};
      this.db
        .prepare('UPDATE content_sources SET metadata_json=?,version=version+1 WHERE id=?')
        .run(JSON.stringify(metadata), source.id);
      this.invalidateKey('S:' + source.id, 'media_changed');
    });
  }
  setPersonaPermission(roleId, sceneId, enabled, approval) {
    return transaction(this.db, () => {
      const conversation = this.db
        .prepare('SELECT * FROM conversations WHERE role_id=? AND scene_id=?')
        .get(roleId, sceneId);
      if (!conversation || !this.scope(roleId, conversation.room).verifiedAudience)
        throw new Error('这个场景的实际受众尚未核对');
      if (enabled && this.groups?.isGroupChannel(conversation.channel))
        throw new Error('共同空间请使用公开介绍的独立确认入口，不能经此接口带入私人设定');
      const scene = this.db.prepare('SELECT * FROM scenes WHERE id=?').get(sceneId),
        source = this.db
          .prepare("SELECT * FROM content_sources WHERE role_id=? AND kind='persona' AND ref_id=?")
          .get(roleId, roleId);
      if (!source) throw new Error('角色设定来源缺失');
      if (
        approval &&
        (approval.sourceId !== source.id ||
          approval.sourceVersion !== source.version ||
          (approval.sceneVersion !== undefined && approval.sceneVersion !== scene.version) ||
          typeof approval.body !== 'string' ||
          contentHash(approval.body) !== source.body_hash)
      )
        throw new Error('设定或受众已经变化，请重新打开确认内容');
      this.db
        .prepare(
          'INSERT INTO persona_permissions VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(role_id,scene_id) DO UPDATE SET source_id=excluded.source_id,source_version=excluded.source_version,scene_version=excluded.scene_version,audience_json=excluded.audience_json,version=persona_permissions.version+1,enabled=excluded.enabled'
        )
        .run(
          roleId,
          sceneId,
          source.id,
          source.version,
          scene.version,
          conversation.audience_json,
          1,
          enabled ? 1 : 0,
          Date.now()
        );
      this.db
        .prepare(
          "UPDATE scoped_contexts SET status='invalidated',reason='persona_permission_changed' WHERE role_id=? AND scene_id=? AND status='valid'"
        )
        .run(roleId, sceneId);
    });
  }
  updateScene(roleId, sceneId, {state, members} = {}) {
    return transaction(this.db, () => {
      const conversation = this.db
        .prepare('SELECT * FROM conversations WHERE role_id=? AND scene_id=?')
        .get(roleId, sceneId);
      if (!conversation) throw new Error('场景不属于当前角色');
      const scene = this.db.prepare('SELECT * FROM scenes WHERE id=?').get(sceneId),
        version = scene.version + 1;
      if (this.db.prepare('SELECT scene_id FROM group_spaces WHERE scene_id=?').get(sceneId))
        throw new Error('请在共同空间中管理成员与状态');
      if (state && !['active', 'closed'].includes(state)) throw new Error('场景状态无效');
      if (members) {
        const wanted = principalList(members);
        this.db
          .prepare(
            "UPDATE scene_members SET state='removed' WHERE scene_id=? AND principal NOT IN (SELECT value FROM json_each(?))"
          )
          .run(sceneId, JSON.stringify(wanted));
        for (const principal of wanted)
          this.db
            .prepare(
              "INSERT INTO scene_members VALUES(?,?,?,'active') ON CONFLICT(scene_id,principal) DO UPDATE SET joined_version=CASE WHEN state='removed' THEN excluded.joined_version ELSE joined_version END,state='active'"
            )
            .run(sceneId, principal, version);
      }
      this.db.prepare('UPDATE scenes SET version=?,state=? WHERE id=?').run(version, state || scene.state, sceneId);
      this.db
        .prepare(
          "UPDATE scoped_contexts SET status='invalidated',reason='scene_changed' WHERE scene_id=? AND status='valid'"
        )
        .run(sceneId);
    });
  }
  _addProof(proofs, key, version, fingerprint) {
    const value = {source_key: key, version: String(version), fingerprint},
      previous = proofs.get(key);
    if (previous && !sameProof(previous, value)) throw invalid();
    proofs.set(key, value);
    if (proofs.size > MAX_PROOFS) throw invalid();
  }
  _grant(source, scope) {
    const grant = prepareRead(this.db, 'SELECT * FROM persona_permissions WHERE role_id=? AND scene_id=?').get(
      scope.roleId,
      scope.sceneId
    );
    if (this.groups?.isGroupChannel(scope.conversation.channel)) return null;
    if (
      !grant?.enabled ||
      grant.source_id !== source.id ||
      grant.source_version !== source.version ||
      grant.scene_version !== scope.scene.version ||
      grant.audience_json !== scope.conversation.audience_json
    )
      return null;
    return grant;
  }
  withdrawalRead(fn) {
    return this.withdrawals ? this.withdrawals.read(fn) : fn();
  }
  withdrawalMutation(fn) {
    return this.withdrawals ? this.withdrawals.mutation(() => transaction(this.db, fn)) : transaction(this.db, fn);
  }
  _source(...args) {
    return this.withdrawalRead(() => this._checkedSource(...args));
  }
  _assertPublicChoiceSource(source, body, meta, scope, proofs, trail) {
    const {record: r} = completedCandidate(this.db, source.ref_id);
    if (
      r.format !== 2 ||
      r.proposal.sourceId !== source.id ||
      r.roleId !== scope.roleId ||
      r.conversationId !== scope.conversation.id ||
      r.sceneVersion !== scope.scene.version ||
      r.content !== body ||
      meta.speaker !== r.proposedBy
    )
      throw invalid();
    const reply = this._source(r.answer.sourceId, scope, proofs, trail);
    if (reply.body !== body || reply.source.version !== r.answer.version || reply.metadata.speaker !== r.proposedBy)
      throw invalid();
  }
  _verifyMessageSourceProofs(source, derivation, scope, proofs, trail) {
    const message = prepareRead(this.db, 'SELECT * FROM messages WHERE id=?').get(source.ref_id);
    if (message.speaker === 'assistant') {
      if (!derivation) throw invalid();
      const parent = trail.checkOnly
        ? prepareRead(this.db, 'SELECT * FROM scoped_contexts WHERE id=?').get(derivation.context_id)
        : this._validatedContext(derivation.context_id, trail.validationCache || (trail.validationCache = new Map()))
            .context;
      if (
        !parent ||
        parent.status !== 'valid' ||
        parent.role_id !== scope.roleId ||
        parent.conversation_id !== scope.conversation.id
      )
        throw invalid();
      this._addProof(proofs, 'D:' + parent.id, parent.dependencies_hash, contextStamp(parent));
    }
    if (this.groups) {
      const group = this.groups.sourceEvidence(message, source, scope);
      if (group) this._groupProof(group.post.id, scope, proofs, trail);
    }
  }
  _verifyStoryProgressSource(source, body, meta, scope, proofs, trail) {
    if (source.kind !== 'external') throw invalid();
    const storyEvidence = storyProgressEvidence(this.db, meta.storyProgress.taskId);
    if (
      storyEvidence.roleId !== scope.roleId ||
      storyEvidence.room !== scope.conversation.room ||
      source.ref_id !== storyEvidence.id ||
      meta.storyProgress.storyId !== storyEvidence.storyId ||
      meta.storyProgress.receiptHash !== storyEvidence.receiptHash ||
      body !== operationObservation(storyEvidence)
    )
      throw invalid();
    for (const ref of storyEvidence.bindings) {
      const current = prepareRead(this.db, 'SELECT version,body_hash FROM content_sources WHERE id=?').get(
        ref.sourceId
      );
      if (!current || current.version !== ref.version || current.body_hash !== ref.hash) throw invalid();
      this._source(ref.sourceId, scope, proofs, trail);
    }
    return storyEvidence;
  }
  _checkedSource(sourceId, scope, proofs, trail = new Set()) {
    this.withdrawals?.assertUsable('source', sourceId);
    // Only one synchronous context-graph check owns this cache. A later check,
    // including every check after an await or withdrawal, reads sources anew.
    const sourceCache = trail.checkOnly ? trail.sourceCache : null,
      destination = proofs;
    const cacheKey = sourceCache
      ? JSON.stringify([
          scope.roleId,
          scope.conversation.id,
          scope.scene.version,
          scope.conversation.audience_json,
          sourceId,
        ])
      : null;
    if (sourceCache?.has(cacheKey)) {
      const entry = sourceCache.get(cacheKey);
      for (const p of entry.proofs) this._addProof(proofs, p.source_key, p.version, p.fingerprint);
      return entry.result;
    }
    if (sourceCache) proofs = new Map();
    const source = prepareRead(
      this.db,
      "SELECT * FROM content_sources WHERE id=? AND role_id=? AND (conversation_id=? OR kind='persona')"
    ).get(sourceId, scope.roleId, scope.conversation.id);
    if (!source || source.status !== 'active') throw invalid();
    const ownConversation = prepareRead(this.db, 'SELECT * FROM conversations WHERE id=?').get(source.conversation_id),
      meta = json(source.metadata_json);
    if (meta.reviewState !== 'ready') throw invalid();
    if (meta.publicGroupIntro === true && !this.groups?.validIntroSource(source, meta)) throw invalid();
    if (
      source.kind === 'model_operation' &&
      meta.operationFormatVersion !== 2 &&
      prepareRead(this.db, 'SELECT status FROM model_requests WHERE id=?').get(source.ref_id)?.status === 'failed'
    )
      throw invalid();
    let grant = null,
      epoch = meta.sceneVersion;
    if (source.kind === 'persona') {
      grant = this._grant(source, scope);
      if (!grant) throw invalid();
      epoch = grant.scene_version;
    } else if (source.conversation_id !== scope.conversation.id) throw invalid();
    if (
      !canUseMemory(
        {
          status: 'active',
          reviewState: 'ready',
          sceneId: scope.sceneId,
          readableRoles: [source.role_id],
          audience: grant ? json(grant.audience_json) : principalList(json(source.audience_json)),
          kind: 'observation',
        },
        scope
      )
    )
      throw invalid();
    if (
      !Number.isSafeInteger(epoch) ||
      scope.members.some(m => scope.audience.includes(m.principal) && m.joined_version > epoch)
    )
      throw invalid();
    const body = sourceBody(this.db, source, ownConversation);
    if (contentHash(body) !== source.body_hash) throw invalid();
    if (source.kind === PUBLIC_CHOICE_SOURCE) {
      this._assertPublicChoiceSource(source, body, meta, scope, proofs, trail);
    }
    const derivation =
      source.kind === 'message'
        ? prepareRead(this.db, 'SELECT context_id FROM message_derivations WHERE message_id=? AND role_id=?').get(
            source.ref_id,
            scope.roleId
          )
        : null;
    const attachments =
      source.kind === 'message'
        ? prepareRead(
            this.db,
            'SELECT id,role_id,kind,url,speaker FROM attachments WHERE message_id=? ORDER BY id'
          ).all(source.ref_id)
        : [];
    if (attachments.some(a => a.role_id !== scope.roleId)) throw invalid();
    const fingerprint = digest([
      source.id,
      source.role_id,
      source.conversation_id,
      source.kind,
      source.ref_id,
      source.body_hash,
      source.status,
      source.audience_json,
      source.metadata_json,
      grant,
      derivation?.context_id || null,
      attachments,
    ]);
    this._addProof(proofs, 'S:' + source.id, source.version, fingerprint);
    if (source.kind === 'message') this._verifyMessageSourceProofs(source, derivation, scope, proofs, trail);
    const storyEvidence = meta.storyProgress
      ? this._verifyStoryProgressSource(source, body, meta, scope, proofs, trail)
      : null;
    const result = {source, body, metadata: meta, storyEvidence};
    if (sourceCache) {
      const captured = [...proofs.values()];
      sourceCache.set(cacheKey, {result, proofs: captured});
      for (const p of captured) this._addProof(destination, p.source_key, p.version, p.fingerprint);
    }
    return result;
  }
  _groupProof(id, scope, proofs, trail) {
    const {post, fingerprint} = this.groups.postEvidence(id, scope);
    this._addProof(proofs, 'E:' + id, post.version, fingerprint);
    if (post.context_id) {
      const parent = trail.checkOnly
          ? prepareRead(this.db, 'SELECT * FROM scoped_contexts WHERE id=?').get(post.context_id)
          : this._validatedContext(post.context_id, trail.validationCache || (trail.validationCache = new Map()))
              .context,
        task = prepareRead(this.db, 'SELECT role_id,context_id FROM runtime_tasks WHERE id=?').get(post.task_id);
      if (
        !parent ||
        parent.status !== 'valid' ||
        parent.scene_id !== scope.sceneId ||
        parent.audience_json !== scope.conversation.audience_json ||
        post.actor !== 'role:' + parent.role_id ||
        task?.role_id !== parent.role_id ||
        task.context_id !== parent.id
      )
        throw invalid();
      this._addProof(proofs, 'X:' + parent.id, parent.dependencies_hash, contextStamp(parent));
    }
  }
  _memory(...args) {
    return this.withdrawalRead(() => this._checkedMemory(...args));
  }
  _verifyObservationMemory(row, claim, resolved, scope) {
    if (claim.kind !== 'observation') {
      if (claim.verification !== (claim.kind === 'fiction' ? 'fiction' : 'unverified')) throw invalid();
      return;
    }
    if (claim.verification === 'system_evidence') {
      if (resolved.length !== 1 || row.content !== resolved[0].body) throw invalid();
      const evidence = resolved[0].storyEvidence;
      if (evidence) {
        if (
          claim.createdBy !== 'role:' + scope.roleId ||
          claim.creationMethod !== 'story_progress_choice' ||
          JSON.stringify(claim.operation) !==
            JSON.stringify(
              classifyMemory({content: row.content, kind: 'observation'}, {operationEvidence: evidence}).operation
            )
        )
          throw invalid();
      } else if (resolved[0].source.kind === 'home_event') {
        if (claim.creationMethod !== 'home_event' || claim.createdBy !== 'world:home') throw invalid();
      } else if (resolved[0].source.kind !== 'model_operation') throw invalid();
      return;
    }
    if (
      claim.verification !== 'observed_statement' ||
      !resolved.some(
        s => ['message', 'owner_note', PUBLIC_CHOICE_SOURCE].includes(s.source.kind) && s.body.includes(row.content)
      )
    )
      throw invalid();
  }
  _verifyRoleProposalMemory(id, row, claim, refs, scope, trail) {
    const e = acceptedCandidate(this.db, claim.proposal?.id, id),
      r = e.record,
      original = this._source(candidateOrigin(r).sourceId, scope, new Map(), trail);
    // Original input is already a required proof of the proposal's parent context.
    // Check it here without imposing a new direct proof on compatible older contexts.
    if (
      r.roleId !== scope.roleId ||
      r.conversationId !== scope.conversation.id ||
      refs.length !== 1 ||
      refs[0].id !== r.proposal.sourceId ||
      row.content !== r.content ||
      claim.kind !== 'observation' ||
      claim.verification !== 'observed_statement' ||
      claim.createdBy !== 'human:local-owner' ||
      claim.proposedBy !== r.proposedBy ||
      claim.acceptedBy !== 'human:local-owner' ||
      claim.speaker !== original.metadata.speaker ||
      claim.timeReferenceAt !== original.source.created ||
      (r.format === 2 && claim.speaker !== r.proposedBy) ||
      JSON.stringify(claim.proposal) !== JSON.stringify(proposalClaim(r))
    )
      throw invalid();
  }
  _checkedMemory(id, scope, proofs, trail = new Set()) {
    const row = prepareRead(
      this.db,
      'SELECT m.role_id,m.room,m.status AS record_status,v.* FROM memories m JOIN memory_heads h ON h.memory_id=m.id JOIN memory_versions v ON v.id=h.version_id AND v.memory_id=m.id WHERE m.id=? AND m.role_id=? AND m.room=?'
    ).get(id, scope.roleId, scope.conversation.room);
    if (!row || row.record_status !== 'active') throw invalid();
    this.withdrawals?.assertUsable('memory_version', row.id);
    const claim = json(row.claim_json);
    if (
      !canUseMemory(
        {
          status: row.status,
          reviewState: claim.reviewState,
          sceneId: row.scene_id,
          readableRoles: [row.role_id],
          audience: principalList(json(row.audience_json)),
          kind: claim.kind,
          worldId: claim.worldId,
          expiresAt: claim.expiresAt,
        },
        scope
      )
    )
      throw invalid();
    if (
      !Number.isSafeInteger(claim.scopeVersion) ||
      scope.members.some(m => scope.audience.includes(m.principal) && m.joined_version > claim.scopeVersion)
    )
      throw invalid();
    const refs = json(row.source_ids_json);
    if (!Array.isArray(refs) || !refs.length || refs.length > 128) throw invalid();
    const resolved = [];
    for (const ref of refs) {
      if (!ref || typeof ref.id !== 'string' || !Number.isSafeInteger(ref.version) || typeof ref.hash !== 'string')
        throw invalid();
      const current = prepareRead(this.db, 'SELECT version,body_hash FROM content_sources WHERE id=?').get(ref.id);
      if (!current || current.version !== ref.version || current.body_hash !== ref.hash) throw invalid();
      resolved.push(this._source(ref.id, scope, proofs, trail));
    }
    this._verifyObservationMemory(row, claim, resolved, scope);
    if (claim.creationMethod === 'role_proposal_owner_accepted') {
      this._verifyRoleProposalMemory(id, row, claim, refs, scope, trail);
    }
    this._addProof(
      proofs,
      'M:' + id,
      row.id,
      digest([row.id, row.content, row.claim_json, row.source_ids_json, row.audience_json, row.status])
    );
    return {...row, claim, webDerived: !!claim.reading || resolved.some(r => !!r.metadata.webRead)};
  }
  /** Resolve a dated home entry from the live memory version, never from the world view. */
  homeMemory(event, scope, proofs) {
    if (
      !event?.id ||
      !event.memoryId ||
      !event.memorySourceId ||
      event.memoryRetracted ||
      scope.scene.kind !== 'private' ||
      scope.conversation.channel !== 'desktop' ||
      scope.conversation.room !== 'desktop'
    )
      return null;
    const origin = prepareRead(
      this.db,
      "SELECT id,metadata_json FROM content_sources WHERE id=? AND kind='home_event' AND ref_id=? AND role_id=? AND conversation_id=?"
    ).get(event.memorySourceId, event.id, scope.roleId, scope.conversation.id);
    if (!origin || !Number.isSafeInteger(event.at) || json(origin.metadata_json).occurredAt !== event.at) return null;
    const verified = new Map();
    let current;
    try {
      current = this._memory(event.memoryId, scope, verified);
    } catch (error) {
      if (['CONTEXT_INVALIDATED', 'CONTENT_WITHDRAWN'].includes(error?.code)) return null;
      throw error;
    }
    if (
      current.webDerived ||
      current.claim.kind !== 'observation' ||
      !verified.has('S:' + origin.id) ||
      !json(current.source_ids_json).some(ref => ref.id === origin.id)
    )
      return null;
    for (const p of verified.values()) this._addProof(proofs, p.source_key, p.version, p.fingerprint);
    return current;
  }
  listMemories(roleId, room) {
    const rows = this.db
      .prepare(
        'SELECT m.*,v.id AS version_id,v.number AS version,v.claim_json,v.source_ids_json FROM memories m LEFT JOIN memory_heads h ON h.memory_id=m.id LEFT JOIN memory_versions v ON v.id=h.version_id WHERE m.role_id=? AND (? IS NULL OR m.room=?) ORDER BY m.created DESC'
      )
      .all(roleId, room ?? null, room ?? null);
    return rows
      .filter(m => room === undefined || (m.room === room && m.status === 'active'))
      .map(m => {
        const claim = m.claim_json ? json(m.claim_json) : {reviewState: 'needs_review'};
        return {
          ...m,
          claim,
          label: memoryLabel(claim),
          sourceIds: m.source_ids_json
            ? json(m.source_ids_json).map(ref => (typeof ref === 'string' ? ref : ref.id))
            : [],
        };
      });
  }
  saveMemory(data, reading = null) {
    return transaction(this.db, () => {
      const room = data.room || 'desktop',
        scope = this.scope(data.roleId, room),
        id = randomUUID(),
        content = memoryText(data.content);
      if (!content) throw new Error('记忆内容不能为空');
      let resolved,
        refs = [];
      if (data.sourceId) {
        const row = this.db
          .prepare(
            "SELECT * FROM content_sources WHERE kind='message' AND ref_id=? AND role_id=? AND conversation_id=?"
          )
          .get(data.sourceId, data.roleId, scope.conversation.id);
        if (!row || row.status === 'retracted') throw new Error('记忆来源不属于这个角色和会话，或已撤回');
        this.withdrawals?.assertUsable('source', row.id);
        if (scope.verifiedAudience && row.status === 'active') resolved = this._source(row.id, scope, new Map());
        else {
          const body = sourceBody(this.db, row, scope.conversation);
          if (contentHash(body) !== row.body_hash) throw invalid();
          resolved = {source: row, body, metadata: json(row.metadata_json)};
        }
        refs.push(row.id);
      } else {
        const kind = data.kind === 'external' ? 'external' : 'owner_note',
          sourceId = insertSource(this.db, {
            roleId: data.roleId,
            conversation: scope.conversation,
            kind,
            refId: randomUUID(),
            body: content,
            metadata: {speaker: 'human:local-owner', origin: text(data.origin, 1500) || null, reviewState: 'ready'},
          });
        resolved = {
          source: {kind},
          body: content,
          metadata: {speaker: 'human:local-owner', origin: text(data.origin, 1500) || null},
        };
        refs.push(sourceId);
      }
      const claim = classifyMemory(
        {...data, content},
        {source: {kind: resolved.source.kind, body: resolved.body, ...resolved.metadata}}
      );
      claim.scopeVersion = scope.scene.version;
      claim.timeReferenceAt = resolved.source.created || Date.now();
      claim.createdBy = 'human:local-owner';
      claim.creationMethod = 'manual';
      if (!scope.verifiedAudience || resolved.source.status === 'needs_review') claim.reviewState = 'needs_review';
      if (reading) {
        this._source(reading.sourceId, scope, new Map());
        // The assistant message already depends on this source through its
        // verified model context. Withdrawing a note should retire that summary,
        // while the independently captured original remains available.
        claim.createdBy = 'role:' + data.roleId;
        claim.creationMethod = 'web_learning_owner_saved';
        claim.origin = reading.origin;
        claim.reading = {
          readId: reading.readId,
          requestId: reading.requestId,
          paragraphIds: reading.paragraphIds,
          readAt: reading.readAt,
        };
      }
      this.db
        .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)')
        .run(id, data.roleId, room, content, data.sourceId || null, 'active', Date.now());
      this._revision(id, content, claim, refs, scope, 'active');
      return id;
    });
  }
  saveRoleProposal(taskId) {
    return transaction(this.db, () => {
      const e = completedCandidate(this.db, taskId),
        r = e.record;
      if (
        r.status !== 'accepted' ||
        r.memoryId ||
        r.approval?.actor !== 'human:local-owner' ||
        r.approval?.decision !== 'accepted' ||
        r.approval?.reviewHash !== r.reviewHash
      )
        throw invalid();
      const scope = this.scope(r.roleId, r.room),
        original = this._source(candidateOrigin(r).sourceId, scope, new Map());
      this._source(r.proposal.sourceId, scope, new Map());
      if (r.format === 2 && original.metadata.speaker !== r.proposedBy) throw invalid();
      const id = randomUUID(),
        claim = classifyMemory(
          {content: r.content, kind: 'observation'},
          {source: {kind: original.source.kind, body: original.body, ...original.metadata}}
        );
      Object.assign(claim, {
        scopeVersion: scope.scene.version,
        timeReferenceAt: original.source.created,
        createdBy: 'human:local-owner',
        creationMethod: 'role_proposal_owner_accepted',
        proposedBy: r.proposedBy,
        acceptedBy: 'human:local-owner',
        proposal: proposalClaim(r),
      });
      this.db
        .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)')
        .run(id, r.roleId, r.room, r.content, r.proposal.messageId ?? r.answer.messageId, 'active', Date.now());
      this._revision(id, r.content, claim, [r.proposal.sourceId], scope, 'active');
      return id;
    });
  }
  saveOperationMemory({roleId, room = 'desktop', requestId}) {
    return transaction(this.db, () => {
      const scope = this.scope(roleId, room),
        evidence = modelOperationEvidence(this.db, roleId, room, requestId),
        content = operationObservation(evidence),
        id = randomUUID();
      let source = this.db
        .prepare("SELECT * FROM content_sources WHERE kind='model_operation' AND ref_id=?")
        .get(requestId);
      if (source && source.status !== 'active') throw new Error('这项操作的来源已停用，未自动重新授权');
      if (source) this.withdrawals?.assertUsable('source', source.id);
      if (
        source &&
        (json(source.metadata_json).operationFormatVersion !== 2 || source.body_hash !== contentHash(content))
      ) {
        this.db
          .prepare('UPDATE content_sources SET metadata_json=?,body_hash=?,version=version+1 WHERE id=?')
          .run(
            JSON.stringify({...json(source.metadata_json), operationFormatVersion: 2}),
            contentHash(content),
            source.id
          );
        this.invalidateKey('S:' + source.id, 'operation_evidence_clarified');
      }
      if (!source)
        source = {
          id: insertSource(this.db, {
            roleId,
            conversation: scope.conversation,
            kind: 'model_operation',
            refId: requestId,
            metadata: {speaker: evidence.actor, reviewState: 'ready', operationFormatVersion: 2},
          }),
        };
      const claim = classifyMemory({content, kind: 'observation'}, {operationEvidence: evidence});
      claim.scopeVersion = scope.scene.version;
      claim.createdBy = 'human:local-owner';
      claim.creationMethod = 'system_observation';
      this.db
        .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)')
        .run(id, roleId, room, content, null, 'active', Date.now());
      this._revision(id, content, claim, [source.id], scope, 'active');
      return id;
    });
  }
  /** 家庭事件：世界端写入的公共经历。正文就是记录本身，不接受改写。 */
  saveHomeEvent({
    roleId,
    room = 'desktop',
    eventId,
    content,
    eventType = null,
    place = null,
    homeRoom = null,
    at = Date.now(),
  } = {}) {
    return transaction(this.db, () => {
      if (typeof eventId !== 'string' || !eventId) throw new Error('家事记录缺少事件编号');
      const body = memoryText(content);
      if (!body) throw new Error('记忆内容不能为空');
      const existing = this.db
        .prepare("SELECT id FROM content_sources WHERE kind='home_event' AND ref_id=?")
        .get(eventId);
      if (existing) {
        const versions = this.db
          .prepare(
            'SELECT v.memory_id,v.source_ids_json FROM memory_versions v JOIN memories m ON m.id=v.memory_id WHERE m.role_id=? AND m.status=?'
          )
          .all(roleId, 'active');
        const found = versions.find(v => v.source_ids_json.includes(existing.id));
        return {sourceId: existing.id, memoryId: found?.memory_id ?? null, duplicate: true};
      }
      const scope = this.scope(roleId, room);
      const sourceId = insertSource(this.db, {
        roleId,
        conversation: scope.conversation,
        kind: 'home_event',
        refId: eventId,
        body,
        created: at,
        metadata: {
          speaker: 'world:home',
          origin: '家庭事件',
          eventType,
          place,
          homeRoom,
          occurredAt: at,
          reviewState: 'ready',
        },
      });
      const claim = classifyMemory(
        {content: body, kind: 'observation', occurredAt: at, eventTimeText: homeEventTime(at)},
        {source: {kind: 'home_event', body, speaker: 'world:home', origin: '家庭事件'}}
      );
      claim.scopeVersion = scope.scene.version;
      claim.timeReferenceAt = at;
      claim.createdBy = 'world:home';
      claim.creationMethod = 'home_event';
      if (!scope.verifiedAudience) claim.reviewState = 'needs_review';
      const id = randomUUID();
      this.db.prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)').run(id, roleId, room, body, null, 'active', at);
      this._revision(id, body, claim, [sourceId], scope, 'active');
      return {sourceId, memoryId: id};
    });
  }
  saveStoryProgress(taskId) {
    return transaction(this.db, () => {
      const evidence = storyProgressEvidence(this.db, taskId),
        roleId = evidence.roleId,
        room = evidence.room,
        scope = this.scope(roleId, room),
        content = operationObservation(evidence),
        id = randomUUID();
      for (const ref of evidence.bindings) {
        const current = this.db.prepare('SELECT version,body_hash FROM content_sources WHERE id=?').get(ref.sourceId);
        if (!current || current.version !== ref.version || current.body_hash !== ref.hash) throw invalid();
        this._source(ref.sourceId, scope, new Map());
      }
      const sourceId = insertSource(this.db, {
        roleId,
        conversation: scope.conversation,
        kind: 'external',
        refId: evidence.id,
        body: content,
        metadata: {
          speaker: 'system:story',
          reviewState: 'ready',
          storyProgress: {taskId, storyId: evidence.storyId, receiptHash: evidence.receiptHash},
        },
      });
      const claim = classifyMemory({content, kind: 'observation'}, {operationEvidence: evidence});
      claim.scopeVersion = scope.scene.version;
      claim.createdBy = 'role:' + roleId;
      claim.creationMethod = 'story_progress_choice';
      claim.timeReferenceAt = evidence.created;
      claim.speaker = 'system:story';
      this.db
        .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)')
        .run(id, roleId, room, content, null, 'active', evidence.created);
      this._revision(id, content, claim, [sourceId], scope, 'active');
      return id;
    });
  }
  _revision(id, content, claim, refs, scope, status, assignedVersionId = null) {
    const versionId = assignedVersionId || randomUUID(),
      number = this.db.prepare('SELECT COALESCE(MAX(number),0)+1 n FROM memory_versions WHERE memory_id=?').get(id).n;
    if (refs.length > 128) throw new Error('该记忆来源链已达到本版上限，未丢弃来源或保存不完整版本');
    const bindings = refs.map(ref => {
      if (typeof ref === 'object') return ref;
      const source = this.db.prepare('SELECT id,version,body_hash FROM content_sources WHERE id=?').get(ref);
      if (!source) throw new Error('记忆来源缺失');
      return {id: source.id, version: source.version, hash: source.body_hash};
    });
    this.db
      .prepare('INSERT INTO memory_versions VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(
        versionId,
        id,
        number,
        content,
        JSON.stringify(claim),
        JSON.stringify(bindings),
        scope.conversation.audience_json,
        scope.sceneId,
        status,
        Date.now()
      );
    this.db
      .prepare(
        'INSERT INTO memory_heads VALUES(?,?) ON CONFLICT(memory_id) DO UPDATE SET version_id=excluded.version_id'
      )
      .run(id, versionId);
    return versionId;
  }
  reviseMemory(data) {
    return this.withdrawalMutation(() => {
      const old = this.db
        .prepare(
          'SELECT m.*,v.id AS version_id,v.claim_json,v.source_ids_json FROM memories m JOIN memory_heads h ON h.memory_id=m.id JOIN memory_versions v ON v.id=h.version_id WHERE m.id=? AND m.role_id=?'
        )
        .get(data.id, data.roleId);
      if (!old) throw new Error('没有这条记忆');
      if (data.expectedVersionId && data.expectedVersionId !== old.version_id)
        throw new Error('记忆已有新版本，请重新打开');
      const scope = this.scope(old.role_id, old.room),
        retracted = data.status === 'retracted',
        content = retracted ? old.content : memoryText(data.content),
        oldClaim = json(old.claim_json);
      if (!content) throw new Error('记忆内容不能为空');
      let claim = oldClaim,
        refs = json(old.source_ids_json);
      if (!retracted) {
        const sourceId = insertSource(this.db, {
          roleId: old.role_id,
          conversation: scope.conversation,
          kind: data.kind === 'external' ? 'external' : 'owner_note',
          refId: randomUUID(),
          body: content,
          metadata: {speaker: 'human:local-owner', reviewState: 'ready', origin: text(data.origin, 1500) || null},
        });
        claim = classifyMemory(
          {...data, content, kind: data.kind || oldClaim.kind, worldId: data.worldId ?? oldClaim.worldId},
          {
            source: {
              kind: 'owner_note',
              body: content,
              speaker: 'human:local-owner',
              origin: text(data.origin, 1500) || null,
            },
          }
        );
        claim.scopeVersion = scope.scene.version;
        claim.timeReferenceAt =
          claim.eventTimeText === oldClaim.eventTimeText ? oldClaim.timeReferenceAt || old.created : Date.now();
        if (oldClaim.reading) claim.reading = oldClaim.reading;
        claim.correctsVersion = old.version_id;
        claim.createdBy = 'human:local-owner';
        claim.creationMethod = 'correction';
        refs = [...refs, sourceId];
      }
      const assignedVersionId = this.withdrawals?.prepareMemoryRevision({
        memoryId: old.id,
        previousVersionId: old.version_id,
        content,
        claim,
        retracted,
        refs,
        roleId: old.role_id,
        expectedVersionId: data.expectedVersionId,
        priorBindings: old.source_ids_json,
      });
      this._revision(old.id, content, claim, refs, scope, retracted ? 'retracted' : 'active', assignedVersionId);
      this.db
        .prepare('UPDATE memories SET content=?,status=? WHERE id=?')
        .run(content, retracted ? 'retracted' : 'active', old.id);
      this.invalidateKey('M:' + old.id, retracted ? 'memory_retracted' : 'memory_corrected');
      if (retracted) {
        for (const ref of refs) {
          const sourceId = typeof ref === 'string' ? ref : ref.id,
            source = this.db
              .prepare('SELECT * FROM content_sources WHERE id=? AND role_id=?')
              .get(sourceId, old.role_id);
          if (source && withdrawsSourceWithMemory(source.kind)) {
            this.db
              .prepare(
                "UPDATE content_sources SET status='retracted',version=version+1 WHERE id=? AND status<>'retracted'"
              )
              .run(sourceId);
            this.invalidateKey('S:' + sourceId, 'source_retracted');
            if (source.kind === 'home_event') this.homeEventRetracted?.(old.role_id, source.ref_id);
          }
        }
      }
      return true;
    });
  }
  retractSource(roleId, room, id) {
    return this.withdrawalMutation(() => {
      const source = this.db
        .prepare(
          'SELECT s.* FROM content_sources s JOIN conversations c ON c.id=s.conversation_id WHERE s.id=? AND s.role_id=? AND c.room=?'
        )
        .get(id, roleId, room);
      if (!source || source.kind === 'persona') throw new Error('来源不属于本会话，或应通过角色设定授权管理');
      this.withdrawals?.retire('source', id, 'source_withdrawal');
      this.db
        .prepare("UPDATE content_sources SET status='retracted',version=version+1 WHERE id=? AND status<>'retracted'")
        .run(id);
      this.invalidateKey('S:' + id, 'source_retracted');
      if (source.kind === 'home_event') this.homeEventRetracted?.(roleId, source.ref_id);
      return true;
    });
  }
  _accountProof(route) {
    if (route.kind !== 'qq-private') return null;
    const binding = this.db.prepare('SELECT * FROM channel_bindings WHERE id=?').get(route.accountId);
    if (binding && (binding.state !== 'active' || binding.self_id !== route.selfId)) throw invalid();
    const row = this.db.prepare('SELECT * FROM accounts WHERE id=?').get(binding?.active_account_id || route.accountId);
    if (
      !row ||
      (binding && row.role_id !== binding.role_id) ||
      !row.reply_enabled ||
      (row.self_id && row.self_id !== route.selfId) ||
      !json(row.owners).includes(route.userId)
    )
      throw invalid();
    return binding ? {id: binding.id, role_id: binding.role_id, binding, account: row} : row;
  }
  _ownerDecisionProof(taskId, scope, profile, context, proofs, trail) {
    const decision = ownerMemoryDecisionProof(this.db, scope, profile, taskId, context.id, context.sequence);
    if (!decision) throw invalid();
    for (const version of decision.activeMemoryVersions) this.withdrawals?.assertUsable('memory_version', version);
    // Live receipts keep the normal S/D dependencies, including all earlier contexts.
    for (const source of decision.sources) this._source(source, scope, proofs, trail);
    this._addProof(proofs, 'R:' + taskId, 1, decision.hash);
    return decision;
  }
  buildContext(...args) {
    return this.withdrawalRead(() => this._buildContext(...args));
  }
  _collectContextCandidates({roleId, room, scope, resolution, recallLab, attempt, onSuppressed}) {
    const candidates = [];
    const collect = (kind, fn) => {
      const ownProofs = new Map();
      try {
        const memory = fn(ownProofs);
        candidates.push({kind, memory, proofs: ownProofs});
      } catch {
        onSuppressed();
      }
    };
    // Notebook originals must use the same shared grants as the other family members.
    const notebookEntry = prepareRead(this.db, 'SELECT 1 FROM settings WHERE key=?');
    for (const m of this.listMemories(roleId, room)) {
      if (notebookEntry.get('family.note.' + m.id)) continue;
      collect('personal', map => {
        const allowed = this._memory(m.id, scope, map, resolution);
        return {
          id: m.id,
          content: allowed.content,
          claim: allowed.claim,
          webDerived: allowed.webDerived,
          recordedAt: allowed.created,
          label: memoryLabel(allowed.claim),
          ...(recallLab ? {versionId: allowed.id} : {}),
        };
      });
    }
    let groupPersona = null;
    if (this.groups?.isGroupChannel(scope.conversation.channel)) {
      const member = prepareRead(
        this.db,
        'SELECT public_source_id FROM group_participants WHERE scene_id=? AND role_id=?'
      ).get(scope.sceneId, roleId);
      if (member?.public_source_id) {
        const allowed = attempt(map => this._source(member.public_source_id, scope, map, resolution));
        if (allowed) groupPersona = allowed.body;
      }
      for (const id of this.groups.shared(scope)) {
        collect('shared', map => {
          const g = this.groups.shareEvidence(id, scope);
          this._addProof(map, 'G:' + id, g.version, g.fingerprint);
          const created = prepareRead(this.db, 'SELECT created FROM share_proposals WHERE id=?').get(id).created;
          return {
            id,
            content: g.view.summary,
            claim: g.view.claim,
            recordedAt: created,
            label: '获准共享摘要 · ' + memoryLabel(g.view.claim),
          };
        });
      }
    }
    return {candidates, groupPersona};
  }
  _surfaceHomeRecent(roleId, candidates, proofs) {
    // 家里最近发生的事：只取已通过来源复核的候选；凭据一并记入上下文，
    // 撤回时这份上下文会一起作废。刚提过的由家庭状态那边的冷却挡掉。
    const homeRecent = [];
    const homeCandidates = [...candidates]
      .filter(c => c.memory?.claim?.sourceKind === 'home_event')
      .sort((a, b) => b.memory.recordedAt - a.memory.recordedAt)
      .map(candidate => {
        const proofKey = [...candidate.proofs.keys()].find(key => key.startsWith('S:'));
        const sourceId = proofKey ? proofKey.slice(2) : null;
        const eventId = sourceId
          ? prepareRead(this.db, 'SELECT ref_id FROM content_sources WHERE id=?').get(sourceId)?.ref_id
          : null;
        return {candidate, eventId};
      })
      .filter(item => !!item.eventId);
    const allowedEventIds = this.homeEventAllowed
      ? new Set(
          this.homeEventAllowed(
            roleId,
            homeCandidates.map(item => item.eventId)
          )
        )
      : null;
    const surfacedEventIds = [];
    for (const {candidate, eventId} of homeCandidates) {
      if (homeRecent.length >= 2) break;
      if (allowedEventIds && !allowedEventIds.has(eventId)) continue;
      if (proofs.size + candidate.proofs.size > MAX_PROOFS - 2) break;
      for (const [key, proof] of candidate.proofs) proofs.set(key, proof);
      homeRecent.push({
        content: candidate.memory.content,
        at: candidate.memory.claim.timeReferenceAt || candidate.memory.recordedAt,
      });
      surfacedEventIds.push(eventId);
    }
    if (surfacedEventIds.length && this.homeEventSurfaced) this.homeEventSurfaced(roleId, surfacedEventIds);
    return homeRecent;
  }
  _findTimeClarification({
    roleId,
    scope,
    taskId,
    inputId,
    query,
    maxHistoryChars,
    candidates,
    ranked,
    resolution,
    attempt,
  }) {
    // Optional continuity must give both history sources and the chosen memory
    // a place in the same proof budget. An unavailable pair leaves ordinary recall intact.
    let continuation;
    try {
      continuation = timeClarificationCandidate({
        db: this.db,
        scope,
        taskId,
        inputId,
        query,
        candidates,
        maxHistoryChars,
        readSource: (messageId, map) => {
          const source = prepareRead(
            this.db,
            "SELECT id FROM content_sources WHERE kind='message' AND ref_id=? AND role_id=? AND conversation_id=?"
          ).get(messageId, roleId, scope.conversation.id);
          if (!source) throw invalid();
          return this._source(source.id, scope, map, resolution);
        },
      });
    } catch {
      continuation = null;
    }
    if (!continuation) return null;
    return attempt(map => {
      for (const proof of [...continuation.proofs.values(), ...continuation.candidate.proofs.values()]) {
        this._addProof(map, proof.source_key, proof.version, proof.fingerprint);
      }
      return ranked.find(candidate => candidate.memory.id === continuation.candidate.memory.id);
    });
  }
  _resolveRecallMemories({
    roleId,
    scope,
    taskId,
    inputId,
    query,
    maxHistoryChars,
    markRecall,
    recallLab,
    candidates,
    ranked,
    resolution,
    attempt,
  }) {
    const annotate =
      markRecall &&
      scope.conversation.room === 'desktop' &&
      scope.conversation.channel === 'desktop' &&
      scope.scene.kind === 'private';
    const continued = annotate
      ? this._findTimeClarification({
          roleId,
          scope,
          taskId,
          inputId,
          query,
          maxHistoryChars,
          candidates,
          ranked,
          resolution,
          attempt,
        })
      : null;
    const ordered = continued ? [continued, ...ranked.filter(candidate => candidate !== continued)] : ranked;
    const testing = annotate && recallLab;
    const hybrid =
      testing && recallLab.mode === 'hybrid'
        ? hybridRecall(candidates, query, {
            continued,
            similarity: recallLab.similarity && (candidate => recallLab.similarity(query, candidate)),
          })
        : null;
    let options = [];
    if (hybrid?.choiceEvidence?.length === 2) {
      options =
        attempt(map => {
          for (const candidate of hybrid.choiceEvidence) {
            for (const [key, proof] of candidate.proofs) this._addProof(map, key, proof.version, proof.fingerprint);
          }
          return hybrid.options;
        }) || [];
    }
    const chosenAll =
      hybrid?.items ||
      selectMemories(ordered).map(candidate => ({
        candidate,
        method: candidate === continued ? 'time' : candidate.score > 0 ? 'text' : 'background',
      }));
    // The recall lab keeps its explicit background-fill comparison. Ordinary
    // private desktop chat only receives memories that actually matched; recent
    // unrelated notes must not become hidden context or hard evidence dependencies.
    const personalDesktop = scope.conversation.channel === 'desktop' && scope.scene.kind === 'private';
    const chosen = testing || !personalDesktop ? chosenAll : chosenAll.filter(({method}) => method !== 'background');
    const labels = {
      time: '接续上轮时间澄清',
      text: '文字线索匹配',
      concept: '中文概念匹配',
      embedding: '本机向量匹配',
      background: '近期补齐（本轮无匹配）',
    };
    const memories = [];
    let matched = 0;
    for (const {candidate, method} of chosen) {
      const allowed = attempt(map => {
        for (const [key, proof] of candidate.proofs) this._addProof(map, key, proof.version, proof.fingerprint);
        return candidate.memory;
      });
      if (!allowed) continue;
      if (hybrid ? method !== 'background' : candidate.score > 0) matched++;
      memories.push(
        annotate ? {...allowed, recallReason: labels[method], ...(testing ? {recallMethod: method} : {})} : allowed
      );
    }
    const recall = {
      eligible: candidates.length,
      selected: memories.length,
      matched,
      limited: candidates.length > memories.length,
      ...(annotate ? {annotated: true} : {}),
      ...(continued ? {continuedTime: true} : {}),
    };
    if (testing) {
      const decision = hybrid
        ? hybrid.decision === 'matched' && !matched
          ? 'clarify'
          : hybrid.decision
        : matched || continued
          ? 'matched'
          : isRecallQuestion(query)
            ? 'clarify'
            : 'background';
      const reason = hybrid
        ? hybrid.decision === 'matched' && !matched
          ? 'no-match'
          : hybrid.reason
        : decision === 'matched'
          ? 'matched'
          : decision === 'clarify'
            ? 'no-match'
            : 'recent';
      recall.lab = {
        mode: recallLab.mode,
        engine: recallLab.similarity ? 'embedding' : 'concept',
        decision,
        reason,
        options,
      };
    }
    return {memories, recall};
  }
  _collectContextHistory({
    roleId,
    room,
    scope,
    inputId,
    taskId,
    contact,
    maxHistoryChars,
    resolution,
    attempt,
    onSuppressed,
  }) {
    const history = [];
    let remaining = maxHistoryChars;
    const rows = contact
      ? historyForContactTask(this.db, {roleId, room, taskId})
      : this.groups?.isGroupChannel(scope.conversation.channel)
        ? this.groups.history(roleId, room, inputId, taskId)
        : historyForTurn(this.db, {roleId, room, inputId, taskId});
    for (const m of rows) {
      if (remaining <= 0 || history.length >= 18) break;
      const source = prepareRead(this.db, "SELECT id FROM content_sources WHERE kind='message' AND ref_id=?").get(m.id);
      if (!source) {
        onSuppressed();
        continue;
      }
      const allowed = attempt(map => this._source(source.id, scope, map, resolution));
      if (allowed) {
        const content = allowed.body.slice(-Math.min(remaining, 1800));
        history.unshift({role: m.speaker === 'assistant' ? 'assistant' : 'user', content});
        remaining -= content.length;
      }
    }
    return history;
  }
  _assertContextTailProofs({
    roleId,
    scope,
    taskId,
    inputId,
    webSourceId,
    contact,
    requiredSources,
    requiredMemories,
    proofs,
    resolution,
  }) {
    for (const sourceId of requiredSources) this._source(sourceId, scope, proofs, resolution);
    for (const memoryId of requiredMemories) this._memory(memoryId, scope, proofs, resolution);
    if (proofs.size > MAX_PROOFS - 2) throw invalid();
    if (inputId) {
      const input = prepareRead(
        this.db,
        "SELECT id FROM content_sources WHERE kind='message' AND ref_id=? AND role_id=?"
      ).get(inputId, roleId);
      if (!input) throw invalid();
      this._source(input.id, scope, proofs);
    } else if (
      !contact &&
      (!webSourceId ||
        !prepareRead(this.db, 'SELECT 1 FROM study_drafts WHERE task_id=? AND source_id=?').get(taskId, webSourceId))
    )
      throw invalid();
    const account = this._accountProof(scope.route);
    if (account) {
      if (account.role_id !== roleId) throw invalid();
      this._addProof(proofs, 'A:' + account.id, 1, digest(account));
    }
  }
  _persistScopedContext({id, roleId, scope, proofs, requestId}) {
    const dependencies = [...proofs.values()];
    this.db
      .prepare('INSERT INTO scoped_contexts VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        roleId,
        scope.conversation.id,
        scope.sceneId,
        scope.scene.version,
        scope.conversation.audience_json,
        scope.conversation.route_json,
        proofDigest(dependencies),
        'valid',
        null,
        Date.now()
      );
    for (const proof of dependencies)
      this.db
        .prepare('INSERT INTO context_sources VALUES(?,?,?,?)')
        .run(id, proof.source_key, proof.version, proof.fingerprint);
    if (requestId) this.db.prepare('INSERT INTO request_contexts VALUES(?,?,?)').run(requestId, id, roleId);
  }
  _buildContext(
    roleId,
    room,
    {
      inputId,
      requestId,
      taskId = null,
      route = null,
      maxHistoryChars = 10000,
      webSourceId = null,
      requiredSources = [],
      requiredMemories = [],
      ownerMemoryDecisions = false,
      markRecall = false,
      recallLab = null,
    } = {}
  ) {
    return transaction(this.db, () => {
      this.assertRunAllowed?.();
      const isolation = prepareRead(this.db, "SELECT value FROM settings WHERE key='p0.restoreIsolation'").get();
      if (isolation && json(isolation.value).isolated) throw new Error('恢复副本仍处于隔离核对状态');
      assertTurnOrderHealthy(this.db);
      const scope = this.scope(roleId, room);
      if (
        !scope.verifiedAudience ||
        scope.sceneState !== 'active' ||
        scope.audience.some(p => !scope.activeMembers.includes(p))
      )
        throw new Error('会话受众或成员尚未核对，暂不调用模型');
      if (route && JSON.stringify(route) !== scope.conversation.route_json) throw invalid();
      const contact =
        inputId === null && !webSourceId && taskId && this.assertContactTask?.(taskId, roleId, room) === true;
      if (!inputId && !webSourceId && !contact) throw invalid();
      const proofs = new Map(),
        resolution = new Set(),
        role = prepareRead(this.db, 'SELECT * FROM roles WHERE id=?').get(roleId);
      let persona = '',
        suppressed = 0,
        recall = null,
        memories = [],
        history = [],
        homeRecent = [];
      const id = randomUUID();
      let ownerDecisions;
      if (ownerMemoryDecisions && inputId && !webSourceId && !contact) {
        try {
          const ownerProofs = new Map();
          const decision = this._ownerDecisionProof(
            taskId,
            scope,
            this.ownerDecisionProfile?.(),
            {id},
            ownerProofs,
            resolution
          );
          if (decision.inputId !== inputId || ownerProofs.size > MAX_PROOFS - 2) throw invalid();
          for (const [key, proof] of ownerProofs) proofs.set(key, proof);
          ownerDecisions = decision.items;
        } catch {
          // A stale local operation record should not prevent the ordinary reply.
          suppressed++;
        }
      }
      const onSuppressed = () => {
        suppressed++;
      };
      const attempt = fn => {
        const candidate = new Map(proofs);
        try {
          const result = fn(candidate);
          if (candidate.size > MAX_PROOFS - 2) throw invalid();
          for (const [key, value] of candidate) proofs.set(key, value);
          return result;
        } catch {
          suppressed++;
          return null;
        }
      };
      if (webSourceId) {
        this._source(webSourceId, scope, proofs);
      } else {
        const p = prepareRead(this.db, "SELECT id FROM content_sources WHERE kind='persona' AND ref_id=?").get(roleId);
        if (p) {
          const allowed = attempt(map => this._source(p.id, scope, map, resolution));
          if (allowed) persona = allowed.body;
        }
        // Validate the query source before local retrieval; never rank another scope's records.
        let query = '';
        if (inputId) {
          const input = prepareRead(
            this.db,
            "SELECT id FROM content_sources WHERE kind='message' AND ref_id=? AND role_id=?"
          ).get(inputId, roleId);
          if (!input) throw invalid();
          query = this._source(input.id, scope, proofs).body;
        }
        const {candidates, groupPersona} = this._collectContextCandidates({
          roleId,
          room,
          scope,
          resolution,
          recallLab,
          attempt,
          onSuppressed,
        });
        if (groupPersona !== null) persona = groupPersona;
        const ranked = rankMemories(candidates, query);
        homeRecent = this._surfaceHomeRecent(roleId, candidates, proofs);
        ({memories, recall} = this._resolveRecallMemories({
          roleId,
          scope,
          taskId,
          inputId,
          query,
          maxHistoryChars,
          markRecall,
          recallLab,
          candidates,
          ranked,
          resolution,
          attempt,
        }));
        history = this._collectContextHistory({
          roleId,
          room,
          scope,
          inputId,
          taskId,
          contact,
          maxHistoryChars,
          resolution,
          attempt,
          onSuppressed,
        });
      }
      this._assertContextTailProofs({
        roleId,
        scope,
        taskId,
        inputId,
        webSourceId,
        contact,
        requiredSources,
        requiredMemories,
        proofs,
        resolution,
      });
      // A dated digest is private memory, not a global snapshot attached after proof collection.
      const homeDays =
        !webSourceId &&
        scope.scene.kind === 'private' &&
        scope.conversation.channel === 'desktop' &&
        room === 'desktop' &&
        this.homeDayDigest
          ? this.homeDayDigest(roleId, event => attempt(map => this.homeMemory(event, scope, map)?.content) || null)
          : [];
      this._persistScopedContext({id, roleId, scope, proofs, requestId});
      return {
        id,
        roleName: role.name,
        persona,
        history,
        memories,
        home: homeRecent,
        homeDays,
        recall,
        suppressed,
        ...(ownerDecisions ? {ownerDecisions} : {}),
        route: scope.route,
        scene: {name: scope.scene.name, kind: scope.scene.kind, worldId: scope.worldId},
      };
    });
  }
  _validatedContext(...args) {
    return this.withdrawalRead(() => this._checkedContext(...args));
  }
  _verifyContextProof(proof, context, scope, checked, mode, pending, ownerProfileBox) {
    const key = proof.source_key;
    if (typeof key !== 'string' || key.length > 180 || !/^[SMADGEXR]:[A-Za-z0-9_-]+$/.test(key)) throw invalid();
    if (key.startsWith('S:')) this._source(key.slice(2), scope, checked, mode);
    else if (key.startsWith('M:')) this._memory(key.slice(2), scope, checked, mode);
    else if (key.startsWith('R:')) {
      ownerProfileBox.value ??= this.ownerDecisionProfile?.();
      this._ownerDecisionProof(key.slice(2), scope, ownerProfileBox.value, context, checked, mode);
    } else if (key.startsWith('A:')) {
      const account = this._accountProof(scope.route);
      if (!account || account.id !== key.slice(2) || account.role_id !== scope.roleId) throw invalid();
      this._addProof(checked, key, 1, digest(account));
    } else if (key.startsWith('E:')) this._groupProof(key.slice(2), scope, checked, mode);
    else if (key.startsWith('G:')) {
      const g = this.groups.shareEvidence(key.slice(2), scope);
      this._addProof(checked, key, g.version, g.fingerprint);
    } else {
      const parent = prepareRead(this.db, 'SELECT rowid AS sequence,* FROM scoped_contexts WHERE id=?').get(
        key.slice(2)
      );
      if (
        !parent ||
        parent.status !== 'valid' ||
        parent.sequence >= context.sequence ||
        (key.startsWith('X:')
          ? parent.scene_id !== context.scene_id ||
            parent.audience_json !== context.audience_json ||
            !this.groups?.isGroupChannel(scope.conversation.channel)
          : parent.role_id !== context.role_id || parent.conversation_id !== context.conversation_id)
      )
        throw invalid();
      this._addProof(checked, key, parent.dependencies_hash, contextStamp(parent));
      pending.push(parent.id);
    }
    if (!sameProof(checked.get(key), proof)) throw invalid();
  }
  _checkedContext(id, cache = new Map()) {
    const token = this.withdrawals?.activeReadToken;
    if (token) {
      this.withdrawalCacheTokens ??= new WeakMap();
      if (this.withdrawalCacheTokens.get(cache) !== token) {
        cache.clear();
        this.withdrawalCacheTokens.set(cache, token);
      }
    }
    if (cache.has(id)) return cache.get(id);
    const pending = [id],
      seen = new Set(),
      verified = new Map(),
      sourceCache = new Map(),
      ownerProfileBox = {value: undefined};
    let root;
    while (pending.length) {
      const currentId = pending.pop();
      if (seen.has(currentId) || cache.has(currentId)) continue;
      if (seen.size >= MAX_CONTEXT_GRAPH) throw invalid();
      seen.add(currentId);
      const context = prepareRead(this.db, 'SELECT rowid AS sequence,* FROM scoped_contexts WHERE id=?').get(currentId);
      if (!context || context.status !== 'valid') throw invalid();
      const conversation = prepareRead(this.db, 'SELECT * FROM conversations WHERE id=? AND role_id=?').get(
        context.conversation_id,
        context.role_id
      );
      if (!conversation) throw invalid();
      const scope = this.scope(context.role_id, conversation.room);
      if (
        !scope.verifiedAudience ||
        scope.sceneState !== 'active' ||
        scope.scene.version !== context.scene_version ||
        scope.conversation.audience_json !== context.audience_json ||
        scope.conversation.route_json !== context.route_json ||
        scope.audience.some(p => !scope.activeMembers.includes(p))
      )
        throw invalid();
      const proofs = prepareRead(
        this.db,
        'SELECT source_key,version,fingerprint FROM context_sources WHERE context_id=? ORDER BY source_key'
      ).all(currentId);
      if (!proofs.length || proofs.length > MAX_PROOFS || proofDigest(proofs) !== context.dependencies_hash)
        throw invalid();
      const checked = new Map(),
        stored = new Map(proofs.map(proof => [proof.source_key, proof])),
        mode = {checkOnly: true, sourceCache};
      for (const proof of proofs) {
        this._verifyContextProof(proof, context, scope, checked, mode, pending, ownerProfileBox);
      }
      for (const [key, proof] of checked) if (!sameProof(stored.get(key), proof)) throw invalid();
      const result = {context, proofs};
      verified.set(currentId, result);
      if (currentId === id) root = result;
    }
    if (!root) throw invalid();
    for (const [key, value] of verified) cache.set(key, value);
    return root;
  }
  assertContext(id, {roleId, room, route} = {}) {
    try {
      const result = this._validatedContext(id),
        c = result.context,
        conversation = prepareRead(this.db, 'SELECT room FROM conversations WHERE id=?').get(c.conversation_id);
      if (
        (roleId && roleId !== c.role_id) ||
        (room && room !== conversation.room) ||
        (route && JSON.stringify(route) !== c.route_json)
      )
        throw invalid();
      return c;
    } catch {
      throw invalid();
    }
  }
  bindOutgoing(outgoingId, contextId, roleId) {
    return transaction(this.db, () => {
      const c = this.assertContext(contextId, {roleId}),
        route = json(c.route_json),
        out = this.db.prepare('SELECT * FROM outgoing WHERE id=?').get(outgoingId);
      if (
        !out ||
        !['qq-private', 'onebot-simulation'].includes(route.kind) ||
        out.account_id !== route.accountId ||
        out.room !== route.room
      )
        throw invalid();
      if (route.kind === 'onebot-simulation') {
        const task = this.groups?.runtime.task(outgoingId);
        if (!task || task.role_id !== roleId) throw invalid();
        this.groups.simulator?.assertTask(task);
        if (!this.groups.simulator) throw invalid();
      } else {
        const account = this._accountProof(route);
        if (account.role_id !== roleId) throw invalid();
      }
      this.db.prepare('INSERT INTO outgoing_contexts VALUES(?,?,?)').run(outgoingId, contextId, roleId);
    });
  }
  readSourceForContext(roleId, room, id) {
    const result = this._source(id, this.scope(roleId, room), new Map());
    return {body: result.body, kind: result.source.kind, speaker: result.metadata.speaker};
  }
  memoryAvailable(roleId, room, id) {
    try {
      this._memory(id, this.scope(roleId, room), new Map());
      return true;
    } catch {
      return false;
    }
  }
  inspectSourceForOwner(roleId, room, id) {
    const source = this.db.prepare('SELECT * FROM content_sources WHERE id=? AND role_id=?').get(id, roleId),
      conversation = this.db.prepare('SELECT * FROM conversations WHERE role_id=? AND room=?').get(roleId, room);
    if (!source || !conversation || source.conversation_id !== conversation.id)
      throw new Error('来源不属于所选角色和会话');
    const body = sourceBody(this.db, source, conversation);
    if (contentHash(body) !== source.body_hash) throw new Error('来源指纹不符，暂不展示');
    return {
      id,
      body,
      kind: source.kind,
      status: source.status,
      version: source.version,
      metadata: json(source.metadata_json),
    };
  }
  exportMemories(...args) {
    return this.withdrawalRead(() => this._exportMemories(...args));
  }
  _exportMemories(roleId, room) {
    const scope = this.scope(roleId, room),
      records = [];
    let excluded = 0;
    for (const row of this.listMemories(roleId).filter(m => m.room === room)) {
      try {
        const m = this._memory(row.id, scope, new Map());
        records.push({
          id: row.id,
          versionId: m.id,
          version: m.number,
          content: m.content,
          claim: m.claim,
          sourceReferences: row.sourceIds,
        });
      } catch {
        excluded++;
      }
    }
    return {
      format: 'cohabit-memory-export-v1',
      createdAt: new Date().toISOString(),
      roleId,
      sceneId: scope.sceneId,
      sceneName: scope.scene.name,
      sceneKind: scope.scene.kind,
      worldId: scope.worldId,
      room,
      audience: scope.audience,
      records,
      excluded,
      scope: 'Only currently usable records in this role and conversation; not an approval to disclose elsewhere',
    };
  }
  requestShare(roleId, memoryId, targetSceneId) {
    return transaction(this.db, () => {
      const memory = this.db
        .prepare(
          'SELECT m.room,h.version_id FROM memories m JOIN memory_heads h ON h.memory_id=m.id WHERE m.id=? AND m.role_id=?'
        )
        .get(memoryId, roleId);
      if (!memory || !this.db.prepare('SELECT id FROM scenes WHERE id=?').get(targetSceneId))
        throw new Error('来源或目标场景不存在');
      this._memory(memoryId, this.scope(roleId, memory.room), new Map());
      const id = randomUUID();
      this.db
        .prepare('INSERT INTO memory_share_grants VALUES(?,?,?,?,?,?,?,?)')
        .run(id, memory.version_id, targetSceneId, '[]', '', 'pending', 1, Date.now());
      return id;
    });
  }
  rejectShare(roleId, id, state = 'rejected') {
    if (!['rejected', 'revoked'].includes(state)) throw new Error('本阶段尚未开放跨范围分享批准');
    const grant = this.db
      .prepare(
        'SELECT g.id FROM memory_share_grants g JOIN memory_versions v ON v.id=g.memory_version_id JOIN memories m ON m.id=v.memory_id WHERE g.id=? AND m.role_id=?'
      )
      .get(id, roleId);
    if (!grant) throw new Error('没有属于当前角色的分享申请');
    this.db.prepare('UPDATE memory_share_grants SET state=?,version=version+1 WHERE id=?').run(state, id);
    return true;
  }
}
