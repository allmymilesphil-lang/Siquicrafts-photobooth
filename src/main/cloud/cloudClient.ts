/**
 * Talks to the SiquiCrafts cloud (Supabase Auth + the `photobooth` Edge Function, see cloud/supabase/).
 * Every call has a timeout; errors come back as CloudError with the cloud's code so the queue can decide to retry.
 */
export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** Whose credits: the account behind a scanned Session Pass, or a personal pay code (both sent only as SHA-256 hashes). */
export type CreditAccountRef = { passTokenHash: string } | { payCodeHash: string };

export class CloudError extends Error {
  constructor(public code: string, message: string, public status = 0) {
    super(message);
  }
  /** Errors worth retrying later (network, server busy). */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500 || this.status === 429;
  }
}

/** One booth session as a sale, as sent to the cloud. Money in centavos; times are ISO strings. */
export interface SaleRecord {
  sessionId: string;
  shortCode: string;
  mode: 'tourist' | 'event';
  eventName: string | null;
  locationName: string | null;
  productName: string | null;
  copies: number | null;
  priceCentavos: number | null;
  startedAt: string;
  completedAt: string | null;
  paidAt: string | null;
  paymentMethod: 'cash' | 'gcash' | 'other' | 'credits' | null;
  /** Hash of the Session Pass token, so the cloud can link the sale to the customer's account. */
  passTokenHash: string | null;
}

/** An open own-photo print order, as the cloud lists it for the booth (no phone or email). */
export interface CloudPrintOrder {
  id: string;
  orderNo: number;
  productName: string;
  qty: number;
  status: 'received' | 'printing' | 'ready';
  customerName: string | null;
  total: number | null;
  paid: number;
  createdAt: string;
  hasStrip: boolean;
}

export interface CloudTarget {
  projectUrl: string;
  publishableKey: string;
}

const TIMEOUT_MS = 30_000;

export class CloudClient {
  constructor(private fetchFn: FetchFn) {}

