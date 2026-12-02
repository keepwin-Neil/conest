#!/usr/bin/env python3
"""从固定源白名单构建共栖评审版 Windows x64 ZIP。

  py -3.12 -B tools/package-review.py --check-inputs
  py -3.12 -B tools/package-review.py --stage-only
  py -3.12 -B tools/package-review.py

产物直接运行 Electron。构建时另用开发机的 Win x64 Node 22.15+ 验收随包原生库。
"""

import argparse
import hashlib
import html
import importlib.util
import json
import mmap
import os
import posixpath
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

REPO = Path(os.path.abspath(__file__)).parents[1]
RELEASE = REPO / "release"


def _app_version() -> str:
    """版本号唯一真源：app/package.json。包名、清单、包内 package.json 都跟它走。"""
    data = json.loads((REPO / "app" / "package.json").read_text(encoding="utf-8"))
    version = str(data["version"]).strip()
    if not version:
        raise SystemExit("app/package.json 缺少 version")
    return version


VERSION = _app_version()
WORK = RELEASE / "review-away-work"
DIST = RELEASE / f"review-away-{VERSION}-dist"
ROOT_NAME = "CoNest-评审版"
EXE_NAME = "共栖评审版.exe"
QUICK_START = "评审快速开始.txt"
ZIP_NAME = f"CoNest-评审版-{VERSION}-win-x64.zip"
SHA_NAME = f"{ZIP_NAME}.sha256"
MANIFEST = "文件清单.json"
APP_DIR = "resources/app"
APP_PACKAGE = f"{APP_DIR}/package.json"
LICENSE_INDEX = "第三方许可证.txt"
APP_META = {
    "name": "conest-review",
    "productName": "共栖评审版",
    "version": VERSION,
    "private": True,
    "type": "module",
    "main": "desktop/review-main.mjs",
}


def _load_trial_helpers():
    # 载入单独的模块对象以复用校验和 ZIP 实现；不写旧脚本的字节码或产物。
    spec = importlib.util.spec_from_file_location("_review_trial_helpers", REPO / "tools/package-friend-trial.py")
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    module.ROOT_NAME = ROOT_NAME
    module.EXE_NAME = EXE_NAME
    module.WORK = WORK
    return module


_trial = _load_trial_helpers()
BuildError = _trial.BuildError
ELECTRON = _trial.ELECTRON
check_exe = _trial.check_exe
check_runtime_fuses = _trial.check_runtime_fuses
configure_release_exe = _trial.configure_release_exe
write_zip = _trial.write_zip
verify_zip = _trial.verify_zip
checked_path = _trial.checked_path
opened_file = _trial.opened_file

CORE = (
    *_trial.CORE,
    "home-away.mjs", "home-audit.mjs", "home-state.mjs", "safe-mode.mjs",
    "plugin-actions.mjs", "plugin-guard.mjs", "plugin-registry.mjs", "plugin-runner.mjs",
    "life-service.mjs", "life-memory.mjs", "life-state.mjs", "life-days.mjs",
)
DESKTOP = """
    review-main.mjs review-profile.mjs review-policy.mjs review-recovery.mjs window-shell.mjs home-away-host.mjs
    preload.cjs commands.mjs ipc/catalog.mjs ipc/registry.mjs commands/conversation.mjs commands/social.mjs
    commands/runtime-model.mjs commands/home-plugins.mjs commands/study-bili.mjs
    credential-vault.mjs pets.mjs pet-policy.mjs pet-preload.cjs
    integration-state.mjs integration-archive.mjs memory-export.mjs friend-model.mjs
    draft-close-gate.mjs native-companion.mjs friend-pets.mjs continuity-service.mjs portrait-service.mjs
    original-trial-import.mjs original-trial-profile.mjs
""".split()
UI = """
    index.html app.js style.css home-theme.css review.css integration-room.js integration-room.css
    views/chat.js views/family.js views/friend-panels.js views/groups.js views/maintenance.js
    views/memory-social.js views/runtime.js views/settings.js views/study-bili.js
    daily-convergence.js daily-convergence.css core-edition.js core-edition.css
    companion-figure.js pets.html pets.js pets.css home-away.js home-away.css
    review-recovery.html review-recovery.js review-recovery.css
    art/home-doorway.webp art/home-mom.webp art/home-dragon.webp art/home-fish.webp
    integration-art/living.webp integration-art/kitchen.webp integration-art/hall.webp
    integration-art/daughter.webp integration-art/bedroom.webp integration-art/porch.webp
    integration-art/bathroom.webp integration-art/whale.png integration-pet-art/blue-whale-pet.png
""".split()

