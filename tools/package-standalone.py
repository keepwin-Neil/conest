#!/usr/bin/env python3
"""仅用本仓库生产源和运行时构建共栖 Windows x64 独立试用包。

    py -3.12 -I -B tools/package-standalone.py --plan
    py -3.12 -I -B tools/package-standalone.py --check-inputs
    py -3.12 -I -B tools/package-standalone.py --stage-only
    py -3.12 -I -B tools/package-standalone.py --build

前两种模式为只读。构建机使用本地 Win x64 Node 22.15+ 验收原生模块。
"""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import subprocess
import zipfile


REPO = Path(os.path.abspath(__file__)).parents[1]
RELEASE = REPO / "release"
VERSION = "0.27.0"
VARIANT = "standalone-preview.1"
RELEASE_VERSION = f"{VERSION}-{VARIANT}"
DIST = RELEASE / f"{VARIANT}-dist"
STAGE = RELEASE / f"{VARIANT}-stage"
WORK = RELEASE / f"{VARIANT}-work"
ROOT_NAME = "CoNest"
EXE_NAME = "CoNest.exe"
ZIP_NAME = f"{ROOT_NAME}-{RELEASE_VERSION}-win-x64.zip"
SHA_NAME = f"{ZIP_NAME}.sha256"
QUICK_START = "快速开始.txt"
PROFILE_ROOT = "CoNest"
DAILY = False
CORE_EDITION = False
ORIGIN_TRIAL = False
APP_META = {
    "name": "conest-standalone",
    "productName": "共栖",
    "version": VERSION,
    "private": True,
    "type": "module",
    "main": "desktop/review-main.mjs",
}


def load_helpers():
    spec = importlib.util.spec_from_file_location("_standalone_friend_helpers", REPO / "tools/package-friend-full.py")
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


friend = load_helpers()
review, trial = friend.review, friend.trial
BuildError = review.BuildError
friend.ROOT_NAME = review.ROOT_NAME = trial.ROOT_NAME = ROOT_NAME
review.EXE_NAME = trial.EXE_NAME = EXE_NAME
trial.WORK = WORK
review.APP_META = APP_META

# Reuse the explicit friend-full/review production list, excluding the old
# edition's instructions. No release ZIP or staged UI is a build input.
_review_sources = review.source_table
_review_license_index = review.third_party_index
GENERATED = (*review.GENERATED, QUICK_START)
OMITTED_PARTS = friend.OMITTED_PARTS | {
    "account", "accounts", "dsh", "dsh next", "xingnu", "星怒", "config.local.json",
}
OMITTED_SUFFIXES = friend.OMITTED_SUFFIXES | {".lnk", ".url", ".ps1", ".cmd", ".bat"}


def configure_daily(core_edition=False, origin_trial=False):
    global DAILY, CORE_EDITION, ORIGIN_TRIAL, VARIANT, RELEASE_VERSION, DIST, STAGE, WORK, ZIP_NAME, SHA_NAME, PROFILE_ROOT
    DAILY = True
    ORIGIN_TRIAL = origin_trial
    CORE_EDITION = core_edition or origin_trial
    VARIANT = "origin-trial.1" if ORIGIN_TRIAL else "core-initial.1" if CORE_EDITION else "daily-convergence.1"
    RELEASE_VERSION = f"{VERSION}-{VARIANT}"
    DIST = RELEASE / f"{VARIANT}-dist"
    STAGE = RELEASE / f"{VARIANT}-stage"
    WORK = RELEASE / f"{VARIANT}-work"
    ZIP_NAME = f"{ROOT_NAME}-{RELEASE_VERSION}-win-x64.zip"
    SHA_NAME = f"{ZIP_NAME}.sha256"
    PROFILE_ROOT = "CoNestOriginTrial" if ORIGIN_TRIAL else "CoNestCoreInitial" if CORE_EDITION else "CoNestDailyCandidate"
    if ORIGIN_TRIAL:
        APP_META.update(name="conest-origin-trial", productName="共栖 原档试接")
    elif CORE_EDITION:
        APP_META.update(name="conest-core-initial", productName="共栖 核心初版")
    else:
        APP_META.update(name="conest-daily-candidate", productName="共栖 日用合流候选")
    trial.WORK = WORK


def daily_inputs():
    # Reuse exact audited component manifests, never copy a whole worktree or profile.
    spec = importlib.util.spec_from_file_location("_daily_components", REPO / "tools/package-friend-complete.py")
    module = importlib.util.module_from_spec(spec)
    try:
        previous = sys.dont_write_bytecode
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
        entries, paths, snapshots = {}, {}, {}
        for label, manifest, verify, _ in module.ASSETS:
            if label == 'world':
                continue
            if CORE_EDITION and label == 'nativeCompanion':
                native_dir = REPO / 'preview/core-initial-native'
                expected, sources, identities = verify(module.read_manifest(native_dir / 'stage-manifest.json'), native_dir)
            else:
                expected, sources, identities = verify(module.read_manifest(manifest))
            if paths.keys() & sources.keys():
                raise BuildError('日用组件声明重复的包成员。')
            entries.update(expected)
            paths.update(sources)
            snapshots.update(identities)
        return entries, paths, snapshots
    except (module.BuildError, OSError, ValueError, KeyError, TypeError) as error:
        raise BuildError(f"原生桌宠或本机召回组件预检失败：{error}") from error
    finally:
        sys.dont_write_bytecode = previous


