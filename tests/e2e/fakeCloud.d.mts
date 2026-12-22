export interface FakeCloud {
  url: string;
  owner: { email: string; password: string };
  state: {
    booths: Array<{ id: string; name: string; keyHash: string; revoked: boolean }>;
    deliveries: Map<string, { id: string; sessionId: string; shortCode: string; tokenHash: string; expiresAt: string; bytes: number; deletedAt: string | null }>;
    objects: Map<string, string>;
    capBytes: number;
    offline: boolean;
    requests: string[];
    sales: Map<string, Record<string, unknown> & { sessionId: string; boothId: string; userId: string | null }>;
    passes: Array<{ tokenHash: string; code: string; design: unknown; expiresAt: string; usedAt: string | null; boothId: string | null; sessionId: string | null; userId?: string | null }>;
    credits: Array<{ userId: string; kind: string; amount: number; ref?: string }>;
    customerNames: Map<string, string>;
    payCodes: { codeHash: string; userId: string; expiresAt: string; usedRef: string | null }[];
    printOrders: Array<{ id: string; orderNo: number; productName: string; qty: number; status: string; customerName: string | null; total: number | null; paid: number; createdAt: string; strip?: string }>;
  };
  close(): Promise<void>;
}
export function startFakeCloud(opts?: { capBytes?: number; owner?: { email: string; password: string } }): Promise<FakeCloud>;
