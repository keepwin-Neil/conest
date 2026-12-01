#!/usr/bin/env python3
"""组装共栖全装候选。只写 preview/friends-complete-stage，绝不发布。

  py -3.12 -I -B -X utf8 tools/package-friend-complete.py --plan
  py -3.12 -I -B -X utf8 tools/package-friend-complete.py --check-inputs
  py -3.12 -I -B -X utf8 tools/package-friend-complete.py --stage
  py -3.12 -I -B -X utf8 tools/package-friend-complete.py --verify-stage
  py -3.12 -I -B -X utf8 tools/package-friend-complete.py --zip
  py -3.12 -I -B -X utf8 tools/package-friend-complete.py --verify-zip

默认无动作。可用 --candidate <批次> 创建新的不可覆盖内部候选；
--require-recall 用于把增强向量资产从可选预检升级为本次验收的必要条件。
不下载安装、不启动桌面、Godot 或真实账号，不复制任何运行资料。
"""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile


REPO = Path(os.path.abspath(__file__)).parents[1]
PREVIEW = REPO / 'preview'
WORK = PREVIEW / 'friends-complete-stage'
VERSION = '0.27.0'
ROOT_NAME = 'CoNest-Friends-Complete'
PRODUCT = '共栖全装候选'
EXE_NAME = PRODUCT + '.exe'
QUICK_START = '朋友全装快速开始.txt'
ZIP_NAME = f'CoNest-{VERSION}-friends-complete-win-x64.internal.zip'
SHA_NAME = ZIP_NAME + '.sha256'
APP_META = {'name': 'conest-friend-complete', 'productName': PRODUCT,
            'version': VERSION, 'private': True, 'type': 'module',
            'main': 'desktop/friend-complete-main.mjs'}
PROFILE = r'%LOCALAPPDATA%\CoNestFriendTest\profile'
NATIVE_STAGE = PREVIEW / 'friends-native-stage'
WORLD_STAGE = PREVIEW / 'friends-world-stage/windows-x64'
RECALL_STAGE = PREVIEW / 'friends-recall-stage'
NATIVE = 'resources/native-companion/'
NATIVE_RUNTIME = NATIVE + 'runtime/'
WORLD = 'resources/world/'
NODE = 'resources/runtime/node/'
RECALL = 'resources/recall-engine/'
NODE_EXE = NODE + 'node.exe'
NODE_DIGESTS = {
    NODE_EXE: '9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e',
    NODE + 'LICENSE': 'c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4',
}
WORLD_MEMBERS = frozenset('''ASSET-ATTRIBUTION.txt Cabin-World-LICENSE-NOTES.md
    Cabin-World-LICENSE.txt CoNestWorld.exe CoNestWorld.pck COPYRIGHT-Godot.txt LICENSE-Godot.txt'''.split())
WORLD_TEMPLATE = 'd34d36f3be1a6c49c56525ae86469b92e4f417ddf0b43cf00dd80c385c4b0562'
MORE_DESKTOP = '''friend-complete-main.mjs friend-extensions.mjs friend-pets.mjs friend-voice.mjs
    friend-core-share.mjs friend-world.mjs friend-world-launch.mjs native-companion.mjs
    coop-motion-window.mjs coop-motion-preload.cjs friend-qq.mjs friend-activities.mjs'''.split()
MORE_UI = '''coop-motion/index.html coop-motion/motion.css coop-motion/desktop.mjs
    coop-motion/whale-figure.mjs coop-motion/turn-fusion.mjs coop-motion/art/front-body.png
    coop-motion/art/turn-eyes.png coop-motion/art/turn-feet.png coop-motion/art/turn-layers.json'''.split()
IPC = '''turn-wire.mjs core-share.mjs core-share-control.mjs pairing-input.mjs friend-share-cli.mjs'''.split()
COOP_ENTRY = 'app/ui/coop-motion/desktop.mjs'
RECALL_REQUIRED = frozenset('''worker.mjs model-manifest.json ATTRIBUTION.txt
    model/model_quantized.onnx model/tokenizer.json model/tokenizer_config.json model/MODEL-CARD.md model/LICENSE-Apache-2.0.txt
    node_modules/onnxruntime-web/package.json node_modules/onnxruntime-web/LICENSE
    node_modules/onnxruntime-web/ThirdPartyNotices.txt node_modules/onnxruntime-web/dist/ort.node.min.mjs
    node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm
    node_modules/onnxruntime-common/package.json node_modules/onnxruntime-common/dist/esm/package.json
    node_modules/@huggingface/tokenizers/package.json node_modules/@huggingface/tokenizers/LICENSE
    node_modules/@huggingface/tokenizers/dist/tokenizers.mjs'''.split())
