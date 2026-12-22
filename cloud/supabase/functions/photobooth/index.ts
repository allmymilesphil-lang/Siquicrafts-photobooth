// SiquiCrafts Photo Booth cloud endpoint (Phase 4b: QR photo delivery).
// Deploy with verify_jwt = false: every route checks its own credentials.
//
//   POST /photobooth/register  Owner signs in once from the booth (Supabase Auth user JWT, must be a SiquiCrafts owner).
//                              Body { name, keyHash }. The booth keeps the key; only its SHA-256 hash is stored.
//   POST /photobooth/upload    Booth key. Body { sessionId, shortCode, tokenHash, expiresAt, jpeg (base64), gif? (base64 moving clip) }.
//   POST /photobooth/revoke    Booth key. Body { sessionId }. Deletes that session's online photo now.
//   POST /photobooth/usage     Booth key. Deletes expired photos, returns storage used and the cap.
//   GET  /photobooth/photo?t=  Public. Token from the QR code. Returns a short-lived download link, never a list.
//
// Customer app (Phase 5):
//   GET  /photobooth/app/catalog  Public. Designs and sticker packs the booth published (no photos, no personal data).
//   POST /photobooth/app/assets   Booth key. Body { sha256: [] }. Which published images are missing.
//   POST /photobooth/app/asset    Booth key. Body { sha256, mime, data (base64) }. Stores a design or sticker image.
//   POST /photobooth/app/catalog  Booth key. Body { catalog }. Replaces this booth's catalog.
//   POST /photobooth/pass         Public. Body { design }. Creates a Session Pass; returns its token and code once.
//   PUT  /photobooth/pass         Public. Body { token, design }. Changes the design before it is used.
//   GET  /photobooth/pass?t=      Public. The pass's design and, after the session, its download link.
//   POST /photobooth/pass/claim   Booth key. Body { token } or { code }. Returns the design to the booth.
//   GET  /photobooth/me/passes    Signed-in customer (Authorization: Bearer <user JWT>). Their own passes and photos.
//   (POST /pass with a signed-in customer's Authorization header saves the pass to their account.)
//   POST /photobooth/me/passes/delete  Signed-in customer. Body { code }. Deletes their own pass that hasn't been used.
//   POST /photobooth/me/passes/pay  Signed-in customer. Body { code }. Pays the booth session made with their own pass
//                                 from their credits, at the price the booth sent (photobooth.sales). Once per session.
//   POST /photobooth/credits/paid Booth key. Body { sessionIds }. Which of this booth's sessions the guest paid with
//                                 credits (amount in centavos), so the booth shows them as paid.
//   POST /photobooth/me/paycode   Signed-in customer. A new pay code (8 letters, works 5 minutes, one at a time) for
//                                 paying a booth session with credits. Only its SHA-256 hash is stored; no personal data.
//
// Booth sales (SiquiCrafts Studio):
//   POST /photobooth/sales        Booth key. Body { sales: [...] } (1 to 100). Upserts one record per session: product,
//                                 price, paid or not, event. No photos or personal details. A sale made with a signed-in
//                                 customer's Session Pass is linked to their account.
//
// Own-photo print orders from the customer app (printed at the booth):
//   POST /photobooth/print-orders         Booth key. Open strip orders the booth can print (product format booth = true;
//                                         received, confirmed, printing, ready), oldest first: order number,
//                                         customer name, product, sheets, status, paid. No phone or email.
//   POST /photobooth/print-orders/file    Booth key. Body { id }. The order's single strip image (base64) for printing.
//   POST /photobooth/print-orders/status  Booth key. Body { id, status: printing | ready }.
//
// Customer photos are private: the bucket has no public access and no storage policies; links are signed for
// 10 minutes and only issued for an unexpired token whose hash matches.
import postgres from 'npm:postgres@3.4.5';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const BUCKET = 'photobooth-deliveries';
const MAX_JPEG_BYTES = 3 * 1024 * 1024;
/** Optional moving clip (boomerang GIF) stored next to the photo as <id>.gif. */
const MAX_GIF_BYTES = 4 * 1024 * 1024;
const clipOf = (jpgPath: string) => jpgPath.replace(/\.jpg$/, '.gif');
const withClips = (paths: string[]) => paths.flatMap((p) => [p, clipOf(p)]);
const MAX_EXPIRY_DAYS = 90;
const LINK_SECONDS = 600;
const APP_BUCKET = 'photobooth-app';
const PASS_DAYS = 7;
const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const MAX_CATALOG_CHARS = 2_000_000;
const MAX_DESIGN_CHARS = 20_000;
/** At most this many new passes in 10 minutes, across everyone (keeps the free plan safe from abuse). */
const PASS_BURST = 300;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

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
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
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
  await removeObjects(withClips(rows.map((r) => r.object_path as string).filter(Boolean)));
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