SHARP = "0.35.5"
VIPS = "8.18.7"
WIN_SHARP = "@img/sharp-win32-x64"
NATIVE = {
    f"sharp-win32-x64-{SHARP}.node": "971048779f9c8598df14641dfc03c625885c93f473a788e65ca2deb50d0b083e",
    "libvips-42.dll": "06dab07cc386748513337a31672b1d5269fbc770a14ff403080575665bf0813f",
    f"libvips-cpp-{VIPS}.dll": "25001dbd05305a0a29119ab49933622c70b4a20ea12ef1d5d20ca40181db53bf",
}
SHARP_JS = """
    channel colour composite constructor index input is libvips operation output resize sharp utility
""".split()
SEMVER_JS = """
    index.js
    classes/comparator.js classes/index.js classes/range.js classes/semver.js
    functions/clean.js functions/cmp.js functions/coerce.js functions/compare-build.js
    functions/compare-loose.js functions/compare.js functions/diff.js functions/eq.js functions/gt.js
    functions/gte.js functions/inc.js functions/lt.js functions/lte.js functions/major.js functions/minor.js
    functions/neq.js functions/parse.js functions/patch.js functions/prerelease.js functions/rcompare.js
    functions/rsort.js functions/satisfies.js functions/sort.js functions/truncate.js functions/valid.js
    internal/constants.js internal/debug.js internal/identifiers.js internal/lrucache.js
    internal/parse-options.js internal/re.js
    ranges/gtr.js ranges/intersects.js ranges/ltr.js ranges/max-satisfying.js ranges/min-satisfying.js
    ranges/min-version.js ranges/outside.js ranges/simplify.js ranges/subset.js ranges/to-comparators.js
    ranges/valid.js
""".split()
# 版本、许可证文件名、其余运行文件。仅随附 Windows x64 原生预编译包。
DEPENDENCIES = {
    name: (version, "LICENSE", files) for name, (version, files) in _trial.DEPENDENCIES.items()
}
DEPENDENCIES.update({
    "sharp": (SHARP, "LICENSE", [f"dist/{name}.{ext}" for ext in ("cjs", "mjs") for name in SHARP_JS]),
    WIN_SHARP: (SHARP, "LICENSE", ["index.cjs", "versions.json", "README.md", *(f"lib/{name}" for name in NATIVE)]),
    "@img/colour": ("1.1.0", "LICENSE.md", ["index.cjs", "color.cjs"]),
    "detect-libc": ("2.1.2", "LICENSE", [f"lib/{name}.js" for name in ("detect-libc", "elf", "filesystem", "process")]),
    "semver": ("7.8.5", "LICENSE", SEMVER_JS),
})
# Chromium 的运行时许可公告含完整 GNU 文本，按固定正文指纹提取，无网络步骤。
GNU_LICENSES = {
    "licenses/GPL-3.0.txt": ("GENERAL", "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903"),
    "licenses/LGPL-3.0.txt": ("LESSER GENERAL", "17c51e1e44e7e1b1e4aa17f474bf4d54cdba96e1387c92222dc6d8900e66eb14"),
}
GENERATED = (APP_PACKAGE, MANIFEST, LICENSE_INDEX, *GNU_LICENSES)
MODULE_REF = re.compile(r"""(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['\"]([\w@./:-]+)['\"]""")
PRIVATE_LITERAL = re.compile(
    r"(?i)\b[a-z]:[/\\]+(?:Users[/\\]|共栖_整合版)|\b(?:sk-[a-z0-9_-]{24,}|gh[pousr]_[a-z0-9]{30,}|AIza[a-z0-9_-]{35})"
)


