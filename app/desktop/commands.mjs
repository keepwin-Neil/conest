import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertSafeModeCommand, safeModeStatus, enterSafeMode, exitSafeMode} from '../core/safe-mode.mjs';
import {auditLibrary} from '../core/home-audit.mjs';
import {assertContactRequest} from '../core/proactive-contact.mjs';
import {assertCandidateRequest} from '../core/memory-candidates.mjs';
import {assertStoryRequest} from '../core/story-work.mjs';
import {imageType, validateStaticImage} from '../core/media.mjs';
import {createBackup, restoreBackup, recheckIsolatedWithdrawals} from '../core/backup.mjs';
import {APP_VERSION, SCHEMA_VERSION} from '../core/schema.mjs';
import {writeMemoryExport} from './memory-export.mjs';
// Native main validates frame origin and argument limits before dispatch.
export function createCommandDispatcher({studio, dialog, window, bili, continuity = null}) {
  const attachments = new Map();
  return async (action, args) => {
    try {
      const guard = () => assertSafeModeCommand(studio.db, action, args);
      guard();
      if (typeof action === 'string' && action.startsWith('contact.')) assertContactRequest(action.slice(8), args);
      if (typeof action === 'string' && action.startsWith('story.')) assertStoryRequest(action.slice(6), args);
      let result;
      switch (action) {
        case 'story.view':
          result = studio.story.view(args);
          break;
        case 'story.homeResume':
          result = studio.story.homeResume(args);
          break;
        case 'story.start':
          result = studio.story.start(args);
          break;
        case 'story.control':
          result = studio.story.control(args);
          break;
        case 'story.draft':
          result = studio.story.draft(args);
          break;
        case 'contact.status':
          result = studio.contacts.status(args.roleId);
          break;
        case 'contact.save':
          result = studio.contacts.configure(args);
          break;
        case 'contact.dnd':
          result = studio.contacts.dnd(args);
          break;
        case 'contact.review':
          result = studio.contacts.review(args);
          break;
        case 'family.view':
          result = studio.family.view(args.mode, args.before ?? null);
          break;
        case 'family.setup': {
          const existing = studio.family.record();
          studio.family.ensure(args.choices);
          result = studio.family.view(args.mode);
          if (!existing) studio.update();
          break;
        }
        case 'family.mode':
          result = studio.family.switchMode(args.mode);
          break;
        case 'family.send':
          result = studio.family.start(args);
          break;
        case 'family.stop':
          result = studio.family.stop();
          break;
        case 'family.notes':
          result = studio.family.notes.view(args.before ?? null);
          break;
        case 'family.note.view':
          result = {book: studio.family.notes.scope(), note: args.id ? studio.family.notes.record(args.id) : null};
          break;
        case 'family.note.source': {
          const note = studio.family.notes.record(args.id);
          const source = studio.db.memory.inspectSourceForOwner(note.roleId, note.room, note.sourceIds.at(-1));
          result = {note, source: {...source, noteVersion: note.version}};
          break;
        }
        case 'family.note.save':
          result = studio.family.notes.save(args);
          break;
        case 'family.note.remove':
          result = studio.family.notes.remove(args);
          break;
        case 'bili.publish.prepare':
        case 'bili.publish.confirm':
        case 'bili.publish.status':
          if (!bili) throw Error('请从桌面角色窗口核对这次互动。');
          result = await bili.publisher[action.slice('bili.publish.'.length)](args);
          break;
        case 'bili.feedback.list':
          result = studio.biliFeedback.list(args.roleId, args.before ?? null);
          break;
        case 'bili.feedback.view':
          result = studio.biliFeedback.view(args.roleId, args.taskId);
          break;
        case 'bili.feedback.frame':
          result = await studio.biliFeedback.frame(args.roleId, args.taskId, args.frameId);
          break;
        case 'bili.status':
        case 'bili.open':
        case 'bili.mode':
        case 'bili.navigate':
        case 'bili.observe':
        case 'bili.close':
        case 'bili.capture':
        case 'bili.preview':
        case 'bili.feedback':
          if (!bili) throw Error('B 站可视化窗口需从桌面程序打开。');
          result = action === 'bili.status' ? bili.status(args.roleId) : await bili[action.slice(5)](args);
          break;
        case 'draft.status':
          result = studio.studyDrafts.status(args.roleId, args.room || 'desktop', {
            filter: args.filter,
            before: args.before,
          });
          break;
        case 'draft.grant':
          result = studio.studyDrafts.configure(args);
          break;
        case 'draft.review':
          result = studio.studyDrafts.review(args);
          break;
        case 'web.read':
          result = await studio.webStudy.read(args);
          break;
        case 'plan.status':
          result = studio.readingPlans.status(args.roleId, args.room || 'desktop');
          break;
        case 'plan.save':
          result = studio.readingPlans.configure(args);
          break;
        case 'plan.pause':
          result = studio.readingPlans.pause(args);
          break;
        case 'web.list':
          result = studio.webStudy.list(args.roleId, args.room || 'desktop');
          break;
        case 'web.topics':
          result = studio.db.db
            .prepare(
              "SELECT c.room,s.name,s.state FROM conversations c JOIN scenes s ON s.id=c.scene_id WHERE c.role_id=? AND c.channel='desktop' AND s.kind='private' ORDER BY c.created,c.id"
            )
            .all(args.roleId);
          break;
        case 'web.view':
          result = studio.webStudy.view(args.roleId, args.room || 'desktop', args.readId);
          break;
        case 'web.summarize':
          result = await studio.webStudy.summarize(args);
          break;
        case 'web.save':
          result = studio.webStudy.save(args);
          break;
        case 'web.withdraw':
          result = studio.webStudy.withdraw(args);
          break;
        case 'snapshot':
          result = studio.snapshot();
          break;
        case 'maintenance.status':
          result = {
            appVersion: APP_VERSION,
            schemaVersion: SCHEMA_VERSION,
            recovery: studio.db.recoveryStatus(),
            integrity: studio.db.turnOrderStatus(),
            directory: studio.db.directory,
            turnRepair: studio.turnRepairs?.report() || null,
            withdrawals: studio.db.withdrawals?.status() || null,
          };
          break;
        case 'maintenance.withdrawals.status':
          result = studio.db.withdrawals.status();
          break;
        case 'maintenance.withdrawals.enable':
          try {
            result = studio.db.withdrawals.enroll();
          } finally {
            studio.update();
          }
          break;
        case 'maintenance.withdrawals.recheck': {
          const cap = studio.db.withdrawals.replayCapability();
          if (!cap) throw Error('当前资料没有权威核对能力');
          const picked = await dialog.showOpenDialog(window, {
            title: '选择已恢复并关闭的隔离副本目录',
            properties: ['openDirectory'],
          });
          if (picked.canceled) {
            result = {cancelled: true};
            break;
          }
          guard();
          result = recheckIsolatedWithdrawals(picked.filePaths[0], cap);
          break;
        }
        case 'maintenance.turnRepair.status':
          result = studio.turnRepairs.report();
          break;
        case 'maintenance.turnRepair.preview':
          result = studio.turnRepairs.preview();
          break;
        case 'maintenance.turnRepair.apply': {
          studio.turnRepairs.currentPreview(args.id, args.reviewHash);
          const picked = await dialog.showOpenDialog(window, {
            title: '选择修正前备份的位置（会创建新目录）',
            properties: ['openDirectory', 'createDirectory'],
          });
          if (picked.canceled) {
            result = {cancelled: true};
            break;
          }
          guard();
          const destination = path.join(picked.filePaths[0], '共栖顺序修正前-' + randomUUID());
          result = await studio.turnRepairs.apply({
            id: args.id,
            reviewHash: args.reviewHash,
            backupDestination: destination,
          });
          break;
        }
        case 'maintenance.backup': {
          const picked = await dialog.showOpenDialog(window, {
            title: '选择备份存放位置（会创建一个新目录）',
            properties: ['openDirectory', 'createDirectory'],
          });
          if (picked.canceled) {
            result = {cancelled: true};
            break;
          }
          const name = '共栖备份-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 6);
          const saved = await createBackup(studio.db.directory, path.join(picked.filePaths[0], name));
          result = {
            directory: saved.directory,
            backupId: saved.manifest.backupId,
            tables: saved.manifest.tables,
            externalAttachments: saved.manifest.attachments.filter(a => a.status !== 'local').length,
          };
          break;
        }
        case 'maintenance.restore': {
          const picked = await dialog.showOpenDialog(window, {
            title: '选择备份目录中的 manifest.json',
            properties: ['openFile'],
            filters: [{name: '备份清单', extensions: ['json']}],
          });
          if (picked.canceled) {
            result = {cancelled: true};
            break;
          }
          if (path.basename(picked.filePaths[0]) !== 'manifest.json')
            throw new Error('请选择备份目录中的 manifest.json');
          guard();
          const location = await dialog.showOpenDialog(window, {
            title: '选择恢复副本存放位置（不会覆盖当前资料）',
            properties: ['openDirectory', 'createDirectory'],
          });
          if (location.canceled) {
            result = {cancelled: true};
            break;
          }
          guard();
          const name = '共栖恢复-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 6);
          const saved = await restoreBackup(
            path.dirname(picked.filePaths[0]),
            path.join(location.filePaths[0], name, 'library'),
            {withdrawalAuthority: studio.db.withdrawals?.safeReplayCapability() || null}
          );
          result = {
            directory: saved.directory,
            changes: saved.report.changes,
            verified: Object.values(saved.report.comparison).every(x => x.equal),
            isolated: true,
            withdrawals: saved.report.withdrawals,
          };
          break;
        }
        case 'simulation.status':
          if (!studio.simulation) throw Error('当前资料没有可信离线演练环境');
          result = studio.simulation.status(args.sceneId);
          break;
        case 'simulation.message':
          if (!studio.simulation) throw Error('当前资料没有可信离线演练环境');
          result = await studio.simulation.inject({
            sceneId: args.sceneId,
            senderId: args.senderId,
            content: args.content,
          });
          break;
        case 'simulation.members':
          if (!studio.simulation) throw Error('当前资料没有可信离线演练环境');
          studio.simulation.assertActive();
          result = studio.simulation.network.setMembers(studio.simulation.plan(args.sceneId).group_id, args.members);
          studio.update();
          break;
        case 'simulation.ingress':
          if (!studio.simulation) throw Error('当前资料没有可信离线演练环境');
          result = studio.simulation.rearm(args.sceneId, {ingressSelfId: args.selfId});
          break;
        case 'group.list':
          result = studio.db.groups.list();
          break;
        case 'group.create':
          result = studio.db.groups.create({
            name: args.name,
            roleIds: args.roleIds,
            cooldownMs: args.cooldownMs,
            unaddressed: args.unaddressed,
          });
          studio.update();
          break;
        case 'group.view':
          result = {
            space: studio.db.groups.space(args.sceneId),
            participants: studio.db.groups.list().find(g => g.scene_id === args.sceneId)?.participants || [],
            posts: studio.db.groups.publicHistory(args.sceneId),
          };
          break;
        case 'group.send':
          result = await studio.groupChat({
            sceneId: args.sceneId,
            content: args.content,
            targetRoleId: args.targetRoleId || null,
          });
          break;
        case 'group.update':
          result = studio.db.groups.update({sceneId: args.sceneId, roleIds: args.roleIds, state: args.state});
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'group.participant.ownerInfo':
          result = studio.db.groups.participantOwnerInfo(args.sceneId, args.roleId);
          break;
        case 'group.intro.preview':
          result = studio.db.groups.previewIntro({
            sceneId: args.sceneId,
            roleId: args.roleId,
            body: args.body,
            expected: args.expected,
          });
          break;
        case 'group.intro.publish':
          result = studio.db.groups.publishIntro({id: args.id, reviewHash: args.reviewHash});
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'group.participant':
          result = studio.db.groups.setParticipant({
            sceneId: args.sceneId,
            roleId: args.roleId,
            participating: args.participating,
            topics: args.topics,
            publicIntro: args.publicIntro,
          });
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'group.post.withdraw':
          result = studio.db.groups.withdrawPost(args.sceneId, args.id);
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'group.share.propose':
          result = studio.db.groups.propose({
            roleId: args.roleId,
            memoryId: args.memoryId,
            memoryVersionId: args.memoryVersionId,
            sceneId: args.sceneId,
            summary: args.summary,
          });
          studio.update();
          break;
        case 'group.share.approve':
          result = studio.db.groups.approve({id: args.id, revision: args.revision, reviewHash: args.reviewHash});
          studio.update();
          break;
        case 'group.share.revoke':
          result = studio.db.groups.revoke(args.id);
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'group.share.ownerList':
          result = studio.db.groups.shareList(args.sceneId);
          break;
        case 'role.save': {
          const {personaApproval, ...data} = args;
          result = studio.saveRole(data, {personaApproval});
          break;
        }
        case 'history': {
          const room = args.room || 'desktop',
            scope = studio.db.memory.scope(args.roleId, room),
            persona = studio.db.db
              .prepare("SELECT * FROM content_sources WHERE kind='persona' AND ref_id=?")
              .get(args.roleId);
          const messages = studio.db.history(args.roleId, room);
          result = {
            messages,
            rooms: studio.db.rooms(args.roleId),
            memories: studio.db
              .memories(args.roleId)
              .filter(m => m.room === room)
              .map(m => ({
                ...m,
                withdrawalRecorded: !!studio.db.withdrawals?.hasLocalEffect('memory_version', m.version_id),
                usable: studio.db.memory.memoryAvailable(args.roleId, room, m.id),
              })),
            conversation: {
              ...scope.conversation,
              name: scope.scene.name,
              state: scope.scene.state,
              worldId: scope.worldId,
              version: scope.scene.version,
              personaAllowed: !!(persona && studio.db.memory._grant(persona, scope)),
              personaInfo: studio.db.memory.personaInfo(args.roleId),
              audience: scope.audience,
            },
          };
          if (args.decisionSummaries === true && room === 'desktop')
            result.decisionSummaries = studio.memoryCandidates.turnSummaries(scope, messages);
          break;
        }
        case 'conversation.create':
          if (args.includePersona && !args.personaApproval) throw new Error('请先查看要带入的角色设定');
          result = studio.db.memory.createLocal(args.roleId, {
            name: args.name,
            kind: args.kind,
            includePersona: args.includePersona === true,
            personaApproval: args.personaApproval,
          });
          studio.update();
          break;
        case 'conversation.update':
          result = studio.updateScene({roleId: args.roleId, sceneId: args.sceneId, state: args.state});
          break;
        case 'conversation.persona':
          if (args.enabled && !args.approval) throw new Error('请先查看并确认这份设定');
          studio.db.memory.setPersonaPermission(args.roleId, args.sceneId, args.enabled === true, args.approval);
          studio.cancelInvalidated();
          studio.update();
          result = true;
          break;
        case 'memory.candidates':
          assertCandidateRequest('view', args);
          result = studio.memoryCandidates.view(args);
          break;
        case 'memory.candidate.source':
          result = studio.memoryCandidates.original(args);
          break;
        case 'memory.candidate.review':
          assertCandidateRequest('review', args);
          result = studio.memoryCandidates.review(args);
          break;
        case 'memory.save':
          result = studio.saveMemory(args);
          break;
        case 'memory.revise':
          result = studio.reviseMemory(args);
          break;
        case 'memory.source':
          result = studio.db.memory.inspectSourceForOwner(args.roleId, args.room || 'desktop', args.id);
          break;
        case 'memory.source.retract':
          result = studio.db.memory.retractSource(args.roleId, args.room || 'desktop', args.id);
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'memory.operation':
          result = studio.db.memory.saveOperationMemory({
            roleId: args.roleId,
            room: args.room || 'desktop',
            requestId: args.requestId,
          });
          studio.update();
          break;
        case 'memory.export': {
          const picked = await dialog.showSaveDialog(window, {
            title: '导出当前会话可用记忆',
            defaultPath: '共栖记忆.json',
            filters: [{name: 'JSON', extensions: ['json']}],
          });
          if (picked.canceled || !picked.filePath) {
            result = {cancelled: true};
            break;
          }
          const data = studio.db.memory.exportMemories(args.roleId, args.room || 'desktop');
          writeMemoryExport(studio.db.directory, picked.filePath, data);
          result = {count: data.records.length, excluded: data.excluded, directory: picked.filePath};
          break;
        }
        case 'model.save':
          result = await studio.saveModel(args);
          break;
        case 'model.list':
          result = await studio.listModels(args);
          break;
        case 'home.snapshot':
          result = studio.home.snapshot(args.roleId);
          break;
        case 'home.apply':
          result = studio.home.apply(args);
          break;
        case 'home.events':
          result = studio.home.events(args.roleId, {after: args.after, limit: args.limit});
          break;
        case 'home.memory':
          result = studio.home.memoryIndex(args.roleId, {after: args.after, limit: args.limit});
          break;
        case 'home.digest':
          result = studio.home.dayDigest(args.roleId, {days: args.days, perDay: args.perDay});
          break;
        case 'plugins.list':
          result = studio.plugins.list();
          break;
        case 'plugins.enable':
          result = {id: args.id, enabled: studio.plugins.setEnabled(args.id, true)};
          break;
        case 'plugins.disable':
          result = {id: args.id, enabled: studio.plugins.setEnabled(args.id, false)};
          break;
        case 'plugins.status':
          result = studio.pluginRunner.status();
          break;
        case 'plugins.run':
          result = await studio.pluginRunner.call(args.roleId, args.id, args.method || 'run', args.args || {});
          break;
        case 'home.audit':
          result = auditLibrary(studio.db.db);
          break;
        case 'diag.snapshot': {
          const snap = studio.snapshot(),
            guard = studio.pluginRunner.status().guard;
          const home = args.roleId ? studio.home.snapshot(args.roleId) : null;
          result = {
            takenAt: new Date().toISOString(),
            appVersion: APP_VERSION,
            schemaVersion: SCHEMA_VERSION,
            safe: snap.safe,
            plugins: snap.plugins,
            guard,
            audit: auditLibrary(studio.db.db),
            roles: snap.roles.map(r => ({id: r.id, name: r.name, personaVersion: r.personaInfo?.version ?? null})),
            memoryCount: args.roleId ? studio.db.memories(args.roleId).length : null,
            home: home
              ? {
                  place: home.actor?.place ?? null,
                  room: home.actor?.room ?? null,
                  events: home.events.slice(-5).map(e => ({
                    at: e.at,
                    type: e.type,
                    text: e.memoryText || e.text,
                    source: e.source || null,
                    retracted: !!e.memoryRetracted,
                  })),
                }
              : null,
          };
          break;
        }
        case 'safe.status':
          result = safeModeStatus(studio.db);
          break;
        case 'safe.enter':
          result = enterSafeMode(studio.db, args.reason || '手动进入');
          studio.cancelInvalidated();
          studio.update();
          break;
        case 'safe.exit':
          result = exitSafeMode(studio.db);
          studio.update();
          break;
        case 'model.template':
          result = studio.db.useModelAsTemplate(args.roleId);
          studio.update();
          break;
        case 'model.requests':
          result = studio.db.modelRequests(args.roleId);
          break;
        case 'model.checkCredential':
          result = await studio.checkCredential(args.roleId);
          break;
        case 'account.save':
          result = await studio.saveAccount(args);
          break;
        case 'account.connect':
          result = await studio.connect(args.id);
          break;
        case 'account.disconnect':
          studio.disconnect(args.id);
          result = true;
          break;
        case 'chat.stop':
          studio.stop(args.roleId, args.room || 'desktop');
          result = true;
          break;
        case 'runtime.status':
          result = studio.runtimeStatus(args.roleId || null);
          break;
        case 'runtime.stop':
          result = studio.stopScope(args.scope);
          break;
        case 'runtime.resume':
          result = studio.resumeScope(args.scope);
          break;
        case 'runtime.budget':
          result = studio.saveBudget(args.policy);
          break;
        case 'runtime.review':
          result = studio.db.runtime.review(args);
          studio.update();
          break;
        case 'runtime.retry':
          result = studio.runner.retry(args);
          studio.update();
          break;
        case 'runtime.primary':
          result = studio.selectPrimary(args);
          break;
        case 'runtime.circuit.reset':
          result = studio.db.runtime.resetCircuit(args.key);
          studio.update();
          break;
        case 'chat.send': {
          const room = args.room || 'desktop',
            ids = Array.isArray(args.attachments) ? args.attachments : [];
          if (ids.length > 3) throw new Error('单条最多3张附图');
          const images = ids.map(id => {
            const a = attachments.get(id);
            if (!a || a.roleId !== args.roleId || a.room !== room)
              throw new Error('附图已过期或不属于这个会话，请重新选择');
            return a;
          });
          const acceptDraft = continuity?.prepareDraftConsumption(args, room);
          result = await studio.chat({
            roleId: args.roleId,
            room,
            content: args.content,
            images,
            memoryCandidate: args.memoryCandidate,
            acceptDraft,
          });
          for (const id of ids) attachments.delete(id);
          break;
        }
        case 'image.choose': {
          if (studio.db.setting('offline.profile', null)) throw new Error('离线群演练不读取图片或运行媒体工具');
          studio.db.role(args.roleId);
          const room = args.room || 'desktop';
          if (studio.db.memory.conversation(args.roleId, room).channel !== 'desktop')
            throw new Error('只能为本机私人会话选择附图');
          const picked = await dialog.showOpenDialog(window, {
            title: '选择要给角色看的图片或动图',
            properties: ['openFile', 'multiSelections'],
            filters: [{name: '图片和动图', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif']}],
          });
          guard();
          const candidates = [];
          for (const file of picked.filePaths.slice(0, 3)) {
            if (fs.statSync(file).size > 10 * 1024 * 1024) throw new Error('单张图片不能超过10MB');
            const buffer = fs.readFileSync(file),
              type = imageType(buffer);
            if (type !== 'gif') await validateStaticImage(buffer, type);
            candidates.push({id: randomUUID(), name: path.basename(file), buffer});
          }
          guard();
          result = candidates.map(({id, name, buffer}) => {
            attachments.set(id, {buffer, roleId: args.roleId, room});
            return {id, name};
          });
          while (attachments.size > 12) attachments.delete(attachments.keys().next().value);
          break;
        }
        case 'roles.import': {
          const picked = await dialog.showOpenDialog(window, {
            title: '选择原 QQ Agent 的 config.json（只导入角色设定）',
            properties: ['openFile', 'multiSelections'],
            filters: [{name: '配置文件', extensions: ['json']}],
          });
          if (picked.canceled) {
            result = [];
            break;
          }
          guard();
          result = [];
          for (const file of picked.filePaths.slice(0, 20)) {
            if (fs.statSync(file).size > 4 * 1024 * 1024) throw new Error('配置文件过大');
            const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
            const persona = cfg.persona;
            if (!persona?.botName) continue;
            result.push(studio.db.saveRole({name: persona.botName, persona: persona.roleText || ''}));
          }
          studio.update();
          break;
        }
        default:
          throw new Error('暂不支持这个操作');
      }
      return {ok: true, value: result};
    } catch (e) {
      return {
        ok: false,
        ...(e?.code === 'SAFE_MODE' ? {code: 'SAFE_MODE'} : {}),
        error: String(e?.message || '操作未完成').slice(0, 300),
      };
    }
  };
}
