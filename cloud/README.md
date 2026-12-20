# SiquiCrafts cloud (QR photo delivery)

The booth works offline. Only QR photo delivery uses the cloud: the SiquiCrafts Supabase project
(`siquicrafts`, in the SiquiCrafts organization, shared with the website), in its own private schema and bucket.

| File | What it is |
|---|---|
| `supabase/migrations/20261220120000_photobooth_delivery.sql` | Schema `photobooth` (booths, deliveries, settings), private bucket `photobooth-deliveries` |
| `supabase/functions/photobooth/index.ts` | Edge Function: booth sign-up, upload, remove, storage use, and the public `photo` link check |
| `website/photos.html` | Customer download page, copied into the website repo (`siquicraft`) |
| `supabase/migrations/20261221010000_photobooth_customer_app.sql` | Customer app: catalogs, app images (public bucket `photobooth-app`, 100 MB cap), Session Passes |
| `website/booth.html` + `website/assets/booth/` | Customer app (built from `src/web/booth` with `npm run build:web`), copied into the website repo |

## Customer app (Phase 5)

- The booth publishes a catalog: chosen designs (layout + artwork) and sticker packs. Their images go to the public
  bucket `photobooth-app` (they are decorations, never photos). The function only accepts catalog image links that
  point to this booth's own folder in that bucket.
- A Session Pass is a random token (in the QR, after `#`) plus a 6-character code for typing. The cloud stores the
  token's SHA-256, the code (unique while unused) and the design. Passes last 7 days; at most 300 new passes per
  10 minutes across all guests.
- Looking up a pass by code needs the booth key, so codes cannot be tried from the internet. After the session the
  upload marks the pass used and links it to the session, so the guest's pass page shows the photo.

## Privacy and limits

- The bucket is private with no storage policies; the schema has row level security on and no policies, so the
  public API sees nothing. Only the Edge Function (service connection) reads or writes.
- QR codes hold a random 24-character code after `#` (never sent to the web server). The cloud stores only its SHA-256.
- Only a JPEG copy of the finished print is uploaded (at most 1800 px, 3 MB). Original photos stay on the booth.
- Copies are deleted when the link expires (default 7 days, at most 90) and immediately when the booth deletes the
  session's photos.
- All booth photos together are capped by `photobooth.settings.storage_cap_bytes` (300 MB), so the booth can never
  use up the Free plan's 1 GB, which the website (order photos) also uses.
- Each booth signs up once with a SiquiCrafts owner account (`public.siquicraft_owners`); it then uses its own key,
  stored encrypted in the macOS Keychain. The cloud keeps only the key's hash. Revoke a booth by setting
  `photobooth.booths.revoked_at`.

## Deploying (done with the owner's approval)

1. Apply the migration to the project.
2. Deploy the `photobooth` function with **verify_jwt off** (each route checks its own credentials).
3. Copy `website/photos.html` into the website repo root and deploy the site.
4. In the booth: QR and Photo Delivery → set the download page address (for example `https://<site>/photos.html`)
   → Connect booth with the owner account.

## Changing the storage cap

```sql
update photobooth.settings set storage_cap_bytes = 400 * 1024 * 1024 where id = 1;
```
