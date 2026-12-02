import path from 'node:path';

export const PET_ALLOWED_PATHS = Object.freeze(['/', '/index.html', '/pet.html']);

const PET_MEDIA_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.woff2', 'font/woff2'],
]);

export function buildPetAssetMap(root, target) {
  if (target?.source === 'web-dist' && target.filesMap?.has('/pet.html')) {
    const map = new Map();
    for (const [pathname, relative] of target.filesMap) {
      const mime = PET_MEDIA_TYPES.get(path.extname(relative).toLowerCase());
      if (mime) map.set(`cohabit://pets${pathname}`, [path.join(target.uiRoot, relative), mime]);
    }
    return {files: map, entryUrl: 'cohabit://pets/pet.html'};
  }
  return {
    files: new Map([
      ['cohabit://pets/index.html', [path.join(root, 'ui', 'pets.html'), 'text/html; charset=utf-8']],
      ['cohabit://pets/pets.js', [path.join(root, 'ui', 'pets.js'), 'text/javascript; charset=utf-8']],
      ['cohabit://pets/pets.css', [path.join(root, 'ui', 'pets.css'), 'text/css; charset=utf-8']],
      [
        'cohabit://pets/companion-figure.js',
        [path.join(root, 'ui', 'companion-figure.js'), 'text/javascript; charset=utf-8'],
      ],
      [
        'cohabit://pets/integration-pet-art/blue-whale-pet.png',
        [path.join(root, 'ui', 'integration-pet-art', 'blue-whale-pet.png'), 'image/png'],
      ],
    ]),
    entryUrl: 'cohabit://pets/index.html',
  };
}

export function isAllowedPetDevUrl(rawUrl, devOrigin, wsOrigin) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:') return parsed.origin === devOrigin;
    if (parsed.protocol === 'ws:') return parsed.origin === wsOrigin;
    return !/^(?:https?|wss?|ftp):$/i.test(parsed.protocol);
  } catch {
    return false;
  }
}

export function petBounds(saved, displays) {
  const available = displays.filter(
    d =>
      [d.workArea.x, d.workArea.y, d.workArea.width, d.workArea.height].every(Number.isFinite) &&
      d.workArea.width > 0 &&
      d.workArea.height > 0
  );
  if (!available.length) throw Error('当前没有可用的屏幕工作区。');
  const display = available.find(d => String(d.id) === String(saved?.displayId)) || available[0],
    area = display.workArea;
  const width = Math.min(480, area.width),
    height = Math.min(300, area.height);
  const x = Number.isFinite(saved?.x) ? saved.x : area.x + area.width - width - 16;
  const y = Number.isFinite(saved?.y) ? saved.y : area.y + area.height - height - 16;
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))),
    width: Math.floor(width),
    height: Math.floor(height),
    displayId: display.id,
  };
}

export function ownedFrame(event, window, host, {allowedOrigin = null, allowedPaths = ['/', '/index.html']} = {}) {
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame
  )
    return false;
  try {
    const url = new URL(event.senderFrame.url);
    if (allowedOrigin && url.origin === allowedOrigin) {
      return allowedPaths.includes(url.pathname) && !url.search;
    }
    return url.protocol === 'cohabit:' && url.host === host && allowedPaths.includes(url.pathname) && !url.search;
  } catch {
    return false;
  }
}

export function petProjection(studio) {
  const db = studio.db,
    home = studio.family.record(),
    mode = db.setting('family.lastMode', 'preview') === 'model' ? 'model' : 'preview';
  const members = home
    ? studio.family.members(home).map(m => ({
        id: m.id,
        key: m.key,
        name: m.name,
        ready: m.ready,
        paused: m.paused,
        busy: [...studio.jobs.values()].some(j => j.roleId === m.id),
      }))
    : [];
  const scene = home?.[mode],
    active = studio.family.active?.sceneId === scene ? studio.family.active : null;
  return {
    mode,
    members,
    needsSetup: !home,
    speakerId: active?.speaker?.id || null,
    paused: !!db.runtime.control('platform', 'all').paused,
    roomStopped:
      !!scene && (studio.family.groups.space(scene).state !== 'active' || !!db.runtime.control('scene', scene).paused),
    restricted:
      !!db.recoveryStatus()?.isolated ||
      !!db.turnOrderStatus().externalBlocked ||
      !!db.withdrawals.status().blocked ||
      !!db.setting('offline.profile'),
  };
}
