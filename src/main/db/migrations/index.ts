import type { Db } from '../sqlite';
import { m001_foundation } from './001_foundation';
import { m002_templates } from './002_templates';
import { m003_capture } from './003_capture';
import { m004_production } from './004_production';
import { m005_delivery } from './005_delivery';
import { m006_print_adjust } from './006_print_adjust';
import { m007_sticker_packs } from './007_sticker_packs';
import { m008_customer_app } from './008_customer_app';
import { m009_own_designs } from './009_own_designs';
import { m010_sales } from './010_sales';
import { m011_print_orders } from './011_print_orders';
import { m012_credits } from './012_credits';
import { m013_template_delete } from './013_template_delete';
import { m014_sheet_grid } from './014_sheet_grid';
import { m015_event_themes } from './015_event_themes';
import { m016_event_designs } from './016_event_designs';
import { m017_event_booth } from './017_event_booth';
import { m018_never_lose } from './018_never_lose';
import { m019_quantity } from './019_quantity';
import { m020_pay_first } from './020_pay_first';
import { m021_template_parties } from './021_template_parties';

export interface Migration {
  version: number;
  name: string;
  up: string;
}

/** Ordered list. Never edit a released migration; add a new one instead. */
export const MIGRATIONS: Migration[] = [m001_foundation, m002_templates, m003_capture, m004_production, m005_delivery, m006_print_adjust, m007_sticker_packs, m008_customer_app, m009_own_designs, m010_sales, m011_print_orders, m012_credits, m013_template_delete, m014_sheet_grid, m015_event_themes, m016_event_designs, m017_event_booth, m018_never_lose, m019_quantity,
  m020_pay_first, m021_template_parties
];

export function runMigrations(db: Db): { applied: number[]; current: number } {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const done = new Set(db.all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => Number(r.version)));
  const applied: number[] = [];
  for (const m of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.up);
      db.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
        m.version,
        m.name,
        new Date().toISOString()
      ]);
    });
    applied.push(m.version);
  }
  const current = Number(db.get<{ v: number }>('SELECT MAX(version) AS v FROM schema_migrations')?.v ?? 0);
  return { applied, current };
}
