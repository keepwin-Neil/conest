#!/usr/bin/env python3
"""从本仓库的明确输入构建共栖试玩版。只使用 Python 标准库。"""

import sys

sys.dont_write_bytecode = True

import argparse
import hashlib
import json
import mmap
import os
import re
import shutil
import stat
import struct
import tempfile
import zipfile
import zlib
from contextlib import contextmanager
from pathlib import Path, PurePosixPath

REPO = Path(os.path.abspath(__file__)).parents[1]
RELEASE = REPO / "release"
WORK = RELEASE / "friend-trial-work"
DIST = RELEASE / "friend-trial-dist"
ROOT_NAME = "CoNest-试玩"
EXE_NAME = "共栖试玩.exe"
VERSION = "0.1.0"
ELECTRON = "45.2.1"
ZIP_NAME = f"CoNest-试玩版-{VERSION}-win-x64.zip"
SHA_NAME = f"{ZIP_NAME}.sha256"
QUICK_START = "快速开始.txt"
MANIFEST = "文件清单.json"
APP_DIR = "resources/app"
APP_PACKAGE = f"{APP_DIR}/package.json"
APP_META = {
    "name": "conest-friend-trial",
    "productName": "共栖试玩",
    "version": VERSION,
    "type": "module",
    "main": "desktop/main.mjs",
}

# 更换 Electron 后须审阅名单。源目录中的 default_app、说明和启动器不在名单内。
RUNTIME = """
    LICENSE LICENSES.chromium.html chrome_100_percent.pak chrome_200_percent.pak
    d3dcompiler_47.dll dxcompiler.dll electron_wer.dll ffmpeg.dll icudtl.dat
    resources.pak snapshot_blob.bin v8_context_snapshot.bin version
    vk_swiftshader.dll vk_swiftshader_icd.json vulkan-1.dll
""".split()
LOCALES = """
    af am ar bg bn ca cs da de el en-GB en-US es-419 es et fa fi fil fr gu he
    hi hr hu id it ja kn ko lt lv ml mr ms nb nl pl pt-BR pt-PT ro ru sk sl
    sr sv sw ta te th tr uk ur vi zh-CN zh-TW
""".split()
DESKTOP_ENTRY = ("main.mjs", "host-profile.mjs")
TRIAL_FILES = "host.mjs session.mjs preload.cjs ui/index.html ui/app.js ui/style.css".split()
CORE = """
    backup.mjs bili-feedback.mjs bili-publish.mjs bili-storyboard.mjs bili-view.mjs
    budget.mjs contact-answer.mjs contact-time.mjs core-turn-api.mjs database.mjs
    executor-lock.mjs family-notes.mjs family-policy.mjs family-room.mjs family-schema.mjs
    features/bili/index.mjs features/groups/index.mjs features/index.mjs
    features/proactive-contact/index.mjs features/qq-onebot/index.mjs features/web-study/index.mjs
    group-policy.mjs group-schema.mjs group-simulation.mjs group-simulation-schema.mjs
    group-store.mjs kernel/builtin-features.mjs kernel/feature-registry.mjs
    kernel/index.mjs kernel/kernel-hooks.mjs media.mjs
    memory/context-build.mjs memory/context-verify.mjs memory/persona.mjs
    memory/provenance.mjs memory/recall.mjs memory/record-lifecycle.mjs
    memory/record-writes.mjs memory/scope.mjs memory/shared.mjs
    memory-candidate-evidence.mjs memory-candidate-policy.mjs
    memory-candidates.mjs memory-policy.mjs memory-recall.mjs memory-schema.mjs
    memory-store.mjs model.mjs model-outcome.mjs offline-environment.mjs onebot.mjs
    owner-memory-decisions.mjs proactive-contact.mjs reading-plan-schema.mjs
    reading-plans.mjs read-statement.mjs recall-embedding.mjs recall-hybrid.mjs
    recall-lab.mjs role-models.mjs runtime-files.mjs runtime-recovery.mjs
    runtime-schema.mjs runtime-state.mjs schema.mjs service.mjs share-policy.mjs
    story-evidence.mjs story-policy.mjs story-work.mjs study-draft-schema.mjs
    study-drafts.mjs task-runner.mjs time-clarification.mjs turn-order.mjs
    turn-repair-state.mjs turn-repair.mjs turn-service.mjs web-page.mjs web-study.mjs
    withdrawal-ledger.mjs withdrawal-manager.mjs withdrawal-schema.mjs
""".split()

