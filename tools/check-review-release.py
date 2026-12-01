#!/usr/bin/env python3
"""Verify the exact review ZIP and drive the extracted production window."""
import json
import mmap
import os
import runpy
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'preview' / 'review-away'
DRIVER = ROOT / 'tools' / 'verify-review-release.ps1'
AWAY_STEPS = ['away-leave', 'away-resume', 'away-return', 'away-review']
MODEL = 'review-loopback-fixture'
LETTER = '评审包成品回环验收：请回一声窗边纸鲸鱼。'
REPLY = '评审包回环收到：窗边纸鲸鱼。'


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(file):
    with file.open('rb') as source:
        return sha256_file(source)


def sha256_file(source):
    result = sha256()
    for block in iter(lambda: source.read(1024 * 1024), b''):
        result.update(block)
    return result.hexdigest()


def unpack(config, archive, target):
    root = config['ROOT_NAME']
    manifest_name = config['MANIFEST']
    trial = config['_trial']
    expected = set(config['source_table']()) | set(config['GENERATED'])
    allowed = {f'{root}/{name}': name for name in expected}
    target.mkdir()
    with zipfile.ZipFile(archive) as zip_source:
        entries = zip_source.infolist()
        require([entry.filename for entry in entries] == sorted(allowed), '成品成员与白名单不同')
        for entry in entries:
            trial.path_parts(entry.orig_filename)
            require(entry.orig_filename == entry.filename and entry.flag_bits == 0x800 and not entry.is_dir() and
                    entry.external_attr == trial.zip_attributes(allowed[entry.filename]), '成品 ZIP 属性异常')
        info = zip_source.getinfo(f'{root}/{manifest_name}')
        require(info.file_size < 300_000, '清单大小超过预期')
        manifest = json.loads(zip_source.read(info))
        records = {row['path']: row for row in manifest['files']}
        require(set(records) == (expected - {manifest_name}) and len(records) == len(manifest['files']), '成品清单不完整')
        require(manifest['version'] == config['VERSION'] and manifest['entry'] == config['EXE_NAME'], '成品版本或入口不符')
        for item in entries:
            name = allowed[item.filename]
            output = target.joinpath(*item.filename.split('/'))
            output.parent.mkdir(parents=True, exist_ok=True)
            with zip_source.open(item) as source, output.open('xb') as target_file:
                shutil.copyfileobj(source, target_file, 1024 * 1024)
            if name != manifest_name:
                require(output.stat().st_size == records[name]['size'] and digest(output) == records[name]['sha256'],
                        '解包后文件长短或指纹不一致')
    return target / root, records, expected


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        valid = False
        try:
            length = int(self.headers.get('Content-Length', 0))
            if 0 < length <= 150_000:
                body = json.loads(self.rfile.read(length))
                messages = body.get('messages')
                valid = (self.path == '/v1/chat/completions' and body.get('model') == MODEL and
                         self.headers.get('Authorization') is None and isinstance(messages, list) and len(messages) >= 2 and
                         messages[-1] == {'role': 'user', 'content': LETTER} and
                         messages[0].get('role') == 'system' and 'GPT 妈妈' in messages[0].get('content', ''))
        except (ValueError, KeyError, IndexError, TypeError):
            pass
        self.server.requests.append(bool(valid))
        answer = {'model': MODEL, 'choices': [{'message': {'role': 'assistant', 'content': REPLY}}],
                  'usage': {'prompt_tokens': 24, 'completion_tokens': 12}} if valid else {'error': {'message': 'fixture request mismatch'}}
        payload = json.dumps(answer, ensure_ascii=False).encode('utf-8')
        self.send_response(200 if valid else 400)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def audit_db(sandbox):
    database = sandbox / 'LOCALAPPDATA' / 'CoNestReview' / 'profile' / 'library' / 'life.sqlite'
    require(list(sandbox.glob('**/CoNestReview/profile/library/life.sqlite')) == [database], '成品未在隔离的评审库落盘')
    require(not (sandbox / 'APPDATA' / 'CohabitStudio').exists(), '评审成品不应创建原日用资料目录')
    with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
        def scalar(sql):
            return db.execute(sql).fetchone()[0]
        require(scalar('PRAGMA integrity_check') == 'ok' and scalar('PRAGMA user_version') == 12, '评审 SQLite 结构未通过核对')
        require(scalar('SELECT count(*) FROM roles') == 3 and scalar('SELECT count(*) FROM accounts') == 0, '初始角色或账户记录异常')
        require(scalar("SELECT count(*) FROM settings WHERE key LIKE 'secret:%'") == 0, '本次无需密钥的验收不应产生凭证')
        rows = db.execute('''SELECT r.name,m.room,m.speaker,m.content FROM messages m JOIN roles r ON r.id=m.role_id
                              ORDER BY m.created,m.rowid''').fetchall()
        require(rows == [('GPT 妈妈', 'desktop', 'user', LETTER), ('GPT 妈妈', 'desktop', 'assistant', REPLY)], '回合未在同一角色的原私聊留存')
        require(scalar('SELECT count(*) FROM model_requests') == 1 and
                scalar('SELECT status FROM model_requests') == 'completed', '重开重复提交或缺少成功回执')
        require(scalar('SELECT state FROM runtime_tasks') == 'completed', '主窗回合未经任务执行层完成')
        saved = db.execute('SELECT value FROM settings WHERE key=?', ('home.away.v1',)).fetchall()
        require(len(saved) == 1, '离家状态未唯一落盘')
        state = json.loads(saved[0][0])
        require(isinstance(state, dict) and state.get('format') == 1 and state.get('revision') == 2 and
                'active' in state and state['active'] is None and isinstance(state.get('recent'), list) and
                len(state['recent']) == 1, '离家复验应恰有一段已结束回顾、无在途记录')
        visit = state['recent'][0]
        require(isinstance(visit, dict), '结束片段格式异常')
        started, ended = visit.get('startedAt'), visit.get('endedAt')
        require(type(started) is int and type(ended) is int and 0 < started <= ended == visit.get('cursor') and
                isinstance(visit.get('events'), list), '结束片段缺少有效时间或事件记录')
        binding = db.execute('''SELECT h.fish,h.model_scene,r.name FROM family_home h
                                 JOIN roles r ON r.id=h.fish WHERE h.id=1''').fetchone()
        require((visit.get('roleId'), visit.get('sceneId'), visit.get('roleName')) == binding,
                '结束片段没有沿用原家庭席位和角色身份')
    return {'schemaVersion': 12, 'roleCount': 3, 'userMessages': 1, 'assistantMessages': 1,
            'requestCount': 1, 'pendingOrReplayedRequests': 0, 'samePrivateConversation': True,
            'useOfDailyProfile': False,
            'homeAway': {'setting': 'home.away.v1', 'rows': len(saved), 'format': state['format'],
                         'revision': state['revision'], 'active': state['active'], 'completedVisits': len(state['recent']),
                         'sameFamilyBinding': True, 'elapsedMs': ended - started, 'recordedEvents': len(visit['events'])},
            'source': 'read-only SQLite check of the isolated production install'}


