// SiquiCrafts Photo Booth cloud endpoint (Phase 4b: QR photo delivery).
// Deploy with verify_jwt = false: every route checks its own credentials.
//
//   POST /photobooth/register  Owner signs in once from the booth (Supabase Auth user JWT, must be a SiquiCrafts owner).
//                              Body { name, keyHash }. The booth keeps the key; only its SHA-256 hash is stored.
//   POST /photobooth/upload    Booth key. Body { sessionId, shortCode, tokenHash, expiresAt, jpeg (base64) }.
//   POST /photobooth/revoke    Booth key. Body { sessionId }. Deletes that session's online photo now.
//   POST /photobooth/usage     Booth key. Deletes expired photos, returns storage used and the cap.
//   GET  /photobooth/photo?t=  Public. Token from the QR code. Returns a short-lived download link, never a list.
//
// Customer photos are private: the bucket has no public access and no storage policies; links are signed for
// 10 minutes and only issued for an unexpired token whose hash matches.
import postgres from 'npm:postgres@3.4.5';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const BUCKET = 'photobooth-deliveries';
const MAX_JPEG_BYTES = 3 * 1024 * 1024;
const MAX_EXPIRY_DAYS = 90;
const LINK_SECONDS = 600;

function firstKey(jsonVar: string, legacyVar: string): string {
  try {
    const v = JSON.parse(Deno.env.get(jsonVar) ?? '{}') as Record<string, string>;
    if (v.default) return v.default;
  } catch {
    /* fall through */
  }
  return Deno.env.get(legacyVar) ?? '';
}
const SECRET_KEY = firstKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const PUBLISHABLE_KEY = firstKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');

/** Headers for server-side calls: new secret keys go on apikey only; legacy service_role also as Bearer. */
function adminHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { apikey: SECRET_KEY, ...extra };
  if (!SECRET_KEY.startsWith('sb_secret_')) h.Authorization = `Bearer ${SECRET_KEY}`;
  return h;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-booth-key, x-client-info'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const fail = (status: number, code: string, message: string) => json({ error: code, message }, status);

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const isHex64 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const isText = (s: unknown, min: number, max: number): s is string => typeof s === 'string' && s.length >= min && s.length <= max;

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function boothFromKey(req: Request): Promise<{ id: string } | null> {
  const key = req.headers.get('x-booth-key') ?? '';
  if (key.length < 32 || key.length > 128) return null;
  const rows = await sql`update photobooth.booths set last_seen_at = now()
    where key_hash = ${await sha256Hex(key)} and revoked_at is null returning id`;
  return rows[0] ? { id: rows[0].id as string } : null;
}

async function removeObjects(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: paths })
  });
  if (!r.ok) throw new Error(`storage delete failed: ${r.status}`);
}

/** Deletes expired photos (all booths), a batch at a time. */
async function purgeExpired(): Promise<void> {
  const rows = await sql`select id, object_path from photobooth.deliveries
    where deleted_at is null and expires_at < now() order by expires_at limit 100`;
  if (rows.length === 0) return;
  await removeObjects(rows.map((r) => r.object_path as string).filter(Boolean));
  await sql`update photobooth.deliveries set deleted_at = now(), bytes = 0 where id in ${sql(rows.map((r) => r.id as string))}`;
}

async function usage(): Promise<{ usedBytes: number; capBytes: number }> {
  const [u] = await sql`select coalesce(sum(bytes), 0)::bigint as used from photobooth.deliveries where deleted_at is null`;
  const [c] = await sql`select storage_cap_bytes from photobooth.settings where id = 1`;
  return { usedBytes: Number(u.used), capBytes: Number(c?.storage_cap_bytes ?? 314572800) };
}

async function register(req: Request): Promise<Response> {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return fail(401, 'sign_in_required', 'Sign in with a SiquiCrafts owner account.');
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: PUBLISHABLE_KEY, Authorization: auth } });
  if (!u.ok) return fail(401, 'sign_in_required', 'Sign in with a SiquiCrafts owner account.');
  const user = (await u.json()) as { id?: string };
  if (!user.id) return fail(401, 'sign_in_required', 'Sign in with a SiquiCrafts owner account.');
  const owner = await sql`select 1 from public.siquicraft_owners where user_id = ${user.id}`;
  if (owner.length === 0) return fail(403, 'not_owner', 'This account is not a SiquiCrafts owner.');
  const body = (await req.json().catch(() => null)) as { name?: unknown; keyHash?: unknown } | null;
  if (!body || !isText(body.name, 2, 80) || !isHex64(body.keyHash)) return fail(400, 'invalid', 'Booth name or key is missing.');
  const [row] = await sql`insert into photobooth.booths (name, key_hash, created_by)
    values (${body.name}, ${body.keyHash}, ${user.id}) returning id, name`;
  return json({ boothId: row.id, name: row.name });
}

