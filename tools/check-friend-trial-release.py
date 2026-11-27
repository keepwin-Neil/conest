#!/usr/bin/env python3
"""Verify and exercise the released Windows ZIP without modifying the package."""

from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import mmap
import os
from pathlib import Path
import runpy
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "preview" / "friend-trial"
DRIVER = ROOT / "tools" / "verify-friend-trial-package.ps1"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(path):
    value = sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def unpack_release(config, archive, target):
    root, manifest_name = config["ROOT_NAME"], config["MANIFEST"]
    allowed = set(config["source_table"]()) | {config["APP_PACKAGE"], manifest_name}
    names = {f"{root}/{name}": name for name in allowed}
    target.mkdir()
    with zipfile.ZipFile(archive) as source:
        entries = source.infolist()
        require([item.filename for item in entries] == sorted(names), "最终 ZIP 文件名与白名单不一致")
        for item in entries:
            config["path_parts"](item.orig_filename)
            name = names[item.filename]
            require(not item.is_dir() and item.orig_filename == item.filename and item.flag_bits == 0x800
                    and item.external_attr == config["zip_attributes"](name), "最终 ZIP 存在意外文件属性")
        manifest_item = source.getinfo(f"{root}/{manifest_name}")
        require(manifest_item.file_size < 256 * 1024, "成品清单大小异常")
        manifest = json.loads(source.read(manifest_item))
        declared = {item["path"]: item for item in manifest["files"]}
        require(len(manifest["files"]) == len(declared) and set(declared) == (allowed - {manifest_name}), "成品清单不完整")
        require(manifest["entry"] == config["EXE_NAME"] and manifest["version"] == config["VERSION"], "成品入口或版本不符")
        for item in entries:
            name = names[item.filename]
            target_file = target.joinpath(*item.filename.split("/"))
            target_file.parent.mkdir(parents=True, exist_ok=True)
            if name != manifest_name:
                require(item.file_size == declared[name]["size"], "解压文件长度不符")
            with source.open(item) as stream, target_file.open("xb") as output:
                shutil.copyfileobj(stream, output, 1024 * 1024)
            if name != manifest_name:
                require(digest(target_file) == declared[name]["sha256"], "解压文件指纹不符")
    return target / root, manifest, len(allowed)


def audit_library(file):
    require(file.is_file(), "成品未在独立资料目录写入")
    with closing(sqlite3.connect(file.as_uri() + "?mode=ro", uri=True)) as db:
        def scalar(sql):
            return db.execute(sql).fetchone()[0]

        require(scalar("PRAGMA integrity_check") == "ok" and scalar("PRAGMA user_version") == 12, "试玩 SQLite 结构不符")
        require(scalar("SELECT count(*) FROM roles") == 1 and scalar("SELECT count(*) FROM conversations") == 1, "试玩并非单一独立角色与私聊")
        require(scalar("SELECT count(*) FROM accounts") == 0 and
                scalar("SELECT count(*) FROM settings WHERE key LIKE 'secret:%'") == 0, "检测到不属于试玩的账号或凭证")
        require(scalar("SELECT count(*) FROM model_requests WHERE endpoint NOT LIKE 'https://friend-trial.invalid/%' OR credential_ref IS NOT NULL") == 0,
                "检测到不属于试玩的模型配置")
        user_count = scalar("SELECT count(*) FROM messages WHERE speaker='user'")
        requests = scalar("SELECT count(*) FROM model_requests")
        require(user_count == requests == 5, "真实来信与回合计数不一致")
        memory = db.execute("""
            SELECT v.number,v.content,m.content,s.status
            FROM memories r JOIN memory_heads h ON h.memory_id=r.id
            JOIN memory_versions v ON v.id=h.version_id
            JOIN messages m ON m.id=r.source_id AND m.speaker='user' AND m.role_id=r.role_id
            JOIN content_sources s ON s.id=json_extract(v.source_ids_json,'$[0].id') AND s.kind='message' AND s.ref_id=m.id
        """).fetchall()
        require(len(memory) == 1 and memory[0][0] == 1 and memory[0][1] == memory[0][2]
                and memory[0][3] == "active" and "蓝色保温杯" in memory[0][2], "记忆与原话未一起通过核对")
        drafts = db.execute("""
            SELECT json_extract(s.value,'$.draft.number') AS number,m.content
            FROM settings s JOIN messages m ON m.id=json_extract(s.value,'$.draft.messageId')
            JOIN runtime_tasks t ON t.id=json_extract(s.value,'$.taskId') AND t.role_id=m.role_id AND t.state='completed'
            WHERE s.key LIKE 'story.turn.v1:%' AND m.source='story-draft' ORDER BY number
        """).fetchall()
        numbers = [number for number, _ in drafts]
        require(numbers == [1, 2, 3] and len({body for _, body in drafts}) == len(drafts),
                "应有三份独立正文的已存稿，且第三稿在重开后保存")
        require(scalar("SELECT count(*) FROM withdrawal_state") == 1, "原共栖来源撤回见证缺失")
        return {"schemaVersion": 12, "submittedLetters": user_count, "fixedReplyRequests": requests,
                "memoryVersions": 1, "draftNumbers": numbers, "secondDraftSha256": sha256(drafts[1][1].encode()).hexdigest(),
                "singleScopedLibrary": True, "noAccountsOrCredentials": True, "sourceAndWithdrawalLedgerVerified": True}


