import {app, BrowserWindow, ipcMain, dialog, protocol, net, powerMonitor, session} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {Studio} from '../core/service.mjs';
import {createCoreTurnApi} from '../core/core-turn-api.mjs';
import {inspectDatabase} from '../core/schema.mjs';
import {acquireExecutionLock} from '../core/executor-lock.mjs';
import {DesktopPets} from './pets.mjs';
import {NativeCompanion} from './native-companion.mjs';
import {CoopMotionWindow} from './coop-motion-window.mjs';
import {ownedFrame} from './pet-policy.mjs';
import {createCommandDispatcher} from './commands.mjs';
import {IntegrationState} from './integration-state.mjs';
import {isHomeAwayCommand, mountHomeAway} from './home-away-host.mjs';
import {allowsCommand, integrationProfile, prepareRehearsal, rehearsalModel} from './integration-profile.mjs';
import {archiveStoryStop, archiveStoryView} from './integration-archive.mjs';
import {
  candidateAuthority,
  candidateVault,
  prepareDailyCandidate,
  preflightDailyCandidate,
} from './daily-candidate.mjs';
import {assertSafeModeCommand} from '../core/safe-mode.mjs';
import {RecallLab} from '../core/recall-lab.mjs';
import {createRecallEmbedder} from '../core/recall-embedding.mjs';
import {prepareRecallLab, recallRehearsalModel} from './integration-recall.mjs';
import {prepareCoreTurnLab, bindCoreTurnLab, describeCoreTurnLab} from './integration-core-turn.mjs';
import {preflightCoreShareLibrary, prepareCoreShareLab, createCoreShareControl} from './integration-core-share.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ui = path.join(root, 'ui');
const localFiles = new Map(
  [
    'index.html',
    'app.js',
    'style.css',
    'companion-figure.js',
    'home-theme.css',
    'home-away.js',
    'home-away.css',
    'daily-convergence.js',
    'daily-convergence.css',
    'core-edition.js',
    'core-edition.css',
    'art/home-doorway.webp',
    'art/home-mom.webp',
    'art/home-dragon.webp',
    'art/home-fish.webp',
    'integration-room.js',
    'integration-room.css',
    'integration-art/living.webp',
    'integration-art/kitchen.webp',
    'integration-art/hall.webp',
    'integration-art/daughter.webp',
    'integration-art/bedroom.webp',
    'integration-art/porch.webp',
    'integration-art/bathroom.webp',
    'integration-art/whale.png',
    'integration-pet-art/blue-whale-pet.png',
  ].map(file => ['/' + file, file])
);
localFiles.set('/', 'index.html');

const profile = integrationProfile(root, process.argv);
const checkPhase = process.argv.find(arg => arg.startsWith('--integration-check='))?.split('=')[1];
const coreTurnPhase = ['core-turn-submit', 'core-turn-reopen'].includes(checkPhase);
const coreSharePhase = ['core-share-live', 'core-share-reopen'].includes(checkPhase);
const candidatePhase = ['candidate-first', 'candidate-reopen'].includes(checkPhase);
if (checkPhase) {
  if (
    !profile.smoke ||
    profile.candidate !== candidatePhase ||
    !(
      candidatePhase ||
      coreTurnPhase ||
      coreSharePhase ||
      [
        'before-restart',
        'after-restart',
        'archive',
        'native-pet',
        'native-pet-archive',
        'motion-pet',
        'motion-pet-archive',
        'recall-lab',
        'recall-lab-reopen',
      ].includes(checkPhase)
    )
  ) {
    throw Error('验收资料入口无效。');
  }
  profile.archive = ['archive', 'native-pet-archive', 'motion-pet-archive'].includes(checkPhase);
}
const withRecallLab =
  !profile.archive && (profile.candidate || profile.name === 'recall-lab' || checkPhase?.startsWith('recall-lab'));
