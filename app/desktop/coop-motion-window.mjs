import {BrowserWindow, Menu, ipcMain, net, screen, session} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ownedFrame} from './pet-policy.mjs';
import {projectWhaleDisplay} from './integration-state.mjs';

const HOST = 'cohabit://motion/';
const SIZE = {width: 390, height: 258};
const INTERVAL = 25;
const CUES = ['left', 'right', 'roundtrip', 'look', 'turn'];
const LOCAL = new Set([
  'index.html',
  'motion.css',
  'desktop.mjs',
  'whale-figure.mjs',
  'turn-fusion.mjs',
  'art/front-body.png',
  'art/turn-eyes.png',
  'art/turn-feet.png',
  'art/turn-layers.json',
]);
const KIT = new Set(['kit/body.js', 'kit/rig.js']);
const CHANNELS = ['motion-pet:read', 'motion-pet:action'];

function installedKit() {
  if (!process.env.LOCALAPPDATA || !path.isAbsolute(process.env.LOCALAPPDATA)) {
    throw Error('未找到本机 Coop 的动作模块。可以继续使用原生小鲸鱼。');
  }
  const web = path.join(
    process.env.LOCALAPPDATA,
    'Programs',
    'Coopanion',
    'resources',
    'app',
    'node_modules',
    'cortico-world-desktop-pet',
    'web'
  );
  for (const name of KIT) {
    if (!fs.statSync(path.join(web, name), {throwIfNoEntry: false})?.isFile()) {
      throw Error('未找到本机 Coop 的动作模块。可以继续使用原生小鲸鱼。');
    }
  }
  return web;
}

function initialBounds() {
  const {workArea: area} = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  return {
    ...SIZE,
    x: Math.max(area.x, area.x + area.width - SIZE.width - 22),
    y: Math.max(area.y, area.y + area.height - SIZE.height - 16),
  };
}

function checkedZones(value) {
  if (!value || !Array.isArray(value.zones) || value.zones.length > 12 || typeof value.capturing !== 'boolean')
    return null;
  for (const zone of value.zones) {
    if (
      !zone ||
      !['circle', 'rect'].includes(zone.kind) ||
      ![zone.x, zone.y, zone.w, zone.h].every(n => Number.isFinite(n) && Math.abs(n) < 800) ||
      zone.w <= 0 ||
      zone.h <= 0
    )
      return null;
  }
  return value;
}

function contains(zone, x, y, margin = 0) {
  const dx = x - zone.x - zone.w / 2,
    dy = y - zone.y - zone.h / 2;
  const rx = zone.w / 2 + margin,
    ry = zone.h / 2 + margin;
  return zone.kind === 'circle' ? (dx / rx) ** 2 + (dy / ry) ** 2 <= 1 : Math.abs(dx) <= rx && Math.abs(dy) <= ry;
}

export class CoopMotionWindow {
  constructor(studio, main, root, {integrationState, testing = false, switchNative, kitBytes} = {}) {
    this.studio = studio;
    this.main = main;
    this.root = root;
    this.integration = integrationState;
    this.testing = testing;
    this.switchNative = switchNative;
    this.kitBytes = kitBytes;
    this.window = null;
    this.opening = null;
    this.disposed = false;
    this.zones = [];
    this.capturing = false;
    this.onStudio = () => this.refresh();
    this.onGeometry = (event, value) => {
      if (!ownedFrame(event, this.window, 'motion')) return;
      const geometry = checkedZones(value);
      if (geometry) {
        this.zones = geometry.zones;
        this.capturing = geometry.capturing;
      }
    };
    studio.on('change', this.onStudio);
    ipcMain.on('motion-pet:geometry', this.onGeometry);
    ipcMain.handle('motion-pet:read', event => {
      if (!ownedFrame(event, this.window, 'motion')) throw Error('动作试窗来源不匹配。');
      return this.project();
    });
    ipcMain.handle('motion-pet:action', (event, action) => {
      if (!ownedFrame(event, this.window, 'motion')) throw Error('动作试窗来源不匹配。');
      return this.action(action);
    });
  }

  project() {
    return projectWhaleDisplay(this.studio, this.integration, this.roleId);
  }

  status() {
    const win = this.window;
    const open = !!win && !win.isDestroyed() && this.isReady;
    return {
      open,
      visible: !!open && win.isVisible(),
      mainVisible: !this.main.isDestroyed() && this.main.isVisible(),
      renderMode: 'coop',
    };
  }

  async open() {
    if (this.disposed) throw Error('程序正在关闭。');
    if (this.opening) return this.opening;
    if (this.status().open) {
      this.window.showInactive();
      this.tickPointer();
      return this.status();
    }
    this.opening = this.create();
    try {
      return await this.opening;
    } finally {
      this.opening = null;
    }
  }

