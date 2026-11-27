import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {NativeCompanion, resolvePackagedNativePython} from '../desktop/native-companion.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const preview = path.join(root, 'preview', 'friends-native-stage');
const fixtureConfig = 'python312.zip\n.\nLib\\site-packages\n';
const invalid = {code: 'NATIVE_RUNTIME_INVALID'};
const runFile = promisify(execFile);
const isWindows = process.platform === 'win32';
const windowTest = process.env.CONEST_FRIEND_NATIVE_WINDOW_TEST === '1';

function fakePackage(t) {
  fs.mkdirSync(preview, {recursive:true});
  const fixture = fs.mkdtempSync(path.join(preview, 'path-fixture-'));
  t.after(() => fs.rmSync(fixture, {recursive:true, force:true, maxRetries:3}));
  const resources = path.join(fs.realpathSync.native(fixture), '包含空格 的包', 'resources');
  const appRoot = path.join(resources, 'app');
  const bundle = path.join(resources, 'native-companion');
  const bridge = path.join(bundle, 'bridge.py');
  const runtime = path.join(bundle, 'runtime');
  const python = path.join(runtime, 'python.exe');
  const pth = path.join(runtime, 'python312._pth');
  const pillow = path.join(runtime, 'Lib', 'site-packages', 'PIL', '_imaging.cp312-win_amd64.pyd');
  fs.mkdirSync(appRoot, {recursive:true});
  fs.mkdirSync(path.dirname(pillow), {recursive:true});
  for (const file of [bridge, python, pillow, path.join(path.dirname(pillow), '__init__.py'),
    path.join(runtime, 'python312.dll'), path.join(runtime, 'python312.zip')]) {
    fs.writeFileSync(file, 'fixture that is only inspected');
  }
  fs.writeFileSync(pth, fixtureConfig);
  return {resources, appRoot, bundle, bridge, runtime, python, pth, pillow};
}

function fakeHost() {
  const roleId = 'synthetic-whale';
  const events = new EventEmitter();
  const navigations = [];
  const roleBinding = {members:[{key:'fish', id:roleId}], preview:'test-preview', model:'test-model'};
  let safeMode = false;
  let revision = 1;
  let location = '客厅';
  const studio = Object.assign(events, {
    closed:false,
    jobs:new Map(),
    family:{record:() => roleBinding, groups:{space:() => ({state:'active'})}},
    db:{role:id => { assert.equal(id, roleId); return {name:'合成小鲸鱼'}; },
      setting:(key, initial) => key === 'safe.mode' ? {active:safeMode} : initial,
      recoveryStatus:() => ({isolated:false}), runtime:{control:() => ({paused:false})},
      turnOrderStatus:() => ({externalBlocked:false}), withdrawals:{status:() => ({blocked:false})}},
  });
  const integrationState = {view:() => ({residents:[{roleId, location}], revision})};
  const main = {isDestroyed:() => false, isVisible:() => true, isMinimized:() => false,
    show() {}, focus() {}, webContents:{send:(event, values) => {
      if (event === 'studio:navigate') navigations.push(values);
    }}};
  return {roleId, studio, main, integrationState, navigations, update() {
    safeMode = true;
    location = '卧室';
    revision++;
    events.emit('change');
  }};
}

async function eventually(condition) {
  for (let sample = 0; sample < 160; sample++) {
    if (condition()) return;
    await delay(25);
  }
  assert.fail('测试窗口未确认投影状态或私聊导航。');
}

test('已发布的 Python 路径必须紧邻同包桌宠桥', t => {
  const fixture = fakePackage(t);
  assert.equal(resolvePackagedNativePython(fixture.bridge, fixture.python), fixture.python);
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, 'runtime/python.exe'), invalid);
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, path.join(fixture.resources, 'python.exe')), invalid);
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, null), invalid);
  assert.throws(() => resolvePackagedNativePython(path.join(fixture.bundle, 'other.py'), fixture.python), invalid);
});

