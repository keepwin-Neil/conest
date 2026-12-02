#!/usr/bin/env python3
"""共栖朋友测试版（Windows x64）。只从明确列出的本地输入构建。

    py -3.12 -I -B tools/package-friend-full.py --plan
    py -3.12 -I -B tools/package-friend-full.py --check-inputs
    py -3.12 -I -B tools/package-friend-full.py --build

默认不执行构建。正式构建在发布前验收包内 sharp、许可和每个 ZIP 成员，
不下载依赖、不启动应用、不打包现有用户资料。
"""

import argparse
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

REPO = Path(os.path.abspath(__file__)).parents[1]
RELEASE = REPO / "release"
VERSION = "0.27.0"
VARIANT = "friends-test.1"
DIST = RELEASE / f"friends-{VERSION}-test.1-dist"
WORK = RELEASE / f"friends-{VERSION}-test.1-work"
ZIP_NAME = f"CoNest-{VERSION}-{VARIANT}-win-x64.zip"
SHA_NAME = f"{ZIP_NAME}.sha256"
ROOT_NAME = "CoNest-Friends"
PRODUCT = "共栖朋友测试版"
EXE_NAME = f"{PRODUCT}.exe"
QUICK_START = "朋友测试快速开始.txt"
PROFILE_ROOT = "CoNestFriendTest"
APP_META = {
    "name": "conest-friend-full",
    "productName": PRODUCT,
    "version": VERSION,
    "private": True,
    "type": "module",
    "main": "desktop/main.mjs",
}

# The review list predates these current Studio imports. The production core
# modules are needed at startup; the plugin process entry is not shipped.
ADDITIONAL_CORE = (
    "home-audit.mjs", "home-state.mjs", "safe-mode.mjs", "plugin-actions.mjs",
    "plugin-guard.mjs", "plugin-registry.mjs", "plugin-runner.mjs",
)
ADDITIONAL_DESKTOP = ("friend-model.mjs",)
OMITTED_PARTS = frozenset({
    "profiles", "library", "backups", "reports", "preview", "test", "tests", "tools",
    "__pycache__", ".git", ".venv", "venv", "native-companion", "coop-motion",
    "recall-engine", "plugins", "app.asar", "default_app.asar", ".env", "credentials",
})
OMITTED_SUFFIXES = frozenset({
    ".py", ".pyc", ".sqlite", ".sqlite3", ".db", ".sqlite-wal", ".sqlite-shm",
    ".log", ".jsonl", ".ndjson", ".zip", ".pem", ".key",
})


def load_review_helpers():
    spec = importlib.util.spec_from_file_location(
        "_conest_friend_review_helpers", REPO / "tools/package-review.py",
    )
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


review = load_review_helpers()
trial = review._trial
BuildError = review.BuildError
review.ROOT_NAME = trial.ROOT_NAME = ROOT_NAME
review.EXE_NAME = trial.EXE_NAME = EXE_NAME
review.WORK = trial.WORK = WORK
review.DIST = DIST
review.QUICK_START = QUICK_START
review.APP_META = APP_META
review.CORE = tuple(dict.fromkeys((*review.CORE, *ADDITIONAL_CORE)))
review.DESKTOP = tuple(dict.fromkeys((*review.DESKTOP, *ADDITIONAL_DESKTOP)))

_review_license_index = review.third_party_index


def friend_license_index():
    lines = _review_license_index().splitlines(keepends=True)
    lines[0] = (PRODUCT + "随附第三方组件\n").encode("utf-8")
    return b"".join(lines)


review.third_party_index = friend_license_index


def friend_sources():
    if review.VERSION != VERSION:
        raise BuildError(f"本轮朋友包固定使用 {VERSION}，主线版本为 {review.VERSION}。")
    sources = review.source_table()
    for member in {*sources, *sources.values(), *review.GENERATED}:
        # This second guard also applies if the inherited review allowlist
        # later changes. An omitted component needs an explicit new review.
        parts = member.casefold().split("/")
        if OMITTED_PARTS.intersection(parts) or Path(parts[-1]).suffix in OMITTED_SUFFIXES:
            raise BuildError(f"朋友版白名单出现本轮未分发的文件：{member}")
    return sources


def wiring_pending(sources):
    """Read-only preflight for the friend boot branch, not a runtime test."""
    desktop = [name for name in sources.values() if name.startswith("app/desktop/") and name.endswith(".mjs")]
    texts = {}
    for name in desktop:
        if review.checked_path(REPO / name, missing=True) is not None:
            with review.opened_file(REPO / name) as file:
                texts[name] = file.read().decode("utf-8-sig")
    entry = texts.get("app/desktop/host-profile.mjs", "")
    boot = "\n".join(text for name, text in texts.items() if not name.endswith("/friend-model.mjs"))
    pending = []
    if APP_META["name"] not in entry:
        pending.append("host-profile.mjs 尚未识别朋友版 manifest 名称")
    if not any(ref.endswith("/friend-model.mjs") for name, text in texts.items()
               if not name.endswith("/friend-model.mjs") for ref in review.MODULE_REF.findall(text)):
        pending.append("尚未发现朋友版模型适配器导入")
    if PROFILE_ROOT not in boot:
        pending.append(f"尚未发现独立资料根 {PROFILE_ROOT}")
    return pending