def source_table():
    version = review.read_json(REPO / "app/package.json").get("version")
    if version != VERSION:
        raise BuildError(f"本批次使用内版 {VERSION}，当前 app/package.json 为 {version}。")
    sources = _review_sources()
    del sources[review.QUICK_START]
    for path in (*sources, *sources.values(), *GENERATED):
        trial.path_parts(path)
        parts = path.casefold().split("/")
        if OMITTED_PARTS.intersection(parts) or Path(parts[-1]).suffix in OMITTED_SUFFIXES:
            raise BuildError(f"独立版白名单含非发行文件：{path}")
    members = (*sources, *GENERATED)
    if len({path.casefold() for path in members}) != len(members):
        raise BuildError("独立版白名单路径重名（忽略大小写）。")
    return dict(sorted(sources.items()))


# The review preflight also checks our exact table, its import closure, the
# shipped PE architecture/fuses, LGPL notices and the pinned native libraries.
review.source_table = source_table


def license_index():
    lines = _review_license_index().splitlines(keepends=True)
    lines[0] = "共栖随附第三方组件\n".encode("utf-8")
    if DAILY:
        lines.append(("\n包内原生小鲸鱼运行时许可：resources/native-companion/runtime/LICENSE.txt 和 Lib/site-packages 中的 Pillow 许可。\n"
                      "包内 Node 许可：resources/runtime/node/LICENSE。\n"
                      "本机召回模型与运行组件归属：resources/recall-engine/ATTRIBUTION.txt。\n").encode("utf-8"))
    return b"".join(lines)


review.third_party_index = license_index


def wiring_pending():
    expected = {
        f"app/{APP_META['main']}": (APP_META["name"], "CoNest.OriginTrial" if ORIGIN_TRIAL else "CoNest.CoreInitial" if CORE_EDITION else "CoNest.DailyCandidate" if DAILY else "CoNest.Standalone"),
        "app/desktop/review-profile.mjs": (
            f"const {'originalRootName' if ORIGIN_TRIAL else 'coreRootName' if CORE_EDITION else 'dailyRootName' if DAILY else 'standaloneRootName'} = '{PROFILE_ROOT}'",),
    }
    pending = []
    for name, markers in expected.items():
        path = REPO / name
        if review.checked_path(path, missing=True) is None:
            pending.append(f"缺少 {name}")
            continue
        with review.opened_file(path) as source:
            text = source.read().decode("utf-8-sig")
        for marker in markers:
            if marker not in text:
                pending.append(f"{name} 缺少独立版标识 {marker}")
    return pending


def check_inputs(sources):
    snapshots = review.check_inputs(sources)
    pending = wiring_pending()
    if pending:
        raise BuildError("独立版启动接线待齐备：\n  " + "\n  ".join(pending))
    entries, components, extra = daily_inputs() if DAILY else ({}, {}, {})
    if {p.casefold() for p in (*sources, *GENERATED)} & {p.casefold() for p in components}:
        raise BuildError("日用组件与共栖程序包含同名成员。")
    return {**snapshots, **extra}, components, entries


def build_tree(tree, sources, snapshots, expected_components):
    records = review.build_tree(tree, sources, snapshots)
    if any(records.get(name, ())[:2] != expected for name, expected in expected_components.items()):
        raise BuildError("打包后的日用组件与审核清单不一致。")
    # Add edition metadata and the generated start guide to the inherited
    # content manifest before checking or exposing the new tree.
    guide = (
        f"共栖 {RELEASE_VERSION}\nWindows x64 独立试用\n\n"
        f"请完整解压 ZIP，打开 {ROOT_NAME} 文件夹，双击 {EXE_NAME}。\n"
        "程序和同目录的资源文件需一起保留。\n\n"
        "从客厅进入私聊可试本机示例。\n"
        f"首次运行会在 %LOCALAPPDATA%\\{PROFILE_ROOT}\\profile 创建独立资料，现有版本的资料保留在原处。\n"
        "运行所需组件已随包提供，第三方许可见“第三方许可证.txt”。\n"
    )
    if ORIGIN_TRIAL:
        guide += ("\n原档试接请先退出日用版。首次开启后可建立独立副本，原私聊、记忆和作品可在本机核对。\n"
                  "进客厅点「接着写」。试接固定用本机示例，新回复和稿件保存在试接副本。\n")
    elif CORE_EDITION:
        guide += ("\n核心初版可在客厅查看「他现在」，在记忆书架开启「他想留下」。\n"
                  "「一起的日子」支持按周、按月回看。想试跨天惦记，可以先开启记忆提议，再完成一篇共创的第一稿。\n")
    elif DAILY:
        guide += ("\n日用合流候选。使用独立试用资料，本机示例不会调用云端模型。\n"
                  "已核对的正式日用入口继续用于原资料。候选中的新对话和草稿存放在候选资料中。\n"
                  "在客厅展开桌宠与工具，可打开桌面伙伴或原生小鲸鱼。\n")
    records[QUICK_START] = trial.record_bytes(tree / QUICK_START, guide.encode("utf-8-sig"))
    manifest_path = tree / review.MANIFEST
    manifest = review.read_json(manifest_path)
    manifest["releaseVersion"] = RELEASE_VERSION
    manifest["appName"] = APP_META["name"]
    manifest["files"].append({
        "path": QUICK_START, "size": records[QUICK_START][0], "sha256": records[QUICK_START][1],
    })
    manifest["files"].sort(key=lambda record: record["path"])
    manifest_path.unlink()
    records[review.MANIFEST] = trial.record_bytes(manifest_path, trial.json_bytes(manifest))
    for name, expected in snapshots.items():
        if trial.identity(review.checked_path(REPO / name)) != expected:
            raise BuildError(f"复制期间构建输入已变化，请在源码定稿后重试：{name}")
    source_table()
    return records