/** The signed-in SiquiCrafts customer, if the request carries a valid user token. */
async function userFromAuth(req: Request): Promise<string | null> {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ') || auth.length > 4096) return null;
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: PUBLISHABLE_KEY, Authorization: auth } });
  if (!u.ok) return null;
  const user = (await u.json().catch(() => ({}))) as { id?: string };
  return typeof user.id === 'string' ? user.id : null;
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
  // The moving clip is a bonus: one that is damaged or too big is skipped and the photo is stored anyway.
  let gif: Uint8Array | null = null;
  if (typeof b.gif === 'string' && b.gif.length > 0) {
    try {
      const g = b64ToBytes(b.gif);
      if (g.length > 100 && g.length <= MAX_GIF_BYTES && g[0] === 0x47 && g[1] === 0x49 && g[2] === 0x46 && g[3] === 0x38) gif = g;
    } catch {
      gif = null;
    }
  }

  await purgeExpired();
  const existing = await sql`select id, object_path, bytes, deleted_at from photobooth.deliveries where booth_id = ${booth.id} and session_id = ${b.sessionId}`;
  if (existing[0]?.deleted_at) return fail(410, 'deleted', 'This session was already removed from the cloud.');
  const { usedBytes, capBytes } = await usage();
  const replacing = Number(existing[0]?.bytes ?? 0);
  if (gif && usedBytes - replacing + bytes.length + gif.length > capBytes) gif = null; // keep room for photos first
  if (usedBytes - replacing + bytes.length > capBytes) return fail(507, 'storage_full', 'Online photo storage is full. Older photos are deleted as they expire.');

  const id = (existing[0]?.id as string | undefined) ?? crypto.randomUUID();
  const path = `booth/${booth.id}/${id}.jpg`;
  const up = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'Cache-Control': 'no-store' }),
    body: bytes
  });
  if (!up.ok) return fail(502, 'storage_error', 'The photo could not be stored. The booth will try again.');
  let stored = bytes.length;
  if (gif) {
    const g = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${clipOf(path)}`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'image/gif', 'x-upsert': 'true', 'Cache-Control': 'no-store' }),
      body: gif
    });
    if (g.ok) stored += gif.length;
  }
  await sql`insert into photobooth.deliveries (id, booth_id, session_id, short_code, token_hash, object_path, bytes, expires_at, uploaded_at)
    values (${id}, ${booth.id}, ${b.sessionId}, ${b.shortCode}, ${b.tokenHash}, ${path}, ${stored}, ${expires}, now())
    on conflict (booth_id, session_id) do update set object_path = excluded.object_path, bytes = excluded.bytes,
      token_hash = excluded.token_hash, expires_at = excluded.expires_at, uploaded_at = now()`;
  if (isHex64(b.passTokenHash)) {
    // The guest's Session Pass now shows this session's photo in the app.
    await sql`update photobooth.passes set used_at = coalesce(used_at, now()), session_id = ${b.sessionId}, booth_id = ${booth.id}
      where token_hash = ${b.passTokenHash} and (booth_id is null or booth_id = ${booth.id})`;
  }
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
    await removeObjects(withClips([rows[0].object_path as string].filter(Boolean)));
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

/** Signed links for the moving clip, or nothing when this session has no clip. */
async function clipLinks(jpgPath: string, shortCode: string): Promise<Record<string, string>> {
  const s = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${clipOf(jpgPath)}`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn: LINK_SECONDS })
  });
  if (!s.ok) return {};
  const { signedURL } = (await s.json()) as { signedURL: string };
  const view = `${SUPABASE_URL}/storage/v1${signedURL}`;
  const name = `SiquiCrafts-${shortCode}-clip.gif`;
  return { clipUrl: view, clipDownloadUrl: `${view}&download=${encodeURIComponent(name)}`, clipFileName: name };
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
    fileName: name,
    ...(await clipLinks(d.object_path as string, d.short_code as string))
  });
}


/* ---------------- Customer app (Phase 5) ---------------- */

const publicUrl = (path: string) => `${SUPABASE_URL}/storage/v1/object/public/${APP_BUCKET}/${path}`;

async function latestCatalog(): Promise<{ boothId: string; catalog: Record<string, unknown> } | null> {
  const rows = await sql`select c.booth_id, c.catalog from photobooth.catalogs c join photobooth.booths b on b.id = c.booth_id
    where b.revoked_at is null order by c.published_at desc limit 1`;
  return rows[0] ? { boothId: rows[0].booth_id as string, catalog: rows[0].catalog as Record<string, unknown> } : null;
}

async function appCatalog(): Promise<Response> {
  const c = await latestCatalog();
  if (!c) return json({ catalog: null });
  return new Response(JSON.stringify({ catalog: c.catalog }), {
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' }
  });
}

async function appAssets(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected.');
  const b = (await req.json().catch(() => null)) as { sha256?: unknown } | null;
  const list = Array.isArray(b?.sha256) ? (b!.sha256 as unknown[]).filter(isHex64).slice(0, 500) : [];
  const rows = list.length ? await sql`select sha256, object_path from photobooth.app_assets where booth_id = ${booth.id} and sha256 in ${sql(list)}` : [];
  const have = new Map(rows.map((r) => [r.sha256 as string, publicUrl(r.object_path as string)]));
  return json({ missing: list.filter((x) => !have.has(x)), urls: Object.fromEntries(have) });
}