  async create() {
    const kit = this.kitBytes ? null : installedKit();
    this.roleId = this.studio.family.record()?.members.find(member => member.key === 'fish')?.id;
    this.project();
    const partition = 'conest-whale-motion';
    const store = session.fromPartition(partition);
    if (!this.protocolReady) {
      store.protocol.handle('cohabit', request => {
        const url = new URL(request.url);
        if (request.method !== 'GET' || url.host !== 'motion' || url.search)
          return new Response('Not found', {status: 404});
        const name = url.pathname.slice(1) || 'index.html';
        if (KIT.has(name)) {
          if (!this.kitBytes) return net.fetch(pathToFileURL(path.join(kit, name)).href);
          const bytes = this.kitBytes.get(name);
          return bytes
            ? new Response(bytes, {
                headers: {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store'},
              })
            : new Response(null, {status: 404});
        }
        if (LOCAL.has(name)) return net.fetch(pathToFileURL(path.join(this.root, 'ui', 'coop-motion', name)).href);
        return new Response('Not found', {status: 404});
      });
      store.setPermissionRequestHandler((_w, _p, done) => done(false));
      store.webRequest.onBeforeRequest((request, done) => done({cancel: /^(?:https?|wss?|ftp):/i.test(request.url)}));
      this.protocolReady = true;
    }
    const win = new BrowserWindow({
      ...initialBounds(),
      title: '共栖 · Coop 动作实验',
      frame: false,
      transparent: true,
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      shadow: false,
      resizable: false,
      webPreferences: {
        partition,
        preload: path.join(this.root, 'desktop', 'coop-motion-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        additionalArguments: this.testing ? ['--conest-motion-check'] : [],
      },
    });
    this.window = win;
    this.isReady = false;
    this.zones = [];
    this.capturing = false;
    this.pointerKey = '';
    this.ignoring = true;
    win.setIgnoreMouseEvents(true);
    const ready = Promise.withResolvers();
    this.ready = ready;
    // Both boot promises are observed immediately, including errors sent before did-finish-load.
    const loaded = Promise.all([win.loadURL(HOST + 'index.html'), ready.promise]);
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('render-process-gone', () => {
      ready.reject(Error('Coop 动作试窗的渲染进程已退出。'));
      if (!win.isDestroyed()) win.destroy();
    });
    win.on('closed', () => {
      ready.reject(Error('Coop 动作试窗已关闭。'));
      if (this.window !== win) return;
      clearInterval(this.pointerTimer);
      this.window = null;
      this.isReady = false;
      this.ready = null;
      this.capturing = false;
      if (!this.disposed && !this.main.isDestroyed() && !this.main.isVisible()) this.main.show();
    });
    const timer = setTimeout(() => ready.reject(Error('Coop 动作载入超时。可以继续使用原生小鲸鱼。')), 8500);
    try {
      await loaded;
      if (this.disposed || win.isDestroyed()) throw Error('动作试窗已关闭。');
      this.isReady = true;
      win.showInactive();
      this.pointerTimer = setInterval(() => this.tickPointer(), INTERVAL);
      this.refresh();
      return this.status();
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  tickPointer(point = screen.getCursorScreenPoint()) {
    const win = this.window;
    if (!win || win.isDestroyed() || !win.isVisible() || !this.isReady) return;
    const rect = win.getContentBounds();
    const x = point.x - rect.x,
      y = point.y - rect.y;
    const hit = this.zones.some(zone => contains(zone, x, y));
    const ignore = !hit && !this.capturing && !this.menuOpen;
    if (ignore !== this.ignoring) {
      win.setIgnoreMouseEvents(ignore);
      this.ignoring = ignore;
    }
    const near = this.zones.some(zone => zone.kind === 'circle' && contains(zone, x, y, 78));
    const key = near ? `${x}:${y}` : 'away';
    if (key !== this.pointerKey) {
      this.pointerKey = key;
      win.webContents.send('motion-pet:pointer', {x, y, near});
    }
  }

  refresh() {
    const win = this.window;
    if (!win || win.isDestroyed() || !this.isReady) return;
    try {
      win.webContents.send('motion-pet:state', this.project());
    } catch {
      this.close();
    }
  }

  action(action) {
    const win = this.window;
    if (!win || win.isDestroyed() || this.disposed) return false;
    if (action === 'ready') {
      this.ready?.resolve();
      return true;
    }
    if (action === 'error') {
      this.ready?.reject(Error('Coop 动作素材或 WebGL 载入失败。可以继续使用原生小鲸鱼。'));
      return true;
    }
    if (!this.isReady) return false;
    if (action === 'close') {
      this.close();
      return true;
    }
    if (action === 'home' || action === 'private') {
      const {roleId} = this.project();
      if (this.main.isMinimized()) this.main.restore();
      this.main.show();
      this.main.focus();
      this.main.webContents.send('studio:navigate', action === 'home' ? {kind: 'home'} : {kind: 'private', roleId});
      return true;
    }
    if (action === 'menu') {
      this.menu();
      return true;
    }
    return false;
  }

  cue(name) {
    if (CUES.includes(name) && this.status().open) this.window.webContents.send('motion-pet:cue', name);
  }

  menu() {
    if (this.menuOpen) return;
    this.menuOpen = true;
    const win = this.window;
    const menu = Menu.buildFromTemplate([
      {label: '往左走', click: () => this.cue('left')},
      {label: '往右走', click: () => this.cue('right')},
      {label: '转身', click: () => this.cue('turn')},
      {label: '回家', click: () => this.action('home')},
      {label: '打开原私聊', click: () => this.action('private')},
      {type: 'separator'},
      {
        label: '切换到原生小鲸鱼',
        click: () => {
          void Promise.resolve(this.switchNative?.()).catch(() => this.action('home'));
        },
      },
      {label: '收起', click: () => this.close()},
    ]);
    menu.popup({
      window: win,
      callback: () => {
        this.menuOpen = false;
      },
    });
  }

  close() {
    const win = this.window;
    if (win && !win.isDestroyed()) win.destroy();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.studio.off('change', this.onStudio);
    ipcMain.off('motion-pet:geometry', this.onGeometry);
    for (const channel of CHANNELS) ipcMain.removeHandler(channel);
    this.close();
  }
}