def check_inputs(sources):
    snapshots = review.check_inputs(sources)
    pending = wiring_pending(sources)
    if pending:
        raise BuildError("朋友版启动接线仍待齐备：\n  " + "\n  ".join(pending))
    return snapshots


class Utf8ZipInfo(zipfile.ZipInfo):
    # A ZIP with an ASCII root has ASCII-only entries too. The existing strict
    # verifier expects UTF-8 in every header; ASCII is valid UTF-8. zipfile calls
    # this for both local and central headers, even after open() resets flag_bits.
    def _encodeFilenameFlags(self):
        return self.filename.encode("utf-8"), self.flag_bits | 0x0800


def write_friends_zip(archive, tree, records):
    with zipfile.ZipFile(archive, "x", allowZip64=False) as output:
        for member in sorted(records):
            info = Utf8ZipInfo(f"{ROOT_NAME}/{member}", trial.ZIP_DATE)
            info.create_system = 3
            info.external_attr = trial.zip_attributes(member)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.file_size = records[member][0]
            with review.opened_file(tree / member) as staged, output.open(info, "w") as zipped:
                shutil.copyfileobj(staged, zipped, trial.CHUNK)


def ensure_dist_absent():
    if review.checked_path(DIST, directory=True, missing=True) is not None:
        raise BuildError(f"已有同批次发布目录，原样保留：{DIST}")


def build(sources):
    if os.name != "nt" or REPO.drive.upper() != "E:":
        raise BuildError("请在 Windows 的 E 盘仓库执行构建。")
    ensure_dist_absent()
    snapshots = check_inputs(sources)
    trial.make_directory(RELEASE)
    trial.make_directory(WORK)
    with trial.build_lock(), tempfile.TemporaryDirectory(prefix="build-", dir=WORK) as temporary:
        scratch = Path(temporary)
        ensure_dist_absent()
        tree = scratch / "独立 验收" / ROOT_NAME
        records = review.build_tree(tree, sources, snapshots)
        review.verify_staged_tree(tree, records)
        review.smoke_dependencies(tree)
        pending = scratch / "dist"
        pending.mkdir()
        archive = pending / ZIP_NAME
        write_friends_zip(archive, tree, records)
        review.verify_zip(archive, records)
        with review.opened_file(archive) as file:
            size, sha, _ = trial.measure(file)
        trial.record_bytes(pending / SHA_NAME, f"{sha} *{ZIP_NAME}\n".encode("ascii"))
        trial.check_tree(pending, [ZIP_NAME, SHA_NAME])
        ensure_dist_absent()
        # Same-volume directory move; Windows rename does not replace an
        # existing directory. Incomplete staging never becomes the release.
        pending.rename(DIST)
        print(f"ZIP：{DIST / ZIP_NAME}\nSHA-256：{sha}\n文件数：{len(records)}\n字节数：{size}")


def main():
    parser = argparse.ArgumentParser(description="共栖朋友测试版 Windows x64 打包器，全部操作在本机进行。")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--plan", action="store_true", help="列出完整白名单、缺项和启动接线状态，不写输出")
    mode.add_argument("--check-inputs", action="store_true", help="核对正式输入、启动接线、许可和原生库，不创建包")
    mode.add_argument("--build", action="store_true", help="构建并核验新的朋友测试 ZIP，不覆盖现有产物")
    options = parser.parse_args()
    sources = friend_sources()
    if options.plan:
        missing = [name for name in sources.values()
                   if review.checked_path(REPO / name, missing=True) is None]
        print(json.dumps({
            "variant": VARIANT, "dist": DIST.relative_to(REPO).as_posix(), "zip": ZIP_NAME,
            "root": ROOT_NAME, "entry": EXE_NAME, "appManifest": APP_META,
            "profile": rf"%LOCALAPPDATA%\{PROFILE_ROOT}\profile", "sourceCount": len(sources),
            "generated": review.GENERATED, "missing": missing, "wiringPending": wiring_pending(sources),
            "sources": sources,
        }, ensure_ascii=True, indent=2))
    elif options.check_inputs:
        check_inputs(sources)
        print(f"生产输入核对通过：{len(sources)} 个白名单文件；Electron {review.ELECTRON} x64；sharp {review.SHARP}。")
    else:
        build(sources)


if __name__ == "__main__":
    try:
        main()
    except (BuildError, OSError, ValueError, zipfile.BadZipFile, subprocess.TimeoutExpired) as error:
        print(f"打包停止：{error}", file=sys.stderr)
        sys.exit(1)