async function appAsset(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected.');
  const b = (await req.json().catch(() => null)) as { sha256?: unknown; mime?: unknown; data?: unknown } | null;
  if (!b || !isHex64(b.sha256) || (b.mime !== 'image/png' && b.mime !== 'image/jpeg') || typeof b.data !== 'string') return fail(400, 'invalid', 'Image is missing.');
  let bytes: Uint8Array;
  try {
    bytes = b64ToBytes(b.data);
  } catch {
    return fail(400, 'invalid', 'Image data is damaged.');
  }
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (bytes.length > MAX_ASSET_BYTES || (b.mime === 'image/png' ? !png : !jpg)) return fail(400, 'invalid', 'Only PNG or JPEG images up to 5 MB.');
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
  if (digest !== b.sha256) return fail(400, 'invalid', 'Image check failed. Please try again.');
  const [u] = await sql`select coalesce(sum(bytes), 0)::bigint as used from photobooth.app_assets`;
  const [c] = await sql`select app_assets_cap_bytes from photobooth.settings where id = 1`;
  if (Number(u.used) + bytes.length > Number(c?.app_assets_cap_bytes ?? 104857600)) return fail(507, 'storage_full', 'Storage for app designs is full.');
  const path = `booth/${booth.id}/${b.sha256}.${b.mime === 'image/png' ? 'png' : 'jpg'}`;
  const up = await fetch(`${SUPABASE_URL}/storage/v1/object/${APP_BUCKET}/${path}`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': b.mime, 'x-upsert': 'true', 'Cache-Control': 'public, max-age=31536000, immutable' }),
    body: bytes
  });
  if (!up.ok) return fail(502, 'storage_error', 'The image could not be stored. Please try again.');
  await sql`insert into photobooth.app_assets (booth_id, sha256, object_path, bytes) values (${booth.id}, ${b.sha256}, ${path}, ${bytes.length})
    on conflict (booth_id, sha256) do update set object_path = excluded.object_path, bytes = excluded.bytes`;
  return json({ url: publicUrl(path) });
}

async function appPublish(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected.');
  const raw = await req.text();
  if (raw.length > MAX_CATALOG_CHARS) return fail(413, 'too_large', 'Too many designs to publish at once.');
  const b = (() => {
    try {
      return JSON.parse(raw) as { catalog?: Record<string, unknown> };
    } catch {
      return null;
    }
  })();
  const cat = b?.catalog;
  if (!cat || cat.version !== 1 || !Array.isArray(cat.templates)) return fail(400, 'invalid', 'The design list is not valid.');
  // Only images this booth published may be referenced, so the catalog cannot point guests elsewhere.
  const prefix = `${SUPABASE_URL}/storage/v1/object/public/${APP_BUCKET}/booth/${booth.id}/`;
  const urls: string[] = [];
  const walk = (v: unknown, key = ''): void => {
    if (typeof v === 'string' && (key === 'url' || key === 'previewUrl' || key === 'asset')) urls.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key === 'assetUrls' ? 'asset' : ''));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, key === 'assetUrls' ? 'asset' : k);
  };
  walk(cat);
  if (urls.some((u) => !u.startsWith(prefix))) return fail(400, 'invalid', 'The design list points to images that were not published.');
  await sql`insert into photobooth.catalogs (booth_id, catalog, published_at) values (${booth.id}, ${sql.json(cat)}, now())
    on conflict (booth_id) do update set catalog = excluded.catalog, published_at = now()`;
  return json({ ok: true, publishedAt: new Date().toISOString() });
}

/** Light shape check; the booth checks the design fully against its own design rules when the pass is scanned. */
function checkDesign(d: unknown, catalog: Record<string, unknown> | null): string | null {
  if (!d || typeof d !== 'object') return 'Design is missing.';
  const x = d as Record<string, unknown>;
  if (JSON.stringify(x).length > MAX_DESIGN_CHARS) return 'Design is too large.';
  if (typeof x.templateId !== 'string') return 'Choose a design.';
  const templates = (catalog?.templates ?? []) as { id: string }[];
  if (!templates.some((t) => t.id === x.templateId)) return 'This design is no longer available. Please choose another one.';
  if (x.stickers !== undefined && (!Array.isArray(x.stickers) || x.stickers.length > 13)) return 'Too many stickers.';
  for (const k of ['customerName', 'personalMessage']) if (x[k] !== undefined && (typeof x[k] !== 'string' || (x[k] as string).length > 160)) return 'Text is too long.';
  return null;
}

function randomCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return [...b].map((v) => CODE_ALPHABET[v % CODE_ALPHABET.length]).join('');
}
function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function purgePasses(): Promise<void> {
  await sql`delete from photobooth.passes where expires_at < now() - interval '1 day'`;
}

async function createPass(req: Request): Promise<Response> {
  const b = (await req.json().catch(() => null)) as { design?: unknown } | null;
  const cat = await latestCatalog();
  const err = checkDesign(b?.design, cat?.catalog ?? null);
  if (err) return fail(400, 'invalid', err);
  const [n] = await sql`select count(*)::int as n from photobooth.passes where created_at > now() - interval '10 minutes'`;
  if (Number(n.n) >= PASS_BURST) return fail(429, 'busy', 'Many guests are designing right now. Please try again in a few minutes.');
  await purgePasses();
  const userId = await userFromAuth(req);
  const token = randomToken();
  const expires = new Date(Date.now() + PASS_DAYS * 86400_000);
  for (let i = 0; i < 8; i++) {
    const code = randomCode();
    try {
      await sql`insert into photobooth.passes (token_hash, code, design, expires_at, user_id) values (${await sha256Hex(token)}, ${code}, ${sql.json(b!.design as Record<string, unknown>)}, ${expires}, ${userId})`;
      return json({ token, code, expiresAt: expires.toISOString() });
    } catch (e) {
      if (!String(e).includes('passes_active_code_idx')) throw e;
    }
  }
  return fail(503, 'busy', 'Please try again.');
}

async function updatePass(req: Request): Promise<Response> {
  const b = (await req.json().catch(() => null)) as { token?: unknown; design?: unknown } | null;
  if (!b || typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(b.token)) return fail(404, 'not_found', 'This pass is not valid.');
  const cat = await latestCatalog();
  const err = checkDesign(b.design, cat?.catalog ?? null);
  if (err) return fail(400, 'invalid', err);
  const rows = await sql`update photobooth.passes set design = ${sql.json(b.design as Record<string, unknown>)}, updated_at = now()
    where token_hash = ${await sha256Hex(b.token)} and used_at is null and expires_at > now() returning expires_at`;
  if (!rows[0]) return fail(409, 'locked', 'This pass was already used or has expired.');
  return json({ ok: true, expiresAt: rows[0].expires_at });
}

