"""Stage the pinned Windows x64 whale runtime in preview/friends-native-stage.

Run: py -3.12 -I -B tools/stage-friend-native.py [--fetch] [--node PATH]
An existing stage is reproduced and checked against pinned inputs. Only --fetch
may use the network. This command does not install packages or make a release ZIP.
"""
from __future__ import annotations

import argparse
from email.parser import BytesParser
from hashlib import file_digest, sha256
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import BadZipFile, ZipFile


ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / 'preview' / 'friends-native-stage'
ARCHIVE_CACHE = WORK / 'archives'
BUNDLE = 'resources/native-companion'
RUNTIME = f'{BUNDLE}/runtime'
PYTHON_VERSION = '3.12.10'
PILLOW_VERSION = '13.0.0'
WHEEL_META = f'pillow-{PILLOW_VERSION}.dist-info'
PTH = b'python312.zip\n.\nLib\\site-packages\n'
NODE_VERSION = '22.23.3'
NODE_SHA256 = '9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e'
ARTIFACTS = {
    'python': {
        'name': 'python-3.12.10-embed-amd64.zip',
        'url': 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip',
        'digestSource': 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip.sigstore',
        'bytes': 11133606,
        'sha256': '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3',
        'licencePath': f'{RUNTIME}/LICENSE.txt',
    },
    'pillow': {
        'name': 'pillow-13.0.0-cp312-cp312-win_amd64.whl',
        'url': ('https://files.pythonhosted.org/packages/ff/cd/'
                '73a79ecdc822076002eb24b5e1e4a530b0bb5310fcb6d239abbec877110b/'
                'pillow-13.0.0-cp312-cp312-win_amd64.whl'),
        'digestSource': 'https://pypi.org/pypi/pillow/13.0.0/json',
        'bytes': 7272166,
        'sha256': 'ff3fe9eb621fbb9db4c4be33ab946f6bac5f98ab50ca8d3260503653656c961b',
        'licencePath': f'{RUNTIME}/Lib/site-packages/{WHEEL_META}/licenses/LICENSE',
    },
}
# The official embeddable distribution is small. Review the set on each upgrade.
PYTHON_FILES = set('''LICENSE.txt _asyncio.pyd _bz2.pyd _ctypes.pyd _decimal.pyd
_elementtree.pyd _hashlib.pyd _lzma.pyd _msi.pyd _multiprocessing.pyd
_overlapped.pyd _queue.pyd _socket.pyd _sqlite3.pyd _ssl.pyd _uuid.pyd _wmi.pyd
_zoneinfo.pyd libcrypto-3.dll libffi-8.dll libssl-3.dll pyexpat.pyd python.cat
python.exe python3.dll python312._pth python312.dll python312.zip pythonw.exe
select.pyd sqlite3.dll unicodedata.pyd vcruntime140.dll vcruntime140_1.dll winsound.pyd'''.split())
PILLOW_META_FILES = {'METADATA', 'WHEEL', 'RECORD', 'top_level.txt', 'licenses/LICENSE',
                     f'sboms/pillow-{PILLOW_VERSION}.cdx.json'}
# Only the display bridge, renderer modules and their known art. The old Nest
# runtime, Tk app and data directories are outside this staging tree.
NATIVE_MODULES = '''nest/__init__.py nest/bubble.py nest/clock.py nest/motion.py
nest/petwin.py nest/pet_refresh_clock.py nest/pet_surface.py nest/pet_whale_native.py
nest/pet_whale_visual.py nest/sprite.py nest/whale_actions.py nest/whale_face_layers.py
nest/whale_layers.py nest/whale_rest_motion.py nest/whale_rest_render.py
nest/rig/__init__.py nest/rig/core.py nest/rig/data.py'''.split()
ART_DIR = re.compile(r'^assets/(?:whale-desktop|whale-layered/(?:face|cloth)|whale-rest)/[a-z0-9_-]+\.(?:png|json)$')


def load_checks():
    spec = importlib.util.spec_from_file_location('conest_stage_checks', ROOT / 'tools/package-friend-trial.py')
    module = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    spec.loader.exec_module(module)
    return module


checks = load_checks()
StageError = checks.BuildError


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_):
        raise StageError('官方资源地址发生重定向，请重新核对固定来源。')