def source_table():
    """返回固定的包路径 -> 仓库路径映射，不遍历源目录。"""
    pairs = [(EXE_NAME, "runtime/CohabitStudio.exe"), (QUICK_START, f"app/desktop/{QUICK_START}")]
    pairs.extend((name, f"runtime/{name}") for name in _trial.RUNTIME)
    pairs.extend((f"locales/{name}.pak", f"runtime/locales/{name}.pak") for name in _trial.LOCALES)
    for folder, files in (("core", CORE), ("desktop", DESKTOP), ("ui", UI)):
        pairs.extend((f"{APP_DIR}/{folder}/{name}", f"app/{folder}/{name}") for name in files)
    for package, (_, license_name, files) in DEPENDENCIES.items():
        prefix = f"node_modules/{package}"
        pairs.extend((f"{APP_DIR}/{prefix}/{name}", f"app/{prefix}/{name}")
                     for name in ("package.json", license_name, *files))

    members = [ROOT_NAME, *(f"{ROOT_NAME}/{dest}" for dest, _ in pairs),
               *(f"{ROOT_NAME}/{dest}" for dest in GENERATED)]
    for name in [*members, *(source for _, source in pairs)]:
        _trial.path_parts(name)
    if len(set(name.casefold() for name in members)) != len(members):
        raise BuildError("包成员路径存在重名（忽略大小写）")
    return dict(sorted(pairs))


def read_json(path):
    with opened_file(path) as source:
        return json.load(source)


def read_gnu_licenses():
    with opened_file(REPO / "runtime/LICENSES.chromium.html") as source:
        notices = source.read().decode("utf-8").replace("\r\n", "\n")
    result = {}
    for path, (title, expected) in GNU_LICENSES.items():
        heading = rf"(?m)^ *GNU {title} PUBLIC LICENSE *\n *Version 3, 29 June 2007 *$"
        for match in re.finditer(heading, notices):
            end = notices.find("</pre>", match.end())
            if end < 0:
                break
            text = html.unescape(notices[match.start():end].rstrip() + "\n").encode("utf-8")
            if hashlib.sha256(text).hexdigest() == expected:
                result[path] = text
                break
        else:
            raise BuildError(f"Chromium 公告没有与已核对指纹相符的许可正文：{path}")
        if path not in result:
            raise BuildError(f"Chromium 公告中的许可正文未闭合：{path}")
    return result


def check_native_pe(path, expected_sha):
    with opened_file(path) as file:
        dos = file.read(64)
        if len(dos) != 64 or dos[:2] != b"MZ":
            raise BuildError(f"原生库缺少 DOS/PE 头：{path.name}")
        file.seek(struct.unpack_from("<I", dos, 0x3C)[0])
        pe = file.read(26)
        if len(pe) != 26:
            raise BuildError(f"原生库缺少完整 PE 头：{path.name}")
        signature, machine, _, _, _, _, opt_size, flags, magic = struct.unpack("<4sHHIIIHHH", pe)
        if (signature, machine, magic) != (b"PE\0\0", 0x8664, 0x20B) or opt_size < 2 or flags & 0x2002 != 0x2002:
            raise BuildError(f"原生库应为 Windows x64 PE32+ DLL：{path.name}")
        file.seek(0)
        if _trial.measure(file)[1] != expected_sha:
            raise BuildError(f"原生库 SHA-256 与审阅版本不符：{path.name}")


def check_project_text(sources):
    by_source = set(sources.values())
    for name in sorted(by_source):
        if not name.startswith(("app/core/", "app/desktop/", "app/ui/")):
            continue
        suffix = Path(name).suffix
        if suffix not in {".mjs", ".cjs", ".js", ".html", ".css", ".txt"}:
            continue
        with opened_file(REPO / name) as file:
            text = file.read().decode("utf-8-sig")
        if PRIVATE_LITERAL.search(text):
            raise BuildError(f"白名单源中发现工作站绝对路径或疑似密钥，请检查：{name}")
        if name == sources.get(QUICK_START) and EXE_NAME not in text:
            raise BuildError(f"{name} 未列出入口 {EXE_NAME}")
        if suffix in {".mjs", ".cjs", ".js"}:
            for specifier in MODULE_REF.findall(text):
                if (name == "app/desktop/review-main.mjs" and specifier == "../../tools/verify-review-window.mjs"
                        and text.count(specifier) == 1
                        and "const verification = process.defaultApp === true &&" in text
                        and "if (!verification) return null;" in text
                        and "const verifyRoot = verificationRoot();" in text
                        and f"const driver = verifyRoot ? await import('{specifier}') : null;" in text):
                    # The packaged Electron runtime excludes default_app and the source-only acceptance driver.
                    continue
                if specifier.startswith(("./", "../")):
                    target = posixpath.normpath(posixpath.join(posixpath.dirname(name), specifier))
                    if target not in by_source:
                        raise BuildError(f"本地导入未在源白名单内：{name} -> {specifier}")
                elif not specifier.startswith("node:") and specifier not in {"electron", *DEPENDENCIES}:
                    raise BuildError(f"外部导入未在依赖白名单内：{name} -> {specifier}")


