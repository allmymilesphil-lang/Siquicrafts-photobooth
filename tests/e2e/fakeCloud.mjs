// Test-only stand-in for the SiquiCrafts cloud (Supabase Auth + the `photobooth` Edge Function).
// Implements the same routes and checks as cloud/supabase/functions/photobooth/index.ts, in memory.
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function startFakeCloud({ capBytes = 300 * 1024 * 1024, owner = { email: 'owner@example.com', password: 'cloud-password-1' } } = {}) {
  const state = { booths: [], deliveries: new Map(), objects: new Map(), capBytes, offline: false, requests: [] };
  const used = () => [...state.deliveries.values()].filter((d) => !d.deletedAt).reduce((a, d) => a + d.bytes, 0);
  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(body));
    };
    if (state.offline) return req.socket.destroy();
    const url = new URL(req.url, 'http://x');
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
    const b = booth();
    if (!b) return send(401, { error: 'booth_not_connected', message: 'This booth is not connected.' });
    if (route === '/upload') {
      const bytes = Buffer.from(body.jpeg, 'base64');
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return send(400, { error: 'invalid', message: 'Only JPEG photos up to 3 MB are accepted.' });
      const key = `${b.id}/${body.sessionId}`;
      const prev = state.deliveries.get(key);
      if (prev?.deletedAt) return send(410, { error: 'deleted', message: 'This session was already removed from the cloud.' });
      if (used() - (prev?.bytes ?? 0) + bytes.length > state.capBytes) return send(507, { error: 'storage_full', message: 'Online photo storage is full.' });
      const d = { id: prev?.id ?? randomUUID(), sessionId: body.sessionId, shortCode: body.shortCode, tokenHash: body.tokenHash, expiresAt: body.expiresAt, bytes: bytes.length, deletedAt: null };
      state.deliveries.set(key, d);
      state.objects.set(d.id, body.jpeg);
      return send(200, { ok: true, usedBytes: used(), capBytes: state.capBytes });
    }
    if (route === '/revoke') {
      const d = state.deliveries.get(`${b.id}/${body.sessionId}`);
      if (d && !d.deletedAt) {
        d.deletedAt = new Date().toISOString();
        d.bytes = 0;
        state.objects.delete(d.id);
      }
      return send(200, { ok: true });
    }
    if (route === '/usage') return send(200, { usedBytes: used(), capBytes: state.capBytes });
    send(404, { error: 'not_found', message: 'Not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, state, owner, close: () => new Promise((r) => server.close(r)) };
}