def asset_archive(spec, fetch):
    cache = ARCHIVE_CACHE
    checks.make_directory(cache)
    archive = cache / spec['name']
    if checks.checked_path(archive, missing=True) is None:
        if not fetch:
            raise StageError(f"缺少 {spec['name']}，可用 --fetch 获取固定官方版本。")
        with TemporaryDirectory(dir=cache, prefix='download-') as temp:
            pending = Path(temp) / spec['name']
            request = Request(spec['url'], headers={'Accept-Encoding': 'identity', 'User-Agent': 'CoNest-runtime-stage/1'})
            digest = sha256()
            size = 0
            with build_opener(NoRedirect).open(request, timeout=25) as http, pending.open('xb') as out:
                if http.status != 200 or http.geturl() != spec['url']:
                    raise StageError('官方资源未返回完整文件。')
                while data := http.read(1 << 20):
                    size += len(data)
                    if size > spec['bytes']:
                        raise StageError('官方资源大小与审阅版本不符。')
                    digest.update(data)
                    out.write(data)
            if size != spec['bytes'] or digest.hexdigest() != spec['sha256']:
                raise StageError('官方资源摘要与审阅版本不符。')
            pending.rename(archive)
    return archive


def archive_members(bundle):
    records = bundle.infolist()
    names = [rec.filename for rec in records]
    if len(records) > 256 or len({name.casefold() for name in names}) != len(names):
        raise StageError('官方归档出现重复或过多成员。')
    for member in records:
        if any(part in ('.', '..') for part in checks.path_parts(member.filename)):
            raise StageError(f'归档成员须使用包内相对路径：{member.filename}')
        kind = stat.S_IFMT(member.external_attr >> 16)
        if member.is_dir() or kind not in (0, stat.S_IFREG) or member.flag_bits & 1:
            raise StageError(f'预期普通归档文件：{member.filename}')
    if sum(rec.file_size for rec in records) > 64 * (1 << 20):
        raise StageError('官方归档解包大小超过审阅范围。')
    return names


def verified_archive(root, spec_name, fetch):
    spec = ARTIFACTS[spec_name]
    archive = asset_archive(spec, fetch)
    target = root / RUNTIME
    with checks.opened_file(archive) as source:
        if os.fstat(source.fileno()).st_size != spec['bytes'] or file_digest(source, 'sha256').hexdigest() != spec['sha256']:
            raise StageError(f'暂存归档摘要不符：{archive.name}')
        source.seek(0)
        with ZipFile(source) as bundle:
            names = archive_members(bundle)
            if spec_name == 'python':
                if set(names) != PYTHON_FILES:
                    raise StageError('Python 嵌入包成员与固定版本不符。')
                if b'PYTHON SOFTWARE FOUNDATION LICENSE' not in bundle.read('LICENSE.txt'):
                    raise StageError('Python 嵌入包缺许可正文。')
            else:
                if not all(re.fullmatch(r'PIL/(?:[A-Za-z0-9_]+\.(?:py|pyi)|py\.typed|_[a-z]+\.cp312-win_amd64\.pyd)', name)
                           or name in {f'{WHEEL_META}/{item}' for item in PILLOW_META_FILES} for name in names):
                    raise StageError('Pillow wheel 出现审阅范围之外的成员。')
                details = BytesParser().parsebytes(bundle.read(f'{WHEEL_META}/METADATA'))
                wheel = BytesParser().parsebytes(bundle.read(f'{WHEEL_META}/WHEEL'))
                if (details.get('Name', '').lower(), details.get('Version'), details.get('License-Expression'),
                    wheel.get_all('Tag')) != ('pillow', PILLOW_VERSION, 'MIT-CMU', ['cp312-cp312-win_amd64']):
                    raise StageError('Pillow 版本、许可或 ABI 与本批次不符。')
                if not bundle.read(f'{WHEEL_META}/licenses/LICENSE'):
                    raise StageError('Pillow wheel 缺许可正文。')
                target = target / 'Lib/site-packages'
            for name in names:
                dest = target / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                data = PTH if spec_name == 'python' and name == 'python312._pth' else bundle.read(name)
                with dest.open('xb') as file:
                    file.write(data)


