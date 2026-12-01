import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export const BASE_UI_FILES = Object.freeze([
  'index.html',
  'app.js',
  'views/chat.js',
  'views/family.js',
  'views/friend-panels.js',
  'views/groups.js',
  'views/maintenance.js',
  'views/memory-social.js',
  'views/runtime.js',
  'views/settings.js',
  'views/study-bili.js',
  'style.css',
  'companion-figure.js',
  'home-theme.css',
  'home-away.js',
  'home-away.css',
  'daily-convergence.js',
  'daily-convergence.css',
  'core-edition.js',
  'core-edition.css',
  'art/home-doorway.webp',
  'art/home-mom.webp',
  'art/home-dragon.webp',
  'art/home-fish.webp',
  'integration-room.js',
  'integration-room.css',
  'integration-art/living.webp',
  'integration-art/kitchen.webp',
  'integration-art/hall.webp',
  'integration-art/daughter.webp',
  'integration-art/bedroom.webp',
  'integration-art/porch.webp',
  'integration-art/bathroom.webp',
  'integration-art/whale.png',
  'integration-pet-art/blue-whale-pet.png',
]);

export const REVIEW_EXTRA_UI_FILES = Object.freeze([
  'review.css',
  'review-recovery.html',
  'review-recovery.js',
  'review-recovery.css',
]);

export const MEDIA_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
]);

export const APP_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

export function buildUiFileMap(extraFiles = []) {
  const map = new Map([...BASE_UI_FILES, ...extraFiles].map(file => ['/' + file, file]));
  map.set('/', 'index.html');
  return map;
}

export function createWebPreferences(preloadPath, {hardened = false} = {}) {
  const base = {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
  if (!hardened) return base;
  return {
    ...base,
    webSecurity: true,
    webviewTag: false,
    spellcheck: false,
    devTools: false,
  };
}

export function lockWindow(win, {hardened = false} = {}) {
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  const events = hardened
    ? ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']
    : ['will-navigate'];
  for (const name of events) {
    win.webContents.on(name, event => event.preventDefault());
  }
}

export function resolveAppResource(url, method, filesMap) {
  if (method !== 'GET') return null;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'cohabit:' ||
      parsed.host !== 'app' ||
      parsed.username ||
      parsed.password ||
      parsed.search
    ) {
      return null;
    }
    return filesMap.get(parsed.pathname) ?? null;
  } catch {
    return null;
  }
}

export function installStaticProtocol({
  protocol,
  session,
  uiRoot,
  filesMap,
  net = null,
  csp = APP_CSP,
  hardened = false,
}) {
  if (hardened) {
    protocol.handle('cohabit', async request => {
      const relative = resolveAppResource(request.url, request.method, filesMap);
      if (!relative) return new Response(null, {status: 404});
      try {
        const file = path.join(uiRoot, relative);
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink()) return new Response(null, {status: 404});
        const bytes = await fs.promises.readFile(file);
        return new Response(bytes, {
          headers: {
            'Content-Type': MEDIA_TYPES.get(path.extname(file)),
            'Content-Security-Policy': csp,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
          },
        });
      } catch {
        return new Response(null, {status: 404});
      }
    });
    const renderer = session.defaultSession;
    renderer.setSpellCheckerEnabled(false);
    renderer.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    renderer.setPermissionCheckHandler(() => false);
    renderer.on('will-download', event => event.preventDefault());
    // Only the main-process Studio can run the explicitly configured model adapter.
    renderer.webRequest.onBeforeRequest((details, callback) =>
      callback({cancel: !resolveAppResource(details.url, details.method, filesMap)})
    );
    return;
  }

  protocol.handle('cohabit', request => {
    const relative = resolveAppResource(request.url, request.method, filesMap);
    return relative
      ? net.fetch(pathToFileURL(path.join(uiRoot, relative)).href)
      : new Response('Not found', {status: 404});
  });
  session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
  session.defaultSession.webRequest.onBeforeRequest((detail, done) =>
    done({cancel: /^(?:https?|wss?|ftp):/i.test(detail.url)})
  );
}
