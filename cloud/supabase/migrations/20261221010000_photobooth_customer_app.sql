-- SiquiCrafts Photo Booth: customer app (Phase 5).
-- Guests design their strip on the website before their turn; the design is saved to a Session Pass.
-- Same rules as delivery: own schema, row level security on with no policies, only the `photobooth` Edge Function
-- (service connection) reads or writes. Customer photos stay in the private delivery bucket.

-- What the app shows: the designs and sticker packs the booth publishes (one catalog per booth).
create table if not exists photobooth.catalogs (
  booth_id uuid primary key references photobooth.booths (id) on delete cascade,
  catalog jsonb not null,
  published_at timestamptz not null default now()
);

-- Design artwork and sticker images the booth chose to publish. Stored once per booth by content hash.
create table if not exists photobooth.app_assets (
  booth_id uuid not null references photobooth.booths (id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_path text not null,
  bytes bigint not null,
  created_at timestamptz not null default now(),
  primary key (booth_id, sha256)
);

-- Session Passes. The QR holds a random token (only its hash is stored); the 6-character code can be typed at the
-- booth, which needs the booth's key to look it up. A design holds the template choice, sticker positions and the
-- optional name and message only. Passes are deleted one day after they expire.
create table if not exists photobooth.passes (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  code text not null check (code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'),
  design jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  booth_id uuid references photobooth.booths (id) on delete set null,
  session_id text,
  used_at timestamptz
);
create unique index if not exists passes_active_code_idx on photobooth.passes (code) where used_at is null;
create index if not exists passes_expiry_idx on photobooth.passes (expires_at);
create index if not exists passes_created_idx on photobooth.passes (created_at);

-- Separate limit for published artwork, so it can never crowd out customer photos or the website.
alter table photobooth.settings add column if not exists app_assets_cap_bytes bigint not null default 104857600 check (app_assets_cap_bytes > 0);

alter table photobooth.catalogs enable row level security;
alter table photobooth.app_assets enable row level security;
alter table photobooth.passes enable row level security;
-- No policies on purpose.

-- Public bucket for published design artwork and stickers only (never photos). PNG or JPEG, 5 MB per file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photobooth-app', 'photobooth-app', true, 5242880, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;
