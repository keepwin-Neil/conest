import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const mode = process.argv[2] || 'default';
const testDir = path.resolve('test');
const all = readdirSync(testDir)
  .filter(name => name.endsWith('.test.mjs'))
  .sort();
const legacyFile = path.join(testDir, 'legacy-tests.txt');
const legacy = new Set(
  readFileSync(legacyFile, 'utf8')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))
);

const files = (mode === 'all' ? all : all.filter(name => !legacy.has(name))).map(name => path.join('test', name));

console.log(`[tests] mode=${mode} files=${files.length} legacy=${mode === 'all' ? 0 : legacy.size}`);
const result = spawnSync(process.execPath, ['--test', ...files], {stdio: 'inherit'});
process.exit(result.status ?? 1);
