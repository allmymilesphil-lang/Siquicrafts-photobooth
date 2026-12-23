import type { Product } from './schemas/product';
import type { TemplateSummary } from './schemas/template';

/** Whether a guest can buy a design: some product prints its size, or the booth sells no products at all. */
export const canBeSold = (formatId: string, onSale: Pick<Product, 'formatId'>[]) => onSale.length === 0 || onSale.some((p) => p.formatId === formatId);

export interface HiddenReason {
  text: string;
  /** Admin page where it can be changed, when that is not the template itself. */
  link: string | null;
}

/** Why walk-in guests don't see an enabled template, or null when they do. Private templates of an event are meant to be hidden. */
export function hiddenReason(
  t: Pick<TemplateSummary, 'status' | 'visibility' | 'formatId' | 'formatName' | 'formatEnabled' | 'eventCount'>,
  products: Pick<Product, 'formatId' | 'status' | 'formatEnabled'>[]
): HiddenReason | null {
  if (t.status !== 'enabled') return null;
  if (!t.formatEnabled) return { text: 'its print size is not approved', link: null };
  if (t.visibility === 'private') return t.eventCount > 0 ? null : { text: 'it is private and not in any event', link: null };
  if (!canBeSold(t.formatId, products.filter((p) => p.status === 'active' && p.formatEnabled))) return { text: `no product on sale for ${t.formatName}`, link: '/products' };
  return null;
}