test('拒绝任意包外 Python 搜索路径与缺失的 Pillow 原生文件', t => {
  const fixture = fakePackage(t);
  fs.writeFileSync(fixture.pth, fixtureConfig + 'import site\n');
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, fixture.python), invalid);
  fs.writeFileSync(fixture.pth, fixtureConfig + '../site-packages\n');
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, fixture.python), invalid);
  fs.writeFileSync(fixture.pth, fixtureConfig.replaceAll('\n', '\r\n'));
  assert.equal(resolvePackagedNativePython(fixture.bridge, fixture.python), fixture.python);
  fs.unlinkSync(fixture.pillow);
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, fixture.python), invalid);
});

test('固定路径拒绝解释器硬链接与运行时目录跳转', t => {
  const fixture = fakePackage(t);
  const alias = path.join(fixture.resources, 'alias-python.exe');
  fs.linkSync(fixture.python, alias);
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, fixture.python), invalid);
  fs.unlinkSync(alias);
  const elsewhere = path.join(fixture.resources, 'elsewhere');
  fs.renameSync(fixture.runtime, elsewhere);
  fs.symlinkSync(elsewhere, fixture.runtime, isWindows ? 'junction' : 'dir');
  assert.throws(() => resolvePackagedNativePython(fixture.bridge, fixture.python), invalid);
});

test('朋友版缺解释器时保持关闭，不走开发版 Python 检测', {skip:!isWindows}, async t => {
  const fixture = fakePackage(t);
  const host = fakeHost();
  fs.unlinkSync(fixture.python);
  const pet = new NativeCompanion(host.studio, host.main, fixture.appRoot,
    {integrationState:host.integrationState, pythonPath:fixture.python});
  t.after(() => pet.dispose());
  await assert.rejects(pet.open(), invalid);
  assert.equal(pet.status().open, false);
});

test('随包嵌入版启动真实小鲸鱼窗口，投影变更及原私聊导航保持角色绑定', {
  skip:!isWindows || !windowTest ? '需交互桌面并显式启用随包实窗测试' : false,
  timeout:30000,
}, async t => {
  const resources = fs.realpathSync.native(path.join(preview, 'stage', 'resources'));
  const python = path.join(resources, 'native-companion', 'runtime', 'python.exe');
  const appRoot = path.join(resources, 'app'); // Only supplies the package layout to the host.
  const script = path.join(root, 'tools', 'verify-native-hwnd.py');
  const wnd = process.env.SystemRoot;
  const probe = async (mode, state) => JSON.parse((await runFile(python, ['-I', '-B', '-X', 'utf8', script,
    mode, String(state.hwnd), String(state.pid)], {
    cwd:preview, windowsHide:true, timeout:9000, encoding:'utf8',
    env:{SystemRoot:wnd, WINDIR:wnd, PATH:path.join(wnd, 'System32')},
  })).stdout);
  const host = fakeHost();
  const pet = new NativeCompanion(host.studio, host.main, appRoot, {integrationState:host.integrationState, pythonPath:python});
  t.after(async () => { await pet.close(); pet.dispose(); });
  const opened = await pet.open();
  assert.equal(opened.roleId, host.roleId);
  assert.equal(opened.location, '客厅');
  assert.equal(opened.revision, 1);
  assert.equal(opened.renderMode, 'native');
  assert.ok(opened.pid && opened.hwnd);
  const inspected = await probe('inspect', opened);
  assert.equal(inspected.alphaHitTesting, true);
  host.update();
  await eventually(() => pet.status().paused && pet.status().location === '卧室' && pet.status().revision === 2);
  assert.equal(pet.status().hwnd, opened.hwnd);
  await probe('private', opened);
  await eventually(() => host.navigations.length > 0);
  assert.deepEqual(host.navigations, [{kind:'private', roleId:host.roleId}]);
  await pet.close();
  assert.equal(pet.status().open, false);
  await probe('closed', opened);
});