def check_inputs(sources):
    """只读校验固定输入，返回复制前要再次核对的文件身份。"""
    if sources != source_table():
        raise BuildError("构建输入与固定源白名单不符")
    missing, snapshots = [], {}
    for name in sorted(sources.values()):
        info = checked_path(REPO / name, missing=True)
        if info is None:
            missing.append(name)
        elif info.st_size == 0:
            raise BuildError(f"源文件为空：{name}")
        else:
            snapshots[name] = _trial.identity(info)
    if missing:
        raise BuildError("等待下列生产源文件：\n  " + "\n  ".join(missing))

    with opened_file(REPO / "runtime/version") as file:
        if file.read().decode("ascii").strip() != ELECTRON:
            raise BuildError(f"runtime/version 应为 Electron {ELECTRON}")
    source_exe = REPO / sources[EXE_NAME]
    check_exe(source_exe)
    check_runtime_fuses(source_exe)
    read_gnu_licenses()
    for package, (version, _, _) in DEPENDENCIES.items():
        meta = read_json(REPO / f"app/node_modules/{package}/package.json")
        if (meta.get("name"), meta.get("version")) != (package, version):
            raise BuildError(f"依赖与已审阅版本不符：{package}@{version}")
        if package == WIN_SHARP and (meta.get("os"), meta.get("cpu")) != (["win32"], ["x64"]):
            raise BuildError(f"原生包平台声明与 Win x64 不符：{package}")
    native_root = REPO / f"app/node_modules/{WIN_SHARP}"
    if read_json(native_root / "versions.json").get("vips") != VIPS:
        raise BuildError(f"原生包应带 libvips {VIPS}")
    for name, sha in NATIVE.items():
        check_native_pe(native_root / "lib" / name, sha)
    check_project_text(sources)
    return snapshots


def third_party_index():
    lines = [
        "共栖评审版随附第三方组件", "",
        f"Electron {ELECTRON}：LICENSE、LICENSES.chromium.html。", "",
    ]
    for name, (version, license_name, _) in sorted(DEPENDENCIES.items()):
        lines.append(f"{name}@{version}：{APP_DIR}/node_modules/{name}/{license_name}")
    lines.extend([
        "", f"Windows x64 的 sharp 预编译包内含 libvips {VIPS} 和公告所列组件。",
        f"各组件版本及上游许可公告：{APP_DIR}/node_modules/{WIN_SHARP}/versions.json 和 README.md。",
        "GNU LGPL v3 及其引用的 GNU GPL v3 全文：licenses/LGPL-3.0.txt、licenses/GPL-3.0.txt。",
        f"sharp 源码：https://github.com/lovell/sharp/tree/v{SHARP}",
        "libvips 预编译构建源码、补丁与组件版本：https://github.com/lovell/sharp-libvips/tree/v1.3.4",
        f"libvips 源码：https://github.com/libvips/libvips/tree/v{VIPS}",
    ])
    return ("\n".join(lines) + "\n").encode("utf-8")