RECALL_COMMON = re.compile(r'node_modules/onnxruntime-common/dist/esm/[a-z][a-z0-9_-]*\.js\Z')
HEX = re.compile(r'[0-9a-f]{64}\Z')
BLOCK_DIRS = frozenset({'profiles', 'library', 'logs', 'test', 'tests', 'backups', 'preview', 'reports',
                        'archives', '.git', '__pycache__', '.venv', 'venv', 'credentials',
                        '.env', 'kit', 'xenova', 'onnxruntime-node', 'app.asar', 'default_app.asar'})
BLOCK_SUFFIXES = frozenset({'.sqlite', '.sqlite3', '.db', '.sqlite-wal', '.sqlite-shm', '.log',
                            '.jsonl', '.ndjson', '.pyc', '.pem', '.key', '.tgz', '.whl'})
BLOCK_NAMES = frozenset({'home-bridge.json', 'connection.json', 'pairing.json', 'settings.json',
                         'config.json', 'restore-report.json', 'conest-review-profile.json'})
MAX_MANIFEST_BYTES = 2 * 1024 * 1024


def load_local_helper(file, name):
    spec = importlib.util.spec_from_file_location(name, REPO / 'tools' / file)
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


base = load_local_helper('package-friend-full.py', '_complete_base')
# Mutate only the helper module objects loaded for this script, never their files.
review, trial = base.review, base.trial
BuildError = review.BuildError
native_rules = load_local_helper('stage-friend-native.py', '_complete_native_contract')
_original_source_table = review.source_table
_original_text_check = review.check_project_text
_original_licenses = review.third_party_index
review.ROOT_NAME = trial.ROOT_NAME = base.ROOT_NAME = ROOT_NAME
review.EXE_NAME = trial.EXE_NAME = EXE_NAME
review.QUICK_START = QUICK_START
review.APP_META = APP_META
review.DESKTOP = tuple(dict.fromkeys((*review.DESKTOP, *MORE_DESKTOP)))
review.UI = tuple(dict.fromkeys((*review.UI, *MORE_UI)))


def safe_member(name):
    if not isinstance(name, str) or len(name) > 230:
        raise BuildError('候选存在不合法的白名单路径。')
    parts = trial.path_parts(name)
    lower = [p.casefold() for p in parts]
    if (any(p in {'.', '..'} for p in parts) or BLOCK_DIRS.intersection(lower)
            or lower[-1] in BLOCK_NAMES or Path(lower[-1]).suffix in BLOCK_SUFFIXES):
        raise BuildError(f'候选白名单出现非分发成员：{name}')
    if Path(lower[-1]).suffix == '.zip' and name != NATIVE_RUNTIME + 'python312.zip':
        raise BuildError(f'候选白名单出现未审阅的嵌套归档：{name}')
    if lower[-1].endswith(('-wal', '-shm', '-journal', '.bak')):
        raise BuildError(f'候选白名单出现运行状态或备份：{name}')
    return parts


def unique_members(members):
    members = list(members)
    if len({name.casefold() for name in members}) != len(members):
        raise BuildError('候选包成员存在大小写重名。')
    normalized = {name.casefold() for name in members}
    for name in members:
        parts = safe_member(name)
        if any('/'.join(parts[:i]).casefold() in normalized for i in range(1, len(parts))):
            raise BuildError(f'候选包存在目录与文件的重名：{name}')


def project_sources():
    if review.VERSION != VERSION:
        raise BuildError(f'本轮固定使用 {VERSION}，主线版本为 {review.VERSION}。')
    sources = _original_source_table()
    for name in IPC:
        sources[f'resources/app/local-ipc/{name}'] = f'app/local-ipc/{name}'
    sources['friend-share-cli.cmd'] = 'tools/friend-share-cli.cmd'
    unique_members([*sources, *review.GENERATED])
    return dict(sorted(sources.items()))


