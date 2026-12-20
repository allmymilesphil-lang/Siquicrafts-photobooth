-- SiquiCrafts Photo Booth: QR photo delivery (Phase 4b).
-- Lives in its own schema, separate from All My Miles and the website tables. Nothing here is exposed through the
-- public API: only the `photobooth` Edge Function (service connection) reads or writes it.

create schema if not exists photobooth;
revoke all on schema photobooth from public;
revoke all on schema photobooth from anon, authenticated;

-- One row per booth computer. The booth keeps its key; the cloud stores only a SHA-256 hash.
create table if not exists photobooth.booths (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

-- Storage cap for all booth photos together, so the booth can never use up the account's free storage.
create table if not exists photobooth.settings (
  id int primary key default 1 check (id = 1),
  storage_cap_bytes bigint not null default 314572800 check (storage_cap_bytes > 0)
);
insert into photobooth.settings (id) values (1) on conflict (id) do nothing;

-- One downloadable print per session. The QR code holds a random token; only its hash is stored here.
create table if not exists photobooth.deliveries (
  id uuid primary key default gen_random_uuid(),
  booth_id uuid not null references photobooth.booths (id) on delete cascade,
  session_id text not null check (char_length(session_id) between 8 and 64),
  short_code text not null check (char_length(short_code) between 4 and 12),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  object_path text,
  bytes bigint not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz,
  downloads int not null default 0,
  last_download_at timestamptz,
  deleted_at timestamptz,
  unique (booth_id, session_id)
);
create index if not exists deliveries_expiry_idx on photobooth.deliveries (expires_at) where deleted_at is null;

alter table photobooth.booths enable row level security;
alter table photobooth.settings enable row level security;
alter table photobooth.deliveries enable row level security;
-- No policies on purpose: anon and signed-in users get nothing.

-- Private bucket: JPEG only, 5 MB per file. No storage policies, so only the service connection can read or write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photobooth-deliveries', 'photobooth-deliveries', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
