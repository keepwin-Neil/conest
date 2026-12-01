import {execFile, spawn} from 'node:child_process';
import {lstatSync, readFileSync, realpathSync, statSync} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {projectWhaleDisplay} from './integration-state.mjs';

const probe = promisify(execFile);
const PYTHON_FLAGS = ['-I', '-B', '-X', 'utf8'];
const START_TIMEOUT = 10_000;
const STATE_TIMEOUT = 5_000;
const CLOSE_GRACE = 1_250;
const LINE_LIMIT = 4_096;
const SHOW = '{"type":"show"}\n';
const CLOSE = '{"type":"close"}\n';
const stateKeys = ['roleId', 'name', 'location', 'busy', 'paused', 'archive', 'revision', 'activity'];
const activityLabels = new Set(['想接着写', '先放一放', '写完一稿']);

function installedFile(directory, ...parts) {
  if (!directory || !path.isAbsolute(directory)) return null;
  const file = path.join(directory, ...parts);
  try {
    return statSync(file, {throwIfNoEntry: false})?.isFile() ? file : null;
  } catch {
    return null;
  }
}

const packagedRuntimeError = cause =>
  Object.assign(Error('原生小鲸鱼运行文件缺失或路径已变化，请重新完整解压朋友版，或打开桌面伙伴。', {cause}), {
    code: 'NATIVE_RUNTIME_INVALID',
  });
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

function ordinaryPackageFile(file) {
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1 || !info.size || !samePath(realpathSync.native(file), file)) {
    throw Error('原生桌宠运行文件不是包内普通文件。');
  }
  return info;
}

// Only call this from the main-process host with a path derived from resourcesPath.
export function resolvePackagedNativePython(bridgePath, pythonPath) {
  try {
    if (
      typeof bridgePath !== 'string' ||
      typeof pythonPath !== 'string' ||
      !path.isAbsolute(bridgePath) ||
      !path.isAbsolute(pythonPath)
    )
      throw Error('原生桌宠运行路径无效。');
    const bridge = path.normalize(bridgePath);
    const runtime = path.join(path.dirname(bridge), 'runtime');
    const expected = path.join(runtime, 'python.exe');
    if (path.basename(bridge) !== 'bridge.py' || !samePath(path.normalize(pythonPath), expected)) {
      throw Error('解释器需与桌宠桥位于同一个发布包。');
    }
    ordinaryPackageFile(bridge);
    const packageFiles = [
      'python.exe',
      'python312.dll',
      'python312.zip',
      'Lib/site-packages/PIL/__init__.py',
      'Lib/site-packages/PIL/_imaging.cp312-win_amd64.pyd',
    ];
    for (const name of packageFiles) ordinaryPackageFile(path.join(runtime, name));
    const config = path.join(runtime, 'python312._pth');
    if (
      ordinaryPackageFile(config).size > 256 ||
      readFileSync(config, 'utf8').replaceAll('\r\n', '\n') !== 'python312.zip\n.\nLib\\site-packages\n'
    ) {
      throw Error('原生桌宠的包内 Python 搜索路径无效。');
    }
    return expected;
  } catch (cause) {
    throw packagedRuntimeError(cause);
  }
}

function pythonEnvironment() {
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const windows = env.SystemRoot || env.WINDIR;
  // Set even when empty: libuv otherwise adds the parent's PATH on Windows.
  env.PATH = windows && path.isAbsolute(windows) ? path.join(windows, 'System32') : '';
  return env;
}