def project_text(sources):
    # The named Coop import is supplied by the runtime's same-origin kit
    # handler, not by any member in this candidate. Permit this one literal
    # only in the known entry; all other project imports use review rules.
    _original_text_check({dest: name for dest, name in sources.items() if name != COOP_ENTRY})
    with review.opened_file(REPO / COOP_ENTRY) as file:
        text = file.read().decode('utf-8-sig')
    if (review.PRIVATE_LITERAL.search(text) or text.count("import * as kit from '/kit/body.js';") != 1
            or sorted(review.MODULE_REF.findall(text)) != ['./whale-figure.mjs', '/kit/body.js']):
        raise BuildError('Coop 客户端入口的外部导入与审阅契约不符。')
    with review.opened_file(REPO / 'tools/friend-share-cli.cmd') as file:
        text = file.read().decode('utf-8-sig')
    if (review.PRIVATE_LITERAL.search(text) or 'resources\\runtime\\node\\node.exe' not in text
            or 'resources\\app\\local-ipc\\friend-share-cli.mjs' not in text):
        raise BuildError('本机分享 CLI 未使用固定包内 Node 和脚本。')
    for name in sorted(sources.values()):
        if not name.startswith('app/local-ipc/'):
            continue
        with review.opened_file(REPO / name) as file:
            text = file.read().decode('utf-8-sig')
        if review.PRIVATE_LITERAL.search(text):
            raise BuildError(f'本机共享源出现工作站路径或疑似密钥：{name}')
        for ref in review.MODULE_REF.findall(text):
            if ref.startswith(('./', '../')):
                target = posixpath.normpath(posixpath.join(posixpath.dirname(name), ref))
                if target not in sources.values():
                    raise BuildError(f'本机共享导入未列入白名单：{name} -> {ref}')
            elif not ref.startswith('node:'):
                raise BuildError(f'本机共享存在未经审阅的依赖：{name} -> {ref}')


review.source_table = project_sources
review.check_project_text = project_text


def pairs_once(rows):
    result = {}
    for name, value in rows:
        if name in result:
            raise BuildError(f'组件清单中有重复键：{name}')
        result[name] = value
    return result


def read_manifest(path):
    with review.opened_file(path) as file:
        data = file.read(MAX_MANIFEST_BYTES + 1)
    if not data or len(data) > MAX_MANIFEST_BYTES:
        raise BuildError(f'清单长度异常：{path.name}')
    parsed = json.loads(data.decode('utf-8-sig'), object_pairs_hook=pairs_once)
    if not isinstance(parsed, dict):
        raise BuildError(f'需要对象格式的清单：{path.name}')
    return parsed


def expected_records(raw, *, empty=()):
    if not isinstance(raw, dict) or not (1 <= len(raw) <= 400):
        raise BuildError('组件清单的文件数超出审阅范围。')
    records = {}
    for file, row in raw.items():
        safe_member(file)
        if (not isinstance(row, dict) or type(row.get('bytes')) is not int
                or not (int(file not in empty) <= row['bytes'] <= 256 * 1024 * 1024)
                or not isinstance(row.get('sha256'), str) or not HEX.fullmatch(row['sha256'])):
            raise BuildError(f'组件清单的长度或 SHA-256 不正确：{file}')
        records[file] = (row['bytes'], row['sha256'])
    unique_members(records)
    return records


def verify_component(tree, component_prefix, records):
    if any(not name.startswith(component_prefix) for name in records):
        raise BuildError(f'组件路径越出允许范围：{component_prefix}')
    relative = [name.removeprefix(component_prefix) for name in records]
    trial.check_tree(tree / component_prefix, relative)
    sources, snapshots = {}, {}
    for dest, expected in records.items():
        path = tree / dest
        with review.opened_file(path) as source:
            identity = trial.identity(os.fstat(source.fileno()))
            if trial.measure(source)[:2] != expected:
                raise BuildError(f'暂存资源与审核清单的长度或 SHA-256 不一致：{dest}')
        repo_path = path.relative_to(REPO).as_posix()
        sources[dest] = repo_path
        snapshots[repo_path] = identity
    return sources, snapshots


