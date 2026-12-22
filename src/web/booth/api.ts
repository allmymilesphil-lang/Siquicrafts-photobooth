import type { AppCatalog, PassDesign } from '@shared/schemas/customerApp';

interface AuthClient {
  auth: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> };
}
type LockFn = <R>(name: string, acquireTimeout: number, fn: () => Promise<R>) => Promise<R>;
declare global {
  interface Window {
    SHOP: { supabaseUrl: string; supabaseKey: string; name?: string };
    /** The website's own Supabase script (assets/vendor/supabase.js), used only to read the customer's sign-in. */
    supabase?: { createClient(url: string, key: string, options?: { auth?: { lock?: LockFn } }): AuthClient };
  }
}

let authClient: AuthClient | null | undefined;

/** The token saved by the website's sign-in, read straight from storage (used only if the Supabase script stalls). */
function storedToken(): string | null {
  try {
    const ref = new URL(window.SHOP.supabaseUrl).hostname.split('.')[0];
    const raw = localStorage.getItem(`sb-${ref}-auth-token`);
    const s = raw ? (JSON.parse(raw) as { access_token?: string; expires_at?: number }) : null;
    if (!s?.access_token) return null;
    if (s.expires_at && s.expires_at * 1000 < Date.now()) return null;
    return s.access_token;
  } catch {
    return null;
  }
}

/** The signed-in SiquiCrafts customer's token, if any (refreshed by the Supabase script when needed).
 *  On Android the installed SiquiCrafts app shares this page's storage. If that app is paused in the background
 *  while holding the shared sign-in lock, getSession() would wait forever and this page stayed blank. So this page
 *  does not take the cross-tab lock, and gives up waiting after a few seconds. */
export async function accessToken(): Promise<string | null> {
  try {
    if (authClient === undefined) {
      authClient = window.supabase
        ? window.supabase.createClient(window.SHOP.supabaseUrl, window.SHOP.supabaseKey, { auth: { lock: (_name, _timeout, fn) => fn() } })
        : null;
    }
    if (!authClient) return storedToken();
    const client = authClient;
    const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 6000));
    const r = await Promise.race([client.auth.getSession(), timeout]);
    if (r === 'timeout') return storedToken();
    return r.data.session?.access_token ?? null;
  } catch {
    return storedToken();
  }
}

const base = () => `${window.SHOP.supabaseUrl.replace(/\/+$/, '')}/functions/v1/photobooth`;

export class AppError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown; signedIn?: boolean } = {}): Promise<T> {
  let r: Response;
  const token = init.signedIn ? await accessToken() : null;
  try {
    r = await fetch(base() + path, {
      method: init.method ?? 'GET',
      headers: {
        apikey: window.SHOP.supabaseKey,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: 'no-store'
    });
  } catch {
    throw new AppError('offline', 'No internet connection. Please try again.');
  }
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new AppError(String(d.error ?? 'error'), typeof d.message === 'string' ? d.message : 'Something went wrong. Please try again.');
  return d as T;
}

export const getCatalog = () => call<{ catalog: AppCatalog | null }>('/app/catalog').then((r) => r.catalog);
export const createPass = (design: PassDesign) => call<{ token: string; code: string; expiresAt: string }>('/pass', { method: 'POST', body: { design }, signedIn: true });
export const updatePass = (token: string, design: PassDesign) => call<{ ok: true; expiresAt: string }>('/pass', { method: 'PUT', body: { token, design } });

export interface PhotoInfo {
  status: 'ready' | 'not_ready' | 'expired';
  viewUrl?: string;
  downloadUrl?: string;
  fileName?: string;
  expiresAt?: string;
}
export interface PassInfo {
  status: 'ready' | 'used' | 'expired';
  code?: string;
  design?: PassDesign;
  expiresAt?: string;
  photo?: PhotoInfo | null;
}
export const getPass = (token: string) => call<PassInfo>(`/pass?t=${encodeURIComponent(token)}`);

/* Passes saved on this phone (token = the secret; it never leaves this phone except to the SiquiCrafts cloud). */
export interface SavedPass {
  token: string;
  code: string;
  templateName: string;
  expiresAt: string;
  savedAt: string;
}
const KEY = 'sqcBoothPasses';
export function savedPasses(): SavedPass[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as SavedPass[];
    return list.filter((p) => new Date(p.expiresAt).getTime() > Date.now() - 86400_000);
  } catch {
    return [];
  }
}
export function savePass(p: SavedPass) {
  const list = [p, ...savedPasses().filter((x) => x.token !== p.token)].slice(0, 10);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* private mode: the pass still works from its link */
  }
  // Inside the SiquiCrafts app: tell it a pass was made, so My Session Passes refreshes.
  try {
    if (window.parent !== window) window.parent.postMessage({ type: 'sqc-pass-saved' }, location.origin);
  } catch {
    /* not embedded */
  }
}
export function forgetPass(token: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(savedPasses().filter((x) => x.token !== token)));
  } catch {
    /* ignore */
  }
}
