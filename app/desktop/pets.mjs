import {app, BrowserWindow, ipcMain, Menu, nativeImage, screen, session, Tray} from 'electron';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {ownedFrame, petBounds, petProjection} from './pet-policy.mjs';
import {buildAppCsp, lockWindow, resolveWebTarget} from './window-shell.mjs';
import {APP_VERSION} from '../core/schema.mjs';

const PET_ALLOWED_PATHS = Object.freeze(['/', '/index.html', '/pet.html']);
const PET_MEDIA_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.woff2', 'font/woff2'],
]);

function buildPetAssetMap(root, target) {
  if (target.source === 'web-dist' && target.filesMap?.has('/pet.html')) {
    const map = new Map();
    for (const [pathname, relative] of target.filesMap) {
      const mime = PET_MEDIA_TYPES.get(path.extname(relative).toLowerCase());
      if (mime) map.set(`cohabit://pets${pathname}`, [path.join(target.uiRoot, relative), mime]);
    }
    return {files: map, entryUrl: 'cohabit://pets/pet.html'};
  }
  return {
    files: new Map([
      ['cohabit://pets/index.html', [path.join(root, 'ui', 'pets.html'), 'text/html; charset=utf-8']],
      ['cohabit://pets/pets.js', [path.join(root, 'ui', 'pets.js'), 'text/javascript; charset=utf-8']],
      ['cohabit://pets/pets.css', [path.join(root, 'ui', 'pets.css'), 'text/css; charset=utf-8']],
      [
        'cohabit://pets/companion-figure.js',
        [path.join(root, 'ui', 'companion-figure.js'), 'text/javascript; charset=utf-8'],
      ],
      [
        'cohabit://pets/integration-pet-art/blue-whale-pet.png',
        [path.join(root, 'ui', 'integration-pet-art', 'blue-whale-pet.png'), 'image/png'],
      ],
    ]),
    entryUrl: 'cohabit://pets/index.html',
  };
}

function isAllowedPetDevUrl(rawUrl, devOrigin, wsOrigin) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:') return parsed.origin === devOrigin;
    if (parsed.protocol === 'ws:') return parsed.origin === wsOrigin;
    return !/^(?:https?|wss?|ftp):$/i.test(parsed.protocol);
  } catch {
    return false;
  }
}

