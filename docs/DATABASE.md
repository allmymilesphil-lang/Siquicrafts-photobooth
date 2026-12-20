# Database

Local SQLite file: `<app-data>/siquicrafts-booth.sqlite` (WAL mode, foreign keys on).
Migrations live in `src/main/db/migrations` and run automatically at start-up, each inside a transaction.

## Conventions (shared with the future cloud database)

- Primary keys are UUID v4 text, generated where the row is created, so booth and cloud rows never collide.
- Timestamps are UTC ISO-8601 text.
- JSON columns store zod-validated documents (e.g. `branding_json`), validated again on every write.
- `sync_state` (`pending` / `synced`) plus the `sync_outbox` table drive cloud synchronization.
- Personal data is kept to a minimum. Customer identity will live in the cloud; the booth stores only an opaque customer id.

## Current tables (migration 001)

| Table | Purpose |
|---|---|
| `booth_identity` | One row: this booth's permanent UUID (used as `booth_id` on sessions) |
| `app_settings` | One row per settings section (`business`, `booth`, `touristMode`, `kiosk`, `delivery`, `retention`, `locale`, `sync`) |
| `admin_users` | Local staff accounts: scrypt password hash, role, lockout counters |
| `secrets` | Hashed secrets such as the kiosk exit PIN |
| `assets` | Imported images: kind, original name, MIME (sniffed), size, dimensions, SHA-256, storage path |
| `events` | Event details, status (`draft`/`active`/`archived`), branding, session rules, QR delivery, retention, schedule |
| `operating_state` | One row: current mode and live event. A CHECK constraint forbids Event Mode without an event |
| `sessions` | Photo sessions (filled from Phase 3). Has booth, mode, event, status, config snapshot, print/upload status, `is_demo` |
| `print_jobs` | Print queue (filled from Phase 4) |
| `sync_outbox` | Persistent upload/sync queue. A partial unique index allows only one open item per entity and operation |
| `audit_log` | Who did what and when (sign-ins, mode changes, event changes, kiosk exits) |

## Template tables (migration 002)

| Table | Purpose |
|---|---|
| `seed_runs` | Records which one-time seeds ran (confirmed print sizes, Siquijor collections), so deleting or renaming them is respected |
| `print_formats` | Print sizes: kind, mm, dpi, bleed, safe margin, `enabled` (= approved for customers). Seeded: 2×6 strip and 4R |
| `template_collections` | Collections (unique name, case-insensitive), accent color, active/archived |
| `templates` | Template identity: name, collection, print size, visibility, status (`draft`/`enabled`/`disabled`/`archived`), current version |
| `template_versions` | Immutable versions: layout JSON (`sqc-template@1`), permissions JSON, preview asset, note, author. UNIQUE(template, version) |
| `event_templates` | Which templates an event offers, in order |

Template artwork lives in `assets` (kinds `template_background`, `template_overlay`, `template_logo`,
`template_decoration`, `template_preview`).

## Capture (migration 003)

| Change | Purpose |
|---|---|
| `sessions` + `template_id`, `template_version_id` | The exact template version used, so reprints match even after edits |
| `sessions` + `photo_count`, `customization_json`, `retakes_used`, `photos_deleted_at` | What was taken and chosen; when photos were removed (retention, abandon or staff) |
| `session_files` | Original photos (`kind='original'`, capture index 1–8, JPEG) and the final print (`kind='final'`, index 0, PNG). Files live in `<data>/sessions/<yyyy-mm>/<session id>/` |

## Planned tables

| Phase | Tables |
|---|---|
| 4 Production | `products`, `packages`, `event_packages`, `printers`, `print_profiles`, `delivery_tokens` (hashed QR tokens with expiry and redemption counts) |
| 5 Customer app | `session_passes` (validated pass snapshots), `customer_links` (session ↔ cloud customer id) |

Sessions will always record the **template version id**, not just the template id, so reprints and customer
galleries show exactly what was produced even after a template is edited.