const withCoreShare = !profile.archive && (profile.name === 'core-share-lab' || coreSharePhase);
const withCoreTurnLab = !profile.archive && (profile.name === 'core-api-lab' || coreTurnPhase || withCoreShare);
const coreTurnMethods = Object.freeze({
  'core.turn.submit': 'submit',
  'core.turn.status': 'status',
  'core.turn.read': 'read',
});
const coreShareMethods = Object.freeze({
  'core.share.state': 'state',
  'core.share.open': 'open',
  'core.share.stop': 'stop',
});
const diagnostic = path.join(profile.directory, 'integration-startup-error.txt');
app.setName('CoNestIntegrated');
app.setPath('userData', profile.directory);
app.setPath('sessionData', profile.directory);
fs.mkdirSync(path.join(profile.directory, 'crash'), {recursive: true});
app.setPath('crashDumps', path.join(profile.directory, 'crash'));
app.setAppLogsPath(path.join(profile.directory, 'logs'));
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
protocol.registerSchemesAsPrivileged([
  {scheme: 'cohabit', privileges: {standard: true, secure: true, supportFetchAPI: true}},
]);

let window, studio, executionLock, pets, nativePet, coopMotion, integration, coreShare, homeAway;
let petSwitch = Promise.resolve();
let cleaned = false;
const vault = Object.freeze({
  async get() {
    return '';
  },
});

function shutdown() {
  if (cleaned) return;
  cleaned = true;
  try {
    homeAway?.close();
  } catch {}
  try {
    void coreShare?.close().catch(() => {});
  } catch {}
  try {
    studio?.recallLab?.close();
  } catch {}
  const resources = [coopMotion, nativePet, pets];
  try {
    for (const resource of resources) {
      try {
        resource?.dispose();
      } catch {}
    }
  } finally {
    try {
      studio?.shutdown();
      studio?.db.close();
    } finally {
      executionLock?.close();
    }
  }
}
function fileIsLocal(file) {
  const relative = path.relative(profile.directory, fs.realpathSync.native(file));
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}
const failed = error => ({ok: false, error: String(error.message || error).slice(0, 240)});
const ok = value => ({ok: true, value});
function projection() {
  return {...integration.view(), whale: integration.appearance().whale};
}

function queuePetSwitch(work) {
  const pending = petSwitch.then(() => {
    if (cleaned) throw Error('共栖正在退出。');
    return work();
  });
  petSwitch = pending.catch(() => {});
  return pending;
}

function showPet(mode, {hideMain = false, restore = false} = {}) {
  return queuePetSwitch(async () => {
    let result;
    if (mode === 'native') {
      result = await (restore ? nativePet.restore() : nativePet.open());
      if (result.visible) {
        coopMotion.close();
        pets.close();
      }
    } else if (mode === 'coop') {
      result = await coopMotion.open();
      if (result.visible) {
        await nativePet.close();
        pets.close();
      }
    } else {
      result = await pets.open();
      if (result.visible) {
        await nativePet.close();
        coopMotion.close();
      }
    }
    if (hideMain && result.visible) window.hide();
    return {open: result.open, visible: result.visible, renderMode: mode};
  });
}

