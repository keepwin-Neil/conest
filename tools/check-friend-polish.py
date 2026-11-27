"""Windows UI polish check: compare the frozen friend package UI and current source UI in isolated libraries."""
from __future__ import annotations

from hashlib import file_digest
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
from uuid import uuid4
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
FILENAME = 'CoNest-0.27.0-friends-test.1-win-x64.zip'
ARCHIVE = ROOT / 'release' / 'friends-0.27.0-test.1-dist' / FILENAME
OUTPUT = ROOT / 'preview' / 'friend-ui-polish'
PREFIX = 'CoNest-Friends/resources/app/'


def extract_app(stage):
    checked = set()
    with ZipFile(ARCHIVE) as archive:
        for entry in archive.infolist():
            if entry.is_dir() or not entry.filename.startswith(PREFIX):
                continue
            rel = PurePosixPath(entry.filename.removeprefix(PREFIX))
            name = rel.as_posix().casefold()
            if rel.is_absolute() or '..' in rel.parts or name in checked or ':' in name or '\\' in name:
                raise RuntimeError('压缩包路径不符合冻结版本清单。')
            checked.add(name)
            output = stage.joinpath(*rel.parts)
            output.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, output.open('xb') as dest:
                shutil.copyfileobj(source, dest)


def launch(staged_app, profile, phase, logs):
    system = Path(os.environ['SystemRoot'])
    target = ROOT / 'runtime' / 'CohabitStudio.exe'
    profile.mkdir(parents=True, exist_ok=True)
    temp = profile / '.temp'
    temp.mkdir(exist_ok=True)
    env = {
        'SystemRoot': str(system), 'WINDIR': str(system),
        'PATH': os.pathsep.join((str(system / 'System32'), str(system))),
        'LOCALAPPDATA': str(profile), 'APPDATA': str(profile), 'USERPROFILE': str(profile),
        'TEMP': str(temp), 'TMP': str(temp),
        'CONEST_REVIEW_VERIFY': '1', 'CONEST_FRIEND_POLISH_PHASE': phase,
        'ELECTRON_ENABLE_LOGGING': '1',
    }
    command = [str(target), str(staged_app)]
    logfile = logs / (phase + '.log')
    with logfile.open('wb') as log:
        result = subprocess.run(command, cwd=staged_app, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=45)
    report = profile / (phase + '.json')
    if result.returncode or not report.is_file():
        raise RuntimeError(f'窗口验收 {phase!r} 退出 {result.returncode}。日志：{logfile}')
    value = json.loads(report.read_text(encoding='utf-8'))
    if value.get('ok') is not True or value.get('phase') != phase:
        raise RuntimeError(f'窗口验收 {phase!r} 报告不一致。')
    return value


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    run_dir = OUTPUT / ('run-' + uuid4().hex[:10])
    run_dir.mkdir()
    with ARCHIVE.open('rb') as archive:
        digest = file_digest(archive, 'sha256').hexdigest()
    expected = (ARCHIVE.parent / (ARCHIVE.name + '.sha256')).read_text(encoding='ascii').split()[0]
    if digest != expected or digest != 'b25a56a6108a79384b8f4cca4fa08df4233b7e89c6f8739eabeb2c5d1f6a62d5':
        raise RuntimeError('原朋友测试包指纹与留档不一致。')
    print(f'实窗记录：{run_dir}', flush=True)
    with tempfile.TemporaryDirectory(prefix='friend-polish-', dir=OUTPUT) as folder:
        stage = Path(folder)
        resources = stage / 'resources'
        app = resources / 'app'
        tools = resources / 'tools'
        tools.mkdir(parents=True)
        extract_app(app)
        shutil.copyfile(ROOT/'tools'/'verify-friend-polish-window.mjs', tools/'verify-review-window.mjs')
        profiles = resources / 'profiles' / 'verify-review'
        profile_a = profiles / 'test-previous-ui'
        profile_b = profiles / 'test-polished-ui'
        baseline = launch(app, profile_a, 'baseline', run_dir)
        for name in ('app.js', 'review.css', 'home-theme.css'):
            shutil.copyfile(ROOT/'app'/'ui'/name, app/'ui'/name)
        first = launch(app, profile_b, 'first', run_dir)
        reopen = launch(app, profile_b, 'reopen', run_dir)
        for profile, prefix in ((profile_a, 'before'), (profile_b, 'after')):
            for part in ('home', 'chat'):
                shutil.copyfile(profile/(part+'.png'), run_dir/(prefix+'-'+part+'.png'))
        shutil.copyfile(profile_b/'home-now.png', run_dir/'home-now.png')
        def counts(profile, phase):
            return json.loads((profile/('counts-'+phase+'.json')).read_text(encoding='utf-8'))
        after_counts = counts(profile_b, 'first')
        before_counts = counts(profile_a, 'baseline')
        assert first['conversationId'] == reopen['conversationId']
        assert first['storyId'] == reopen['storyId'] and reopen['draftCount'] == 2
        report = {'ok':True, 'releaseSha256':digest, 'newZipPublished':False, 'before':before_counts, 'after':after_counts,
                  'sourceWindowChecks':[baseline, first, reopen]}
        (run_dir/'ui-polish.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n',encoding='utf-8')
        print(json.dumps(report,ensure_ascii=False),flush=True)


if __name__ == '__main__':
    main()