# Node 入口、导出所需的 ESM/CJS 运行文件和许可证。排除原始 TS、声明、map 和测试。
PARSE5_JS = """
    index.js common/doctype.js common/error-codes.js common/foreign-content.js
    common/html.js common/token.js common/unicode.js parser/formatting-element-list.js
    parser/index.js parser/open-element-stack.js serializer/index.js tokenizer/index.js
    tokenizer/preprocessor.js tree-adapters/default.js tree-adapters/interface.js
""".split()
ENTITIES_JS = """
    decode-codepoint.js decode.js encode.js escape.js index.js
    generated/decode-data-html.js generated/decode-data-xml.js generated/encode-html.js
""".split()
DEPENDENCIES = {
    "ws": ("8.22.1", """
        browser.js index.js wrapper.mjs lib/buffer-util.js lib/constants.js lib/event-target.js
        lib/extension.js lib/limiter.js lib/permessage-deflate.js lib/receiver.js lib/sender.js
        lib/stream.js lib/subprotocol.js lib/validation.js lib/websocket-server.js lib/websocket.js
    """.split()),
    "parse5": ("7.3.0", ["dist/cjs/package.json"] + [
        f"{base}/{name}" for base in ("dist", "dist/cjs") for name in PARSE5_JS
    ]),
    "entities": ("6.0.1", ["decode.js", "escape.js"] + [
        f"{base}/{name}"
        for base in ("dist/commonjs", "dist/esm") for name in ["package.json", *ENTITIES_JS]
    ]),
    "ipaddr.js": ("2.2.0", ["lib/ipaddr.js"]),
}
SHARP_STATIC = re.compile(r"\b(?:import|from)\s*(['\"])sharp(?:/[^'\"]*)?\1")
INVALID_PATH_CHAR = re.compile(r'[\x00-\x1f<>:"\\|?*]')
DOS_RESERVED = re.compile(r"(?i:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])")
ZIP_DATE = (1980, 1, 1, 0, 0, 0)
CHUNK = 1024 * 1024
# Electron Fuse v1 (electron/fuses config.ts and constants.ts).
FUSE_SENTINEL = b"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"
FUSE_SOURCE = b"101100011"
FUSE_RELEASE = b"000000001"  # Disable RunAsNode, Node options/inspect and file:// extra privileges.


class BuildError(Exception):
    pass


def checked_path(path, *, directory=False, missing=False):
    """用 lstat 核对路径的全部祖先，连失效链接和目录联接也算错误。"""
    for part in [*reversed(path.parents), path]:
        try:
            info = part.lstat()
        except FileNotFoundError:
            if missing:
                return None
            raise
        wants_dir = part != path or directory
        if (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or stat.S_ISLNK(info.st_mode)):
            raise BuildError(f"路径含符号链接、目录联接或其他重解析点：{part}")
        if wants_dir and not stat.S_ISDIR(info.st_mode):
            raise BuildError(f"应为普通目录：{part}")
        if not wants_dir and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1):
            raise BuildError(f"应为无硬链接的普通文件：{part}")
    return info


def identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_nlink


@contextmanager
def opened_file(path):
    """读取前后核对文件身份，避免将构建期间更换的输入混入发布物。"""
    before = identity(checked_path(path))
    with path.open("rb") as handle:
        if identity(os.fstat(handle.fileno())) != before:
            raise BuildError(f"读取前文件已变化：{path}")
        yield handle
        if (identity(os.fstat(handle.fileno())) != before
                or identity(checked_path(path)) != before):
            raise BuildError(f"读取期间文件已变化：{path}")


def make_directory(path):
    checked_path(path.parent, directory=True)
    if checked_path(path, directory=True, missing=True) is None:
        path.mkdir(exist_ok=True)
    checked_path(path, directory=True)


def path_parts(name):
    parts = name.split("/")
    if any(not part or part.endswith((" ", ".")) or INVALID_PATH_CHAR.search(part)
           or DOS_RESERVED.fullmatch(part.split(".", 1)[0]) for part in parts):
        raise BuildError(f"非法的 Windows 包成员路径：{name!r}")
    return parts