/** Signed download link for a session's photo (same rules as /photo). */
async function photoFor(boothId: string | null, sessionId: string | null): Promise<Record<string, unknown> | null> {
  if (!boothId || !sessionId) return null;
  const rows = await sql`select id, short_code, object_path, expires_at, uploaded_at, deleted_at from photobooth.deliveries where booth_id = ${boothId} and session_id = ${sessionId}`;
  const d = rows[0];
  if (!d || !d.uploaded_at) return { status: 'not_ready' };
  if (d.deleted_at || new Date(d.expires_at as string).getTime() < Date.now()) return { status: 'expired' };
  const name = `SiquiCrafts-${d.short_code}.jpg`;
  const s = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${d.object_path}`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn: LINK_SECONDS })
  });
  if (!s.ok) return { status: 'not_ready' };
  const { signedURL } = (await s.json()) as { signedURL: string };
  const view = `${SUPABASE_URL}/storage/v1${signedURL}`;
  return { status: 'ready', shortCode: d.short_code, expiresAt: d.expires_at, viewUrl: view, downloadUrl: `${view}&download=${encodeURIComponent(name)}`, fileName: name, ...(await clipLinks(d.object_path as string, d.short_code as string)) };
}

async function getPass(url: URL): Promise<Response> {
  const t = url.searchParams.get('t') ?? '';
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(t)) return fail(404, 'not_found', 'This pass is not valid.');
  const rows = await sql`select code, design, expires_at, claimed_at, booth_id, session_id, used_at from photobooth.passes where token_hash = ${await sha256Hex(t)}`;
  const p = rows[0];
  if (!p) return fail(404, 'not_found', 'This pass is not valid.');
  if (!p.used_at && new Date(p.expires_at as string).getTime() < Date.now()) return json({ status: 'expired' });
  return json({
    status: p.used_at ? 'used' : 'ready',
    code: p.code,
    design: p.design,
    expiresAt: p.expires_at,
    photo: p.used_at ? await photoFor(p.booth_id as string | null, p.session_id as string | null) : null
  });
}

async function claimPass(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected.');
  const b = (await req.json().catch(() => null)) as { token?: unknown; code?: unknown } | null;
  let rows;
  if (typeof b?.token === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(b.token)) {
    rows = await sql`select id, token_hash, design, expires_at, used_at from photobooth.passes where token_hash = ${await sha256Hex(b.token)}`;
  } else if (typeof b?.code === 'string' && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(b.code)) {
    rows = await sql`select id, token_hash, design, expires_at, used_at from photobooth.passes where code = ${b.code} and used_at is null`;
  } else return fail(404, 'not_found', 'Pass not found.');
  const p = rows[0];
  if (!p) return fail(404, 'not_found', 'Pass not found.');
  if (p.used_at) return fail(409, 'used', 'This pass was already used.');
  if (new Date(p.expires_at as string).getTime() < Date.now()) return fail(410, 'expired', 'This pass has expired.');
  await sql`update photobooth.passes set claimed_at = now(), booth_id = ${booth.id} where id = ${p.id}`;
  return json({ tokenHash: p.token_hash, design: p.design });
}

/** A signed-in customer's own Session Passes (newest first), with the photo link once the session is done. */
async function myPasses(req: Request): Promise<Response> {
  const userId = await userFromAuth(req);
  if (!userId) return fail(401, 'sign_in_required', 'Please sign in again.');
  const rows = await sql`select code, design->>'templateId' as template_id, created_at, expires_at, used_at, booth_id, session_id
    from photobooth.passes where user_id = ${userId} order by created_at desc limit 30`;
  const passes = [];
  for (const p of rows) {
    const expired = !p.used_at && new Date(p.expires_at as string).getTime() < Date.now();
    passes.push({
      code: p.code,
      templateId: p.template_id,
      createdAt: p.created_at,
      expiresAt: p.expires_at,
      status: p.used_at ? 'used' : expired ? 'expired' : 'ready',
      photo: p.used_at ? await photoFor(p.booth_id as string | null, p.session_id as string | null) : null,
      pay: p.used_at ? await sessionPay(p.booth_id as string | null, p.session_id as string | null) : null
    });
  }
  return json({ passes });
}

/* ---------- Guest pays their own booth session with credits (from the app) ----------
 * The price is the one the booth sent for that session (photobooth.sales.price_centavos), never typed by anyone.
 * Charged once per session (ref_id '<booth id>:<session id>', the same as paying at the booth). */
type SessionPay = { price: number | null; status: 'unpaid' | 'credits' | 'paid_other' | 'no_price'; paidCredits: number | null; shortCode: string | null };
async function sessionPay(boothId: string | null, sessionId: string | null): Promise<SessionPay | null> {
  if (!boothId || !sessionId) return null;
  const [sale] = await sql`select short_code, price_centavos, paid_at, payment_method from photobooth.sales where booth_id = ${boothId} and session_id = ${sessionId}`;
  if (!sale) return null; // the booth hasn't sent this session yet
  const [n] = await sql`select coalesce(sum(amount), 0) as net from public.sqc_credit_ledger
    where ref_type = 'booth_session' and ref_id = ${boothId + ':' + sessionId} and kind in ('spend', 'refund')`;
  const price = sale.price_centavos == null ? null : Number(sale.price_centavos) / 100;
  const shortCode = (sale.short_code as string) ?? null;
  if (Number(n.net) < 0) return { price, status: 'credits', paidCredits: -Number(n.net), shortCode };
  if (sale.paid_at) return { price, status: 'paid_other', paidCredits: null, shortCode };
  if (!price || price <= 0) return { price, status: 'no_price', paidCredits: null, shortCode };
  return { price, status: 'unpaid', paidCredits: null, shortCode };
}

async function payMyPass(req: Request): Promise<Response> {
  const userId = await userFromAuth(req);
  if (!userId) return fail(401, 'sign_in_required', 'Please sign in again.');
  const b = (await req.json().catch(() => null)) as { code?: unknown; price?: unknown } | null;
  const code = typeof b?.code === 'string' ? b.code.trim().toUpperCase() : '';
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code)) return fail(400, 'invalid', 'Send the pass code.');
  const [p] = await sql`select booth_id, session_id from photobooth.passes where user_id = ${userId} and code = ${code} and used_at is not null order by used_at desc limit 1`;
  if (!p?.booth_id || !p?.session_id) return fail(404, 'not_found', 'This pass has not been used at the booth yet.');
  const boothId = p.booth_id as string, sessionId = p.session_id as string;
  const ref = `${boothId}:${sessionId}`;
  const out = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'sqc_credits:' + userId}))`;
    const [sale] = await tx`select price_centavos, paid_at from photobooth.sales where booth_id = ${boothId} and session_id = ${sessionId} for update`;
    if (!sale) return { err: [409, 'not_ready', 'The booth has not sent this session yet. Try again in a minute.'] as const };
    const [done] = await tx`select coalesce(sum(amount), 0) as net from public.sqc_credit_ledger
      where ref_type = 'booth_session' and ref_id = ${ref} and kind in ('spend', 'refund')`;
    const [bal] = await tx`select coalesce(sum(amount), 0) as bal from public.sqc_credit_ledger where user_id = ${userId}`;
    if (Number(done.net) < 0) return { balance: Number(bal.bal), charged: -Number(done.net) };
    if (sale.paid_at) return { err: [409, 'already_paid', 'This session is already paid at the booth.'] as const };
    const amount = sale.price_centavos == null ? 0 : Number(sale.price_centavos) / 100;
    if (!(amount > 0)) return { err: [409, 'no_price', 'This session has no price. Please pay at the booth.'] as const };
    // The app shows the price first; if the booth changed it since, ask the guest to look again.
    if (b?.price != null && Number(b.price) !== amount) return { err: [409, 'price_changed', `The price for this session is ${amount} credits. Please check and tap Pay again.`] as const };
    if (Number(bal.bal) < amount) return { err: [409, 'not_enough', `Not enough credits: you have ${Number(bal.bal)}, this session is ${amount}.`] as const };
    await tx`insert into public.sqc_credit_ledger (user_id, kind, amount, ref_type, ref_id, note, created_by)
      values (${userId}, 'spend', ${-amount}, 'booth_session', ${ref}, ${'Photo booth session ' + code + ' (paid in the app)'}, ${userId})`;
    await tx`update photobooth.sales set paid_at = now(), payment_method = 'credits', updated_at = now() where booth_id = ${boothId} and session_id = ${sessionId}`;
    return { balance: Number(bal.bal) - amount, charged: amount };
  });
  if ('err' in out && out.err) return fail(out.err[0], out.err[1], out.err[2]);
  return json(out);
}

