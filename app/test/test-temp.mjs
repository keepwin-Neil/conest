import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function removeSilently(dir) {
  try {
    fs.rmSync(dir, {recursive: true, force: true});
  } catch {
    // Ignore transient Windows handle release delays on temp cleanup.
  }
}

export function makeTestTempDir(prefix = 'conest-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.once('exit', () => removeSilently(dir));
  return dir;
}
