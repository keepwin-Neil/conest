import {app, BrowserWindow, dialog, ipcMain, powerMonitor, protocol, safeStorage, session} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DesktopPets} from './pets.mjs';
import {ownedFrame} from './pet-policy.mjs';
import {IntegrationState} from './integration-state.mjs';
import {mountHomeAway} from './home-away-host.mjs';
import {openReviewProfile, prepareReviewPaths} from './review-profile.mjs';
import {friendComplete, friendDemoSettings} from './friend-model.mjs';
import {RecallLab} from '../core/recall-lab.mjs';
import {createReviewDispatcher} from './review-policy.mjs';
import {openRegisteredReviewRestore, registerReviewRestore} from './review-recovery.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const homeUrl = 'cohabit://app/#family';
const recoveryUrl = 'cohabit://app/review-recovery.html';
const channel = 'studio:command';
const edition = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name;
const completeFriend = edition === 'conest-friend-complete';
const standalone = edition === 'conest-standalone';
const friend = standalone || completeFriend || edition === 'conest-friend-full';
const appName = standalone ? 'CoNest' : friend ? 'CoNestFriendTest' : 'CoNestReview';
const displayName = standalone ? '共栖' : completeFriend ? '共栖全装候选' : friend ? '共栖朋友测试版' : '共栖评审版';
const windowTitle = standalone ? displayName : completeFriend ? '共栖 · 全装候选' : friend ? '共栖 · 朋友测试版' : '共栖 · 评审版';
const verification = process.defaultApp === true && process.env.CONEST_REVIEW_VERIFY === '1';
const files = new Map([
  'index.html', 'app.js', 'style.css', 'home-theme.css', 'review.css', 'home-away.js', 'home-away.css', 'companion-figure.js',
  'integration-room.js', 'integration-room.css',
  'review-recovery.html', 'review-recovery.js', 'review-recovery.css',
  'art/home-doorway.webp', 'art/home-mom.webp', 'art/home-dragon.webp', 'art/home-fish.webp',
  'integration-art/living.webp', 'integration-art/kitchen.webp', 'integration-art/hall.webp',
  'integration-art/daughter.webp', 'integration-art/bedroom.webp', 'integration-art/porch.webp',
  'integration-art/bathroom.webp', 'integration-art/whale.png', 'integration-pet-art/blue-whale-pet.png'
].map(file => ['/' + file, file]));
files.set('/', 'index.html');
const media = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.webp', 'image/webp'], ['.png', 'image/png']
]);
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

app.setName(appName);
app.setAppUserModelId(standalone ? 'CoNest.Standalone' : friend ? 'CoNest.FriendTest' : 'CoNest.Review');
for (const option of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'no-pings']) {
  app.commandLine.appendSwitch(option);
}
for (const option of ['remote-debugging-port', 'remote-debugging-pipe']) app.commandLine.removeSwitch(option);
protocol.registerSchemesAsPrivileged([{scheme: 'cohabit', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);

let window, profile, pets, homeAway, extensions;
let closing = false, shutdownPromise, mayExit = false, started = false;
const restored = new Map();

function webPreferences() {
  return {
    preload: path.join(root, 'desktop', 'preload.cjs'), contextIsolation: true,
    nodeIntegration: false, sandbox: true, webSecurity: true, webviewTag: false, spellcheck: false,
    devTools: false
  };
}

function lockWindow(win) {
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
    win.webContents.on(event, event => event.preventDefault());
  }
}

function resource(url, method) {
  if (method !== 'GET') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'cohabit:' || parsed.host !== 'app' || parsed.username || parsed.password || parsed.search) return null;
    return files.get(parsed.pathname) ?? null;
  } catch { return null; }
}

function installProtocol() {
  protocol.handle('cohabit', async request => {
    const relative = resource(request.url, request.method);
    if (!relative) return new Response(null, {status: 404});
    try {
      const file = path.join(root, 'ui', relative);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) return new Response(null, {status: 404});
      const bytes = await fs.promises.readFile(file);
      return new Response(bytes, {headers: {'Content-Type': media.get(path.extname(file)),
        'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'}});
    } catch { return new Response(null, {status: 404}); }
  });
  const renderer = session.defaultSession;
  renderer.setSpellCheckerEnabled(false);
  renderer.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  renderer.setPermissionCheckHandler(() => false);
  renderer.on('will-download', event => event.preventDefault());
  // Only the main-process Studio can run the explicitly configured model adapter.
  renderer.webRequest.onBeforeRequest((details, callback) => callback({cancel: !resource(details.url, details.method)}));
}

async function openRecovery(studio, file) {
  if (closing) throw Error('评审窗口正在退出。');
  const view = openRegisteredReviewRestore(studio, file);
  let win;
  try {
    win = new BrowserWindow({show: false, width: 1000, height: 760, minWidth: 740, minHeight: 570,
      parent: window, title: '共栖 · 隔离恢复副本', autoHideMenuBar: true, webPreferences: webPreferences()});
    lockWindow(win);
    const id = win.webContents.id;
    const release = () => { restored.delete(id); view.close(); };
    restored.set(id, {win, view, release});
    win.once('closed', release);
    await win.loadURL(recoveryUrl);
    if (!win.isDestroyed()) win.show();
  } catch (error) {
    if (win && !win.isDestroyed()) win.destroy();
    else view.close();
    throw error;
  }
}