def build_tree(root, sources, snapshots):
    records = {}
    output_licenses = read_gnu_licenses()
    for dest, source in sources.items():
        path = root / dest
        path.parent.mkdir(parents=True, exist_ok=True)
        with opened_file(REPO / source) as original, path.open("xb") as output:
            if _trial.identity(os.fstat(original.fileno())) != snapshots[source]:
                raise BuildError(f"核对之后源文件已变化，请等待源冻结：{source}")
            records[dest] = _trial.measure(original, output)
        if dest == EXE_NAME:
            records[dest] = configure_release_exe(path)

    generated = {APP_PACKAGE: _trial.json_bytes(APP_META), LICENSE_INDEX: third_party_index(), **output_licenses}
    for dest, data in generated.items():
        path = root / dest
        path.parent.mkdir(parents=True, exist_ok=True)
        records[dest] = _trial.record_bytes(path, data)
    manifest = {
        "schemaVersion": 1,
        "productName": APP_META["productName"],
        "version": VERSION,
        "platform": "win-x64",
        "electronVersion": ELECTRON,
        "windowsCodeSigned": False,
        "electronFusesDisabled": ["RunAsNode", "EnableNodeOptionsEnvironmentVariable",
                                  "EnableNodeCliInspectArguments", "GrantFileProtocolExtraPrivileges"],
        "root": ROOT_NAME,
        "entry": EXE_NAME,
        "appMain": APP_META["main"],
        "hashAlgorithm": "SHA256",
        "manifestIncludesItself": False,
        "dependencies": {name: version for name, (version, _, _) in sorted(DEPENDENCIES.items())},
        "libvipsVersion": VIPS,
        "files": [{"path": name, "size": records[name][0], "sha256": records[name][1]} for name in sorted(records)],
    }
    records[MANIFEST] = _trial.record_bytes(root / MANIFEST, _trial.json_bytes(manifest))
    return records


# 只在目标 resources/app 内允许 npm 模块解析；禁用 NODE_* 环境和全局查找。
# 验证实际 dlopen 的包内 .node 和 DLL，实际读取房间 WebP、鲸鱼 PNG，并跑托盘用 SVG -> PNG。
NATIVE_SMOKE = r"""
import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {createRequire, registerHooks} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

assert.equal(`${process.platform}-${process.arch}`, 'win32-x64');
const base = realpathSync(process.cwd());
const modules = path.join(base, 'node_modules');
registerHooks({resolve(specifier, context, nextResolve) {
  const result = nextResolve(specifier, context);
  if (!result.url.startsWith('node:')) {
    const resolved = realpathSync(fileURLToPath(result.url));
    const relative = path.relative(modules, resolved);
    assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`)
      && !path.isAbsolute(relative), '第三方依赖解析越过包内 node_modules');
  }
  return result;
}});
const require = createRequire(path.join(base, 'package.json'));
const {default: sharp} = await import('sharp');
const sharpCjs = require('sharp');
assert.equal(sharp.versions.sharp, process.argv[1]);
assert.equal(sharp.versions.vips, process.argv[2]);
assert.deepEqual(sharp.versions, sharpCjs.versions);
assert.equal(typeof (await import('ws')).default, 'function');
assert.equal(typeof (await import('parse5')).parse, 'function');
assert.equal(typeof require('parse5').parse, 'function');
assert.equal((await import('ipaddr.js')).default.parse('127.0.0.1').kind(), 'ipv4');

const room = sharp(path.join(base, 'ui', 'integration-art', 'living.webp'));
assert.equal((await room.metadata()).format, 'webp');
const roomPng = await room.resize(16, 16, {fit:'fill'}).png().toBuffer();
assert.equal((await sharpCjs(roomPng).metadata()).width, 16);
const pet = sharp(path.join(base, 'ui', 'integration-pet-art', 'blue-whale-pet.png'));
assert.equal((await pet.metadata()).format, 'png');
assert.equal((await pet.resize(16).webp().toBuffer()).subarray(8, 12).toString(), 'WEBP');
const traySvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#315d50"/></svg>');
const trayPng = await sharp(traySvg).png().toBuffer();
assert.equal((await sharp(trayPng).metadata()).height, 32);

process.report.excludeEnv = true;
// Windows 的模块报告可能保留扩展长度路径前缀；仅移除本地盘符路径的该前缀。
const canonical = x => path.normalize(x).replace(/^\\\\\?\\([a-z]:\\)/i, '$1').toLowerCase();
const loaded = new Set(process.report.getReport().sharedObjects.map(canonical));
for (const name of process.argv.slice(3)) {
  const library = canonical(path.join(modules, '@img', 'sharp-win32-x64', 'lib', name));
  assert.ok(loaded.has(library), `未从包内加载 ${name}`);
  assert.equal([...loaded].filter(x => path.basename(x) === name.toLowerCase()).length, 1);
}
console.log(`sharp ${sharp.versions.sharp} / libvips ${sharp.versions.vips}：Win x64 原生模块及两 DLL 已从包内加载，WebP/PNG/SVG 通过`);
"""