def stage_companion(root):
    origin = ROOT / 'native-companion'
    with checks.opened_file(origin / 'source-fingerprints.json') as reference:
        expected = json.load(reference)['displayAssetsAndModules']
    images = {name for name in expected if ART_DIR.fullmatch(name)} | {'assets/blue-whale-pet.png'}
    if len(images) != 44:
        raise StageError('原生小鲸鱼素材成员与审阅版本不符。')
    for name in sorted({*NATIVE_MODULES, *images, 'bridge.py'}):
        checks.path_parts(name)
        with checks.opened_file(origin / name) as source:
            data = source.read()
        if not data or (name not in {'bridge.py', 'nest/__init__.py'} and sha256(data).hexdigest() != expected.get(name)):
            raise StageError(f'原生小鲸鱼素材或桥接模块已变化：{name}')
        dest = root / BUNDLE / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open('xb') as out:
            out.write(data)


def tree_manifest(root):
    records = {}
    for directory, subdirs, filenames in os.walk(root, followlinks=False):
        folder = Path(directory)
        for subdir in subdirs:
            checks.checked_path(folder / subdir, directory=True)
        for filename in filenames:
            file = folder / filename
            relative = file.relative_to(root).as_posix()
            checks.path_parts(relative)
            with checks.opened_file(file) as source:
                records[relative] = {
                    'bytes': os.fstat(source.fileno()).st_size,
                    'sha256': file_digest(source, 'sha256').hexdigest(),
                }
    return dict(sorted(records.items()))


def minimal_env():
    windows = os.environ.get('SystemRoot')
    if not windows or not Path(windows).is_absolute():
        raise StageError('缺少 Windows 系统目录。')
    return {'SystemRoot': windows, 'WINDIR': windows, 'PATH': str(Path(windows) / 'System32')}


# Run from the staged executable, using only staged CPython/Pillow and staged art.
# No window or user profile is needed to load the display and compose an RGBA frame.
PY_PROBE = r'''
import ctypes, io, json, os, pathlib, runpy, struct, sys
import PIL
from PIL import Image, ImageFont, _imaging
exe = pathlib.Path(sys.executable)
runtime = exe.parent.resolve()
assert sys.version_info[:3] == (3, 12, 10) and struct.calcsize('P') == 8
assert sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode
assert all(pathlib.Path(p).resolve().is_relative_to(runtime) for p in sys.path)
assert PIL.__version__ == '13.0.0'
assert pathlib.Path(_imaging.__file__).resolve().is_relative_to(runtime)
assert os.environ.get('PATH') == str(pathlib.Path(os.environ['SystemRoot']) / 'System32')
assert all(name not in os.environ for name in ('APPDATA','LOCALAPPDATA','USERPROFILE','PYTHONHOME','PYTHONPATH'))
bundle = runtime.parent
bridge = runpy.run_path(str(bundle / 'bridge.py'), run_name='staged_native_probe')
state = bridge['Projection']('stage-role', 'Stage fixture', 'living', False, False, False, 1)
companion = bridge['NativeCompanion'](state, iter(()), None)
try:
    assert companion._whale.layers and companion._whale.rest_renderer
    frame, _ = companion._compose()
    assert frame.mode == 'RGBA' and frame.width > 0 and frame.height > 0
    encoded = io.BytesIO()
    frame.save(encoded, format='PNG')
    encoded.seek(0)
    assert Image.open(encoded).size == frame.size
    ImageFont.load_default()
    print(json.dumps({'python':sys.version.split()[0], 'pillow':PIL.__version__,
         'bits':struct.calcsize('P') * 8, 'isolated':True, 'frameMode':frame.mode,
         'frameSize':frame.size, 'restRenderer':True}))
finally:
    companion._whale.close()
'''


def smoke(root, outside):
    exe = root / RUNTIME / 'python.exe'
    checks.check_exe(exe)
    env = minimal_env()
    env.update({'TEMP': str(outside), 'TMP': str(outside)})
    run = [str(exe), '-I', '-B', '-X', 'utf8']
    frame = subprocess.run([*run, '-'], cwd=outside, env=env, input=PY_PROBE,
                           encoding='utf-8', capture_output=True, timeout=20)
    if frame.returncode:
        raise StageError(f'包内 Python/Pillow 显示探测失败：{frame.stderr.strip()}')
    bridge = root / BUNDLE / 'bridge.py'
    empty = subprocess.run([*run, str(bridge)], cwd=outside, env=env, input=b'', capture_output=True, timeout=15)
    if empty.returncode or empty.stdout or empty.stderr:
        raise StageError('包内原生桥的空输入退出失败。')
    result = json.loads(frame.stdout)
    result['bridgeEmptyPipeExit'] = empty.returncode
    return result