def source_table():
    """目标相对路径 -> 仓库相对路径。逐项录入，避免遍历源目录。"""
    pairs = [(EXE_NAME, "runtime/CohabitStudio.exe"), (QUICK_START, f"app/trial/{QUICK_START}")]
    pairs += [(name, f"runtime/{name}") for name in RUNTIME]
    pairs += [(f"locales/{locale}.pak", f"runtime/locales/{locale}.pak") for locale in LOCALES]
    pairs += [(f"{APP_DIR}/desktop/{name}", f"app/desktop/{name}") for name in DESKTOP_ENTRY]
    pairs += [(f"{APP_DIR}/trial/{name}", f"app/trial/{name}") for name in TRIAL_FILES]
    pairs += [(f"{APP_DIR}/trial/ui/art/{name}", f"app/ui/integration-art/{name}")
              for name in ("whale.png", "living.webp")]
    pairs += [(f"{APP_DIR}/core/{name}", f"app/core/{name}") for name in CORE]
    for package, (_, names) in DEPENDENCIES.items():
        prefix = f"node_modules/{package}"
        pairs += [(f"{APP_DIR}/{prefix}/{name}", f"app/{prefix}/{name}")
                  for name in ["LICENSE", "package.json", *names]]
    entries = [APP_PACKAGE, MANIFEST] + [dest for dest, _ in pairs]
    if len(set(name.casefold() for name in entries)) != len(entries):
        raise BuildError("包成员路径存在重名（忽略大小写）")
    for dest, source in pairs:
        path_parts(dest)
        path_parts(source)
    return dict(sorted(pairs))


def check_exe(path):
    with opened_file(path) as exe:
        dos = exe.read(64)
        if len(dos) != 64 or dos[:2] != b"MZ":
            raise BuildError(f"未找到 DOS/PE 头：{path}")
        exe.seek(struct.unpack_from("<I", dos, 0x3C)[0])
        pe = exe.read(26)
    if len(pe) != 26:
        raise BuildError(f"PE 头不完整：{path}")
    signature, machine, _, _, _, _, optional_size, flags, magic = struct.unpack("<4sHHIIIHHH", pe)
    if (signature != b"PE\0\0" or machine != 0x8664 or optional_size < 2 or magic != 0x20B
            or not flags & 0x0002 or flags & 0x2000):
        raise BuildError(f"预期 Windows x64 PE32+ 可执行文件：{path}")


def fuse_position(image, expected):
    index = image.find(FUSE_SENTINEL)
    if index < 0 or image.find(FUSE_SENTINEL, index + 1) != -1:
        raise BuildError("Electron Fuse v1 标记缺失或不唯一")
    header = index + len(FUSE_SENTINEL)
    if image[header:header + 2] != bytes([1, len(expected)]) or image[header + 2:header + 2 + len(expected)] != expected:
        raise BuildError("Electron Fuse v1 配置与审阅的版本不符")
    return header + 2


def check_runtime_fuses(path):
    with opened_file(path) as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as image:
        pe = struct.unpack_from("<I", image, 0x3c)[0]
        if struct.unpack_from("<II", image, pe + 24 + 112 + 32) != (0, 0):
            raise BuildError("源运行时已签名，请勿修改签名二进制")
        fuse_position(image, FUSE_SOURCE)


def configure_release_exe(path):
    checked_path(path)
    # Only the newly built staging copy is writable here.
    with path.open("r+b") as handle, mmap.mmap(handle.fileno(), 0) as image:
        offset = fuse_position(image, FUSE_SOURCE)
        image[offset:offset + len(FUSE_RELEASE)] = FUSE_RELEASE
        image.flush()
        fuse_position(image, FUSE_RELEASE)
    with opened_file(path) as handle:
        return measure(handle)


