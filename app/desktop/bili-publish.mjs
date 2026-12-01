import https from 'node:https';
import {createHash, randomInt} from 'node:crypto';
import {BiliPublisher} from '../core/bili-publish.mjs';
import {videoPage} from '../core/bili-view.mjs';

const api = 'https://api.bilibili.com';
const paths = {
  account: '/x/web-interface/nav',
  video: '/x/web-interface/view',
  comment: '/x/v2/reply/add',
  danmaku: '/x/v2/dm/post',
};
const id = value =>
  typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)
    ? value
    : Number.isSafeInteger(value) && value > 0
      ? String(value)
      : null;
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// This isolated-world probe only reports a yes/no gate; no page fields go to a provider.
function publishPageClear() {
  if (document.visibilityState !== 'visible' || document.querySelectorAll('video').length !== 1) return false;
  const video = document.querySelector('video'),
    rect = video.getBoundingClientRect();
  if (!video.checkVisibility({opacityProperty: true, visibilityProperty: true}) || rect.width < 8 || rect.height < 8)
    return false;
  const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2,
    y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
  if (document.elementFromPoint(x, y) !== video) return false;
  const roots = [document];
  let checked = 0;
  for (const root of roots)
    for (const el of root.querySelectorAll('*')) {
      if (++checked > 18000) return false;
      if (el.shadowRoot) roots.push(el.shadowRoot);
      if (
        !el.matches(
          'iframe,object,embed,dialog,[role=dialog],input[type=password],input[autocomplete=one-time-code],[class*="geetest"],[class*="captcha"],[class*="login-panel"],[class*="login-dialog"]'
        )
      )
        continue;
      const r = el.getBoundingClientRect();
      if (
        r.width &&
        r.height &&
        r.right > 0 &&
        r.bottom > 0 &&
        r.left < innerWidth &&
        r.top < innerHeight &&
        el.checkVisibility({opacityProperty: true, visibilityProperty: true})
      )
        return false;
    }
  return true;
}
async function clearWindow(wc) {
  let timeout;
  try {
    const clear = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(1017, [{code: '(' + publishPageClear.toString() + ')()'}]),
      new Promise(resolve => {
        timeout = setTimeout(() => resolve(false), 4000);
      }),
    ]);
    if (clear !== true) throw Error('请由主人核对登录、验证框和视频页面。');
  } finally {
    clearTimeout(timeout);
  }
}
async function credentials(ses) {
  const cookies = await ses.cookies.get({url: api + '/'}),
    values = {};
  for (const name of ['SESSDATA', 'DedeUserID', 'bili_jct']) {
    const found = cookies.filter(c => c.name === name);
    if (
      found.length !== 1 ||
      typeof found[0].value !== 'string' ||
      !/^[\x21-\x7e]{1,4096}$/.test(found[0].value) ||
      /[;,"\\]/.test(found[0].value)
    )
      throw Error('请由主人在角色窗口完成登录，再重新准备。');
    values[name] = found[0].value;
  }
  if (!id(values.DedeUserID) || !/^[a-f0-9]{32}$/i.test(values.bili_jct)) throw Error('无法核实当前登录资料。');
  return {
    accountId: values.DedeUserID,
    csrf: values.bili_jct,
    secret: values.SESSDATA,
    binding: fingerprint(values),
    header: Object.entries(values)
      .map(([k, val]) => k + '=' + val)
      .join('; '),
  };
}

// The destination is chosen by native code. There is no renderer-supplied URL,
// credential, method, body, transport override, redirect following or HTTP retry.
function platformRequest(request, operation, {cookie, referer, bvid, form, atWire}) {
  const url = new URL(paths[operation], api);
  if (operation === 'video') url.searchParams.set('bvid', bvid);
  const body = form?.toString();
  const headers = {Accept: 'application/json', 'Accept-Encoding': 'identity', Referer: referer, Cookie: cookie};
  if (body !== undefined)
    Object.assign(headers, {
      Origin: 'https://www.bilibili.com',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
    });
  return new Promise((resolve, reject) => {
    let done = false,
      timer;
    const finish = (fn, value) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        fn(value);
      }
    };
    const req = request(
      url,
      {
        method: body === undefined ? 'GET' : 'POST',
        agent: false,
        headers,
        maxHeaderSize: 16384,
        rejectUnauthorized: true,
      },
      res => {
        if (res.statusCode !== 200 || !/^application\/json\b/i.test(res.headers['content-type'] || '')) {
          res.destroy();
          finish(reject, Error('没有可核对的平台 JSON 回执。'));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', chunk => {
          size += chunk.length;
          if (size > 2 * 1024 * 1024) {
            req.destroy(Error('回执过大。'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('aborted', () => finish(reject, Error('平台回执中断。')));
        res.on('error', () => finish(reject, Error('无法读取平台回执。')));
        res.on('end', () => {
          try {
            finish(resolve, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            finish(reject, Error('无法核对平台回执。'));
          }
        });
      }
    );
    timer = setTimeout(() => req.destroy(Error('平台核对超时。')), 12000);
    req.on('error', () => finish(reject, Error('平台连接中断或未能建立。')));
    req.once('socket', socket => {
      const write = () => {
        if (done || req.destroyed || !socket.authorized) throw Error('连接已失效。');
        req.end(body);
      };
      const ready = async () => {
        try {
          if (!socket.authorized) throw Error('无法核对平台身份。');
          if (atWire) await atWire(write, () => !done && !req.destroyed && socket.authorized);
          else write();
        } catch {
          req.destroy(Error('本次准备或发送已停止。'));
        }
      };
      if (socket.secureConnecting || !socket.authorized) socket.once('secureConnect', ready);
      else void ready();
    });
  });
}
function confirmedComment(data, intent) {
  const r = data?.reply,
    receiptId = id(r?.rpid_str) || id(r?.rpid);
  if (
    !r ||
    !receiptId ||
    id(data.rpid_str ?? data.rpid) !== receiptId ||
    id(r.oid) !== intent.aid ||
    (id(r.mid) ?? id(r.member?.mid)) !== intent.accountId ||
    Number(r.type) !== 1 ||
    ![0, '0'].includes(r.root) ||
    ![0, '0'].includes(r.parent) ||
    r.content?.message !== intent.text
  )
    return null;
  if (r.member?.mid !== undefined && id(r.member.mid) !== intent.accountId) return null;
  return receiptId;
}
function outcome(payload, intent) {
  if (!payload || payload.code !== 0) {
    // Only explicit unauthenticated/CSRF rejections release the external-effect lock.
    return {state: [-101, -111].includes(payload?.code) ? 'rejected' : 'unknown'};
  }
  const data = payload.data;
  if (!data || typeof data !== 'object') return {state: 'unknown'};
  let receiptId;
  if (intent.kind === 'comment') receiptId = confirmedComment(data, intent);
  else {
    // A DM receipt is used only on the direct response to our own signed-in
    // request. If the server supplies extra attribution it must not contradict it.
    const correlations = [
      ['oid', intent.cid],
      ['cid', intent.cid],
      ['mid', intent.accountId],
      ['aid', intent.aid],
      ['bvid', intent.bvid],
      ['msg', intent.text],
      ['progress', String(intent.atMs)],
    ];
    if (correlations.some(([k, v]) => data[k] !== undefined && String(data[k]) !== v)) return {state: 'unknown'};
    receiptId = id(data.dmid_str) || id(data.dmid);
  }
  return receiptId ? {state: 'confirmed', receiptId} : {state: 'unknown'};
}

export function createBiliPublishAdapter(windows, readBinding, request = https.request) {
  function current(args) {
    const entry = windows.assertCurrent(args),
      wc = entry.win.webContents,
      page = videoPage(wc.getURL()),
      clip = readBinding(args.roleId);
    if (
      !page ||
      wc.isDestroyed() ||
      wc.isLoadingMainFrame() ||
      entry.mode !== 'watch' ||
      wc.session !== entry.ses ||
      clip?.mode !== 'watch' ||
      ['roleId', 'windowId', 'epoch', 'evidenceId'].some(k => clip[k] !== args[k]) ||
      page.bvid !== clip.bvid ||
      page.part !== clip.part
    )
      throw Error('窗口、分集、控制权或片段已变化，请重新核对。');
    return {entry, wc, page, clip};
  }
  async function verifyPage(args) {
    const {wc} = current(args);
    if (
      (await windows.verifyClipForPublish({
        roleId: args.roleId,
        windowId: args.windowId,
        epoch: args.epoch,
        evidenceId: args.evidenceId,
      })) !== true
    )
      throw Error('片段取样见证已失效。');
    await clearWindow(wc);
    current(args);
  }
  async function localAccount(args) {
    const {entry, page} = current(args);
    const auth = await credentials(entry.ses);
    current(args);
    if (args.text.includes(auth.secret) || args.text.includes(auth.csrf)) throw Error('待发送文字包含登录凭据。');
    const settings = {cookie: auth.header, referer: page.url, bvid: page.bvid};
    return {auth, page, settings};
  }
  async function resolve(args, {auth, page, settings}) {
    const account = await platformRequest(request, 'account', settings);
    current(args);
    if (account?.code !== 0 || account.data?.isLogin !== true || id(account.data?.mid) !== auth.accountId)
      throw Error('登录账号未能通过平台核对。');
    const info = await platformRequest(request, 'video', settings),
      resolved = current(args),
      clip = resolved.clip;
    if (resolved.page.url !== page.url) throw Error('视频或分集已经变化。');
    const meta = info?.data,
      parts = Array.isArray(meta?.pages) ? meta.pages.filter(r => r.page === page.part) : [];
    if (info?.code !== 0 || meta?.bvid !== page.bvid || !id(meta?.aid) || parts.length !== 1 || !id(parts[0].cid))
      throw Error('平台未能确认当前视频及分集目标。');
    return {
      roleId: args.roleId,
      windowId: args.windowId,
      epoch: args.epoch,
      evidenceId: args.evidenceId,
      bvid: page.bvid,
      part: page.part,
      fromMs: clip.fromMs,
      toMs: clip.toMs,
      accountId: auth.accountId,
      aid: id(meta.aid),
      cid: id(parts[0].cid),
      sessionBinding: auth.binding,
    };
  }
  return {
    async inspect(args) {
      await verifyPage(args);
      return resolve(args, await localAccount(args));
    },
    async publish(intent, arm) {
      const {auth, settings} = await localAccount(intent);
      const form =
        intent.kind === 'comment'
          ? new URLSearchParams({
              type: '1',
              oid: intent.aid,
              root: '0',
              parent: '0',
              message: intent.text,
              plat: '1',
              csrf: auth.csrf,
            })
          : new URLSearchParams({
              type: '1',
              oid: intent.cid,
              aid: intent.aid,
              bvid: intent.bvid,
              msg: intent.text,
              progress: String(intent.atMs),
              pool: '0',
              color: '16777215',
              fontsize: '25',
              mode: '1',
              rnd: String(Date.now() * 1000 + randomInt(1000)),
              csrf: auth.csrf,
            });
      const payload = await platformRequest(request, intent.kind, {
        ...settings,
        form,
        atWire: async (write, connected) => {
          // Re-resolve platform identity and both target IDs after the POST TLS
          // socket is ready. No HTTP headers or body have been written yet.
          const live = await localAccount(intent);
          if (!connected() || live.auth.binding !== auth.binding) throw Error('登录资料或连接已变化。');
          const binding = await resolve(intent, live);
          await verifyPage(intent);
          const fresh = await credentials(current(intent).entry.ses);
          const {clip} = current(intent);
          if (
            !connected() ||
            fresh.binding !== binding.sessionBinding ||
            clip.bvid !== binding.bvid ||
            clip.part !== binding.part ||
            clip.fromMs !== binding.fromMs ||
            clip.toMs !== binding.toMs ||
            !arm(binding)
          )
            throw Error('本次发送凭据已失效。');
          write();
        },
      });
      return outcome(payload, intent);
    },
  };
}

export function createBiliPublisher(studio, windows, {readBinding}) {
  if (typeof readBinding !== 'function') throw Error('缺少本机片段核对入口。');
  return new BiliPublisher(studio, createBiliPublishAdapter(windows, readBinding));
}