def verify_node(executable):
    candidate = executable.absolute()
    checks.check_exe(candidate)
    with checks.opened_file(candidate) as file:
        if file_digest(file, 'sha256').hexdigest() != NODE_SHA256:
            raise StageError('Node 候选未匹配官方 win-x64/node.exe 摘要。')
    result = subprocess.run([str(candidate), '--no-global-search-paths', '-p',
                            'JSON.stringify([process.version, process.platform, process.arch, typeof require("node:sqlite").DatabaseSync])'],
                            cwd=WORK, env=minimal_env(), encoding='utf-8', capture_output=True, timeout=12)
    if result.returncode or json.loads(result.stdout) != [f'v{NODE_VERSION}', 'win32', 'x64', 'function']:
        raise StageError('Node 候选未通过 Windows x64 与 node:sqlite 探测。')
    return {'version': NODE_VERSION, 'platform': 'win32-x64', 'sha256': NODE_SHA256,
            'digestSource': f'https://nodejs.org/dist/v{NODE_VERSION}/SHASUMS256.txt',
            'licenceSource': f'https://raw.githubusercontent.com/nodejs/node/v{NODE_VERSION}/LICENSE',
            'sqlite': True, 'copiedIntoStage': False}


def record(path, value):
    encoded = (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    if checks.checked_path(path, missing=True) is not None:
        with checks.opened_file(path) as previous:
            if previous.read() == encoded:
                return
        raise StageError(f'已有不同的暂存记录，保留原文件：{path.name}')
    with path.open('xb') as out:
        out.write(encoded)


def main():
    global WORK
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fetch', action='store_true', help='仅获取缺失的官方固定归档')
    parser.add_argument('--node', type=Path, help='另外核对待用于共享 CLI 的官方 Node 22.23.3 x64')
    parser.add_argument('--core-initial', action='store_true', help='将核心初版的桌宠桥暂存到新的工作目录')
    args = parser.parse_args()
    if args.core_initial:
        WORK = ROOT / 'preview' / 'core-initial-native'
    if os.name != 'nt':
        raise StageError('原生桌宠 staging 需要 Windows x64。')
    checks.make_directory(WORK)
    stage = WORK / 'stage'
    with TemporaryDirectory(dir=WORK, prefix='build-') as temporary:
        work = Path(temporary)
        fresh = work / 'tree'
        fresh.mkdir()
        stage_companion(fresh)
        for name in ARTIFACTS:
            verified_archive(fresh, name, args.fetch)
        files = tree_manifest(fresh)
        if checks.checked_path(stage, directory=True, missing=True) is None:
            evidence = smoke(fresh, work)
            if tree_manifest(fresh) != files:
                raise StageError('验证期间暂存成员有变化。')
            fresh.rename(stage)
        else:
            if tree_manifest(stage) != files:
                raise StageError('已有 staging 与固定输入不符，保留现有目录待核对。')
            evidence = smoke(stage, work)
            if tree_manifest(stage) != files:
                raise StageError('验证期间暂存成员有变化。')
    manifest = {'schemaVersion': 1, 'platform': 'win32-x64', 'artifacts': ARTIFACTS,
                'pythonPath': f'{RUNTIME}/python.exe', 'files': files}
    record(WORK / 'stage-manifest.json', manifest)
    record(WORK / 'runtime-check.json', evidence)
    if args.node:
        record(WORK / 'node-check.json', verify_node(args.node))
    print(json.dumps({'stagedFiles': len(files), 'stagedBytes': sum(row['bytes'] for row in files.values()),
                      'pythonPath': manifest['pythonPath'], **evidence}, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except (StageError, OSError, BadZipFile, ValueError, subprocess.SubprocessError, URLError) as error:
        print(f'原生桌宠 staging 停止：{error}', file=sys.stderr)
        sys.exit(1)
