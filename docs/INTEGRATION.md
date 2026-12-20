# Integration foundations: cloud, QR codes and the customer app

Nothing in this document is connected to a live service yet. It records the design that Phase 1 code already follows,
so later phases plug in without rework.

## Shared backend

- One cloud backend serves the booth, the admin dashboard (remote view later) and the future customer app.
- Recommended: Supabase (Postgres, Storage, Auth, Row Level Security), already used by the SiquiCrafts website.
- The booth stays the source of truth for what it captured; the cloud is the source of truth for customer accounts,
  Session Passes and delivery.

## Sync model

1. Every local change writes a row to `sync_outbox` in the same transaction (already happening for events, settings and assets).
2. A background worker (Phase 4) sends `upsert`/`delete` items to the API and uploads files for `upload` items, with
   exponential backoff, resumable uploads, and idempotency keys (`entity_type:entity_id:updated_at`).
3. Duplicate prevention: one open outbox item per entity and operation (database-enforced) plus idempotent API writes.
4. Recovery: the outbox is on disk, so a restart simply resumes.
5. Customer-facing honesty: if photos have not uploaded yet, the booth says delivery is pending instead of showing a dead QR code.

## QR type B: Photo Collection

- After a session, the booth creates a random 128-bit token, stores only its **hash** with the session id, expiry and allowed
  contents, and prints/shows `https://<delivery-domain>/p/<token>`.
- The QR contains no names, emails or storage paths. Storage files stay private; the page receives short-lived signed URLs.
- Expiry, revocation and redemption limits come from event or Tourist Mode delivery settings (already configurable).
- Customers who used an authenticated Session Pass receive the session in their account automatically.

## QR type A: Session Pass (from the future customer app)

Flow at the booth (scanner screen arrives in Phase 5; the welcome screen button already exists):

1. Scan code → opaque pass id.
2. Validate with the API (signature, expiry, not already used).
3. Check that the pass is for this booth's current event or Tourist Mode location.
4. Check that the template version and product are still available and approved.
5. Load the exact template version and the customer's permitted customizations (re-validated against the template's permission rules).
6. Link the session to the customer's account id.
7. Show the settings for confirmation, then start capture.

Offline: a pass can only be honored offline if it was pre-synced to the booth (e.g. passes for a private event) and
validated with a signature the booth can check. Otherwise the booth explains that the pass needs internet and offers a normal session.

## Customer app data the booth will consume (Phase 5)

- `GET /templates?event|location` – available templates and versions, with permission rules
- `GET /products?event|location` – active products and packages, prices in centavos (PHP)
- `POST /session-passes/:id/redeem` – validates and returns the pass snapshot
- `POST /sessions` / `PUT /sessions/:id/files` – booth uploads
- `POST /sessions/:id/claim` – customer claims a walk-in session via QR

Exact endpoints will be finalized with the backend in Phase 4.
