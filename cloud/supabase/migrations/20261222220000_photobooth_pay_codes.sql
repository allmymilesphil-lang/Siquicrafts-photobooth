-- Personal pay QR: a signed-in customer opens "Pay at the booth" in the app and gets a short-lived pay code
-- (8 letters, works 5 minutes). The booth scans it and pays a session from their SiquiCrafts credits.
-- Only the code's SHA-256 hash is stored. A code pays one session only (used_ref = '<booth id>:<session id>').
-- Read and written only by the photobooth function (service connection): RLS on, no policies, no grants.
create table if not exists photobooth.pay_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_ref text
);
create index if not exists pay_codes_user_idx on photobooth.pay_codes (user_id);
alter table photobooth.pay_codes enable row level security;
revoke all on photobooth.pay_codes from public, anon, authenticated;
