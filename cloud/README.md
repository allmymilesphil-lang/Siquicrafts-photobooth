# SiquiCrafts cloud (QR photo delivery)

The booth works offline. Only QR photo delivery uses the cloud: the SiquiCrafts Supabase project
(`all-my-miles`, shared with the website), in its own private schema and bucket.

| File | What it is |
|---|---|
| `supabase/migrations/20261220120000_photobooth_delivery.sql` | Schema `photobooth` (booths, deliveries, settings), private bucket `photobooth-deliveries` |
| `supabase/functions/photobooth/index.ts` | Edge Function: booth sign-up, upload, remove, storage use, and the public `photo` link check |
| `website/photos.html` | Customer download page, copied into the website repo (`siquicraft`) |

## Privacy and limits

- The bucket is private with no storage policies; the schema has row level security on and no policies, so the
  public API sees nothing. Only the Edge Function (service connection) reads or writes.
- QR codes hold a random 24-character code after `#` (never sent to the web server). The cloud stores only its SHA-256.
- Only a JPEG copy of the finished print is uploaded (at most 1800 px, 3 MB). Original photos stay on the booth.
- Copies are deleted when the link expires (default 7 days, at most 90) and immediately when the booth deletes the
  session's photos.
- All booth photos together are capped by `photobooth.settings.storage_cap_bytes` (300 MB), so the booth can never
  use up the Free plan's 1 GB, which All My Miles and the website also use.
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