  private async call<T>(url: string, init: { method: string; headers: Record<string, string>; body?: unknown }): Promise<T> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await this.fetchFn(url, {
        method: init.method,
        headers: { 'Content-Type': 'application/json', ...init.headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: ctrl.signal
      });
    } catch {
      throw new CloudError('offline', 'Could not reach the internet or the SiquiCrafts cloud.');
    } finally {
      clearTimeout(t);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg = typeof body.message === 'string' ? body.message : typeof body.error_description === 'string' ? body.error_description : `Cloud error ${res.status}`;
      throw new CloudError(typeof body.error === 'string' ? body.error : `http_${res.status}`, msg, res.status);
    }
    return body as T;
  }

  private fn(t: CloudTarget, route: string) {
    return `${t.projectUrl.replace(/\/+$/, '')}/functions/v1/photobooth${route}`;
  }

  /** Signs in an owner with Supabase Auth. Only the short-lived access token is used; nothing is stored. */
  async signIn(t: CloudTarget, email: string, password: string): Promise<string> {
    try {
      const r = await this.call<{ access_token?: string }>(`${t.projectUrl.replace(/\/+$/, '')}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: t.publishableKey },
        body: { email, password }
      });
      if (!r.access_token) throw new CloudError('sign_in_failed', 'Sign-in failed.');
      return r.access_token;
    } catch (e) {
      if (e instanceof CloudError && e.status >= 400 && e.status < 500) throw new CloudError('sign_in_failed', 'Email or password is not correct.', e.status);
      throw e;
    }
  }

  register(t: CloudTarget, accessToken: string, name: string, keyHash: string): Promise<{ boothId: string; name: string }> {
    return this.call(this.fn(t, '/register'), { method: 'POST', headers: { apikey: t.publishableKey, Authorization: `Bearer ${accessToken}` }, body: { name, keyHash } });
  }

  upload(t: CloudTarget, key: string, body: { sessionId: string; shortCode: string; tokenHash: string; expiresAt: string; jpeg: string; gif?: string | null; passTokenHash?: string | null }): Promise<{ usedBytes: number; capBytes: number }> {
    return this.call(this.fn(t, '/upload'), { method: 'POST', headers: { apikey: t.publishableKey, 'x-booth-key': key }, body });
  }

  revoke(t: CloudTarget, key: string, sessionId: string): Promise<{ ok: true }> {
    return this.call(this.fn(t, '/revoke'), { method: 'POST', headers: { apikey: t.publishableKey, 'x-booth-key': key }, body: { sessionId } });
  }

  usage(t: CloudTarget, key: string): Promise<{ usedBytes: number; capBytes: number }> {
    return this.call(this.fn(t, '/usage'), { method: 'POST', headers: { apikey: t.publishableKey, 'x-booth-key': key }, body: {} });
  }

  /* ---------- Customer app (Phase 5) ---------- */
  private booth(t: CloudTarget, key: string) {
    return { apikey: t.publishableKey, 'x-booth-key': key };
  }

  /** Which of these image hashes the cloud does not have yet. */
  missingAssets(t: CloudTarget, key: string, sha256: string[]): Promise<{ missing: string[]; urls: Record<string, string> }> {
    return this.call(this.fn(t, '/app/assets'), { method: 'POST', headers: this.booth(t, key), body: { sha256 } });
  }

  uploadAsset(t: CloudTarget, key: string, body: { sha256: string; mime: 'image/png' | 'image/jpeg'; data: string }): Promise<{ url: string }> {
    return this.call(this.fn(t, '/app/asset'), { method: 'POST', headers: this.booth(t, key), body });
  }

  publishCatalog(t: CloudTarget, key: string, catalog: unknown): Promise<{ ok: true; publishedAt: string }> {
    return this.call(this.fn(t, '/app/catalog'), { method: 'POST', headers: this.booth(t, key), body: { catalog } });
  }

  /** Booth sales for SiquiCrafts Studio (no photos, no personal details). Upserts by session id. */
  uploadSales(t: CloudTarget, key: string, sales: SaleRecord[]): Promise<{ saved: number }> {
    return this.call(this.fn(t, '/sales'), { method: 'POST', headers: this.booth(t, key), body: { sales } });
  }

  /* ---------- Own-photo print orders from the customer app ---------- */
  printOrders(t: CloudTarget, key: string): Promise<{ orders: CloudPrintOrder[] }> {
    return this.call(this.fn(t, '/print-orders'), { method: 'POST', headers: this.booth(t, key), body: {} });
  }

  printOrderFile(t: CloudTarget, key: string, id: string): Promise<{ mime: 'image/png' | 'image/jpeg'; data: string }> {
    return this.call(this.fn(t, '/print-orders/file'), { method: 'POST', headers: this.booth(t, key), body: { id } });
  }

  setPrintOrderStatus(t: CloudTarget, key: string, id: string, status: 'printing' | 'ready'): Promise<{ status: string }> {
    return this.call(this.fn(t, '/print-orders/status'), { method: 'POST', headers: this.booth(t, key), body: { id, status } });
  }

  /* ---------- SiquiCrafts credits (account behind a Session Pass) ---------- */
  creditBalance(t: CloudTarget, key: string, who: CreditAccountRef): Promise<{ balance: number; name: string | null }> {
    return this.call(this.fn(t, '/credits/balance'), { method: 'POST', headers: this.booth(t, key), body: who });
  }

  /** Takes a session's price from the guest's credits. Safe to repeat: the cloud charges a session only once. */
  spendCredits(t: CloudTarget, key: string, body: CreditAccountRef & { sessionId: string; shortCode: string; amountCentavos: number }): Promise<{ balance: number; charged: number }> {
    return this.call(this.fn(t, '/credits/spend'), { method: 'POST', headers: this.booth(t, key), body });
  }

  /** Which of these sessions the guest paid with credits (in the SiquiCrafts app or at the booth). */
  creditsPaid(t: CloudTarget, key: string, sessionIds: string[]): Promise<{ paid: { sessionId: string; centavos: number }[] }> {
    return this.call(this.fn(t, '/credits/paid'), { method: 'POST', headers: this.booth(t, key), body: { sessionIds } });
  }

  /** Gives back the credits taken for a session (when staff change how it was paid). */
  refundCredits(t: CloudTarget, key: string, sessionId: string): Promise<{ balance: number | null; refunded: number }> {
    return this.call(this.fn(t, '/credits/refund'), { method: 'POST', headers: this.booth(t, key), body: { sessionId } });
  }

  claimPass(t: CloudTarget, key: string, body: { token: string } | { code: string }): Promise<{ tokenHash: string; design: unknown }> {
    return this.call(this.fn(t, '/pass/claim'), { method: 'POST', headers: this.booth(t, key), body });
  }
}