async function boot() {
  const directory = path.join(profile.directory, 'library');
  const file = path.join(directory, 'life.sqlite');
  if (profile.archive && !fs.existsSync(file)) throw Error('未找到已核对的日用资料副本。');
  fs.mkdirSync(directory, {recursive: true});
  if (!fileIsLocal(directory) || (fs.existsSync(file) && (!fileIsLocal(file) || !fs.lstatSync(file).isFile())))
    throw Error('请在整合版自身目录使用资料库。');
  const checkedShare = withCoreShare ? preflightCoreShareLibrary(directory) : null;
  const checkedCandidate = profile.candidate ? preflightDailyCandidate(directory) : null;
  if (!withCoreShare && !profile.candidate && fs.existsSync(file)) {
    const probe = inspectDatabase(file);
    if (!probe.canOpen || probe.migrationRequired) throw Error('资料格式需要核对。整合版保持现有文件原样。');
  }
  executionLock = acquireExecutionLock(directory);
  if (withCoreShare && preflightCoreShareLibrary(directory) !== checkedShare)
    throw Error('共享演练资料在取得执行权时发生变化。');
  if (profile.candidate && JSON.stringify(preflightDailyCandidate(directory)) !== JSON.stringify(checkedCandidate))
    throw Error('自用候选在取得执行权时发生变化。');
  studio = new Studio({
    directory,
    vault: profile.candidate ? candidateVault : vault,
    executionLock,
    privateCandidate: profile.candidate ? candidateAuthority(directory, checkedCandidate) : undefined,
    trackBoot: profile.candidate && checkedCandidate?.ready === true,
    autoEnrollNewWithdrawals: !profile.archive,
    model: profile.archive
      ? async () => {
          throw Error('历史副本仅供查阅。');
        }
      : withRecallLab
        ? recallRehearsalModel
        : rehearsalModel,
    connectorFactory: () => {
      throw Error('整合候选使用本地窗口。');
    },
  });
  let coreTurn = null,
    coreTurnScope = null,
    candidateIdentity = null;
  if (profile.candidate) {
    const fish = prepareDailyCandidate(studio).members.find(member => member.key === 'fish');
    candidateIdentity = coreTurnScope = {roleId: fish.roleId, conversationId: fish.conversationId};
    coreTurn = createCoreTurnApi(studio, {...candidateIdentity, principal: 'human:local-owner'});
    studio.recallLab = new RecallLab(studio.db, createRecallEmbedder(path.dirname(root)));
  } else if (profile.archive) {
    if (studio.db.recoveryStatus()?.isolated !== true) throw Error('请通过原版恢复流程准备隔离的查阅副本。');
  } else if (withCoreTurnLab) {
    if (withCoreShare) await prepareCoreShareLab(studio, {fresh: checkedShare === null});
    else await prepareCoreTurnLab(studio);
    coreTurnScope = describeCoreTurnLab(studio);
    coreTurn = bindCoreTurnLab(studio);
    if (withCoreShare) {
      const guarded = Object.freeze(
        Object.fromEntries(
          ['submit', 'status', 'read'].map(method => [
            method,
            args => {
              assertSafeModeCommand(studio.db, 'core.turn.' + method, args);
              return coreTurn[method](args);
            },
          ])
        )
      );
      coreShare = createCoreShareControl(guarded, {
        beforeOpen() {
          studio.db.assertExternalAllowed();
          coreTurn.status({});
        },
      });
    }
  } else if (withRecallLab) {
    await prepareRecallLab(studio);
    // The encoder is lazy and uses only fixed, local assets.
    studio.recallLab = new RecallLab(studio.db, createRecallEmbedder(path.dirname(root)));
  } else {
    await prepareRehearsal(studio);
  }
  integration = new IntegrationState(studio, {coreHome: profile.candidate});
  if (!profile.archive && (profile.candidate || profile.name === 'rehearsal'))
    homeAway = mountHomeAway(studio, integration, {power: powerMonitor});
  if (!profile.archive && !studio.db.setting('safe.mode', null)?.active && integration.view().revision === 0)
    integration.appearance({whale: true, revision: 0});
  protocol.handle('cohabit', request => {
    const url = new URL(request.url);
    const resource = request.method === 'GET' && url.host === 'app' && !url.search && localFiles.get(url.pathname);
    return resource ? net.fetch(pathToFileURL(path.join(ui, resource)).href) : new Response('Not found', {status: 404});
  });
  session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
  session.defaultSession.webRequest.onBeforeRequest((detail, done) =>
    done({cancel: /^(?:https?|wss?|ftp):/i.test(detail.url)})
  );
  window = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 920,
    minHeight: 650,
    show: false,
    backgroundColor: '#f5f3ed',
    title:
      '共栖 · 整合版' +
      (profile.candidate
        ? ' · 自用候选（合成）'
        : profile.archive
          ? ' · 原档副本'
          : withCoreShare
            ? ' · 本机共享演练'
            : withRecallLab
              ? ' · 记忆召回演练'
              : ' · 本地演练'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(root, 'desktop', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  window.webContents.on('will-navigate', event => event.preventDefault());
  if (coreShare)
    window.webContents.on('render-process-gone', () => {
      void coreShare.stop().catch(() => {});
    });
  pets = new DesktopPets(studio, window, root, {integrationState: integration});
  nativePet = new NativeCompanion(studio, window, root, {integrationState: integration});
  coopMotion = new CoopMotionWindow(studio, window, root, {
    integrationState: integration,
    testing: checkPhase?.startsWith('motion-pet'),
    switchNative: () => showPet('native'),
  });
  // DesktopPets already fans the shared Studio change event out to both windows.
  const dispatch = createCommandDispatcher({studio, dialog, window, bili: null});
  ipcMain.handle('studio:command', async (event, action, args) => {
    if (!ownedFrame(event, window, 'app')) throw Error('请求来源不匹配。');
    if (
      typeof action !== 'string' ||
      !args ||
      typeof args !== 'object' ||
      Array.isArray(args) ||
      JSON.stringify(args).length > 50000
    )
      return failed(Error('请求参数无效。'));
    try {
      assertSafeModeCommand(studio.db, action, args);
      if (isHomeAwayCommand(action)) {
        if (!homeAway) return failed(Error('小屋日常仅在已接通的本机入口使用。'));
        return ok(homeAway.invoke(action, args));
      }
      if (action === 'integration.view') return ok(projection());
      if (action === 'integration.move') {
        integration.move(args);
        return ok(projection());
      }
      if (action === 'integration.appearance') {
        integration.appearance(args);
        return ok(projection());
      }
      if (action === 'pets.legacy') return ok(await showPet('legacy'));
      if (action === 'pets.coop') return ok(await showPet('coop'));
      if (action === 'pets.status') {
        const active = [nativePet.status(), coopMotion.status(), {...pets.status(), renderMode: 'legacy'}].find(
          pet => pet.visible
        );
        return ok(
          active
            ? {open: true, visible: true, mainVisible: window.isVisible(), renderMode: active.renderMode}
            : {open: false, visible: false, mainVisible: window.isVisible(), renderMode: null}
        );
      }
      if (action === 'pets.close')
        return ok(
          await queuePetSwitch(async () => {
            pets.close();
            coopMotion.close();
            await nativePet.close();
            return true;
          })
        );
      if (['pets.open', 'pets.restore', 'pets.hideMain'].includes(action)) {
        return ok(await showPet('native', {restore: action === 'pets.restore', hideMain: action === 'pets.hideMain'}));
      }
      if (Object.hasOwn(coreShareMethods, action)) {
        if (!coreShare) return {ok: false, code: 'CORE_SHARE_LAB_ONLY', error: '请从本机共享演练档打开共享。'};
        if (Reflect.ownKeys(args).length)
          return {ok: false, code: 'TURN_ARGUMENTS', error: '共享命令不接受外部会话或地址。'};
        return ok(await coreShare[coreShareMethods[action]]());
      }
      if (Object.hasOwn(coreTurnMethods, action)) {
        if (!coreTurn) return {ok: false, code: 'CORE_TURN_LAB_ONLY', error: '请从接口演练档打开回合接口。'};
        return ok(coreTurn[coreTurnMethods[action]](args));
      }
      if (['recall.mode', 'recall.basis', 'recall.source'].includes(action)) {
        const lab = studio.recallLab;
        if (!withRecallLab || !lab) return failed(Error('记忆召回对照可在独立演练档打开。'));
        if (action === 'recall.mode') return ok(lab.mode(args.mode));
        if (action === 'recall.basis') return ok(lab.basis(args));
        return ok(lab.source(args));
      }
      if (!allowsCommand(profile, action, args)) return failed(Error('当前入口保留历史查阅和本地功能。'));
      // Owner lookup of an existing record must not quietly create a new chat.
      if (profile.archive && ['history', 'story.view'].includes(action)) {
        const existing = studio.db.db
          .prepare('SELECT 1 FROM conversations WHERE role_id=? AND room=?')
          .get(args.roleId, args.room || 'desktop');
        if (!existing) return failed(Error('这份副本里没有对应的原会话。'));
      }
      if (profile.archive && action === 'story.homeResume') return ok(archiveStoryStop(studio, args));
      if (profile.archive && action === 'story.view') return ok(archiveStoryView(studio, args));
      if (action === 'persona.revision' && profile.candidate)
        return ok(studio.db.personaRevision(args.roleId, args.version));
      if (action === 'snapshot')
        return ok({
          ...studio.snapshot(),
          integration: {
            archive: profile.archive,
            recallLab: !!withRecallLab,
            candidate: candidateIdentity,
            coreTurn: coreTurnScope,
            coreShare: !!coreShare,
            homeAway: homeAway?.status() ?? null,
          },
        });
      const result = await dispatch(action, args);
      if (action === 'history' && withRecallLab && result.ok && (!args.room || args.room === 'desktop')) {
        result.value.recallMessageIds = studio.recallLab.ids(args.roleId, 'desktop', result.value.messages);
      }
      return result;
    } catch (error) {
      if (Object.hasOwn(coreShareMethods, action) || Object.hasOwn(coreTurnMethods, action))
        return {...failed(error), code: typeof error.code === 'string' ? error.code : 'CORE_TURN_FAILED'};
      return {...failed(error), ...(typeof error.code === 'string' ? {code: error.code} : {})};
    }
  });
  window.on('closed', () => app.quit());
  await window.loadURL('cohabit://app/#family');
  window.show();
  if (checkPhase) {
    if (candidatePhase) {
      const {runDailyCandidateWindowCheck} = await import('../../tools/verify-daily-candidate.mjs');
      await runDailyCandidateWindowCheck({
        window,
        studio,
        nativePet,
        profile,
        phase: checkPhase,
        identity: candidateIdentity,
      });
    } else if (coreSharePhase) {
      const {runCoreShareWindowCheck} = await import('../../tools/verify-core-share-window.mjs');
      await runCoreShareWindowCheck({window, studio, profile, phase: checkPhase});
    } else if (coreTurnPhase) {
      const {runCoreTurnWindowCheck} = await import('../../tools/verify-core-turn-window.mjs');
      await runCoreTurnWindowCheck({window, studio, profile, phase: checkPhase});
    } else if (checkPhase.startsWith('recall-lab')) {
      const {runRecallWindowCheck} = await import('../../tools/verify-recall-window.mjs');
      await runRecallWindowCheck({window, studio, profile, phase: checkPhase});
    } else if (checkPhase.startsWith('motion-pet')) {
      const {runMotionWindowCheck} = await import('../../tools/verify-motion-pet.mjs');
      await runMotionWindowCheck({
        window,
        studio,
        pets,
        nativePet,
        coopMotion,
        integration,
        profile,
        phase: checkPhase,
      });
    } else if (checkPhase.startsWith('native-pet')) {
      const {runNativeWindowCheck} = await import('../../tools/verify-native-pet.mjs');
      await runNativeWindowCheck({window, studio, pets, nativePet, integration, profile, phase: checkPhase});
    } else {
      const {runWindowCheck} = await import('../../tools/verify-window.mjs');
      await runWindowCheck({app, window, studio, pets, integration, profile, phase: checkPhase});
    }
    app.quit();
  }
}

app.on('before-quit', shutdown);
app.on('window-all-closed', () => app.quit());
app.on('second-instance', () => {
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
});
if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(boot)
    .catch(error => {
      try {
        fs.writeFileSync(diagnostic, String(error.stack || error), 'utf8');
      } catch {}
      try {
        shutdown();
      } catch {}
      if (!profile.smoke) dialog.showErrorBox('共栖整合版启动未完成', String(error.message || error));
      app.exit(1);
    });
