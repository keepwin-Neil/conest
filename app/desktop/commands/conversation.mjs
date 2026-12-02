import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertCandidateRequest} from '../../core/memory-candidates.mjs';
import {imageType, validateStaticImage} from '../../core/media.mjs';
import {writeMemoryExport} from '../memory-export.mjs';

export function createConversationCommands({studio, dialog, window, continuity}) {
  const attachments = new Map();

  return {
    'role.save'(args) {
      const {personaApproval, ...data} = args;
      return studio.saveRole(data, {personaApproval});
    },
    history(args) {
      const room = args.room || 'desktop';
      const scope = studio.db.memory.scope(args.roleId, room);
      const persona = studio.db.db
        .prepare("SELECT * FROM content_sources WHERE kind='persona' AND ref_id=?")
        .get(args.roleId);
      const messages = studio.db.history(args.roleId, room);
      const result = {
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
      if (args.decisionSummaries === true && room === 'desktop') {
        result.decisionSummaries = studio.memoryCandidates.turnSummaries(scope, messages);
      }
      return result;
    },
    'conversation.create'(args) {
      if (args.includePersona && !args.personaApproval) throw new Error('请先查看要带入的角色设定');
      const result = studio.db.memory.createLocal(args.roleId, {
        name: args.name,
        kind: args.kind,
        includePersona: args.includePersona === true,
        personaApproval: args.personaApproval,
      });
      studio.update();
      return result;
    },
    'conversation.update'(args) {
      return studio.updateScene({roleId: args.roleId, sceneId: args.sceneId, state: args.state});
    },
    'conversation.persona'(args) {
      if (args.enabled && !args.approval) throw new Error('请先查看并确认这份设定');
      studio.db.memory.setPersonaPermission(args.roleId, args.sceneId, args.enabled === true, args.approval);
      studio.cancelInvalidated();
      studio.update();
      return true;
    },
    'memory.candidates'(args) {
      assertCandidateRequest('view', args);
      return studio.memoryCandidates.view(args);
    },
    'memory.candidate.source'(args) {
      return studio.memoryCandidates.original(args);
    },
    'memory.candidate.review'(args) {
      assertCandidateRequest('review', args);
      return studio.memoryCandidates.review(args);
    },
    'memory.save'(args) {
      return studio.saveMemory(args);
    },
    'memory.revise'(args) {
      return studio.reviseMemory(args);
    },
    'memory.source'(args) {
      return studio.db.memory.inspectSourceForOwner(args.roleId, args.room || 'desktop', args.id);
    },
    'memory.source.retract'(args) {
      const result = studio.db.memory.retractSource(args.roleId, args.room || 'desktop', args.id);
      studio.cancelInvalidated();
      studio.update();
      return result;
    },
    'memory.operation'(args) {
      const result = studio.db.memory.saveOperationMemory({
        roleId: args.roleId,
        room: args.room || 'desktop',
        requestId: args.requestId,
      });
      studio.update();
      return result;
    },
    async 'memory.export'(args) {
      const picked = await dialog.showSaveDialog(window, {
        title: '导出当前会话可用记忆',
        defaultPath: '共栖记忆.json',
        filters: [{name: 'JSON', extensions: ['json']}],
      });
      if (picked.canceled || !picked.filePath) return {cancelled: true};
      const data = studio.db.memory.exportMemories(args.roleId, args.room || 'desktop');
      writeMemoryExport(studio.db.directory, picked.filePath, data);
      return {count: data.records.length, excluded: data.excluded, directory: picked.filePath};
    },
    'chat.stop'(args) {
      return studio.turns.stop(args.roleId, args.room || 'desktop');
    },
    'turn.stop'(args) {
      return studio.turns.stop(args.roleId, args.room || 'desktop');
    },
    'turn.submit'(args) {
      return studio.turns.submitScoped(args, {continuity});
    },
    'turn.status'(args) {
      return studio.turns.statusScoped(args);
    },
    'turn.read'(args) {
      return studio.turns.readScoped(args);
    },
    async 'chat.send'(args) {
      const room = args.room || 'desktop';
      const ids = Array.isArray(args.attachments) ? args.attachments : [];
      if (ids.length > 3) throw new Error('单条最多3张附图');
      const images = ids.map(id => {
        const a = attachments.get(id);
        if (!a || a.roleId !== args.roleId || a.room !== room) {
          throw new Error('附图已过期或不属于这个会话，请重新选择');
        }
        return a;
      });
      const acceptDraft = continuity?.prepareDraftConsumption(args, room);
      const result = await studio.turns.send({
        roleId: args.roleId,
        room,
        content: args.content,
        images,
        memoryCandidate: args.memoryCandidate,
        acceptDraft,
      });
      for (const id of ids) attachments.delete(id);
      return result;
    },
    async 'image.choose'(args, {guard}) {
      if (studio.db.setting('offline.profile', null)) throw new Error('离线群演练不读取图片或运行媒体工具');
      studio.db.role(args.roleId);
      const room = args.room || 'desktop';
      if (studio.db.memory.conversation(args.roleId, room).channel !== 'desktop') {
        throw new Error('只能为本机私人会话选择附图');
      }
      const picked = await dialog.showOpenDialog(window, {
        title: '选择要给角色看的图片或动图',
        properties: ['openFile', 'multiSelections'],
        filters: [{name: '图片和动图', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif']}],
      });
      guard();
      const candidates = [];
      for (const file of picked.filePaths.slice(0, 3)) {
        if (fs.statSync(file).size > 10 * 1024 * 1024) throw new Error('单张图片不能超过10MB');
        const buffer = fs.readFileSync(file);
        const type = imageType(buffer);
        if (type !== 'gif') await validateStaticImage(buffer, type);
        candidates.push({id: randomUUID(), name: path.basename(file), buffer});
      }
      guard();
      const result = candidates.map(({id, name, buffer}) => {
        attachments.set(id, {buffer, roleId: args.roleId, room});
        return {id, name};
      });
      while (attachments.size > 12) attachments.delete(attachments.keys().next().value);
      return result;
    },
    async 'roles.import'(_args, {guard}) {
      const picked = await dialog.showOpenDialog(window, {
        title: '选择原 QQ Agent 的 config.json（只导入角色设定）',
        properties: ['openFile', 'multiSelections'],
        filters: [{name: '配置文件', extensions: ['json']}],
      });
      if (picked.canceled) return [];
      guard();
      const result = [];
      for (const file of picked.filePaths.slice(0, 20)) {
        if (fs.statSync(file).size > 4 * 1024 * 1024) throw new Error('配置文件过大');
        const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
        const persona = cfg.persona;
        if (!persona?.botName) continue;
        result.push(studio.db.saveRole({name: persona.botName, persona: persona.roleText || ''}));
      }
      studio.update();
      return result;
    },
  };
}