def verify_native(manifest, stage_dir=NATIVE_STAGE):
    if (manifest.get('schemaVersion'), manifest.get('platform'), manifest.get('pythonPath'), manifest.get('artifacts')) != (
            1, 'win32-x64', NATIVE_RUNTIME + 'python.exe', native_rules.ARTIFACTS):
        raise BuildError('原生桌宠的暂存平台、运行时或来源与固定审核版本不符。')
    sites = NATIVE_RUNTIME + 'Lib/site-packages/'
    records = expected_records(manifest.get('files'), empty={sites + 'PIL/py.typed'})
    reference = read_manifest(REPO / 'native-companion/source-fingerprints.json')['displayAssetsAndModules']
    art = {name for name in reference if native_rules.ART_DIR.fullmatch(name)} | {'assets/blue-whale-pet.png'}
    own = {NATIVE + name for name in {*native_rules.NATIVE_MODULES, *art, 'bridge.py'}}
    runtime = {NATIVE_RUNTIME + name for name in native_rules.PYTHON_FILES}
    pillow_meta = {sites + native_rules.WHEEL_META + '/' + name for name in native_rules.PILLOW_META_FILES}
    want = own | runtime | pillow_meta
    extras = set(records) - want
    pil = re.compile(re.escape(sites) + r'PIL/(?:[A-Za-z0-9_]+\.(?:py|pyi)|py\.typed|_[a-z]+\.cp312-win_amd64\.pyd)\Z')
    if (not want <= records.keys() or len(records) != 218 or not all(pil.fullmatch(x) for x in extras)
            or not {sites + 'PIL/__init__.py', sites + 'PIL/_imaging.cp312-win_amd64.pyd'} <= records.keys()):
        raise BuildError('原生桌宠清单必须匹配显示源码、官方嵌入 Python 和固定 Pillow 文件。')
    prior_bridge = '2bd79e22290d2fef57ea86d4bf014202e6ea54330ae68348b16564b41f4f89ec'
    for dest in own:
        # An earlier release keeps its audited display-only bridge. The core
        # edition stage must instead match the current source verbatim.
        if stage_dir == NATIVE_STAGE and dest == NATIVE + 'bridge.py' and records[dest][1] == prior_bridge:
            continue
        with review.opened_file(REPO / 'native-companion' / dest.removeprefix(NATIVE)) as current:
            if trial.measure(current)[:2] != records[dest]:
                raise BuildError(f'原生桌宠暂存成员与当前显示源码不一致：{dest}')
    tree = stage_dir / 'stage'
    sources, snapshots = verify_component(tree, NATIVE, records)
    review.check_exe(tree / (NATIVE_RUNTIME + 'python.exe'))
    return records, sources, snapshots


def verify_world(manifest):
    if (manifest.get('ok') is not True or manifest.get('stageOnly') is not True
            or manifest.get('target') != 'windows-x64' or manifest.get('templateSha256') != WORLD_TEMPLATE
            or not str(manifest.get('engine', '')).startswith('4.7.2.stable.official.')):
        raise BuildError('小屋世界尚不是已核对的 Godot Windows x64 内部导出。')
    raw = manifest.get('artifact')
    if not isinstance(raw, dict) or set(raw) != WORLD_MEMBERS:
        raise BuildError('小屋世界只接受约定的七个导出及许可文件。')
    records = expected_records({WORLD + name: row for name, row in raw.items()})
    if records[WORLD + 'CoNestWorld.exe'][1] != WORLD_TEMPLATE:
        raise BuildError('小屋世界运行时与审核的模板指纹不符。')
    sources, snapshots = verify_component(WORLD_STAGE, WORLD, records)
    review.check_exe(WORLD_STAGE / (WORLD + 'CoNestWorld.exe'))
    return records, sources, snapshots


def verify_node(manifest):
    if (manifest.get('schemaVersion'), manifest.get('platform'), manifest.get('version'), manifest.get('nodePath')) != (
            1, 'win32-x64', '22.23.3', NODE_EXE):
        raise BuildError('包内 Node 与已核对的独立 Win x64 版本不符。')
    records = expected_records(manifest.get('files'))
    if {name: row[1] for name, row in records.items()} != NODE_DIGESTS:
        raise BuildError('包内 Node 可执行体或许可证指纹与固定审核版本不符。')
    tree = RECALL_STAGE / 'stage'
    sources, snapshots = verify_component(tree, NODE, records)
    review.check_exe(tree / NODE_EXE)
    return records, sources, snapshots