def main():
    config = runpy.run_path(str(ROOT / "tools" / "package-friend-trial.py"))
    archive = config["DIST"] / config["ZIP_NAME"]
    sidecar = config["DIST"] / config["SHA_NAME"]
    env_appdata = os.environ["APPDATA"]
    original = Path(env_appdata) / "CohabitStudio" / "library" / "life.sqlite"
    runtime = ROOT / "runtime" / "CohabitStudio.exe"
    original_before = digest(original)
    runtime_before = digest(runtime)
    checksum = digest(archive)
    require(sidecar.read_text(encoding="utf-8").strip() == f"{checksum} *{archive.name}", "ZIP 和 SHA-256 校验文件不一致")
    require(DRIVER.is_file(), "未找到最终成品 UI 验收脚本")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    config["checked_path"](OUTPUT, directory=True)
    with tempfile.TemporaryDirectory(prefix="独立 解压验收-", dir=OUTPUT) as work:
        work = Path(work)
        package, manifest, count = unpack_release(config, archive, work / "重新解压")
        exe = package / manifest["entry"]
        config["check_exe"](exe)
        with exe.open("rb") as fp, mmap.mmap(fp.fileno(), 0, access=mmap.ACCESS_READ) as image:
            config["fuse_position"](image, config["FUSE_RELEASE"])
        sandbox = work / "独立访客"
        sandbox.mkdir()
        ui_report = work / "window.json"
        pwsh = Path(os.environ["SystemRoot"]) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
        result = subprocess.run([str(pwsh), "-NoLogo", "-NoProfile", "-NonInteractive", "-Mta",
                                 "-ExecutionPolicy", "RemoteSigned", "-File", str(DRIVER),
                                 "-Exe", str(exe), "-Sandbox", str(sandbox), "-Report", str(ui_report)],
                                cwd=work, timeout=150, check=False)
        require(ui_report.is_file(), "成品 UI 验收未生成报告")
        window = json.loads(ui_report.read_text(encoding="utf-8-sig"))
        if result.returncode or window.get("ok") is not True:
            print(json.dumps(window, ensure_ascii=False))
            raise RuntimeError("成品真实窗口验收未通过")
        steps = window["steps"]
        require(len(steps) == 17 and all(step["status"] == "passed" for step in steps)
                and any(step["id"] == "continue-after-reopen" and step["evidence"]["number"] == 3
                        and step["evidence"]["earlierDraftsPreserved"] for step in steps)
                and window["launchArguments"] == [] and len(window["processes"]) == 2
                and all(run["gracefulExit"] and run["jobEmpty"] and run["exitCode"] == 0 for run in window["processes"])
                and window["exe"]["sha256"].lower() == digest(exe), "成品实窗验收记录与当前启动器不符")
        library = audit_library(sandbox / "LOCALAPPDATA" / "CoNestFriendTrial" / "profile" / "library" / "life.sqlite")
        require({p.relative_to(package).as_posix() for p in package.rglob("*") if p.is_file()} ==
                {p["path"] for p in manifest["files"]} | {config["MANIFEST"]}, "启动后有数据进入成品目录")
        require(all(digest(package / item["path"]) == item["sha256"] for item in manifest["files"]), "启动后的成品内容与下载时不同")
    require(checksum == digest(archive), "验收期间最终 ZIP 有变化")
    require(original_before == digest(original) and runtime_before == digest(runtime), "原日用库或运行时指纹改变")
    report = {"ok": True, "verifiedAt": datetime.now(timezone.utc).isoformat(), "artifact": archive.name,
              "bytes": archive.stat().st_size, "sha256": checksum, "packageFiles": count,
              "extractedFromFinalZip": True, "packageUnchangedByRun": True, "originalDatabaseUnchanged": True,
              "sourceRuntimeUnchanged": True, "windowsCodeSigned": False, "localWindowsVerificationOnly": True,
              "window": window, "sqlite": library}
    (OUTPUT / "release-check.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