def check_inputs(sources):
    missing = []
    for name in sources.values():
        info = checked_path(REPO / name, missing=True)
        if info is None:
            missing.append(name)
        elif info.st_size == 0:
            raise BuildError(f"源文件为空：{name}")
    if missing:
        raise BuildError("等待下列生产源文件：\n  " + "\n  ".join(sorted(missing)))
    with opened_file(REPO / "runtime/version") as version_file:
        if version_file.read().decode("ascii").strip() != ELECTRON:
            raise BuildError(f"runtime/version 应为 Electron {ELECTRON}")
    source_exe = REPO / sources[EXE_NAME]
    check_exe(source_exe)
    check_runtime_fuses(source_exe)
    with opened_file(REPO / sources[QUICK_START]) as guide:
        if EXE_NAME not in guide.read().decode("utf-8-sig"):
            raise BuildError(f"{sources[QUICK_START]} 未列出正确的入口 {EXE_NAME}")
    for package, (version, _) in DEPENDENCIES.items():
        with opened_file(REPO / f"app/node_modules/{package}/package.json") as file:
            metadata = json.load(file)
        if metadata.get("name") != package or metadata.get("version") != version:
            raise BuildError(f"依赖版本与已审阅的白名单不符：{package}@{version}")
    # 纯 JS 包不随附 sharp。允许功能分支内按需 import('sharp')，静态导入会使主进程加载失败。
    modules = (
        [f"app/core/{name}" for name in CORE]
        + [f"app/desktop/{name}" for name in DESKTOP_ENTRY]
        + [f"app/trial/{n}" for n in TRIAL_FILES[:2]]
    )
    for relative in modules:
        with opened_file(REPO / relative) as source:
            if SHARP_STATIC.search(source.read().decode("utf-8-sig")):
                raise BuildError(f"发现 sharp 静态导入或重导出：{relative}")


def measure(source, dest=None):
    """单次流读，供源文件复制、SHA-256 和 ZIP CRC 核对共用。"""
    sha = hashlib.sha256()
    size = crc = 0
    while chunk := source.read(CHUNK):
        sha.update(chunk)
        size += len(chunk)
        crc = zlib.crc32(chunk, crc)
        if dest is not None:
            dest.write(chunk)
    return size, sha.hexdigest(), crc


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def record_bytes(path, contents):
    with path.open("xb") as output:
        output.write(contents)
    return len(contents), hashlib.sha256(contents).hexdigest(), zlib.crc32(contents)


def build_tree(root, sources):
    records = {}
    for dest, source in sources.items():
        path = root / dest
        path.parent.mkdir(parents=True, exist_ok=True)
        with opened_file(REPO / source) as input_file, path.open("xb") as output_file:
            records[dest] = measure(input_file, output_file)
        if dest == EXE_NAME:
            records[dest] = configure_release_exe(path)
    records[APP_PACKAGE] = record_bytes(root / APP_PACKAGE, json_bytes(APP_META))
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
        "dependencies": {name: version for name, (version, _) in DEPENDENCIES.items()},
        "hashAlgorithm": "SHA256",
        "manifestIncludesItself": False,
        "files": [
            {"path": name, "size": records[name][0], "sha256": records[name][1]}
            for name in sorted(records)
        ],
    }
    records[MANIFEST] = record_bytes(root / MANIFEST, json_bytes(manifest))
    return records


def check_tree(root, members):
    """只枚举自建产物内的显式目录。发现额外成员时停止，不读取它。"""
    expected = {}
    for member in members:
        path = PurePosixPath(member)
        expected.setdefault(path.parent, set()).add(path.name)
        for parent in path.parents:
            if parent != PurePosixPath("."):
                expected.setdefault(parent.parent, set()).add(parent.name)
    for folder, names in expected.items():
        path = root / folder
        checked_path(path, directory=True)
        if {child.name for child in path.iterdir()} != names:
            raise BuildError(f"目录与白名单不符（保留原样）：{path}")
    for member in members:
        checked_path(root / member)


def zip_attributes(member):
    mode = 0o755 if member == EXE_NAME else 0o644
    return ((stat.S_IFREG | mode) << 16) | stat.FILE_ATTRIBUTE_ARCHIVE


def write_zip(path, tree, records):
    with zipfile.ZipFile(path, "x", allowZip64=False) as output:
        for member in sorted(records):
            item = zipfile.ZipInfo(f"{ROOT_NAME}/{member}", ZIP_DATE)
            item.create_system = 3
            item.external_attr = zip_attributes(member)
            item.compress_type = zipfile.ZIP_DEFLATED
            item.file_size = records[member][0]
            with opened_file(tree / member) as staged, output.open(item, "w") as zipped:
                shutil.copyfileobj(staged, zipped, CHUNK)


