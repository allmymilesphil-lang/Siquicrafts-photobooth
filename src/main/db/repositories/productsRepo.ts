import type { ProductStatus } from '@shared/schemas/product';
import type { Db } from '../sqlite';

export interface ProductRow {
  id: string;
  name: string;
  description: string;
  kind: string;
  format_id: string;
  price_centavos: number;
  copies: number;
  status: ProductStatus;
  sort_order: number;
  created_at: string;
  updated_at: string;
  format_name: string;
  format_enabled: number;
}

const SELECT = `SELECT p.*, f.name AS format_name, f.enabled AS format_enabled
  FROM products p JOIN print_formats f ON f.id = p.format_id`;

export class ProductsRepo {
  constructor(private db: Db) {}

  list(includeArchived: boolean): ProductRow[] {
    return this.db.all<ProductRow>(`${SELECT} ${includeArchived ? '' : "WHERE p.status != 'archived'"} ORDER BY p.sort_order, p.name`);
  }
  get(id: string): ProductRow | undefined {
    return this.db.get<ProductRow>(`${SELECT} WHERE p.id = ?`, [id]);
  }
  nameTaken(name: string, exceptId: string | null): boolean {
    return !!this.db.get('SELECT 1 FROM products WHERE name = ? COLLATE NOCASE AND id != ?', [name, exceptId ?? '']);
  }
  insert(r: { id: string; name: string; description: string; kind: string; formatId: string; priceCentavos: number; copies: number; status: ProductStatus; at: string }) {
    const order = Number(this.db.get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM products')?.n ?? 1);
    this.db.run(
      `INSERT INTO products (id, name, description, kind, format_id, price_centavos, copies, status, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.name, r.description, r.kind, r.formatId, r.priceCentavos, r.copies, r.status, order, r.at, r.at]
    );
  }
  update(id: string, r: { name: string; description: string; kind: string; formatId: string; priceCentavos: number; copies: number; at: string }) {
    this.db.run(
      `UPDATE products SET name = ?, description = ?, kind = ?, format_id = ?, price_centavos = ?, copies = ?, updated_at = ?, sync_state = 'pending' WHERE id = ?`,
      [r.name, r.description, r.kind, r.formatId, r.priceCentavos, r.copies, r.at, id]
    );
  }
  setStatus(id: string, status: ProductStatus, at: string) {
    this.db.run("UPDATE products SET status = ?, updated_at = ?, sync_state = 'pending' WHERE id = ?", [status, at, id]);
  }
  eventProductIds(eventId: string): string[] {
    return this.db.all<{ product_id: string }>('SELECT product_id FROM event_products WHERE event_id = ? ORDER BY sort_order', [eventId]).map((r) => r.product_id);
  }
  setEventProducts(eventId: string, ids: string[]) {
    this.db.run('DELETE FROM event_products WHERE event_id = ?', [eventId]);
    ids.forEach((pid, i) => this.db.run('INSERT INTO event_products (event_id, product_id, sort_order) VALUES (?, ?, ?)', [eventId, pid, i]));
  }
}