export class DesktopPets {
  constructor(studio, main, root, {integrationState = null} = {}) {
    this.studio = studio;
    this.main = main;
    this.root = root;
    this.window = null;
    this.tray = null;
    this.closed = false;
    this.integrationState = integrationState;
    this.change = () => this.notify();
    this.displayChange = () => {
      this.cancelDrag();
      if (this.window && !this.window.isDestroyed()) this.fit();
    };
    studio.on('change', this.change);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed'])
      screen.on(event, this.displayChange);
    ipcMain.handle('pets:request', (event, action, args) => this.request(event, action, args));
  }
  notify() {
    if (this.closed) return;
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('pets:changed');
    if (!this.main.isDestroyed()) this.main.webContents.send('studio:change');
  }
  status() {
    return {
      open: !!this.window && !this.window.isDestroyed(),
      visible: !!this.window?.isVisible(),
      mainVisible: !this.main.isDestroyed() && this.main.isVisible(),
    };
  }
  state() {
    const state = {...petProjection(this.studio), ...this.status(), version: APP_VERSION};
    if (this.integrationState)
      state.integration = {...this.integrationState.view(), whale: this.integrationState.appearance().whale};
    return state;
  }
  showHome(navigation = null) {
    if (this.closed || this.main.isDestroyed()) return;
    if (this.main.isMinimized()) this.main.restore();
    this.main.show();
    this.main.focus();
    if (navigation) this.main.webContents.send('studio:navigate', navigation);
    this.notify();
  }
  fit(saved = this.studio.db.setting('desktop.pets.position.v1', null)) {
    if (!this.window || this.window.isDestroyed()) return;
    const bounds = petBounds(saved, screen.getAllDisplays()),
      {displayId, ...rect} = bounds;
    const current = this.window.getBounds();
    if (Object.keys(rect).some(k => rect[k] !== current[k])) this.window.setBounds(rect);
    if (
      !this.studio.db.setting('safe.mode', null)?.active &&
      JSON.stringify(this.studio.db.setting('desktop.pets.position.v1', null)) !== JSON.stringify(bounds)
    )
      this.studio.db.setSetting('desktop.pets.position.v1', bounds);
  }
  savePosition() {
    clearTimeout(this.moveTimer);
    this.moveTimer = setTimeout(() => {
      try {
        this.flushPosition();
      } catch {
        this.showHome();
      }
    }, 180);
  }
  cancelDrag() {
    clearTimeout(this.dragTimer);
    this.dragOrigin = null;
    try {
      this.flushPosition();
    } catch {}
  }
  renewDrag() {
    clearTimeout(this.dragTimer);
    this.dragOrigin.expiresAt = Date.now() + 30000;
    this.dragTimer = setTimeout(() => this.cancelDrag(), 30000);
  }
  flushPosition() {
    clearTimeout(this.moveTimer);
    if (this.closed || !this.window || this.window.isDestroyed()) return;
    const rect = this.window.getBounds(),
      displayId = screen.getDisplayMatching(rect).id;
    this.fit({...rect, displayId});
  }
  async createTray() {
    if (this.tray) return;
    const svg =
      '<svg width="32" height="32" xmlns="http://www.w3.org/2000/svg"><rect width="32" height="32" rx="8" fill="#315d50"/><path d="m6 16 10-9 10 9v10H6z" fill="#f5ead6"/><rect x="14" y="17" width="5" height="9" fill="#315d50"/></svg>';
    const icon = nativeImage.createFromBuffer(await sharp(Buffer.from(svg)).png().toBuffer());
    if (this.closed) return;
    this.tray = new Tray(icon);
    this.tray.setToolTip('共栖 · 桌面伙伴');
    this.tray.on('click', () => this.showHome());
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        {label: '显示小屋', click: () => this.showHome()},
        {
          label: '显示桌面伙伴',
          click: () => {
            void (this.modeController?.open() ?? this.open()).catch(() => this.showHome());
          },
        },
        {
          label: '找回桌面伙伴',
          click: () => {
            void (this.modeController?.open({restore: true}) ?? this.restore()).catch(() => this.showHome());
          },
        },
        {
          label: '隐藏桌面伙伴',
          click: () => {
            if (this.modeController) void this.modeController.stop().catch(() => this.showHome());
            else this.hide();
          },
        },
        {label: '暂停全部', click: () => this.pause()},
        {type: 'separator'},
        {label: '全部退出', click: () => app.quit()},
      ])
    );
  }
  async open() {
    if (this.closing) await this.closing;
    if (this.closed) throw Error('程序正在退出。');
    if (this.opening) return this.opening;
    if (this.window && !this.window.isDestroyed()) {
      const rect = this.window.getBounds();
      this.window.showInactive();
      this.fit({...rect, displayId: screen.getDisplayMatching(rect).id});
      this.notify();
      return this.status();
    }
    this.opening = this.create().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }
  async create() {
    await this.createTray();
    if (this.closed) throw Error('程序正在退出。');
    const petSession = session.fromPartition('conest-pets');
    const webTarget = resolveWebTarget({appRoot: this.root, entry: 'pet.html', isPackaged: app.isPackaged});
    const useDev = webTarget.mode === 'dev';
    const {files, entryUrl} = useDev ? {files: null, entryUrl: webTarget.url} : buildPetAssetMap(this.root, webTarget);
    this.petAllowedOrigin = useDev ? webTarget.devOrigin : null;
    if (!this.protocolReady) {
      petSession.setSpellCheckerEnabled(false);
      petSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      petSession.setPermissionCheckHandler(() => false);
      petSession.on('will-download', event => event.preventDefault());
      if (useDev) {
        const devCsp = webTarget.csp;
        petSession.webRequest.onBeforeRequest((details, callback) =>
          callback({cancel: !isAllowedPetDevUrl(details.url, webTarget.devOrigin, webTarget.wsOrigin)})
        );
        petSession.webRequest.onHeadersReceived((details, callback) => {
          const headers = {...(details.responseHeaders || {})};
          for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === 'content-security-policy') delete headers[key];
          }
          headers['Content-Security-Policy'] = [devCsp];
          callback({responseHeaders: headers});
        });
      } else {
        const prodCsp = buildAppCsp({mode: 'prod'});
        petSession.protocol.handle('cohabit', async request => {
          const asset = request.method === 'GET' && files.get(request.url);
          if (!asset) return new Response(null, {status: 404});
          try {
            const bytes = await readFile(asset[0]);
            return new Response(bytes, {
              headers: {
                'Content-Type': asset[1],
                'Content-Security-Policy': prodCsp,
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'no-store',
              },
            });
          } catch {
            return new Response(null, {status: 404});
          }
        });
        petSession.webRequest.onBeforeRequest((details, callback) =>
          callback({cancel: details.method !== 'GET' || !files.has(details.url)})
        );
      }
      this.protocolReady = true;
    }
    const {displayId, ...bounds} = petBounds(
      this.studio.db.setting('desktop.pets.position.v1', null),
      screen.getAllDisplays()
    );
    const win = new BrowserWindow({
      ...bounds,
      show: false,
      transparent: true,
      frame: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: false,
      title: '共栖 · 桌面伙伴',
      webPreferences: {
        partition: 'conest-pets',
        preload: path.join(this.root, 'desktop/pet-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.window = win;
    lockWindow(win, {allowedOrigin: this.petAllowedOrigin});
    win.webContents.on('did-start-navigation', () => this.cancelDrag());
    win.webContents.on('render-process-gone', () => {
      this.cancelDrag();
      if (!this.closed) {
        this.showHome();
        if (!win.isDestroyed()) win.destroy();
      }
    });
    win.on('blur', () => this.cancelDrag());
    win.on('moved', () => this.savePosition());
    win.on('hide', () => {
      this.cancelDrag();
      if (!this.closed && !this.main.isDestroyed() && !this.main.isVisible()) this.showHome();
      this.notify();
    });
    win.on('show', () => this.notify());
    win.on('close', () => {
      this.cancelDrag();
      if (!this.closing)
        this.closing = new Promise(resolve =>
          win.once('closed', () => {
            this.closing = null;
            resolve();
          })
        );
    });
    win.on('closed', () => {
      clearTimeout(this.moveTimer);
      clearTimeout(this.dragTimer);
      this.dragOrigin = null;
      if (this.window === win) this.window = null;
      if (!this.closed && !this.main.isDestroyed() && !this.main.isVisible()) this.showHome();
      this.notify();
    });
    try {
      await win.loadURL(entryUrl);
      if (this.closed || win.isDestroyed()) throw Error('桌面伙伴已经关闭。');
      win.showInactive();
      this.notify();
      return this.status();
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  }
  hide() {
    this.cancelDrag();
    if (!this.main.isDestroyed() && !this.main.isVisible()) this.showHome();
    this.window?.hide();
    this.notify();
    return this.status();
  }
  close() {
    this.cancelDrag();
    if (!this.main.isDestroyed() && !this.main.isVisible()) this.showHome();
    this.window?.close();
    return this.status();
  }
  async hideMain() {
    await this.open();
    if (this.window?.isVisible() && !this.main.isDestroyed()) this.main.hide();
    this.notify();
    return this.status();
  }
  async restore() {
    await this.open();
    this.fit(null);
    this.window.showInactive();
    this.notify();
    return this.status();
  }
  pause() {
    if (this.closed) return;
    this.studio.family.stop('全部接话已暂停。');
    this.studio.stopScope({type: 'platform', id: 'all'});
    this.notify();
  }
  drag(phase, x, y, token) {
    if (!['start', 'move', 'end'].includes(phase)) throw Error('拖动请求无效。');
    if (phase === 'end') {
      if (token === this.dragOrigin?.token) this.cancelDrag();
      return true;
    }
    if (!this.window.isVisible() || !this.window.isFocused()) {
      this.dragOrigin = null;
      return;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e6 || Math.abs(y) > 1e6)
      throw Error('拖动坐标无效。');
    const cursor = {x: Math.round(x), y: Math.round(y)};
    if (phase === 'start') {
      const bounds = this.window.getBounds();
      if (x < bounds.x || x > bounds.x + bounds.width || y < bounds.y || y > bounds.y + bounds.height)
        throw Error('请从桌宠窗口内拖动。');
      this.cancelDrag();
      this.dragOrigin = {cursor, bounds, token: randomUUID()};
      this.renewDrag();
      return {token: this.dragOrigin.token};
    }
    if (!this.dragOrigin || token !== this.dragOrigin.token || Date.now() >= this.dragOrigin.expiresAt)
      throw Error('拖动会话已结束。');
    this.renewDrag();
    const display = screen.getDisplayNearestPoint(cursor),
      origin = this.dragOrigin;
    const bounds = petBounds(
      {
        displayId: display.id,
        x: origin.bounds.x + cursor.x - origin.cursor.x,
        y: origin.bounds.y + cursor.y - origin.cursor.y,
      },
      [display]
    );
    this.window.setPosition(bounds.x, bounds.y);
  }
  async request(event, action, args) {
    if (
      this.closed ||
      !ownedFrame(event, this.window, 'pets', {
        allowedOrigin: this.petAllowedOrigin,
        allowedPaths: PET_ALLOWED_PATHS,
      })
    )
      throw Error('桌宠来源不匹配。');
    const navigation = ['select', 'private'].includes(action);
    const fields = navigation ? ['roleId'] : action === 'drag' ? ['phase', 'x', 'y', 'token'] : [];
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(k => !fields.includes(k)))
      return {ok: false, error: '请求参数无效。'};
    if (navigation && (typeof args.roleId !== 'string' || args.roleId.length > 100))
      return {ok: false, error: '角色编号无效。'};
    if (
      action === 'drag' &&
      (typeof args.phase !== 'string' ||
        args.phase.length > 8 ||
        (args.token !== undefined && (typeof args.token !== 'string' || args.token.length > 64)))
    )
      return {ok: false, error: '拖动参数无效。'};
    try {
      let value = true;
      if (action === 'state') value = this.state();
      else if (navigation) {
        if (typeof args.roleId !== 'string' || !this.studio.family.record()?.members.some(m => m.id === args.roleId))
          throw Error('请先在小屋确认角色身份。');
        this.showHome({kind: action, roleId: args.roleId});
      } else if (action === 'home') this.showHome();
      else if (action === 'drag') value = this.drag(args.phase, args.x, args.y, args.token);
      else if (action === 'hide') value = this.hide();
      else if (action === 'close') value = this.close();
      else if (action === 'pause') this.pause();
      else if (action === 'quit') app.quit();
      else throw Error('桌面伙伴不支持这项操作。');
      return {ok: true, value};
    } catch {
      return {ok: false, error: '操作未完成，请回小屋检查当前状态。'};
    }
  }
  dispose() {
    if (this.closed) return;
    try {
      this.flushPosition();
    } catch {}
    this.closed = true;
    this.dragOrigin = null;
    clearTimeout(this.moveTimer);
    clearTimeout(this.dragTimer);
    this.studio.off('change', this.change);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed'])
      screen.off(event, this.displayChange);
    ipcMain.removeHandler('pets:request');
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.tray?.destroy();
    this.window = null;
    this.tray = null;
  }
}