async function pythonExecutable(env, signal) {
  const local = process.env.LOCALAPPDATA;
  const preferred = installedFile(local, 'Programs', 'Python', 'Python312', 'python.exe');
  if (preferred) return preferred;

  const launcher =
    installedFile(local, 'Programs', 'Python', 'Launcher', 'py.exe') ||
    installedFile(env.SystemRoot || env.WINDIR, 'py.exe');
  if (launcher) {
    // Ask the installed launcher for the path only; the window belongs to our direct child.
    const {stdout} = await probe(launcher, ['-0p'], {
      cwd: path.dirname(launcher),
      env,
      signal,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 3_000,
      maxBuffer: 16_384,
    }).catch(() => ({stdout: ''}));
    signal.throwIfAborted();
    for (const line of stdout.split(/\r?\n/)) {
      const match = line.match(/^\s*-(?:V:(?:PythonCore\/)?)?3\.12(?:-(?:32|64|arm64))?\s+\*?\s*(.+?)\s*$/i);
      if (!match) continue;
      const file = match[1];
      if (!/^python(?:3(?:\.12)?)?\.exe$/i.test(path.basename(file))) continue;
      const executable = installedFile(path.dirname(file), path.basename(file));
      if (executable) return executable;
    }
  }
  throw Error('未找到 Python 3.12。请安装 Python 3.12 和 Pillow，或打开经典三伙伴。');
}

const live = child => !!child?.pid && child.exitCode === null && child.signalCode === null;
const boundFish = home => home?.members.find(member => member.key === 'fish')?.id;
const sameState = (a, b) => !!b && stateKeys.every(key => a[key] === b[key]);
const sameRoom = (message, state) =>
  !!state && message.location === state.location && message.revision === state.revision;
const lifetimeError = () => Error('原生桌宠通信已断开，请重新打开。');

export class NativeCompanion {
  #studio;
  #main;
  #integration;
  #bridge;
  #pythonPath;
  #run = null;
  #disposed = false;
  #closeVersion = 0;
  #change = () => this.#refresh();
  #activityTimer;

