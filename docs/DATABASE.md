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
| `events` | Event details, status (`draft`/`active`/`archived`), branding, session rules, booth flow (`booth_json`, migration 017), QR delivery, retention, schedule |
| `operating_state` | One row: current mode and live event. A CHECK constraint forbids Event Mode without an event |
| `sessions` | Photo sessions (filled from Phase 3). Has booth, mode, event, status, config snapshot, print/upload status, `is_demo` |
| `print_jobs` | Print queue (filled from Phase 4) |
| `sync_outbox` | Persistent upload/sync queue. A partial unique index allows only one open item per entity and operation |
| `audit_log` | Who did what and when (sign-ins, mode changes, event changes, kiosk exits) |

## Template tables (migration 002)

| Table | Purpose |
|---|---|
| `seed_runs` | Records which one-time seeds ran (confirmed print sizes, Siquijor collections), so deleting or renaming them is respected |
| `event_categories` | Event categories (migration 015). Built-in ids such as `wedding`; `other` always exists. `events.event_type` holds the id |
| `event_themes`, `event_theme_art` | Event themes: category, cover, colors and font; artwork per print format, or per layout (`layout_id`, '' = all) and role |
| `event_designs` | Print designs of an event (migration 016): layout, theme, options, copy of the theme's look, and the private template each one makes. `events.details_json` holds the names and message |
| `print_formats` | Print sizes: kind, mm, dpi, bleed, safe margin, `enabled` (= approved for customers). Seeded: 2×6 strip and 4R |
| `template_collections` | Collections (unique name, case-insensitive), accent color, active/archived |
| `templates` | Template identity: name, collection, print size, visibility, status (`draft`/`enabled`/`disabled`/`archived`), current version, `parties_json` (groups it is suggested to at the booth) |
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

## Production (migration 004)

| Change | Purpose |
|---|---|
| `products` | Name, kind, print size, price in centavos (entered by staff), copies, status (new products start off sale) |
| `event_products` | Products offered at one event (none = all active products) |
| `printers` | Printers added from the Mac's list, with detected model and in-use flag |
| `print_profiles` | Paper setup per printer and print size (paper mm, per sheet, fit, borderless, `cut_guides`, `confirmed_at`) |
| `print_routes` | Which printer prints each size, for `tourist` or an event id (events fall back to Tourist Mode) |
| `sessions` + `product_id`, `price_centavos` | What the customer chose and its price at the time |
| `print_jobs` + `printer_id`, `profile_id`, `sheets`, `reason`, `attempts` | Queue with retries; a unique index allows one `session` print per session (reprints are separate) |

## Delivery (migration 005)

| Table | Purpose |
|---|---|
| `deliveries` | One per session with a QR link: random token (to show the QR again), its hash, share JPEG path, expiry, upload status, retries. Also the upload queue |
| `cloud_link` | This booth's cloud connection: cloud booth id, name, booth key encrypted by the OS, last contact, storage use |

The cloud side has its own schema, documented in `cloud/README.md`.

## Planned tables

| Phase | Tables |
|---|---|
| 5 Customer app | `session_passes` (validated pass snapshots), `customer_links` (session ↔ cloud customer id) |

Sessions will always record the **template version id**, not just the template id, so reprints and customer
galleries show exactly what was produced even after a template is edited.

## Print fine-tuning (migration 006)

`print_profiles` gains `offset_x_mm`, `offset_y_mm` (move the printed page right/down, −10 to 10 mm) and `scale_pct` (90 to 110 %, default 100). Borderless printers place the page slightly differently; staff set these after a test print. Changing them clears the profile's confirmed test print.

## Sticker packs (migration 007)

`sticker_packs` (name unique, `enabled`, order) and `custom_stickers` (pack, `asset_id`, name, order). Sticker images are PNG assets of kind `sticker` (content-addressed like template artwork). Guests place them as `custom:<sticker id>`; the main process only accepts ids from enabled packs. Deleting a pack does not change prints already made, because stickers are part of the saved print image. Built-in island stickers are code (`src/shared/stickers.ts`), not rows.

## Customer app (migration 008)

`templates.in_app` and `sticker_packs.in_app` mark what guests can use in the customer app (designs must also be on
for Tourist Mode). `sessions.pass_token_hash` links a session to the Session Pass it was started from (only the
SHA-256 of the pass token; the token itself never reaches the booth's database). `app_published_assets` remembers
which images (by SHA-256) are already in the cloud's public app bucket, and `app_publish_state` (one row) holds the
last publish time, the catalog hash and the last error, so the admin page can say when something changed since.

## Pay before the photos (migration 020)

`sessions.pay_first` marks a session that must be paid before the camera opens. `credits_tried` is set while a credits
payment may have gone through without an answer, and `refund_due` asks the booth to give any credits back when online.
