import { z } from 'zod';
import { idSchema, trimmed } from './common';

/**
 * Products customers can buy at the booth. Prices are entered by SiquiCrafts (never invented) and stored in centavos.
 * Badges and magnets start inactive until SiquiCrafts configures their production.
 */
export const PRODUCT_KINDS = ['strip', 'photo', 'postcard', 'card', 'badge', 'magnet', 'other'] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
export const PRODUCT_KIND_LABEL: Record<ProductKind, string> = {
  strip: 'Photo strip',
  photo: 'Photo print',
  postcard: 'Postcard',
  card: 'Card',
  badge: 'Badge',
  magnet: 'Magnet',
  other: 'Other'
};
/** Kinds that need production setup before they can be sold. */
export const NEEDS_SETUP_KINDS: ProductKind[] = ['badge', 'magnet'];

export const productInputSchema = z.object({
  name: trimmed(2, 60, 'Product name'),
  description: z.string().trim().max(200).default(''),
  kind: z.enum(PRODUCT_KINDS),
  /** Print size the product uses; only templates on this size are offered with it. */
  formatId: idSchema,
  /** Price in centavos. Must be entered by staff; 0 is allowed for free/promotional items. */
  priceCentavos: z.number().int().min(0, 'Price cannot be negative').max(10_000_000, 'Price is too high'),
  /** Printed copies included in the price. */
  copies: z.number().int().min(1, 'At least 1 copy').max(10, 'At most 10 copies')
});
export type ProductInput = z.infer<typeof productInputSchema>;

export const PRODUCT_STATUSES = ['active', 'inactive', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export interface Product extends ProductInput {
  id: string;
  status: ProductStatus;
  formatName: string;
  formatEnabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}