/** Booth: which of these sessions were paid with credits (in the app or at the booth), so it can show them as paid. */
async function creditsPaid(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { sessionIds?: unknown } | null;
  const ids = Array.isArray(body?.sessionIds) ? (body!.sessionIds as unknown[]).filter((x): x is string => typeof x === 'string' && SESSION_ID.test(x)).slice(0, 100) : [];
  if (!ids.length) return json({ paid: [] });
  const refs = ids.map((id) => `${booth.id}:${id}`);
  const rows = await sql`select ref_id, -sum(amount) as paid from public.sqc_credit_ledger
    where ref_type = 'booth_session' and ref_id in ${sql(refs)} and kind in ('spend', 'refund') group by ref_id having sum(amount) < 0`;
  return json({ paid: rows.map((x) => ({ sessionId: (x.ref_id as string).slice(booth.id.length + 1), centavos: Math.round(Number(x.paid) * 100) })) });
}

async function deleteMyPass(req: Request): Promise<Response> {
  const userId = await userFromAuth(req);
  if (!userId) return fail(401, 'sign_in_required', 'Please sign in again.');
  const b = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof b?.code === 'string' ? b.code.trim().toUpperCase() : '';
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code)) return fail(400, 'invalid', 'Send the pass code.');
  // A pass already used at the booth stays, because its photo is linked to it.
  const rows = await sql`delete from photobooth.passes where user_id = ${userId} and code = ${code} and used_at is null returning code`;
  if (!rows.length) return fail(404, 'not_found', 'This pass was already used or is gone.');
  return json({ deleted: code });
}

const SALE_MODES = new Set(['tourist', 'event']);
const PAYMENT_METHODS = new Set(['cash', 'gcash', 'other', 'credits']);
const optText = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const isIso = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

