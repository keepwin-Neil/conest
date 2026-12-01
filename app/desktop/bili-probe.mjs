// Numeric observation is the default. Separate explicit capture reads only the
// media element's own pixels; window, form, subtitle and audio tracks are never read.
export async function samplePlayback({op = 'observe', token = null} = {}) {
  const key = Symbol.for('cohabit.private.clip-witness'),
    prior = globalThis[key];
  if (['check', 'wait', 'release'].includes(op)) {
    if (!prior || prior.token !== token) return {ok: false};
    if (op === 'release') {
      prior.close();
      return {ok: true};
    }
    if (op === 'wait') {
      await prior.ended;
      return {ok: false};
    }
    const ok = prior.check();
    if (!ok) prior.close();
    return {ok};
  }
  const capture = op === 'capture' && typeof token === 'string' && token.length === 36;
  if (op !== 'observe' && !capture) return {ok: false};
  if (capture) prior?.close();
  const videos = document.querySelectorAll('video');
  if (videos.length !== 1) return {ok: false, reason: 'video'};
  const v = videos[0],
    src = v.currentSrc,
    begin = v.currentTime,
    started = performance.now();
  const first = v.getVideoPlaybackQuality?.().totalVideoFrames;
  const rectVisible = r =>
    r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const sensitive =
    'iframe,object,embed,dialog,[role="dialog"],input[type="password"],input[autocomplete="one-time-code"],[class*="geetest"],[class*="captcha"],[class*="login-panel"],[class*="login-dialog"]';
  const testedRoots = new Set(),
    layers = new Set();
  let reason = 'playback',
    changes;
  const observeRoot = root =>
    changes?.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open', 'type', 'src'],
    });
  const points = () => {
    const r = v.getBoundingClientRect(),
      l = Math.max(0, r.left),
      t = Math.max(0, r.top),
      w = Math.min(innerWidth, r.right) - l,
      h = Math.min(innerHeight, r.bottom) - t;
    if (w < 8 || h < 8) return [];
    return [
      [0.5, 0.5],
      [0.3, 0.3],
      [0.7, 0.3],
      [0.3, 0.7],
      [0.7, 0.7],
    ].map(([x, y]) => [l + w * x, t + h * y]);
  };
  const intersects = (r, dots) => dots.some(([x, y]) => x >= r.left && x < r.right && y >= r.top && y < r.bottom);
  const hasPaint = p =>
    p.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
    p.backgroundImage !== 'none' ||
    p.boxShadow !== 'none' ||
    p.filter !== 'none' ||
    p.backdropFilter !== 'none' ||
    ['borderTopWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRightWidth'].some(k => parseFloat(p[k]) > 0);
  const visiblePseudo = (e, pseudo) => {
    const p = getComputedStyle(e, pseudo);
    return (
      !['none', 'normal'].includes(p.content) &&
      p.display !== 'none' &&
      p.visibility !== 'hidden' &&
      p.opacity !== '0' &&
      (p.content !== '""' || hasPaint(p))
    );
  };
  const visiblePlayer = () => {
    if (!v.checkVisibility({opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true}))
      return false;
    let opacity = 1;
    for (let e = v; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      opacity *= Number(s.opacity);
      if (opacity < 0.98 || s.filter !== 'none' || s.maskImage !== 'none' || s.clipPath !== 'none') return false;
      // A parent's background is behind its child; a generated box (including
      // pointer-transparent ::after) can paint on top of the entire video.
      if (visiblePseudo(e, '::before') || visiblePseudo(e, '::after')) return false;
    }
    return true;
  };
  const painted = (e, dots) => {
    if (e === v || e.contains(v) || !intersects(e.getBoundingClientRect(), dots)) return false;
    const s = getComputedStyle(e);
    if (s.pointerEvents !== 'none' || !e.checkVisibility({opacityProperty: true, visibilityProperty: true}))
      return false;
    // Hit testing ignores pointer-transparent content. A plain, unpainted
    // wrapper is common in the real player. Inspect its children separately.
    layers.add(e);
    if (!['DIV', 'SPAN', 'SECTION', 'MAIN', 'ASIDE', 'ARTICLE', 'P', 'UL', 'LI'].includes(e.tagName)) return true;
    if (hasPaint(s)) return true;
    if (visiblePseudo(e, '::before') || visiblePseudo(e, '::after')) return true;
    for (const n of e.childNodes)
      if (n.nodeType === 3) {
        const range = document.createRange();
        range.selectNodeContents(n);
        if ([...range.getClientRects()].some(r => intersects(r, dots))) return true;
      }
    return false;
  };
  const exposed = () => {
    const dots = points();
    return (
      dots.length &&
      visiblePlayer() &&
      dots.every(([x, y]) => document.elementFromPoint(x, y) === v) &&
      ![...layers].some(e => e.isConnected && painted(e, dots))
    );
  };
  const clear = () => {
    if (
      document.visibilityState !== 'visible' ||
      !v.isConnected ||
      v.paused ||
      v.ended ||
      v.seeking ||
      v.readyState < 2 ||
      v.currentSrc !== src ||
      !v.videoWidth ||
      !v.videoHeight
    )
      return false;
    const r = v.getBoundingClientRect();
    if (!rectVisible(r) || !exposed()) {
      reason = 'covered';
      return false;
    }
    const roots = [document],
      dots = points();
    let seen = 0;
    layers.clear();
    for (let i = 0; i < roots.length; i++)
      for (const e of roots[i].querySelectorAll('*')) {
        if (++seen > 18000) return false;
        if (e.shadowRoot) {
          roots.push(e.shadowRoot);
          if (!testedRoots.has(e.shadowRoot)) {
            testedRoots.add(e.shadowRoot);
            observeRoot(e.shadowRoot);
          }
        }
        if (painted(e, dots)) {
          reason = 'covered';
          return false;
        }
        if (!e.matches(sensitive)) continue;
        const z = e.getBoundingClientRect(),
          style = getComputedStyle(e);
        if (!rectVisible(z) || style.visibility === 'hidden' || style.display === 'none') continue;
        if (e.matches('iframe,object,embed')) {
          if (z.left < r.right && z.right > r.left && z.top < r.bottom && z.bottom > r.top) {
            reason = 'verification';
            return false;
          }
        } else {
          reason = 'verification';
          return false;
        }
      }
    return true;
  };
  if (!Number.isFinite(first) || !clear()) return {ok: false, reason};
  let interrupted = false,
    onInvalid = () => {};
  const invalidate = () => {
    interrupted = true;
    onInvalid();
  };
  const events = ['seeking', 'emptied', 'pause', 'ended', 'ratechange'];
  for (const event of events) v.addEventListener(event, invalidate);
  document.addEventListener('visibilitychange', invalidate);
  let raf;
  changes = new MutationObserver(records => {
    if (records.length > 300) {
      reason = 'covered';
      invalidate();
      return;
    }
    const dots = points();
    for (const record of records) {
      if (capture && record.type === 'attributes' && record.target.matches(sensitive)) {
        reason = 'verification-change';
        invalidate();
        return;
      }
      if (record.type === 'attributes' && painted(record.target, dots)) {
        reason = 'covered';
        invalidate();
        return;
      }
      if (record.type === 'childList')
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node.nodeType === 1 && (node.matches(sensitive) || node.querySelector(sensitive))) {
            reason = 'verification-change';
            invalidate();
            return;
          }
          if (node.nodeType === 1 && node.isConnected) {
            const children = node.querySelectorAll('*');
            if (
              children.length > 2048 ||
              painted(node, dots) ||
              Array.from(children).some(child => painted(child, dots))
            ) {
              reason = 'covered';
              invalidate();
              return;
            }
          }
        }
    }
    if (!exposed()) {
      reason = 'covered';
      invalidate();
    }
  });
  observeRoot(document);
  for (const root of testedRoots) observeRoot(root);
  const frame = () => {
    if (!exposed()) {
      reason = 'covered';
      invalidate();
    } else if (!interrupted) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  // Chromium can throttle animation callbacks independently of video decoding.
  // CSSOM changes do not emit DOM mutation records.
  const timer = setInterval(() => {
    if (!exposed()) {
      reason = 'covered';
      invalidate();
    }
  }, 40);
  let retained = false;
  const cleanup = () => {
    clearInterval(timer);
    cancelAnimationFrame(raf);
    changes.disconnect();
    for (const event of events) v.removeEventListener(event, invalidate);
    document.removeEventListener('visibilitychange', invalidate);
  };
  try {
    const samples = [];
    for (let i = 0; i < (capture ? 6 : 4); i++) {
      await new Promise(r => setTimeout(r, capture ? 340 : 500));
      if (interrupted || !clear()) return {ok: false, reason};
      if (capture) {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 144;
        const ctx = canvas.getContext('2d', {alpha: false}),
          factor = Math.min(256 / v.videoWidth, 144 / v.videoHeight);
        try {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 256, 144);
          ctx.drawImage(
            v,
            (256 - v.videoWidth * factor) / 2,
            (144 - v.videoHeight * factor) / 2,
            v.videoWidth * factor,
            v.videoHeight * factor
          );
          samples.push({at: v.currentTime, png: canvas.toDataURL('image/png')});
        } catch {
          return {ok: false, reason: 'media-access'};
        }
      }
    }
    const result = {
      ok: true,
      from: begin,
      to: v.currentTime,
      elapsed: performance.now() - started,
      frames: v.getVideoPlaybackQuality().totalVideoFrames - first,
    };
    if (capture) {
      let end,
        lifetime,
        closed = false;
      const ended = new Promise(resolve => {
        end = resolve;
      });
      const close = () => {
        if (closed) return;
        closed = true;
        interrupted = true;
        clearTimeout(lifetime);
        cleanup();
        if (globalThis[key]?.token === token) delete globalThis[key];
        end();
      };
      globalThis[key] = {token, ended, close, check: () => !interrupted && clear()};
      onInvalid = close;
      lifetime = setTimeout(close, 120000);
      retained = true;
      result.samples = samples;
    }
    return result;
  } finally {
    if (!retained) cleanup();
  }
}
