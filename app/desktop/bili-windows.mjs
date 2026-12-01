import {BrowserWindow, Menu, session} from 'electron';
import {randomUUID} from 'node:crypto';
import {
  biliHome,
  siteUrl,
  videoPage,
  browserPartition,
  biliOwner,
  allowBiliRequest,
  recordPlayback,
} from '../core/bili-view.mjs';
import {samplePlayback} from './bili-probe.mjs';
import {makeClipBoard, readBoardFrame} from '../core/bili-storyboard.mjs';
import {createBiliPublisher} from './bili-publish.mjs';

export class BiliWindows {
  constructor(studio, {visible = true, publisherFactory = createBiliPublisher} = {}) {
    this.studio = studio;
    this.entries = new Map();
    this.visible = visible;
    this.disposed = false;
    this.publisher = publisherFactory(studio, this, {readBinding: id => this.readBinding(id)});
  }
  status(roleId) {
    this.studio.db.role(roleId);
    const e = this.entries.get(roleId),
      win = e?.win;
    return {
      open: !!win,
      windowId: e?.windowId || null,
      epoch: e?.epoch || 0,
      mode: win ? e.mode : 'closed',
      busy: !!(e?.observing || e?.analyzing),
      clip: e?.clip?.meta || null,
      video: win ? videoPage(win.webContents.getURL()) : null,
      notice: e?.notice || '',
      history: this.studio.db.setting('bili.playback.' + roleId, []),
    };
  }
  notify() {
    if (!this.disposed && !this.studio.closed) this.studio.update();
  }
  probe(win, op, token) {
    const pending = win.webContents.executeJavaScriptInIsolatedWorld(1007, [
      {code: '(' + samplePlayback.toString() + ')(' + JSON.stringify({op, token}) + ')'},
    ]);
    if (op !== 'check') return pending;
    let timer;
    return Promise.race([
      pending,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(Error('不能及时核对视频窗口。')), 4000);
      }),
    ]).finally(() => clearTimeout(timer));
  }
  dropClip(e) {
    const clip = e?.clip;
    if (!clip) return;
    e.clip = null;
    clip.controller.abort(Error('片段、窗口或控制权已变化。'));
    if (e.win && !e.win.isDestroyed()) void this.probe(e.win, 'release', clip.token).catch(() => {});
  }
  bump(e) {
    e.epoch++;
    this.dropClip(e);
  }
  readBinding(roleId) {
    biliOwner(this.studio, roleId);
    const e = this.entries.get(roleId),
      clip = e?.clip;
    if (
      !e?.win ||
      e.mode !== 'watch' ||
      !clip ||
      clip.controller.signal.aborted ||
      performance.now() >= clip.until ||
      e.windowId !== clip.windowId ||
      e.epoch !== clip.epoch ||
      videoPage(e.win.webContents.getURL())?.url !== clip.page.url
    )
      throw Error('这份片段已失效，请在当前窗口重新取样。');
    return {
      roleId,
      windowId: e.windowId,
      epoch: e.epoch,
      mode: e.mode,
      bvid: clip.meta.bvid,
      part: clip.meta.part,
      evidenceId: clip.meta.id,
      fromMs: clip.meta.fromMs,
      toMs: clip.meta.toMs,
    };
  }
  liveClip(args) {
    const e = this.assertCurrent(args),
      binding = this.readBinding(args.roleId);
    if (binding.evidenceId !== args.evidenceId) throw Error('所选证据与当前六帧不匹配。');
    return e.clip;
  }
  async verifyClipForPublish(args) {
    const clip = this.liveClip(args);
    await clip.verify();
    this.readBinding(args.roleId);
    return true;
  }
  async preview(args) {
    const clip = this.liveClip(args);
    await clip.verify();
    if (args.frameId) {
      const frame = await readBoardFrame(clip.board, clip.meta, args.frameId);
      await clip.verify();
      return frame;
    }
    return {url: 'data:image/png;base64,' + clip.board.toString('base64'), meta: clip.meta};
  }
  async feedback(args) {
    const clip = this.liveClip(args),
      e = this.entries.get(args.roleId);
    if (e.analyzing) throw Error('这个窗口正在生成反馈。');
    e.analyzing = true;
    this.notify();
    try {
      return await this.studio.biliFeedback.submit(args, clip);
    } finally {
      e.analyzing = false;
      this.notify();
    }
  }
  entry(roleId) {
    const existing = this.entries.get(roleId);
    if (existing) return existing;
    const store = this.studio.db,
      partition = browserPartition(store.directory, store.setting('p1b.libraryIdentity'), roleId);
    const ses = session.fromPartition(partition),
      e = {roleId, ses, win: null, windowId: null, mode: 'closed', epoch: 0, observing: null, notice: ''};
    this.entries.set(roleId, e);
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.on('will-download', event => event.preventDefault());
    ses.webRequest.onBeforeRequest((details, cb) => {
      const allowed =
        !this.disposed &&
        e.win &&
        !e.win.isDestroyed() &&
        details.webContentsId === e.win.webContents.id &&
        allowBiliRequest(details, e.mode);
      cb({cancel: !allowed});
    });
    ses.cookies.on('changed', (_event, cookie) => {
      if (e.win && ['SESSDATA', 'DedeUserID'].includes(cookie.name)) {
        this.bump(e);
        e.notice = '登录状态有变化，请重新核对当前窗口。';
        this.notify();
      }
    });
    return e;
  }
  assertCurrent({roleId, windowId, epoch}) {
    biliOwner(this.studio, roleId);
    const e = this.entries.get(roleId);
    if (this.disposed || !e?.win || e.windowId !== windowId || e.epoch !== epoch)
      throw Error('窗口或页面已变化，请刷新后重试。');
    return e;
  }
  title(e) {
    const role = this.studio.db.role(e.roleId),
      label = role.name + ' · B站 · ' + (e.mode === 'owner' ? '由你操作' : '仅观看');
    if (e.win.getTitle() !== label) e.win.setTitle(label);
  }
  async open({roleId, url = ''}) {
    if (this.disposed) throw Error('窗口服务已关闭。');
    biliOwner(this.studio, roleId);
    const target = siteUrl(url || biliHome);
    if (!target) throw Error('请填写 B 站的 HTTPS 页面地址。');
    const e = this.entry(roleId);
    if (e.win) {
      if (this.visible) {
        e.win.show();
        e.win.focus();
      }
      return this.status(roleId);
    }
    const win = new BrowserWindow({
      width: 1220,
      height: 820,
      minWidth: 640,
      minHeight: 480,
      show: false,
      autoHideMenuBar: false,
      webPreferences: {
        session: e.ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        devTools: false,
        webviewTag: false,
        navigateOnDragDrop: false,
        disableDialogs: true,
      },
    });
    e.win = win;
    e.windowId = randomUUID();
    e.epoch++;
    e.mode = 'owner';
    e.notice = '由你操作，可在官网页面登录。';
    this.title(e);
    const wc = win.webContents;
    win.on('page-title-updated', event => event.preventDefault());
    wc.on('will-attach-webview', event => event.preventDefault());
    wc.setWindowOpenHandler(({url}) => {
      const allowed = siteUrl(url);
      if (allowed && e.win === win) void this.load(e, allowed).catch(() => {});
      return {action: 'deny'};
    });
    const guard = event => {
      if (event.isMainFrame !== false && !siteUrl(event.url)) event.preventDefault();
    };
    wc.on('will-navigate', guard);
    wc.on('will-redirect', guard);
    wc.on('did-start-navigation', event => {
      if (event.isMainFrame && e.win === win) {
        this.bump(e);
        this.notify();
      }
    });
    wc.on('did-navigate-in-page', (_event, _url, main) => {
      if (main && e.win === win) {
        this.bump(e);
        this.notify();
      }
    });
    wc.on('did-finish-load', () => {
      if (e.win === win) this.notify();
    });
    wc.on('did-fail-load', (_event, code, _description, _url, main) => {
      if (main && code !== -3 && e.win === win) {
        e.notice = '页面未载入，可回控制台重新打开。';
        this.notify();
      }
    });
    wc.on('render-process-gone', () => {
      if (e.win === win) this.closeEntry(e);
    });
    win.on('closed', () => {
      if (e.win === win) {
        e.win = null;
        e.windowId = null;
        e.mode = 'closed';
        e.observing = null;
        this.bump(e);
        e.ses.flushStorageData();
        this.notify();
      }
    });
    win.setMenu(
      Menu.buildFromTemplate([
        {
          label: '窗口',
          submenu: [
            {
              label: '返回上一页',
              click: () => {
                if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
              },
            },
            {type: 'separator'},
            {label: '关闭角色窗口', click: () => this.closeEntry(e)},
          ],
        },
      ])
    );
    if (this.visible) win.show();
    await this.load(e, target);
    return this.status(roleId);
  }
  async load(e, url) {
    biliOwner(this.studio, e.roleId);
    const win = e.win,
      target = siteUrl(url);
    if (!win || !target) throw Error('窗口已关闭或地址不属于 B 站。');
    if (e.mode === 'watch' && !videoPage(target))
      throw Error('仅观看模式只打开单个视频。请切回「由我操作」再浏览其他页面。');
    try {
      await win.webContents.loadURL(target);
    } catch {
      if (e.win === win) {
        e.notice = '页面没有成功载入。';
        this.notify();
      }
      throw Error('页面没有成功载入。');
    }
  }
  async navigate(args) {
    const e = this.assertCurrent(args);
    await this.load(e, args.url);
    return this.status(e.roleId);
  }
  async mode(args) {
    const e = this.assertCurrent(args);
    if (!['owner', 'watch'].includes(args.mode)) throw Error('未知的控制方式。');
    if (e.mode === args.mode) return this.status(e.roleId);
    const video = videoPage(e.win.webContents.getURL());
    if (args.mode === 'watch' && !video) throw Error('请先在这个角色的窗口打开一个明确的 B 站视频。');
    this.bump(e);
    e.mode = args.mode;
    e.notice = e.mode === 'watch' ? '仅观看模式阻止页面自行公开提交。' : '由你操作，程序停止观察播放。';
    this.title(e);
    this.notify();
    if (e.mode === 'watch') await this.load(e, video.url);
    return this.status(e.roleId);
  }
  capture(args) {
    return this.observe(args, true);
  }
  async observe(args, capture = false) {
    const e = this.assertCurrent(args),
      win = e.win,
      page = videoPage(win.webContents.getURL());
    if (e.mode !== 'watch' || !page || win.webContents.isLoadingMainFrame())
      throw Error('请在仅观看模式中打开并播放一个视频。');
    if (e.observing || e.analyzing) throw Error('这个角色正在处理播放片段。');
    if (capture) this.dropClip(e);
    const token = randomUUID();
    e.observing = token;
    this.notify();
    let timer;
    try {
      const sample = await Promise.race([
        this.probe(win, capture ? 'capture' : 'observe', token),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(Error('等待播放进度超时。')), 7000);
        }),
      ]);
      this.assertCurrent(args);
      if (e.mode !== 'watch' || e.observing !== token || videoPage(win.webContents.getURL())?.url !== page.url)
        throw Error('窗口控制或视频已变化。');
      if (!sample?.ok) {
        const reason = {
          video: '当前页面没有唯一的视频播放器。',
          playback: '请先播放视频，保持播放窗口可见。',
          covered: '无法核对播放器的可见区域。请等遮罩或控件收起、播放稳定后再试。',
          visibility: '无法核对播放器是否被遮挡。',
          verification: '检测到验证层或其他遮挡。',
          'verification-change': '观察期间出现或移除了验证层。',
        };
        throw Error(
          sample?.reason === 'media-access'
            ? '播放器不允许读取媒体像素，本次没有取样。'
            : reason[sample?.reason] || '没有取得连续播放证据。'
        );
      }
      if (capture) {
        const {board, meta} = await makeClipBoard(e.roleId, page, sample);
        this.assertCurrent(args);
        if (!(await this.probe(win, 'check', token)).ok) throw Error('取样后播放或验证状态已变化。');
        this.assertCurrent(args);
        const controller = new AbortController(),
          scope = {roleId: e.roleId, windowId: e.windowId, epoch: e.epoch, evidenceId: meta.id};
        const clip = {
          meta,
          board,
          token,
          page,
          controller,
          signal: controller.signal,
          until: performance.now() + 115000,
          windowId: e.windowId,
          epoch: e.epoch,
          assert: () => {
            this.liveClip(scope);
            return true;
          },
          verify: async () => {
            this.liveClip(scope);
            if (!(await this.probe(win, 'check', token)).ok) throw Error('当前画面不能交付给模型。');
            this.liveClip(scope);
          },
        };
        recordPlayback(this.studio.db, e.roleId, page, sample);
        e.clip = clip;
        const lost = () => {
          if (e.clip === clip) {
            this.dropClip(e);
            this.notify();
          }
        };
        void this.probe(win, 'wait', token).then(lost, lost);
        e.notice = '已在本机采集六帧。生成反馈需要单独授权。';
        return meta;
      }
      const item = recordPlayback(this.studio.db, e.roleId, page, sample);
      e.notice = '已记录这段播放进度。';
      return item;
    } finally {
      clearTimeout(timer);
      if (capture && e.clip?.token !== token && !win.isDestroyed())
        void this.probe(win, 'release', token).catch(() => {});
      if (e.observing === token) e.observing = null;
      this.notify();
    }
  }
  closeEntry(e) {
    if (e?.win && !e.win.isDestroyed()) e.win.destroy();
  }
  close(args) {
    const e = this.entries.get(args.roleId);
    if (e?.win && e.windowId === args.windowId) this.closeEntry(e);
    return this.status(args.roleId);
  }
  reconcile() {
    for (const e of this.entries.values())
      if (e.win)
        try {
          biliOwner(this.studio, e.roleId);
          this.title(e);
        } catch {
          this.closeEntry(e);
        }
  }
  closeAll() {
    for (const e of this.entries.values()) this.closeEntry(e);
  }
  dispose() {
    this.disposed = true;
    this.closeAll();
  }
}