def verify_recall(manifest):
    if (manifest.get('schemaVersion'), manifest.get('platform')) != (1, 'win32-x64'):
        raise BuildError('增强向量清单的格式或平台与全装候选不符。')
    records = expected_records(manifest.get('files'))
    if any(not name.startswith(RECALL) for name in records):
        raise BuildError('增强向量仅允许固定 recall-engine 范围。')
    relative = {name.removeprefix(RECALL) for name in records}
    extra = relative - RECALL_REQUIRED
    if (not RECALL_REQUIRED <= relative or not 20 <= len(extra) <= 30
            or not all(RECALL_COMMON.fullmatch(name) for name in extra)):
        raise BuildError('增强向量仅接受已审阅的模型、Tokenizer 和 ONNX Runtime Web CPU/WASM 组件。')
    sources, snapshots = verify_component(RECALL_STAGE / 'stage', RECALL, records)
    return records, sources, snapshots


ASSETS = (
    ('nativeCompanion', NATIVE_STAGE / 'stage-manifest.json', verify_native, True),
    ('world', WORLD_STAGE / 'stage.json', verify_world, True),
    ('node', RECALL_STAGE / 'node-manifest.json', verify_node, True),
    ('recall', RECALL_STAGE / 'recall-manifest.json', verify_recall, False),
)


def prepared_assets(require_recall, *, include_recall=True):
    merged, sources, snapshots, status = {}, {}, {}, {}
    for name, path, verify, required in ASSETS:
        required = required or (name == 'recall' and require_recall)
        summary = {'manifest': path.relative_to(REPO).as_posix(), 'required': required}
        status[name] = summary
        if name == 'recall' and not include_recall:
            summary.update(state='deferred')
            continue
        try:
            if review.checked_path(path, missing=True) is None:
                summary.update(state='missing' if required else 'deferred')
                continue
            records, files, keys = verify(read_manifest(path))
            if set(records).intersection(merged):
                raise BuildError('两个暂存组件声明了同一个目标。')
            summary.update(state='verified', files=len(records), bytes=sum(row[0] for row in records.values()))
            merged.update(records)
            sources.update(files)
            snapshots.update(keys)
        except (BuildError, OSError, ValueError, KeyError, TypeError) as error:
            summary.update(state='invalid', error=str(error))
    return merged, sources, snapshots, status


def read_project(path):
    if review.checked_path(REPO / path, missing=True) is None:
        return ''
    with review.opened_file(REPO / path) as file:
        return file.read().decode('utf-8-sig')


def wiring():
    main = read_project('app/desktop/friend-complete-main.mjs')
    host = read_project('app/desktop/review-main.mjs')
    profile = read_project('app/desktop/review-profile.mjs')
    extensions = read_project('app/desktop/friend-extensions.mjs')
    joined = '\n'.join((main, host, extensions))
    gates = []
    if 'startReview' not in main or './review-main.mjs' not in main or 'createFriendExtensions' not in main:
        gates.append('没有独立全装宿主入口和 startReview 接线')
    if APP_META['name'] not in host or 'CoNestFriendTest' not in profile:
        gates.append('全装身份或朋友资料根尚未绑定')
    pending = []
    for module in ('friend-qq.mjs', 'friend-activities.mjs'):
        if './' + module not in review.MODULE_REF.findall(joined):
            pending.append(f'{module} 尚未在全装宿主/扩展导入')
    linked_recall = 'createRecallEmbedder' in joined and 'execPath:' in joined and 'node.exe' in joined
    return gates, pending, linked_recall


