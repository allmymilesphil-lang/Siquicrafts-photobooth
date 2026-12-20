import type { AppCatalog, PassDesign } from '@shared/schemas/customerApp';

declare global {
  interface Window {
    SHOP: { supabaseUrl: string; supabaseKey: string; name?: string };
  }
}

const base = () => `${window.SHOP.supabaseUrl.replace(/\/+$/, '')}/functions/v1/photobooth`;

export class AppError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(base() + path, {
      method: init.method ?? 'GET',
      headers: { apikey: window.SHOP.supabaseKey, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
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
export const createPass = (design: PassDesign) => call<{ token: string; code: string; expiresAt: string }>('/pass', { method: 'POST', body: { design } });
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
}
export function forgetPass(token: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(savedPasses().filter((x) => x.token !== token)));
  } catch {
    /* ignore */
  }
}