def smoke_dependencies(tree):
    node = shutil.which("node.exe")
    if node is None:
        raise BuildError("原生依赖验收需开发机的 Win x64 Node 22.15+，请将 node.exe 加入构建机 PATH")
    system = Path(os.environ["SystemRoot"])
    env = {"SystemRoot": str(system), "WINDIR": str(system),
           "PATH": os.pathsep.join((str(system / "System32"), str(system)))}
    argv = [os.path.abspath(node), "--no-global-search-paths", "--input-type=module", "--eval", NATIVE_SMOKE,
            SHARP, VIPS, *NATIVE]
    completed = subprocess.run(argv, cwd=tree / APP_DIR, env=env, capture_output=True, timeout=60,
                               encoding="utf-8", errors="replace", check=False)
    if completed.returncode:
        reason = completed.stderr.strip() or completed.stdout.strip() or f"退出码 {completed.returncode}"
        raise BuildError(f"隔离原生依赖验收失败：{reason}")
    print(completed.stdout.strip(), flush=True)


def verify_staged_tree(tree, records):
    _trial.check_tree(tree, records)
    check_exe(tree / EXE_NAME)
    with opened_file(tree / EXE_NAME) as exe, mmap.mmap(exe.fileno(), 0, access=mmap.ACCESS_READ) as image:
        _trial.fuse_position(image, _trial.FUSE_RELEASE)
    for name, expected in records.items():
        with opened_file(tree / name) as file:
            if _trial.measure(file) != expected:
                raise BuildError(f"联调文件 SHA-256 验证失败：{name}")


def build(*, stage_only=False):
    """构建、验收并发布联调目录或 ZIP。失败时保留现有产物。"""
    if os.name != "nt" or REPO.drive.upper() != "E:":
        raise BuildError("请在 Windows 的 E 盘仓库内执行此脚本。")
    sources = source_table()
    snapshots = check_inputs(sources)
    _trial.make_directory(RELEASE)
    _trial.make_directory(WORK)
    with _trial.build_lock(), tempfile.TemporaryDirectory(prefix="build-", dir=WORK) as temporary:
        scratch = Path(temporary)
        tree = scratch / "独立 验收" / ROOT_NAME
        records = build_tree(tree, sources, snapshots)
        verify_staged_tree(tree, records)
        smoke_dependencies(tree)
        if stage_only:
            stage = WORK / "stage"
            _trial.make_directory(stage)
            target = stage / ROOT_NAME
            _trial.publish_directory(tree, target, records, WORK / ".previous-stage")
            print(f"联调目录：{target}\n入口：{EXE_NAME}\n文件数：{len(records)}")
            return target

        pending = scratch / "dist"
        pending.mkdir()
        archive = pending / ZIP_NAME
        write_zip(archive, tree, records)
        verify_zip(archive, records)
        with opened_file(archive) as file:
            size, sha, _ = _trial.measure(file)
        _trial.record_bytes(pending / SHA_NAME, f"{sha} *{ZIP_NAME}\n".encode("utf-8"))
        _trial.check_tree(pending, [ZIP_NAME, SHA_NAME])
        _trial.publish_directory(pending, DIST, [ZIP_NAME, SHA_NAME], WORK / ".previous-dist")
        print(f"ZIP：{DIST / ZIP_NAME}\nSHA-256：{sha}\n文件数：{len(records)}\n字节数：{size}")
        return DIST / ZIP_NAME


def main():
    parser = argparse.ArgumentParser(description="构建共栖评审版的免安装 Windows x64 ZIP。")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check-inputs", action="store_true", help="仅核对生产输入，不创建输出目录")
    modes.add_argument("--stage-only", action="store_true", help="发布固定联调目录，不发布 ZIP")
    options = parser.parse_args()
    if options.check_inputs:
        sources = source_table()
        check_inputs(sources)
        print(f"生产输入核对通过：{len(sources)} 个白名单文件，Electron {ELECTRON} x64，sharp {SHARP}。")
    else:
        build(stage_only=options.stage_only)


if __name__ == "__main__":
    try:
        main()
    except (BuildError, OSError, ValueError, zipfile.BadZipFile, subprocess.TimeoutExpired) as error:
        print(f"构建停止：{error}", file=sys.stderr)
        sys.exit(1)