async function sales(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { sales?: unknown } | null;
  const list = body?.sales;
  if (!Array.isArray(list) || list.length === 0 || list.length > 100) return fail(400, 'invalid', 'Send 1 to 100 sales.');
  let saved = 0;
  for (const raw of list) {
    const x = (raw ?? {}) as Record<string, unknown>;
    if (!isText(x.sessionId, 8, 64) || !isText(x.shortCode, 4, 12) || !SALE_MODES.has(x.mode as string) || !isIso(x.startedAt)) {
      return fail(400, 'invalid', 'A sale is missing its session, code, mode or start time.');
    }
    const price = x.priceCentavos == null ? null : Number(x.priceCentavos);
    if (price != null && (!Number.isInteger(price) || price < 0 || price > 100_000_000)) return fail(400, 'invalid', 'A sale has an invalid price.');
    const copies = x.copies == null ? null : Number(x.copies);
    if (copies != null && (!Number.isInteger(copies) || copies < 0 || copies > 100)) return fail(400, 'invalid', 'A sale has an invalid number of copies.');
    const method = x.paymentMethod == null ? null : String(x.paymentMethod);
    if (method != null && !PAYMENT_METHODS.has(method)) return fail(400, 'invalid', 'A sale has an unknown payment method.');
    const paidAt = method && isIso(x.paidAt) ? x.paidAt : null;
    const completedAt = isIso(x.completedAt) ? x.completedAt : null;
    let userId: string | null = null;
    if (isHex64(x.passTokenHash)) {
      const [p] = await sql`select user_id from photobooth.passes where token_hash = ${x.passTokenHash}`;
      userId = (p?.user_id as string | null) ?? null;
    }
    await sql`insert into photobooth.sales (booth_id, session_id, short_code, mode, event_name, location_name, product_name, copies,
        price_centavos, started_at, completed_at, paid_at, payment_method, user_id)
      values (${booth.id}, ${x.sessionId}, ${x.shortCode}, ${x.mode as string}, ${optText(x.eventName, 120)}, ${optText(x.locationName, 120)},
        ${optText(x.productName, 120)}, ${copies}, ${price}, ${x.startedAt}, ${completedAt}, ${paidAt}, ${paidAt ? method : null}, ${userId})
      on conflict (booth_id, session_id) do update set
        short_code = excluded.short_code, mode = excluded.mode, event_name = excluded.event_name, location_name = excluded.location_name,
        product_name = excluded.product_name, copies = excluded.copies, price_centavos = excluded.price_centavos,
        started_at = excluded.started_at, completed_at = excluded.completed_at,
        -- A guest who paid in the app stays paid until the booth gives the credits back (ledger net back to 0).
        paid_at = case when excluded.paid_at is null and photobooth.sales.payment_method = 'credits' and exists (
            select 1 from public.sqc_credit_ledger l where l.ref_type = 'booth_session' and l.ref_id = photobooth.sales.booth_id::text || ':' || photobooth.sales.session_id
              and l.kind in ('spend', 'refund') group by l.ref_id having sum(l.amount) < 0)
          then photobooth.sales.paid_at else excluded.paid_at end,
        payment_method = case when excluded.paid_at is null and photobooth.sales.payment_method = 'credits' and exists (
            select 1 from public.sqc_credit_ledger l where l.ref_type = 'booth_session' and l.ref_id = photobooth.sales.booth_id::text || ':' || photobooth.sales.session_id
              and l.kind in ('spend', 'refund') group by l.ref_id having sum(l.amount) < 0)
          then 'credits' else excluded.payment_method end,
        user_id = coalesce(excluded.user_id, photobooth.sales.user_id), updated_at = now()`;
    saved++;
  }
  return json({ saved });
}

/* ---------- Own-photo print orders (printed at the booth) ---------- */
const PRINT_BUCKET = 'print-orders';
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const MAX_STRIP_BYTES = 15 * 1024 * 1024;

async function printOrders(req: Request): Promise<Response> {
  if (!(await boothFromKey(req))) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const rows = await sql`select id, order_no, product_name, qty, status, customer_name, total, paid, created_at, strip_path is not null as has_strip
    from public.sqc_print_orders
    where status in ('received','confirmed','printing','ready')
      -- Only prints the booth can make (its strip route): products whose format says booth = true. Other products are
      -- printed from SiquiCrafts Studio, so the booth never prints a mini or a 4R as a strip.
      and product_id in (select id from public.sqc_print_products where coalesce((format->>'booth')::boolean, false))
    order by created_at limit 100`;
  return json({
    orders: rows.map((r) => ({
      id: r.id as string,
      orderNo: Number(r.order_no),
      productName: (r.product_name as string | null) ?? 'Own photo strips',
      qty: Number(r.qty),
      // Studio's "Confirmed" shows as New at the booth: the booth app knows received, printing and ready.
      status: r.status === 'confirmed' ? 'received' : (r.status as string),
      customerName: (r.customer_name as string | null) ?? null,
      total: r.total == null ? null : Number(r.total),
      paid: Number(r.paid ?? 0),
      createdAt: new Date(r.created_at as string).toISOString(),
      hasStrip: !!r.has_strip
    }))
  });
}