def plan(require_recall):
    project = project_sources()
    missing = [source for source in project.values() if review.checked_path(REPO / source, missing=True) is None]
    asset_records, asset_sources, asset_snapshots, components = prepared_assets(require_recall)
    gates, pending, linked_recall = wiring()
    recall_ready = components['recall']['state'] == 'verified'
    if recall_ready and not linked_recall:
        pending.append('增强向量资产已核对，但宿主尚未绑定包内 Node 和 worker')
        if require_recall:
            gates.append('增强向量宿主接线是本次必要条件')
    if not recall_ready:
        pending.append('当前没有可入包的增强向量资产；此候选只验概念/词匹配回退')
    detail = {'internalOnly': True, 'profile': PROFILE, 'appManifest': APP_META,
              'projectSourceCount': len(project), 'generatedCount': len(review.GENERATED),
              'assetCount': len(asset_records), 'missingSources': missing, 'entryPending': gates,
              'integrationPending': pending, 'components': components,
              'semanticRecall': ('staged' if linked_recall else 'not-wired') if recall_ready else 'concept-fallback',
              'external': ['官方 Coopanion 可选', '测试者自己的本机 OneBot 11 可选', 'Windows 本地听写和朗读语言组件可选']}
    return project, asset_records, asset_sources, asset_snapshots, detail


def check_inputs(require_recall):
    project, records, assets, snapshots, detail = plan(require_recall)
    errors = list(detail['missingSources']) + list(detail['entryPending'])
    for name, component in detail['components'].items():
        if component['state'] == 'invalid' or component['required'] and component['state'] != 'verified':
            errors.append(f"{name}：{component['manifest']} — {component.get('error', component['state'])}")
    if errors:
        raise BuildError('全装输入尚未齐备：\n  ' + '\n  '.join(errors))
    checked = review.check_inputs(project)
    unique_members([*project, *assets, *review.GENERATED])
    return dict(sorted({**project, **assets}.items())), {**checked, **snapshots}, records, detail


def license_index(has_recall):
    lines = _original_licenses().decode('utf-8').splitlines()
    lines[0] = PRODUCT + '随附第三方组件（内部验收）'
    lines.extend(['', f"Python {native_rules.PYTHON_VERSION}：{NATIVE_RUNTIME}LICENSE.txt",
                  f"Pillow {native_rules.PILLOW_VERSION}：{native_rules.ARTIFACTS['pillow']['licencePath']}",
                  f'Node.js 22.23.3：{NODE}LICENSE',
                  'Godot 4.7.2：resources/world/LICENSE-Godot.txt、COPYRIGHT-Godot.txt。',
                  'Cabin World：resources/world/Cabin-World-LICENSE.txt、ASSET-ATTRIBUTION.txt 与许可说明。',
                  'Coopanion 只读取用户自己安装的版本，第三方 kit 不随候选分发。'])
    if has_recall:
        lines.append('量化模型、Tokenizer 与 ONNX Runtime Web：resources/recall-engine/ATTRIBUTION.txt 与其列出的公告。')
    return ('\n'.join(lines) + '\n').encode('utf-8')


def set_candidate_manifest(tree, records, detail):
    path = tree / review.MANIFEST
    manifest = read_manifest(path)
    manifest['candidate'] = {
        'internalOnly': True, 'appName': APP_META['name'], 'profile': PROFILE,
        'semanticRecall': detail['semanticRecall'],
        'components': {name: row['state'] for name, row in detail['components'].items()},
        'requiresProductAcceptance': True,
    }
    pending = path.with_name('internal-manifest-pending.json')
    records[review.MANIFEST] = trial.record_bytes(pending, trial.json_bytes(manifest))
    pending.replace(path)


def isolated_smoke(tree):
    # Reuse the native sharp/PNG/WebP/IPC dependency checks, but run them from
    # the approved, staged Node. No PATH-installed development Node is used.
    system = Path(os.environ['SystemRoot'])
    env = {'SystemRoot': str(system), 'WINDIR': str(system),
           'PATH': os.pathsep.join((str(system / 'System32'), str(system)))}
    node = str(tree / NODE_EXE)
    smoke = [node, '--no-global-search-paths', '--input-type=module', '--eval', review.NATIVE_SMOKE,
             review.SHARP, review.VIPS, *review.NATIVE]
    command_shell = system / 'System32' / 'cmd.exe'
    cli = [str(command_shell), '/d', '/c', 'friend-share-cli.cmd', '--help']
    for argv, cwd, label in ((smoke, tree / review.APP_DIR, 'sharp / WebP / PNG / SVG'),
                             (cli, tree, '本机共享 CLI --help')):
        checked = subprocess.run(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                 capture_output=True, timeout=60, encoding='utf-8', errors='replace', check=False)
        if checked.returncode or (argv is cli and 'friend-share-cli.cmd status' not in checked.stderr):
            raise BuildError(f'包内 Node 验收失败（{label}）：{checked.stderr.strip() or checked.stdout.strip()}')
        print(f'包内 Node 验证通过：{label}', flush=True)


