import { randomUUID } from 'node:crypto';
import { NEEDS_SETUP_KINDS, productInputSchema, type Product, type ProductKind, type ProductStatus } from '@shared/schemas/product';
import { AppError } from '@shared/util/result';
import type { ProductRow } from '../db/repositories/productsRepo';
import type { Actor, Repos } from './context';
import { zodFields } from './settingsService';

/** Products and prices. Nothing is seeded: SiquiCrafts enters its own products and prices. */
export class ProductService {
  constructor(private repos: Repos) {}

  list(includeArchived = false): Product[] {
    return this.repos.products.list(includeArchived).map(toProduct);
  }

  get(id: string): Product {
    const r = this.repos.products.get(id);
    if (!r) throw new AppError('NOT_FOUND', 'Product not found');
    return toProduct(r);
  }

  save(id: string | null, input: unknown, actor: Actor): Product {
    const parsed = productInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the product', zodFields(parsed.error.issues));
    const p = parsed.data;
    if (!this.repos.templates.getFormat(p.formatId)) throw new AppError('VALIDATION', 'Choose a print size', { formatId: 'Choose a print size' });
    if (this.repos.products.nameTaken(p.name, id)) throw new AppError('VALIDATION', 'A product with this name exists', { name: 'A product with this name exists' });
    const at = new Date().toISOString();
    const pid = id ?? randomUUID();
    this.repos.db.transaction(() => {
      if (id) {
        if (!this.repos.products.get(id)) throw new AppError('NOT_FOUND', 'Product not found');
        this.repos.products.update(id, { ...p, at });
      } else {
        // New products start inactive so nothing reaches customers before it is checked.
        this.repos.products.insert({ id: pid, ...p, status: 'inactive', at });
      }
      this.repos.audit.record({ actorUserId: actor.userId, action: id ? 'products.update' : 'products.create', entityType: 'product', entityId: pid });
      this.repos.outbox.enqueue('product', pid, 'upsert');
    });
    return this.get(pid);
  }

  setStatus(id: string, status: ProductStatus, actor: Actor): Product {
    const p = this.get(id);
    if (status === 'active') {
      if (!p.formatEnabled) throw new AppError('VALIDATION', `Approve the print size "${p.formatName}" before selling this product`);
      if (NEEDS_SETUP_KINDS.includes(p.kind as ProductKind) && !this.repos.printing.hasConfirmedProfile(p.formatId)) {
        throw new AppError('VALIDATION', 'Badges and magnets stay off until their print size has a confirmed test print');
      }
    }
    this.repos.db.transaction(() => {
      this.repos.products.setStatus(id, status, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'products.set_status', entityType: 'product', entityId: id, details: { status } });
      this.repos.outbox.enqueue('product', id, 'upsert');
    });
    return this.get(id);
  }

  /** Active products on approved sizes. Events with chosen products offer only those. */
  available(context: { mode: 'tourist' | 'event'; eventId: string | null }): Product[] {
    const all = this.list().filter((p) => p.status === 'active' && p.formatEnabled);
    if (context.mode === 'event' && context.eventId) {
      // Prints are part of the event: no product or price step at the booth.
      if (this.repos.events.get(context.eventId)?.booth.prints === 'included') return [];
      const ids = this.repos.products.eventProductIds(context.eventId);
      if (ids.length) return ids.map((i) => all.find((p) => p.id === i)).filter((p): p is Product => !!p);
    }
    return all;
  }

  eventProductIds(eventId: string): string[] {
    return this.repos.products.eventProductIds(eventId);
  }

  setEventProducts(eventId: string, ids: string[], actor: Actor): string[] {
    if (!this.repos.events.get(eventId)) throw new AppError('NOT_FOUND', 'Event not found');
    const unique = [...new Set(ids)];
    for (const i of unique) {
      const p = this.repos.products.get(i);
      if (!p || p.status === 'archived') throw new AppError('VALIDATION', 'One of the products is not available');
    }
    this.repos.db.transaction(() => {
      this.repos.products.setEventProducts(eventId, unique);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'events.set_products', entityType: 'event', entityId: eventId });
      this.repos.outbox.enqueue('event', eventId, 'upsert');
    });
    return unique;
  }
}

function toProduct(r: ProductRow): Product {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    kind: r.kind as ProductKind,
    formatId: r.format_id,
    priceCentavos: Number(r.price_centavos),
    copies: Number(r.copies),
    status: r.status,
    formatName: r.format_name,
    formatEnabled: !!Number(r.format_enabled),
    sortOrder: Number(r.sort_order),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}