async function printOrderFile(req: Request): Promise<Response> {
  if (!(await boothFromKey(req))) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  if (!isUuid(body?.id)) return fail(400, 'invalid', 'Unknown order.');
  const [o] = await sql`select strip_path, status from public.sqc_print_orders where id = ${body!.id as string}`;
  if (!o) return fail(404, 'not_found', 'This order no longer exists.');
  if (o.status === 'cancelled' || o.status === 'completed') return fail(409, 'closed', 'This order is already closed.');
  if (!o.strip_path) return fail(404, 'no_strip', 'This order has no single strip file. Download the print sheet in SiquiCrafts Studio.');
  const path = (o.strip_path as string).split('/').map(encodeURIComponent).join('/');
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${PRINT_BUCKET}/${path}`, { headers: adminHeaders() });
  if (!r.ok) return fail(502, 'storage_error', 'Could not get the strip file. Please try again.');
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_STRIP_BYTES) return fail(502, 'storage_error', 'The strip file is empty or too large.');
  const mime = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : null;
  if (!mime) return fail(502, 'storage_error', 'The strip file is not a PNG or JPEG image.');
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return json({ mime, data: btoa(bin) });
}

/* ---------- SiquiCrafts credits at the booth ----------
 * A guest who scanned their Session Pass can pay the session from the credits on their account. The booth sends the
 * pass's token hash (never the token). Credits live in public.sqc_credit_ledger (same rules as the app: no transfers,
 * balance never below zero). One booth session is charged at most once: ref_id = '<booth id>:<session id>'. */
const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const SESSION_ID = /^[A-Za-z0-9_-]{1,40}$/;

async function passAccount(boothId: string, tokenHash: string): Promise<{ userId: string; name: string | null } | Response> {
  const [p] = await sql`select p.user_id, c.name from photobooth.passes p left join public.sqc_customers c on c.user_id = p.user_id
    where p.token_hash = ${tokenHash} and (p.booth_id is null or p.booth_id = ${boothId})`;
  if (!p) return fail(404, 'no_account', 'This Session Pass is no longer on file, so its account cannot be found.');
  if (!p.user_id) return fail(404, 'no_account', 'This Session Pass was made without signing in, so there are no credits to use.');
  const first = typeof p.name === 'string' && p.name.trim() ? p.name.trim().split(/\s+/)[0].slice(0, 40) : null;
  return { userId: p.user_id as string, name: first };
}

/* Personal pay QR: the customer app shows a short-lived pay code; the booth sends its hash. A code pays one session
 * only (used_ref), and it stops working 5 minutes after it was made. */
const PAY_CODE_MINUTES = 5;
async function payCodeAccount(tokenHash: string, ref: string | null): Promise<{ userId: string; name: string | null } | Response> {
  const [p] = await sql`select k.user_id, k.used_ref, k.expires_at > now() as live, c.name from photobooth.pay_codes k
    left join public.sqc_customers c on c.user_id = k.user_id where k.code_hash = ${tokenHash}`;
  if (!p) return fail(404, 'no_account', 'This pay code is not known. Ask the guest to open Pay at the booth again.');
  if (p.used_ref && p.used_ref !== ref) return fail(409, 'code_used', 'This pay code was already used. Ask the guest for a new one.');
  if (!p.live && !p.used_ref) return fail(410, 'code_expired', 'This pay code has expired. Ask the guest to tap Get a new code.');
  const first = typeof p.name === 'string' && p.name.trim() ? p.name.trim().split(/\s+/)[0].slice(0, 40) : null;
  return { userId: p.user_id as string, name: first };
}

/** The account to take credits from: the guest's Session Pass, or their personal pay code. */
async function creditAccount(boothId: string, body: { passTokenHash?: unknown; payCodeHash?: unknown } | null, ref: string | null) {
  if (isHash(body?.payCodeHash)) return await payCodeAccount(body!.payCodeHash as string, ref);
  if (isHash(body?.passTokenHash)) return await passAccount(boothId, body!.passTokenHash as string);
  return fail(400, 'invalid', 'Unknown Session Pass or pay code.');
}

async function myPayCode(req: Request): Promise<Response> {
  const userId = await userFromAuth(req);
  if (!userId) return fail(401, 'sign_in_required', 'Please sign in again.');
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  const code = [...b].map((v) => CODE_ALPHABET[v % CODE_ALPHABET.length]).join('');
  const rows = await sql.begin(async (tx) => {
    // One live code per customer; old unused and expired codes are removed (a used code is kept for the record).
    await tx`delete from photobooth.pay_codes where (user_id = ${userId} and used_ref is null) or expires_at < now() - interval '1 day'`;
    return await tx`insert into photobooth.pay_codes (code_hash, user_id, expires_at)
      values (${await sha256Hex(code)}, ${userId}, now() + make_interval(mins => ${PAY_CODE_MINUTES})) returning expires_at`;
  });
  return json({ code, expiresAt: rows[0].expires_at });
}

async function creditBalance(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { passTokenHash?: unknown; payCodeHash?: unknown } | null;
  const acc = await creditAccount(booth.id, body, null);
  if (acc instanceof Response) return acc;
  const [b] = await sql`select coalesce(sum(amount), 0) as bal from public.sqc_credit_ledger where user_id = ${acc.userId}`;
  return json({ balance: Number(b.bal), name: acc.name });
}

async function creditSpend(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { passTokenHash?: unknown; payCodeHash?: unknown; sessionId?: unknown; shortCode?: unknown; amountCentavos?: unknown } | null;
  if (typeof body!.sessionId !== 'string' || !SESSION_ID.test(body!.sessionId)) return fail(400, 'invalid', 'Unknown session.');
  const cents = body!.amountCentavos;
  if (typeof cents !== 'number' || !Number.isInteger(cents) || cents <= 0 || cents > 10_000_000) return fail(400, 'invalid', 'The session has no valid price.');
  const amount = cents / 100;
  const ref = `${booth.id}:${body!.sessionId}`;
  const acc = await creditAccount(booth.id, body, ref);
  if (acc instanceof Response) return acc;
  const payHash = isHash(body!.payCodeHash) ? (body!.payCodeHash as string) : null;
  const code = optText(body!.shortCode, 20);
  const out = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'sqc_credits:' + acc.userId}))`;
    const [done] = await tx`select coalesce(sum(amount), 0) as net from public.sqc_credit_ledger
      where ref_type = 'booth_session' and ref_id = ${ref} and kind in ('spend', 'refund')`;
    const [b] = await tx`select coalesce(sum(amount), 0) as bal from public.sqc_credit_ledger where user_id = ${acc.userId}`;
    if (Number(done.net) < 0) return { balance: Number(b.bal), charged: -Number(done.net) };
    if (Number(b.bal) < amount) return { short: Number(b.bal) };
    if (payHash) {
      // Claim the pay code for this session; a code another session already used, or one that expired, is refused.
      const claimed = await tx`update photobooth.pay_codes set used_ref = ${ref} where code_hash = ${payHash}
        and (used_ref = ${ref} or (used_ref is null and expires_at > now())) returning 1`;
      if (!claimed.length) return { codeGone: true };
    }
    await tx`insert into public.sqc_credit_ledger (user_id, kind, amount, ref_type, ref_id, note, created_by)
      values (${acc.userId}, 'spend', ${-amount}, 'booth_session', ${ref}, ${'Photo booth session' + (code ? ' ' + code : '')}, null)`;
    return { balance: Number(b.bal) - amount, charged: amount };
  });
  if ('codeGone' in out) return fail(409, 'code_used', 'This pay code was used or has expired. Ask the guest for a new one.');
  if ('short' in out) return fail(409, 'not_enough', `Not enough credits: ${out.short} left, this session is ${amount}.`);
  return json(out);
}