def inspect_stage(stage, require_recall):
    tree = stage / ROOT_NAME
    candidates, _snapshots, assets, detail = check_inputs(require_recall)
    path = tree / review.MANIFEST
    meta = read_manifest(path)
    if (meta.get('schemaVersion'), meta.get('version'), meta.get('productName'), meta.get('root'),
            meta.get('entry'), meta.get('appMain'), meta.get('manifestIncludesItself')) != (
            1, VERSION, PRODUCT, ROOT_NAME, EXE_NAME, APP_META['main'], False):
        raise BuildError('暂存产物的清单身份不正确。')
    candidate = meta.get('candidate')
    if not isinstance(candidate, dict) or candidate.get('internalOnly') is not True or (
            candidate.get('semanticRecall') != detail['semanticRecall']):
        raise BuildError('暂存产物不匹配当前内部候选及记忆能力状态。')
    if read_manifest(tree / review.APP_PACKAGE) != APP_META:
        raise BuildError('暂存产物的应用入口清单不正确。')
    rows = meta.get('files')
    if not isinstance(rows, list) or not all(isinstance(x, dict) and isinstance(x.get('path'), str) for x in rows):
        raise BuildError('暂存成员清单缺失。')
    members = [row['path'] for row in rows]
    unique_members(members)
    expected = {*candidates, *review.GENERATED}
    if sorted(members) != sorted(expected - {review.MANIFEST}):
        raise BuildError('暂存成员与当前固定输入不符；请为不同输入创建另一个候选。')
    trial.check_tree(tree, expected)
    records = {}
    for row in rows:
        name = row['path']
        with review.opened_file(tree / name) as file:
            records[name] = trial.measure(file)
        if records[name][:2] != (row.get('size'), row.get('sha256')) or (name in assets and records[name][:2] != assets[name]):
            raise BuildError(f'暂存成员长度或 SHA-256 不符：{name}')
    with review.opened_file(path) as file:
        records[review.MANIFEST] = trial.measure(file)
    review.verify_staged_tree(tree, records)
    return tree, records


def candidate_directory(label):
    if not label:
        return WORK
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,39}', label):
        raise BuildError('候选批次仅允许 1–40 位 ASCII 小写字母、数字或短横线。')
    trial.path_parts(label)
    return WORK / 'candidates' / label


def make_work(directory):
    trial.make_directory(WORK)
    if directory != WORK:
        trial.make_directory(WORK / 'candidates')
        trial.make_directory(directory)
    trial.WORK = directory


def ensure_new(target):
    if review.checked_path(target, directory=True, missing=True) is not None:
        raise BuildError(f'内部候选目录已存在，不覆盖；另用 --candidate <批次>：{target}')


def build_stage(directory, require_recall):
    if os.name != 'nt' or REPO.drive.upper() != 'E:':
        raise BuildError('请在 Windows E 盘工程目录进行组包。')
    sources, snapshots, assets, detail = check_inputs(require_recall)
    target = directory / 'stage'
    ensure_new(target)
    make_work(directory)
    review.third_party_index = lambda: license_index(detail['components']['recall']['state'] == 'verified')
    with trial.build_lock(), tempfile.TemporaryDirectory(prefix='assembling-', dir=directory) as tmp:
        scratch = Path(tmp) / 'stage'
        tree = scratch / ROOT_NAME
        records = review.build_tree(tree, sources, snapshots)
        for name, expected in assets.items():
            if records[name][:2] != expected:
                raise BuildError(f'组包时暂存资产与审核摘要不一致：{name}')
        set_candidate_manifest(tree, records, detail)
        review.verify_staged_tree(tree, records)
        isolated_smoke(tree)
        # No runtime is allowed to leave a cache or config in the package.
        review.verify_staged_tree(tree, records)
        ensure_new(target)
        scratch.rename(target)
    print(f'内部暂存：{target / ROOT_NAME / EXE_NAME}\n成员：{len(records)}\n记忆：{detail["semanticRecall"]}')
    for item in detail['integrationPending']:
        print('待产品验收：' + item)