function showMain() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function shutDown() {
  if (shutdownPromise) return shutdownPromise;
  closing = true;
  shutdownPromise = Promise.resolve().then(async () => {
    ipcMain.removeHandler(channel);
    for (const {win, release} of [...restored.values()]) {
      if (win.isDestroyed()) release();
      else win.destroy();
    }
    try { await extensions?.close(); }
    finally {
      try { homeAway?.close(); }
      finally {
        try { pets?.dispose(); }
        finally { profile?.close(); }
      }
    }
  });
  return shutdownPromise;
}

function verificationRoot() {
  if (!verification) return null;
  const base = path.resolve(root, '..', 'profiles', 'verify-review');
  const data = path.resolve(process.env.LOCALAPPDATA ?? '');
  const normalized = fs.realpathSync.native(data);
  if (normalized.toLowerCase() !== data.toLowerCase() ||
      path.dirname(data).toLowerCase() !== base.toLowerCase() || !/^test-[a-zA-Z0-9_-]{6,40}$/u.test(path.basename(data))) {
    throw Error('自动验收需要 E 盘专用新建资料目录。');
  }
  return data;
}

async function boot(paths, verifyRoot, createExtensions) {
  if (standalone && process.platform === 'win32') {
    app.setAccessibilitySupportEnabled(true);
  }
  profile = openReviewProfile(paths, friend
    ? {storage: safeStorage, friend, standalone, model: friendComplete, initialModel: friendDemoSettings}
    : {storage: safeStorage});
  const {studio} = profile;
  if (friend) studio.recallLab = new RecallLab(studio.db);
  const integration = new IntegrationState(studio, {coreHome: friend});
  if (!friend && integration.view().revision === 0 && !studio.db.setting('safe.mode', null)?.active && studio.family.record()?.members.some(member => member.key === 'fish' && member.id)) {
    integration.appearance({whale: true, revision: 0});
  }
  installProtocol();
  window = new BrowserWindow({show: false, width: 1240, height: 840, minWidth: 900, minHeight: 640,
    title: windowTitle, autoHideMenuBar: true, backgroundColor: '#f5f3ed', webPreferences: webPreferences()});
  lockWindow(window);
  pets = new DesktopPets(studio, window, root, {integrationState: integration});
  // The developer-only acceptance driver is fixed in the source tree and never included in the release.
  const driver = verifyRoot ? await import('../../tools/verify-review-window.mjs') : null;
  const awayClock = driver?.fixtureAwayClock(verifyRoot);
  homeAway = mountHomeAway(studio, integration, {power: powerMonitor, clock: awayClock});
  const ownerDialog = driver ? driver.fixtureDialog(verifyRoot) : dialog;
  if (createExtensions) {
    extensions = createExtensions({studio, window, root, paths, integration, pets, voiceFactory: driver?.fixtureVoice});
    const stopVoice = () => { void extensions.stopVoice().catch(() => {}); };
    window.on('blur', stopVoice);
    window.webContents.on('render-process-gone', () => { void extensions.close().catch(() => {}); });
  }
  const invoke = createReviewDispatcher({studio, window, dialog: ownerDialog, pets, integration, homeAway, friend, standalone, extensions,
    registerRestore: directory => registerReviewRestore(studio, directory),
    openRestore: file => openRecovery(studio, file)});
  ipcMain.handle(channel, async (event, action, args) => {
    if (closing) return {ok: false, code: 'REVIEW_EXITING', error: '评审窗口正在退出。'};
    if (ownedFrame(event, window, 'app')) return invoke(action, args);
    const current = restored.get(event.sender.id);
    if (current && event.sender === current.win.webContents && event.senderFrame === current.win.webContents.mainFrame &&
        event.senderFrame?.url === recoveryUrl) return current.view.invoke(action, args);
    return {ok: false, code: 'REVIEW_FRAME', error: '请求未绑定到当前评审窗口。'};
  });
  window.once('closed', () => app.quit());
  await window.loadURL(homeUrl);
  if (driver) {
    await driver.verifyReviewWindow({window, verifyRoot, studio, getRecovery: () => [...restored.values()].at(-1)?.win,
      getPets: () => pets.window, homeAway, awayClock});
    app.quit();
  } else showMain();
}

async function reportStartupError(error) {
  try { await shutDown(); } catch { /* Keep the original startup failure. */ }
  const reason = String(error.message || '评审版启动未完成。').slice(0, 300);
  if (verification) process.stderr.write('评审启动检查失败 ' + reason + '\n');
  else dialog.showErrorBox(displayName, reason);
  app.exit(1);
}

export function startReview({createExtensions} = {}) {
  if (started || completeFriend !== (typeof createExtensions === 'function')) throw Error('启动入口与当前版本不匹配。');
  started = true;
  app.on('before-quit', event => {
    if (mayExit) return;
    event.preventDefault();
    if (closing) return;
    void shutDown().then(() => {
      mayExit = true;
      app.quit();
    }, error => reportStartupError(error));
  });
  app.on('window-all-closed', () => app.quit());
  try {
    const verifyRoot = verificationRoot();
    const paths = prepareReviewPaths(verifyRoot ?? process.env.LOCALAPPDATA, {friend, standalone});
    app.setPath('userData', paths.windowData);
    app.setPath('sessionData', paths.windowData);
    app.setPath('crashDumps', paths.windowData);
    app.setAppLogsPath(paths.windowData);
    if (!app.requestSingleInstanceLock()) app.quit();
    else {
      app.on('second-instance', showMain);
      app.whenReady().then(() => boot(paths, verifyRoot, createExtensions)).catch(reportStartupError);
    }
  } catch (error) { void reportStartupError(error); }
}

if (!completeFriend) startReview();