async function creditRefund(req: Request): Promise<Response> {
  const booth = await boothFromKey(req);
  if (!booth) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { sessionId?: unknown } | null;
  if (typeof body?.sessionId !== 'string' || !SESSION_ID.test(body.sessionId)) return fail(400, 'invalid', 'Unknown session.');
  const ref = `${booth.id}:${body.sessionId}`;
  const [first] = await sql`select user_id from public.sqc_credit_ledger where ref_type = 'booth_session' and ref_id = ${ref} limit 1`;
  if (!first) return json({ balance: null, refunded: 0 });
  const userId = first.user_id as string;
  const out = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'sqc_credits:' + userId}))`;
    const [n] = await tx`select coalesce(sum(amount), 0) as net from public.sqc_credit_ledger
      where ref_type = 'booth_session' and ref_id = ${ref} and kind in ('spend', 'refund')`;
    const back = -Number(n.net);
    if (back > 0) {
      await tx`insert into public.sqc_credit_ledger (user_id, kind, amount, ref_type, ref_id, note, created_by)
        values (${userId}, 'refund', ${back}, 'booth_session', ${ref}, 'Photo booth payment changed at the booth', null)`;
    }
    const [b] = await tx`select coalesce(sum(amount), 0) as bal from public.sqc_credit_ledger where user_id = ${userId}`;
    return { balance: Number(b.bal), refunded: Math.max(back, 0) };
  });
  return json(out);
}

async function printOrderStatus(req: Request): Promise<Response> {
  if (!(await boothFromKey(req))) return fail(401, 'booth_not_connected', 'This booth is not connected. Connect it again from the booth.');
  const body = (await req.json().catch(() => null)) as { id?: unknown; status?: unknown } | null;
  if (!isUuid(body?.id) || (body!.status !== 'printing' && body!.status !== 'ready')) return fail(400, 'invalid', 'Unknown order or status.');
  const rows = await sql`update public.sqc_print_orders set status = ${body!.status as string}
    where id = ${body!.id as string} and status in ('received','confirmed','printing','ready') returning status`;
  if (!rows[0]) return fail(409, 'closed', 'This order was cancelled or closed in SiquiCrafts Studio.');
  return json({ status: rows[0].status });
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
    if (req.method === 'GET' && route === '/app/catalog') return await appCatalog();
    if (req.method === 'POST' && route === '/app/assets') return await appAssets(req);
    if (req.method === 'POST' && route === '/app/asset') return await appAsset(req);
    if (req.method === 'POST' && route === '/app/catalog') return await appPublish(req);
    if (req.method === 'POST' && route === '/pass') return await createPass(req);
    if (req.method === 'PUT' && route === '/pass') return await updatePass(req);
    if (req.method === 'GET' && route === '/pass') return await getPass(url);
    if (req.method === 'POST' && route === '/pass/claim') return await claimPass(req);
    if (req.method === 'GET' && route === '/me/passes') return await myPasses(req);
    if (req.method === 'POST' && route === '/me/passes/delete') return await deleteMyPass(req);
    if (req.method === 'POST' && route === '/me/paycode') return await myPayCode(req);
    if (req.method === 'POST' && route === '/me/passes/pay') return await payMyPass(req);
    if (req.method === 'POST' && route === '/credits/paid') return await creditsPaid(req);
    if (req.method === 'POST' && route === '/sales') return await sales(req);
    if (req.method === 'POST' && route === '/print-orders') return await printOrders(req);
    if (req.method === 'POST' && route === '/print-orders/file') return await printOrderFile(req);
    if (req.method === 'POST' && route === '/print-orders/status') return await printOrderStatus(req);
    if (req.method === 'POST' && route === '/credits/balance') return await creditBalance(req);
    if (req.method === 'POST' && route === '/credits/spend') return await creditSpend(req);
    if (req.method === 'POST' && route === '/credits/refund') return await creditRefund(req);
    return fail(404, 'not_found', 'Not found');
  } catch (e) {
    console.error(e);
    return fail(500, 'server_error', 'Something went wrong. Please try again.');
  }
});