def archive_digest(path):
    with review.opened_file(path) as file:
        return trial.measure(file)[:2]


def write_zip(directory, require_recall):
    target = directory / 'zip'
    ensure_new(target)
    make_work(directory)
    with trial.build_lock(), tempfile.TemporaryDirectory(prefix='zipping-', dir=directory) as tmp:
        tree, records = inspect_stage(directory / 'stage', require_recall)
        pending = Path(tmp) / 'zip'
        pending.mkdir()
        archive = pending / ZIP_NAME
        base.write_friends_zip(archive, tree, records)
        review.verify_zip(archive, records)
        size, sha = archive_digest(archive)
        trial.record_bytes(pending / SHA_NAME, f'{sha} *{ZIP_NAME}\n'.encode('ascii'))
        trial.check_tree(pending, [ZIP_NAME, SHA_NAME])
        ensure_new(target)
        pending.rename(target)
    print(f'内部验收 ZIP：{target / ZIP_NAME}\nSHA-256：{sha}\n字节：{size}')


def verify_zip(directory, require_recall):
    _tree, records = inspect_stage(directory / 'stage', require_recall)
    zipdir = directory / 'zip'
    trial.check_tree(zipdir, [ZIP_NAME, SHA_NAME])
    path = zipdir / ZIP_NAME
    size, sha = archive_digest(path)
    with review.opened_file(zipdir / SHA_NAME) as file:
        if file.read(512) != f'{sha} *{ZIP_NAME}\n'.encode('ascii'):
            raise BuildError('内部候选 ZIP 的 SHA-256 侧车不匹配。')
    review.verify_zip(path, records)
    print(f'内部 ZIP 核验通过：{len(records)} 项，{size} 字节，SHA-256 {sha}')


def main():
    parser = argparse.ArgumentParser(description='共栖全装候选内部组包器；无发布功能。')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--plan', action='store_true', help='只读输出白名单、阶段资产和接线状态')
    mode.add_argument('--check-inputs', action='store_true', help='核对输入、审核清单、架构与许可，不创建产物')
    mode.add_argument('--stage', '--stage-only', action='store_true', help='仅生成不可覆盖的内部联调目录')
    mode.add_argument('--verify-stage', action='store_true', help='重新逐项核对内部目录与清单')
    mode.add_argument('--zip', action='store_true', help='由已核对内部目录生成仅用于验收的 ZIP 和 SHA-256')
    mode.add_argument('--verify-zip', action='store_true', help='复验内部 ZIP、侧车和相应目录')
    parser.add_argument('--candidate', help='可选独立批次，如 core-02；始终在 preview 下')
    parser.add_argument('--require-recall', action='store_true', help='把向量资产及包内 worker 接线设为必需')
    args = parser.parse_args()
    directory = candidate_directory(args.candidate)
    if args.plan:
        project, _records, assets, _checked, detail = plan(args.require_recall)
        detail.update(stage=str(directory.relative_to(REPO) / 'stage' / ROOT_NAME / EXE_NAME),
                      zip=str(directory.relative_to(REPO) / 'zip' / ZIP_NAME),
                      projectSources=project, stagedAssetSources=assets)
        print(json.dumps(detail, ensure_ascii=True, indent=2))
    elif args.check_inputs:
        _sources, _snapshots, _records, detail = check_inputs(args.require_recall)
        summary = {name: detail[name] for name in ('projectSourceCount', 'assetCount', 'semanticRecall', 'components', 'integrationPending')}
        print(json.dumps(summary, ensure_ascii=True, indent=2))
    elif args.stage:
        build_stage(directory, args.require_recall)
    elif args.verify_stage:
        tree, records = inspect_stage(directory / 'stage', args.require_recall)
        print(f'内部暂存核验通过：{len(records)} 项；入口 {tree / EXE_NAME}')
    elif args.zip:
        write_zip(directory, args.require_recall)
    else:
        verify_zip(directory, args.require_recall)


if __name__ == '__main__':
    try:
        main()
    except (BuildError, OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile, subprocess.TimeoutExpired) as error:
        print(f'内部组包停止：{error}', file=sys.stderr)
        sys.exit(1)