def verify_zip(path, records):
    names = {f"{ROOT_NAME}/{member}": member for member in records}
    with opened_file(path) as file, zipfile.ZipFile(file) as archive:
        entries = archive.infolist()
        if archive.comment or [item.filename for item in entries] != sorted(names):
            raise BuildError("ZIP 成员、顺序或顶层目录与白名单不符")
        for item in entries:
            parts = path_parts(item.orig_filename)
            member = names[item.filename]
            if (len(parts) < 2 or parts[0] != ROOT_NAME or item.orig_filename != item.filename
                    or item.is_dir() or item.create_system != 3 or item.date_time != ZIP_DATE
                    or item.external_attr != zip_attributes(member) or item.internal_attr != 0
                    or item.flag_bits != 0x0800 or item.compress_type != zipfile.ZIP_DEFLATED
                    or item.extra or item.comment):
                raise BuildError(f"ZIP 成员路径或属性不合预期：{item.orig_filename!r}")
            # ZipExtFile 读到末尾也会检查 CRC。额外对照源数据的长度、SHA-256 和 CRC。
            with archive.open(item) as zipped:
                actual = measure(zipped)
            if actual != records[member] or (actual[0], actual[2]) != (item.file_size, item.CRC):
                raise BuildError(f"ZIP 成员长度、SHA-256 或 CRC 不符：{member}")
        with archive.open(f"{ROOT_NAME}/{EXE_NAME}") as exe:
            if exe.read(2) != b"MZ":
                raise BuildError("中文路径的 EXE 未能从 ZIP 正确读回")


@contextmanager
def build_lock():
    lock = WORK / ".build-lock"
    try:
        lock.mkdir()
    except FileExistsError as exc:
        raise BuildError(f"构建已运行。若已确认先前进程被中断，可移除空锁目录：{lock}") from exc
    try:
        yield
    finally:
        lock.rmdir()


def publish_directory(new, target, members, backup):
    """整目录发布。已存在的联调目录/ZIP 对先核对名单，再隔离并可回滚。"""
    checked_path(target.parent, directory=True)
    if checked_path(backup, directory=True, missing=True) is not None:
        raise BuildError(f"发现先前构建的目录备份，已保留：{backup}")
    had_target = checked_path(target, directory=True, missing=True) is not None
    if had_target:
        check_tree(target, members)
        target.rename(backup)
    try:
        new.rename(target)
    except BaseException:
        if had_target:
            backup.rename(target)
        raise
    if had_target:
        shutil.rmtree(backup)


def main():
    parser = argparse.ArgumentParser(description="构建共栖试玩版的免安装 Windows x64 包。")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stage-only", action="store_true", help="只更新固定联调目录，不发布 ZIP")
    mode.add_argument("--check-inputs", action="store_true", help="只检查生产输入，不创建输出目录")
    options = parser.parse_args()
    if os.name != "nt" or REPO.drive.upper() != "E:":
        raise BuildError("请在 Windows 的 E 盘仓库内执行此脚本。")

    sources = source_table()
    check_inputs(sources)
    if options.check_inputs:
        print(f"生产输入核对通过：{len(sources)} 个白名单文件，Electron {ELECTRON} x64。")
        return

    make_directory(RELEASE)
    make_directory(WORK)
    with build_lock(), tempfile.TemporaryDirectory(prefix="build-", dir=WORK) as temporary:
        scratch = Path(temporary)
        tree = scratch / ROOT_NAME
        records = build_tree(tree, sources)
        check_tree(tree, records)
        check_exe(tree / EXE_NAME)
        if options.stage_only:
            for name, expected in records.items():
                with opened_file(tree / name) as file:
                    if measure(file) != expected:
                        raise BuildError(f"联调文件复制验证失败：{name}")
            stage = WORK / "stage"
            make_directory(stage)
            target = stage / ROOT_NAME
            publish_directory(tree, target, records, WORK / ".previous-stage")
            print(f"联调目录：{target}\n入口：{EXE_NAME}\n文件数：{len(records)}")
            return

        pending = scratch / "dist"
        pending.mkdir()
        archive = pending / ZIP_NAME
        write_zip(archive, tree, records)
        verify_zip(archive, records)
        with opened_file(archive) as file:
            size, sha, _ = measure(file)
        record_bytes(pending / SHA_NAME, f"{sha} *{ZIP_NAME}\n".encode("utf-8"))
        check_tree(pending, [ZIP_NAME, SHA_NAME])
        publish_directory(pending, DIST, [ZIP_NAME, SHA_NAME], WORK / ".previous-dist")
        print(f"ZIP：{DIST / ZIP_NAME}\nSHA-256：{sha}\n文件数：{len(records)}\n字节数：{size}")


if __name__ == "__main__":
    try:
        main()
    except (BuildError, OSError, ValueError, zipfile.BadZipFile) as error:
        print(f"构建停止：{error}", file=sys.stderr)
        sys.exit(1)