def ensure_absent(target):
    if review.checked_path(target, directory=True, missing=True) is not None:
        raise BuildError(f"目标目录已存在，保留其内容：{target}")


def build(sources, *, stage_only):
    if os.name != "nt":
        raise BuildError("请在 Windows 上构建并验收本包。")
    target = STAGE if stage_only else DIST
    ensure_absent(target)
    snapshots, components, expected_components = check_inputs(sources)
    trial.make_directory(RELEASE)
    trial.make_directory(WORK)
    with trial.build_lock(), tempfile.TemporaryDirectory(prefix="build-", dir=WORK) as temporary:
        ensure_absent(target)
        scratch = Path(temporary)
        staging = scratch / "独立 验收"
        tree = staging / ROOT_NAME
        records = build_tree(tree, {**sources, **components}, snapshots, expected_components)
        review.verify_staged_tree(tree, records)
        review.smoke_dependencies(tree)
        if stage_only:
            staging.rename(target)
            print(f"联调入口：{target / ROOT_NAME / EXE_NAME}\n文件数：{len(records)}")
            return

        pending = scratch / "dist"
        pending.mkdir()
        archive = pending / ZIP_NAME
        # Reuse the writer that marks ASCII-only members as UTF-8 too.
        friend.write_friends_zip(archive, tree, records)
        review.verify_zip(archive, records)
        with review.opened_file(archive) as file:
            size, sha256, _ = trial.measure(file)
        trial.record_bytes(pending / SHA_NAME, f"{sha256} *{ZIP_NAME}\n".encode("ascii"))
        trial.check_tree(pending, [ZIP_NAME, SHA_NAME])
        # Windows same-volume directory rename cannot replace an existing target.
        pending.rename(target)
        print(f"ZIP：{target / ZIP_NAME}\nSHA-256：{sha256}\n文件数：{len(records)}\n字节数：{size}")


def main():
    parser = argparse.ArgumentParser(description="构建共栖 Windows x64 独立试用包。")
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--plan", action="store_true", help="显示白名单、缺项及目标路径")
    modes.add_argument("--check-inputs", action="store_true", help="只读核对输入，不创建产物")
    modes.add_argument("--stage-only", action="store_true", help="仅生成独立联调目录")
    modes.add_argument("--build", action="store_true", help="生成并核验本地 ZIP 和 SHA-256")
    editions = parser.add_mutually_exclusive_group()
    editions.add_argument("--daily", action="store_true", help="构建 0.27.0 日用合流候选，使用独立资料目录")
    editions.add_argument("--core-initial", action="store_true", help="构建 0.27.0 核心初版，使用独立资料目录")
    editions.add_argument("--origin-trial", action="store_true", help="构建独立本机原档试接程序")
    args = parser.parse_args()
    if args.daily or args.core_initial or args.origin_trial:
        configure_daily(args.core_initial, args.origin_trial)
    sources = source_table()
    if args.plan:
        print(json.dumps({
            "releaseVersion": RELEASE_VERSION,
            "dist": DIST.relative_to(REPO).as_posix(),
            "stagedEntry": (STAGE / ROOT_NAME / EXE_NAME).relative_to(REPO).as_posix(),
            "zip": ZIP_NAME,
            "root": ROOT_NAME,
            "entry": EXE_NAME,
            "appManifest": APP_META,
            "sourceCount": len(sources),
            "missing": [name for name in sources.values() if review.checked_path(REPO / name, missing=True) is None],
            "wiringPending": wiring_pending(),
            "generated": GENERATED,
            "sources": sources,
        }, ensure_ascii=True, indent=2))
    elif args.check_inputs:
        check_inputs(sources)
        print(f"输入核对通过：{len(sources)} 个源文件；Electron {review.ELECTRON} x64；sharp {review.SHARP}。")
    else:
        build(sources, stage_only=args.stage_only)


if __name__ == "__main__":
    try:
        main()
    except (BuildError, OSError, ValueError, zipfile.BadZipFile, subprocess.TimeoutExpired, zipfile.LargeZipFile) as error:
        print(f"独立版打包停止：{error}", file=sys.stderr)
        sys.exit(1)