def main():
    require(os.name == 'nt' and ROOT.drive.upper() == 'E:', '请在 Windows 的 E 盘仓库内运行成品验收')
    config = runpy.run_path(str(ROOT / 'tools' / 'package-review.py'))
    archive = config['DIST'] / config['ZIP_NAME']
    runtime = ROOT / 'runtime' / 'CohabitStudio.exe'
    runtime_digest = digest(runtime)
    archive_digest = digest(archive)
    sha_file = config['DIST'] / config['SHA_NAME']
    require(sha_file.read_text(encoding='utf-8').strip() == f'{archive_digest} *{archive.name}', '成品与 SHA-256 文件不一致')
    require(DRIVER.is_file(), '未找到评审版生产窗口验收驱动')
    for directory in (config['WORK'], OUTPUT):
        config['_trial'].make_directory(directory)
    report_file = OUTPUT / 'release-check.json'
    config['checked_path'](report_file, missing=True)
    with tempfile.TemporaryDirectory(prefix='成品 解包核对-', dir=config['WORK']) as temporary:
        work = Path(temporary)
        folder, records, files = unpack(config, archive, work / '重新解压')
        exe = folder / config['EXE_NAME']
        config['check_exe'](exe)
        with exe.open('rb') as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as image:
            config['_trial'].fuse_position(image, config['_trial'].FUSE_RELEASE)
        sandbox = work / '评审访客'
        sandbox.mkdir()
        report_path = work / 'ui.json'
        system = Path(os.environ['SystemRoot'])
        system32 = system / 'System32'
        ps = system32 / 'WindowsPowerShell' / 'v1.0' / 'powershell.exe'
        env = {'SystemRoot': str(system), 'WINDIR': str(system), 'ComSpec': str(system32 / 'cmd.exe'),
               'PATH': os.pathsep.join((str(system32), str(system))), 'HOMEDRIVE': work.drive, 'HOMEPATH': str(work)[2:],
               **dict.fromkeys(('APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP'), str(work))}
        with ThreadingHTTPServer(('127.0.0.1', 0), Provider) as server:
            server.requests = []
            server.daemon_threads = True
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                base = f'http://127.0.0.1:{server.server_address[1]}/v1'
                result = subprocess.run([str(ps), '-NoLogo', '-NoProfile', '-NonInteractive', '-Mta', '-ExecutionPolicy', 'RemoteSigned',
                                         '-File', str(DRIVER), '-Exe', str(exe), '-Sandbox', str(sandbox),
                                         '-Report', str(report_path), '-BaseUrl', base, '-HomeAway'], cwd=work, env=env, timeout=140)
                require(report_path.is_file(), '成品驱动未生成报告')
                window = json.loads(report_path.read_text(encoding='utf-8-sig'))
                if result.returncode or window.get('ok') is not True:
                    print(json.dumps(window, ensure_ascii=False))
                    raise RuntimeError('成品评审实窗未通过')
                require(server.requests == [True], '应当仅有一次匹配的 OpenAI 合成回环请求')
                observed_requests = len(server.requests)
            finally:
                server.shutdown()
                worker.join(timeout=2)
        required = ['fixture-send', AWAY_STEPS[0], 'close-first', 'relaunch', *AWAY_STEPS[1:], 'fixture-readback', 'close-reopen']
        require(window.get('homeAwayEnabled') is True and
                [step['id'] for step in window['steps'] if step['id'] in required and step['status'] == 'passed'] == required,
                '成品报告缺少按顺序通过的离家、重开、回顾或私聊证据')
        recorded_exe = window.get('exe', {}).get('sha256')
        require(isinstance(recorded_exe, str) and recorded_exe.lower() == digest(exe), '实窗报告启动器与当前成品指纹不一致')
        sqlite = audit_db(sandbox)
        require({p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.is_file()} == files, '启动后的包目录出现意外文件')
        require(all(digest(folder / name) == row['sha256'] for name, row in records.items()), '启动后包文件内容改变')
        require(digest(archive) == archive_digest and digest(runtime) == runtime_digest, '成品或原运行时指纹改变')
        report = {'ok': True, 'checkedAt': datetime.now(timezone.utc).isoformat(), 'artifact': archive.name,
                  'bytes': archive.stat().st_size, 'sha256': archive_digest, 'packageFiles': len(files),
                  'freshZipExtraction': True, 'untouchedDistributionAfterTest': True, 'sourceRuntimeUnchanged': True,
                  'windowsCodeSigned': False, 'localWindowsOnly': True, 'syntheticEProfilesOnly': True,
                  'systemClockModified': False, 'provider': 'OpenAI-compatible loopback scripted fixture',
                  'providerRequests': observed_requests, 'productionWindow': window, 'sqlite': sqlite}
        temporary_report = work / 'release-check.json'
        temporary_report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        os.replace(temporary_report, report_file)
    print(json.dumps({key: report[key] for key in ['ok', 'artifact', 'bytes', 'sha256', 'packageFiles', 'providerRequests', 'sqlite']},
                     ensure_ascii=False))


if __name__ == '__main__':
    main()
