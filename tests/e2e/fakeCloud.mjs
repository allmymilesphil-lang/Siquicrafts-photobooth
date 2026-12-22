// Test-only stand-in for the SiquiCrafts cloud (Supabase Auth + the `photobooth` Edge Function).
// Implements the same routes and checks as cloud/supabase/functions/photobooth/index.ts, in memory.
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function startFakeCloud({ capBytes = 300 * 1024 * 1024, owner = { email: 'owner@example.com', password: 'cloud-password-1' } } = {}) {
  const state = { booths: [], deliveries: new Map(), objects: new Map(), capBytes, offline: false, requests: [], catalogs: new Map(), assets: new Map(), passes: [], sales: new Map(), printOrders: [], credits: [], customerNames: new Map(), payCodes: [] };
  const used = () => [...state.deliveries.values()].filter((d) => !d.deletedAt).reduce((a, d) => a + d.bytes, 0);
  const server = createServer(async (req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-booth-key, x-client-info'
    };
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...cors });
      res.end(JSON.stringify(body));
    };
    if (state.offline) return req.socket.destroy();
    if (req.method === 'OPTIONS') {
      res.writeHead(200, cors);
      return res.end('ok');
    }
    const url = new URL(req.url, 'http://x');
    const base = `http://${req.headers.host}`;
    if (url.pathname.startsWith('/storage/v1/object/public/photobooth-app/')) {
      const a = [...state.assets.values()].find((x) => url.pathname.endsWith(x.path));
      if (!a) return send(404, { error: 'not_found' });
      res.writeHead(200, { 'Content-Type': a.mime, ...cors });
      return res.end(a.bytes);
    }
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    state.requests.push(`${req.method} ${url.pathname}`);
    const booth = () => state.booths.find((b) => b.keyHash === sha(req.headers['x-booth-key'] ?? '') && !b.revoked);
    if (url.pathname === '/auth/v1/token') {
      if (body.email === owner.email && body.password === owner.password) return send(200, { access_token: 'owner-jwt' });
      return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
    }
    const route = url.pathname.replace('/functions/v1/photobooth', '');
    if (route === '/register') {
      if (req.headers.authorization !== 'Bearer owner-jwt') return send(401, { error: 'sign_in_required', message: 'Sign in with a SiquiCrafts owner account.' });
      const b = { id: randomUUID(), name: body.name, keyHash: body.keyHash, revoked: false };
      state.booths.push(b);
      return send(200, { boothId: b.id, name: b.name });
    }
    if (route === '/photo') {
      const d = [...state.deliveries.values()].find((x) => x.tokenHash === sha(url.searchParams.get('t') ?? ''));
      if (!d) return send(200, { status: 'not_ready' });
      if (d.deletedAt || new Date(d.expiresAt) < new Date()) return send(200, { status: 'expired' });
      return send(200, { status: 'ready', shortCode: d.shortCode, expiresAt: d.expiresAt, viewUrl: `data:image/jpeg;base64,${state.objects.get(d.id)}`, downloadUrl: '#', fileName: `SiquiCrafts-${d.shortCode}.jpg` });
    }
    const latest = () => [...state.catalogs.values()].sort((x, y) => (x.at < y.at ? 1 : -1))[0] ?? null;
    const checkDesign = (d) => {
      if (!d || typeof d !== 'object' || typeof d.templateId !== 'string') return 'Choose a design.';
      if (!(latest()?.catalog.templates ?? []).some((t) => t.id === d.templateId)) return 'This design is no longer available. Please choose another one.';
      return null;
    };
    const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
    const photoFor = (p) => {
      const d = [...state.deliveries.values()].find((x) => x.boothId === p.boothId && x.sessionId === p.sessionId);
      if (!d) return { status: 'not_ready' };
      if (d.deletedAt) return { status: 'expired' };
      return { status: 'ready', shortCode: d.shortCode, expiresAt: d.expiresAt, viewUrl: `data:image/jpeg;base64,${state.objects.get(d.id)}`, downloadUrl: '#', fileName: `SiquiCrafts-${d.shortCode}.jpg` };
    };
    if (route === '/app/catalog' && req.method === 'GET') return send(200, { catalog: latest()?.catalog ?? null });
    if (route === '/pass' && req.method === 'POST') {
      const err = checkDesign(body.design);
      if (err) return send(400, { error: 'invalid', message: err });
      const token = randomBytes(18).toString('base64url');
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const code = [...randomBytes(6)].map((v) => A[v % A.length]).join('');
      const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
      state.passes.push({ tokenHash: sha(token), code, design: body.design, expiresAt, usedAt: null, boothId: null, sessionId: null });
      return send(200, { token, code, expiresAt });
    }
    if (route === '/pass' && req.method === 'PUT') {
      const p = TOKEN_RE.test(body.token ?? '') && state.passes.find((x) => x.tokenHash === sha(body.token));
      if (!p) return send(404, { error: 'not_found', message: 'This pass is not valid.' });
      const err = checkDesign(body.design);
      if (err) return send(400, { error: 'invalid', message: err });
      if (p.usedAt) return send(409, { error: 'locked', message: 'This pass was already used or has expired.' });
      p.design = body.design;
      return send(200, { ok: true, expiresAt: p.expiresAt });
    }
    if (route === '/pass' && req.method === 'GET') {
      const t = url.searchParams.get('t') ?? '';
      const p = TOKEN_RE.test(t) && state.passes.find((x) => x.tokenHash === sha(t));
      if (!p) return send(404, { error: 'not_found', message: 'This pass is not valid.' });
      return send(200, { status: p.usedAt ? 'used' : 'ready', code: p.code, design: p.design, expiresAt: p.expiresAt, photo: p.usedAt ? photoFor(p) : null });
    }
    const b = booth();
    if (!b) return send(401, { error: 'booth_not_connected', message: 'This booth is not connected.' });
    if (route === '/upload') {
      const bytes = Buffer.from(body.jpeg, 'base64');
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return send(400, { error: 'invalid', message: 'Only JPEG photos up to 3 MB are accepted.' });
      const key = `${b.id}/${body.sessionId}`;
      const prev = state.deliveries.get(key);
      if (prev?.deletedAt) return send(410, { error: 'deleted', message: 'This session was already removed from the cloud.' });
      if (used() - (prev?.bytes ?? 0) + bytes.length > state.capBytes) return send(507, { error: 'storage_full', message: 'Online photo storage is full.' });
      if (/^[0-9a-f]{64}$/.test(body.passTokenHash ?? '')) {
        const p = state.passes.find((x) => x.tokenHash === body.passTokenHash && (!x.boothId || x.boothId === b.id));
        if (p) Object.assign(p, { usedAt: p.usedAt ?? new Date().toISOString(), sessionId: body.sessionId, boothId: b.id });
      }
      const d = { id: prev?.id ?? randomUUID(), boothId: b.id, sessionId: body.sessionId, shortCode: body.shortCode, tokenHash: body.tokenHash, expiresAt: body.expiresAt, bytes: bytes.length, deletedAt: null };
      state.deliveries.set(key, d);
      state.objects.set(d.id, body.jpeg);
      if (typeof body.gif === 'string' && body.gif.startsWith('R0lGOD')) state.objects.set(`${d.id}.gif`, body.gif);
      return send(200, { ok: true, usedBytes: used(), capBytes: state.capBytes });
    }
    if (route === '/sales') {
      if (!Array.isArray(body.sales) || body.sales.length > 100) return send(400, { error: 'invalid', message: 'Send 1 to 100 sales.' });
      for (const x of body.sales) {
        const p = /^[0-9a-f]{64}$/.test(x.passTokenHash ?? '') ? state.passes.find((y) => y.tokenHash === x.passTokenHash) : null;
        state.sales.set(`${b.id}/${x.sessionId}`, { ...x, boothId: b.id, userId: p?.userId ?? null });
      }
      return send(200, { saved: body.sales.length });
    }
    // Own-photo print orders (tests push { id, orderNo, productName, qty, status, customerName, total, paid, createdAt, strip } into state.printOrders).
    if (route === '/print-orders') {
      const open = state.printOrders.filter((o) => ['received', 'printing', 'ready'].includes(o.status));
      return send(200, { orders: open.map(({ strip, ...o }) => ({ ...o, hasStrip: !!strip })) });
    }
    if (route === '/print-orders/file') {
      const o = state.printOrders.find((x) => x.id === body.id);
      if (!o || !o.strip) return send(404, { error: 'no_strip', message: 'This order has no single strip file.' });
      return send(200, { mime: 'image/png', data: o.strip });
    }
    if (route === '/print-orders/status') {
      const o = state.printOrders.find((x) => x.id === body.id && ['received', 'printing', 'ready'].includes(x.status));
      if (!o || !['printing', 'ready'].includes(body.status)) return send(409, { error: 'closed', message: 'This order was cancelled or closed in SiquiCrafts Studio.' });
      o.status = body.status;
      return send(200, { status: o.status });
    }
    // SiquiCrafts credits (tests add passes with a userId and push { userId, kind, amount, ref } into state.credits).
    if (route.startsWith('/credits/')) {
      const bal = (u) => state.credits.filter((x) => x.userId === u).reduce((a, x) => a + x.amount, 0);
      const net = (ref) => state.credits.filter((x) => x.ref === ref).reduce((a, x) => a + x.amount, 0);
      if (route === '/credits/paid') {
        const ids = (body.sessionIds ?? []).filter((x) => typeof x === 'string');
        return send(200, { paid: ids.map((id) => ({ sessionId: id, centavos: Math.round(-net(`${b.id}:${id}`) * 100) })).filter((x) => x.centavos > 0) });
      }
      if (route === '/credits/refund') {
        const ref = `${b.id}:${body.sessionId}`;
        const first = state.credits.find((x) => x.ref === ref);
        if (!first) return send(200, { balance: null, refunded: 0 });
        const back = -net(ref);
        if (back > 0) state.credits.push({ userId: first.userId, kind: 'refund', amount: back, ref });
        return send(200, { balance: bal(first.userId), refunded: Math.max(back, 0) });
      }
      let p;
      if (body.payCodeHash) {
        // Personal pay code: works until it expires, and pays one session only.
        const k = state.payCodes.find((x) => x.codeHash === body.payCodeHash);
        const ref = route === '/credits/spend' ? `${b.id}:${body.sessionId}` : null;
        if (!k) return send(404, { error: 'no_account', message: 'This pay code is not known. Ask the guest to open Pay at the booth again.' });
        if (k.usedRef && k.usedRef !== ref) return send(409, { error: 'code_used', message: 'This pay code was already used. Ask the guest for a new one.' });
        if (!k.usedRef && Date.parse(k.expiresAt) <= Date.now()) return send(410, { error: 'code_expired', message: 'This pay code has expired. Ask the guest to tap Get a new code.' });
        if (ref && bal(k.userId) >= body.amountCentavos / 100) k.usedRef = ref;
        p = { userId: k.userId };
      } else {
        p = /^[0-9a-f]{64}$/.test(body.passTokenHash ?? '') && state.passes.find((x) => x.tokenHash === body.passTokenHash && (!x.boothId || x.boothId === b.id));
        if (!p || !p.userId) return send(404, { error: 'no_account', message: 'This Session Pass was made without signing in, so there are no credits to use.' });
      }
      if (route === '/credits/balance') return send(200, { balance: bal(p.userId), name: state.customerNames.get(p.userId) ?? null });
      if (route === '/credits/spend') {
        const ref = `${b.id}:${body.sessionId}`;
        const amount = body.amountCentavos / 100;
        if (net(ref) < 0) return send(200, { balance: bal(p.userId), charged: -net(ref) });
        if (bal(p.userId) < amount) return send(409, { error: 'not_enough', message: `Not enough credits: ${bal(p.userId)} left, this session is ${amount}.` });
        state.credits.push({ userId: p.userId, kind: 'spend', amount: -amount, ref });
        return send(200, { balance: bal(p.userId), charged: amount });
      }
    }
    if (route === '/revoke') {
      const d = state.deliveries.get(`${b.id}/${body.sessionId}`);
      if (d && !d.deletedAt) {
        d.deletedAt = new Date().toISOString();
        d.bytes = 0;
        state.objects.delete(d.id);
        state.objects.delete(`${d.id}.gif`);
      }
      return send(200, { ok: true });
    }
    if (route === '/app/assets') {
      const list = (body.sha256 ?? []).filter((x) => /^[0-9a-f]{64}$/.test(x));
      const urls = {};
      for (const h of list) {
        const a = state.assets.get(`${b.id}/${h}`);
        if (a) urls[h] = `${base}/storage/v1/object/public/photobooth-app/${a.path}`;
      }
      return send(200, { missing: list.filter((h) => !urls[h]), urls });
    }
    if (route === '/app/asset') {
      const bytes = Buffer.from(body.data ?? '', 'base64');
      if (sha(bytes) !== body.sha256) return send(400, { error: 'invalid', message: 'Image check failed. Please try again.' });
      const path = `booth/${b.id}/${body.sha256}.${body.mime === 'image/png' ? 'png' : 'jpg'}`;
      state.assets.set(`${b.id}/${body.sha256}`, { path, mime: body.mime, bytes });
      return send(200, { url: `${base}/storage/v1/object/public/photobooth-app/${path}` });
    }
    if (route === '/app/catalog' && req.method === 'POST') {
      const prefix = `${base}/storage/v1/object/public/photobooth-app/booth/${b.id}/`;
      const urls = [];
      const walk = (v, key = '') => {
        if (typeof v === 'string' && (key === 'url' || key === 'previewUrl' || key === 'asset')) urls.push(v);
        else if (Array.isArray(v)) v.forEach((x) => walk(x, key === 'assetUrls' ? 'asset' : ''));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, key === 'assetUrls' ? 'asset' : k);
      };
      walk(body.catalog);
      if (body.catalog?.version !== 1 || urls.some((u) => !u.startsWith(prefix))) return send(400, { error: 'invalid', message: 'The design list is not valid.' });
      state.catalogs.set(b.id, { catalog: body.catalog, at: new Date().toISOString() });
      return send(200, { ok: true, publishedAt: new Date().toISOString() });
    }
    if (route === '/pass/claim') {
      let p;
      if (TOKEN_RE.test(body.token ?? '')) p = state.passes.find((x) => x.tokenHash === sha(body.token));
      else if (/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(body.code ?? '')) p = state.passes.find((x) => x.code === body.code && !x.usedAt);
      if (!p) return send(404, { error: 'not_found', message: 'Pass not found.' });
      if (p.usedAt) return send(409, { error: 'used', message: 'This pass was already used.' });
      p.boothId = b.id;
      return send(200, { tokenHash: p.tokenHash, design: p.design });
    }
    if (route === '/usage') return send(200, { usedBytes: used(), capBytes: state.capBytes });
    send(404, { error: 'not_found', message: 'Not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, state, owner, close: () => new Promise((r) => server.close(r)) };
}