  constructor(studio, main, root, {integrationState, pythonPath, resourcesPath = path.dirname(root)}) {
    this.#studio = studio;
    this.#main = main;
    this.#integration = integrationState;
    this.#bridge = path.resolve(resourcesPath, 'native-companion', 'bridge.py');
    this.#pythonPath = pythonPath;
    studio.on('change', this.#change);
    if (studio.coreLife) this.#activityTimer = setInterval(this.#change, 15000).unref();
  }

  status() {
    const run = this.#run;
    const open = !!(run?.applied && !run.stopping && live(run.child));
    const state = open ? run.applied : null;
    return {
      open,
      visible: open,
      mainVisible: !this.#main.isDestroyed() && this.#main.isVisible(),
      renderMode: 'native',
      pid: open ? run.child.pid : null,
      hwnd: open ? run.hwnd : null,
      hz: open ? run.hz : null,
      roleId: state?.roleId ?? null,
      location: state?.location ?? null,
      revision: state?.revision ?? null,
      busy: state?.busy ?? false,
      paused: state?.paused ?? false,
      archive: state?.archive ?? false,
      ...(this.#studio.coreLife ? {activity: state?.activity ?? null} : {}),
    };
  }

  async open() {
    if (this.#disposed || this.#studio.closed) throw Error('程序正在退出。');
    if (process.platform !== 'win32') throw Error('原生桌宠需要 Windows，可打开经典三伙伴。');
    const run = this.#run;
    if (run) {
      if (run.stopping || (run.child?.pid && !live(run.child))) {
        const closeVersion = this.#closeVersion;
        await run.done.promise;
        if (closeVersion !== this.#closeVersion) throw Error('打开原生桌宠已取消。');
        return this.open();
      }
      if (!run.applied) return run.opening;
      if (!run.child.stdin.writableNeedDrain && !this.#send(run, SHOW)) {
        await run.done.promise;
        throw run.failure;
      }
      return this.status();
    }

    const roleId = boundFish(this.#studio.family.record());
    if (typeof roleId !== 'string' || !roleId) throw Error('请先在小屋确认大肥鱼席位的角色绑定。');
    const next = {
      roleId,
      controller: new AbortController(),
      ready: Promise.withResolvers(),
      done: Promise.withResolvers(),
      child: null,
      wanted: null,
      pending: null,
      applied: null,
      hwnd: null,
      hz: null,
      stdout: '',
      stderr: '',
      stopping: false,
    };
    this.#run = next;
    next.opening = this.#start(next);
    return next.opening;
  }

  restore() {
    return this.open();
  }

  async close() {
    this.#closeVersion++;
    const run = this.#run;
    if (run) {
      this.#stop(run, Error('原生桌宠已关闭。'));
      await run.done.promise;
    }
    return this.status();
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    clearInterval(this.#activityTimer);
    this.#studio.off('change', this.#change);
    if (this.#run) this.#stop(this.#run, Error('程序正在退出。'));
  }

  #project(roleId) {
    const projection = projectWhaleDisplay(this.#studio, this.#integration, roleId);
    let activity = null;
    if (!projection.paused && !projection.archive) {
      try {
        const label = this.#studio.coreLife?.state.petStatus(roleId);
        if (activityLabels.has(label)) activity = label;
      } catch {
        /* The house location remains available. */
      }
    }
    return {type: 'state', ...projection, activity};
  }

  async #start(run) {
    try {
      const env = pythonEnvironment();
      let python;
      if (this.#pythonPath !== undefined) {
        python = resolvePackagedNativePython(this.#bridge, this.#pythonPath);
      } else {
        if (!installedFile(path.dirname(this.#bridge), path.basename(this.#bridge)))
          throw Error('缺少原生桌宠文件，请检查整合版目录。');
        python = await pythonExecutable(env, run.controller.signal);
      }
      if (!this.#active(run)) throw run.failure || Error('程序正在退出。');
      run.wanted = this.#project(run.roleId);
      const child = spawn(python, [...PYTHON_FLAGS, this.#bridge], {
        cwd: path.dirname(this.#bridge),
        env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      run.child = child;
      child.once('close', () => this.#reap(run));
      child.on('error', cause =>
        this.#stop(
          run,
          this.#pythonPath === undefined
            ? Error('Python 3.12 启动失败，请检查安装。', {cause})
            : packagedRuntimeError(cause)
        )
      );
      child.stdin.on('error', () => this.#stop(run, lifetimeError()));
      child.stdout.setEncoding('utf8').on('data', chunk => this.#receive(run, chunk));
      child.stdout.on('error', () => this.#stop(run, lifetimeError()));
      child.stderr.setEncoding('utf8').on('data', chunk => {
        if (!run.applied) run.stderr = (run.stderr + chunk).slice(-LINE_LIMIT);
      });
      child.stderr.on('error', () => {});
      this.#flush(run);
      await run.ready.promise;
      if (this.#active(run) && run.applied && live(child)) return this.status();
      throw run.failure || lifetimeError();
    } catch (error) {
      if (run.child) this.#stop(run, error);
      else {
        run.failure ??= error;
        this.#reap(run);
      }
      await run.done.promise;
      throw run.failure || error;
    }
  }

  #active(run) {
    return this.#run === run && !run.stopping && !this.#disposed && !this.#studio.closed;
  }

  #refresh() {
    const run = this.#run;
    if (!run?.child || !this.#active(run)) return;
    try {
      run.wanted = this.#project(run.roleId);
      this.#flush(run);
    } catch (error) {
      this.#stop(run, error);
    }
  }

  #flush(run) {
    if (!this.#active(run) || run.pending || sameState(run.wanted, run.applied)) return;
    run.pending = run.wanted;
    run.ackTimer = setTimeout(
      () => {
        this.#stop(
          run,
          Error(run.applied ? '原生桌宠状态同步超时，请重新打开。' : '原生桌宠启动超时，请检查 Python 3.12 和 Pillow。')
        );
      },
      run.applied ? STATE_TIMEOUT : START_TIMEOUT
    );
    this.#send(run, JSON.stringify(run.pending) + '\n');
  }

  #send(run, line) {
    const stdin = run.child.stdin;
    if (stdin.writable) {
      try {
        stdin.write(line);
        return true;
      } catch {}
    }
    this.#stop(run, lifetimeError());
    return false;
  }

  #receive(run, chunk) {
    if (!this.#active(run)) return;
    run.stdout += chunk;
    let offset = 0;
    for (let end; (end = run.stdout.indexOf('\n', offset)) !== -1; offset = end + 1) {
      if (end - offset > LINE_LIMIT) break;
      let message;
      try {
        message = JSON.parse(run.stdout.slice(offset, end));
      } catch {
        continue;
      }
      this.#message(run, message);
      if (!this.#active(run)) return;
    }
    run.stdout = run.stdout.slice(offset);
    if (run.stdout.length > LINE_LIMIT) this.#stop(run, Error('原生桌宠消息超出长度限制，请重新打开。'));
  }

  #message(run, message) {
    if (message?.roleId !== run.roleId) return;
    if (
      message.type === 'ready' &&
      !run.hwnd &&
      sameRoom(message, run.pending) &&
      message.renderer === 'native-layered' &&
      Number.isSafeInteger(message.hwnd) &&
      message.hwnd > 0 &&
      Number.isFinite(message.hz) &&
      message.hz > 0
    ) {
      run.hwnd = message.hwnd;
      run.hz = message.hz;
    } else if (
      message.type === 'state' &&
      run.hwnd &&
      sameRoom(message, run.pending) &&
      message.busy === run.pending.busy &&
      message.paused === run.pending.paused &&
      (message.activity ?? null) === run.pending.activity
    ) {
      clearTimeout(run.ackTimer);
      const first = !run.applied;
      run.applied = run.pending;
      run.pending = null;
      if (first) {
        run.ready.resolve();
        this.#notifyMain();
      }
      this.#flush(run);
    } else if (
      message.type === 'action' &&
      run.applied &&
      live(run.child) &&
      (message.action === 'private' || message.action === 'home')
    ) {
      try {
        if (boundFish(this.#studio.family.record()) !== run.roleId) return;
        this.#showMain(message.action === 'private' ? {kind: 'private', roleId: run.roleId} : {kind: 'home'});
      } catch {}
    }
  }

  #showMain(navigation) {
    const main = this.#main;
    if (this.#disposed || main.isDestroyed()) return;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    if (navigation && !main.isDestroyed()) main.webContents.send('studio:navigate', navigation);
  }

  #notifyMain() {
    if (this.#disposed || this.#main.isDestroyed()) return;
    try {
      this.#main.webContents.send('studio:change');
    } catch {}
  }

  #stop(run, failure) {
    if (run.stopping) return;
    run.stopping = true;
    run.failure = failure;
    clearTimeout(run.ackTimer);
    if (!run.child) {
      run.controller.abort();
      return;
    }
    const child = run.child;
    if (child.stdin.writable) {
      try {
        child.stdin.end(CLOSE);
      } catch {
        child.stdin.destroy();
      }
    }
    if (live(child)) {
      run.killTimer = setTimeout(() => {
        // On Windows this uses the handle of this specific child process.
        if (live(child)) child.kill('SIGKILL');
      }, CLOSE_GRACE);
    }
  }

  #reap(run) {
    clearTimeout(run.ackTimer);
    clearTimeout(run.killTimer);
    if (!run.applied && /^PILLOW_MISSING:/m.test(run.stderr)) {
      run.failure =
        this.#pythonPath === undefined
          ? Error('Python 3.12 缺少 Pillow。请为同一个 Python 安装 Pillow，或打开经典三伙伴。')
          : packagedRuntimeError();
    }
    run.failure ??= Error('原生桌宠已退出，请检查 Python 3.12 和原生素材。');
    if (this.#run === run) {
      this.#run = null;
      if (run.applied && !this.#disposed && !this.#main.isDestroyed() && !this.#main.isVisible()) {
        try {
          this.#showMain();
        } catch {}
      }
      this.#notifyMain();
    }
    run.ready.resolve();
    run.done.resolve();
  }
}