async function upload(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again in Photo Delivery.');
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || !isText(b.sessionId, 8, 64) || !isText(b.shortCode, 4, 12) || !isHex64(b.tokenHash) || typeof b.jpeg !== 'string' || typeof b.expiresAt !== 'string') {
    return fail(400, 'invalid', 'Upload is missing information.');
  }
  const expires = new Date(b.expiresAt);
  if (Number.isNaN(expires.getTime()) || expires.getTime() > Date.now() + MAX_EXPIRY_DAYS * 86400_000) return fail(400, 'invalid', 'Expiry date is not allowed.');
  if (expires.getTime() <= Date.now()) return fail(410, 'expired', 'This link has already expired.');
  let bytes: Uint8Array;
  try {
    bytes = b64ToBytes(b.jpeg);
  } catch {
    return fail(400, 'invalid', 'Photo data is damaged.');
  }
  if (bytes.length < 100 || bytes.length > MAX_JPEG_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) return fail(400, 'invalid', 'Only JPEG photos up to 3 MB are accepted.');

  await purgeExpired();
  const existing = await sql`select id, object_path, bytes, deleted_at from photobooth.deliveries where booth_id = ${booth.id} and session_id = ${b.sessionId}`;
  if (existing[0]?.deleted_at) return fail(410, 'deleted', 'This session was already removed from the cloud.');
  const { usedBytes, capBytes } = await usage();
  const replacing = Number(existing[0]?.bytes ?? 0);
  if (usedBytes - replacing + bytes.length > capBytes) return fail(507, 'storage_full', 'Online photo storage is full. Older photos are deleted as they expire.');

  const id = (existing[0]?.id as string | undefined) ?? crypto.randomUUID();
  const path = `booth/${booth.id}/${id}.jpg`;
  const up = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'Cache-Control': 'no-store' }),
    body: bytes
  });
  if (!up.ok) return fail(502, 'storage_error', 'The photo could not be stored. The booth will try again.');
  await sql`insert into photobooth.deliveries (id, booth_id, session_id, short_code, token_hash, object_path, bytes, expires_at, uploaded_at)
    values (${id}, ${booth.id}, ${b.sessionId}, ${b.shortCode}, ${b.tokenHash}, ${path}, ${bytes.length}, ${expires}, now())
    on conflict (booth_id, session_id) do update set object_path = excluded.object_path, bytes = excluded.bytes,
      token_hash = excluded.token_hash, expires_at = excluded.expires_at, uploaded_at = now()`;
  return json({ ok: true, ...(await usage()) });
}

async function revoke(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected.');
  const b = (await req.json().catch(() => null)) as { sessionId?: unknown } | null;
  if (!b || !isText(b.sessionId, 8, 64)) return fail(400, 'invalid', 'Session is missing.');
  const rows = await sql`select id, object_path from photobooth.deliveries
    where booth_id = ${booth.id} and session_id = ${b.sessionId} and deleted_at is null`;
  if (rows[0]) {
    await removeObjects([rows[0].object_path as string].filter(Boolean));
    await sql`update photobooth.deliveries set deleted_at = now(), bytes = 0 where id = ${rows[0].id}`;
  }
  return json({ ok: true });
}

async function boothUsage(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected.');
  await purgeExpired();
  return json(await usage());
}

async function photo(url: URL): Promise<Response> {
  const t = url.searchParams.get('t') ?? '';
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(t)) return fail(404, 'not_found', 'This link is not valid.');
  const rows = await sql`select id, short_code, object_path, expires_at, uploaded_at, deleted_at from photobooth.deliveries where token_hash = ${await sha256Hex(t)}`;
  const d = rows[0];
  // Unknown tokens and not-yet-uploaded photos look the same, so a link cannot be used to probe for sessions.
  if (!d || !d.uploaded_at) return json({ status: 'not_ready' });
  if (d.deleted_at || new Date(d.expires_at as string).getTime() < Date.now()) return json({ status: 'expired' });
  const name = `SiquiCrafts-${d.short_code}.jpg`;
  const s = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${d.object_path}`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn: LINK_SECONDS })
  });
  if (!s.ok) return fail(502, 'storage_error', 'Please try again in a moment.');
  const { signedURL } = (await s.json()) as { signedURL: string };
  const view = `${SUPABASE_URL}/storage/v1${signedURL}`;
  await sql`update photobooth.deliveries set downloads = downloads + 1, last_download_at = now() where id = ${d.id}`;
  return json({
    status: 'ready',
    shortCode: d.short_code,
    expiresAt: d.expires_at,
    viewUrl: view,
    downloadUrl: `${view}&download=${encodeURIComponent(name)}`,
    fileName: name
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  const route = url.pathname.replace(/^.*\/photobooth/, '') || '/';
  try {
    if (req.method === 'GET' && route === '/photo') return await photo(url);
    if (req.method === 'POST' && route === '/register') return await register(req);
    if (req.method === 'POST' && route === '/upload') return await upload(req);
    if (req.method === 'POST' && route === '/revoke') return await revoke(req);
    if (req.method === 'POST' && route === '/usage') return await boothUsage(req);
    return fail(404, 'not_found', 'Not found');
  } catch (e) {
    console.error(e);
    return fail(500, 'server_error', 'Something went wrong. Please try again.');
  }
});
