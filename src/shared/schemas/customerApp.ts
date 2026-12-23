import { z } from 'zod';
import { idSchema } from './common';
import { customizationSchema } from './session';
import type { PhotoFilter, TemplateLayout, TemplatePermissions } from './template';

/**
 * SiquiCrafts customer app (Phase 5). Guests design their strip on their phone before their turn; the design is saved
 * to a Session Pass (a random secret in a QR code). At the booth the pass is scanned and the design is loaded.
 * Only designs and stickers that SiquiCrafts marks "also in the app" are published; photos stay private.
 */

/** A pass design: the same choices as the booth's "Make it yours" screen, plus the chosen template. */
export const passDesignSchema = customizationSchema.omit({ arrangement: true, party: true, crops: true, brightness: true }).extend({ templateId: idSchema });
export type PassDesign = z.infer<typeof passDesignSchema>;

/** Pass secrets: 24 url-safe characters in the QR. A 6-character code can be typed at the booth instead. */
export const PASS_TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
export const PASS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PASS_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/** Reads a pass token or typed code from a scanned QR (an app link with #p=…) or from typed text. */
export function parsePassInput(text: string): { token: string } | { code: string } | null {
  const t = text.trim();
  const m = /[#?&]p=([A-Za-z0-9_-]{20,64})/.exec(t);
  if (m) return { token: m[1]! };
  if (PASS_TOKEN_RE.test(t)) return { token: t };
  const c = t.toUpperCase().replace(/[\s-]/g, '');
  if (PASS_CODE_RE.test(c)) return { code: c };
  return null;
}

/** Personal pay code from the app's "Pay at the booth" screen: QR text SQCPAY-XXXXXXXX, or the 8 letters typed. */
export const PAY_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
export function parsePayCode(text: string): string | null {
  const c = text.trim().toUpperCase().replace(/^SQCPAY[-:]?/, '').replace(/[\s-]/g, '');
  return PAY_CODE_RE.test(c) ? c : null;
}

export const claimPassSchema = z.union([z.object({ token: z.string().regex(PASS_TOKEN_RE) }), z.object({ code: z.string().regex(PASS_CODE_RE) })]);

/** What the booth gets back when a pass is scanned. */
export interface KioskPass {
  tokenHash: string;
  design: PassDesign;
}

/* ---------- Published catalog (what the app shows) ---------- */
export interface CatalogTemplate {
  id: string;
  name: string;
  formatName: string;
  photoSlots: number;
  layout: TemplateLayout;
  permissions: Pick<TemplatePermissions, 'customerName' | 'personalMessage' | 'personalMessageMaxLength' | 'date' | 'colors' | 'colorPresets'>;
  /** asset id → public image address */
  assetUrls: Record<string, string>;
  previewUrl: string | null;
}

export interface CatalogStickerPack {
  id: string;
  name: string;
  stickers: { key: string; name: string; url: string; width: number; height: number }[];
}

export interface AppCatalog {
  version: 1;
  boothName: string;
  businessName: string;
  publishedAt: string;
  templates: CatalogTemplate[];
  stickersEnabled: boolean;
  stickerPacks: CatalogStickerPack[];
  stamp: { enabled: boolean; place: string };
  filters: PhotoFilter[];
  defaultFilter: PhotoFilter;
  primaryColor: string;
  accentColor: string;
  /** Guests may also create their own design from scratch (keeping a published design's photo slots). */
  ownDesigns?: boolean;
}

/* ---------- Admin ---------- */
export const setInAppSchema = z.object({ kind: z.enum(['template', 'stickerPack']), id: idSchema, inApp: z.boolean() });
export const setOwnDesignsSchema = z.object({ on: z.boolean() });

export interface CustomerAppStatus {
  connected: boolean;
  appUrl: string | null;
  publishedAt: string | null;
  lastError: string | null;
  /** Changes since the last publish (templates, packs or settings), so staff know to publish again. */
  changedSincePublish: boolean;
  /** Guests may create their own design from scratch in the app. */
  ownDesigns: boolean;
  templates: { id: string; name: string; formatName: string; previewUrl: string | null; inApp: boolean; eligible: boolean; reason: string | null }[];
  stickerPacks: { id: string; name: string; count: number; enabled: boolean; inApp: boolean }[];
}
