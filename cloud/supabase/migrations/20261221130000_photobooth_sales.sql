-- SiquiCrafts Photo Booth: booth sales for SiquiCrafts Studio.
-- One small record per completed booth session (product, price, paid or not, event). No photos and no personal
-- details from the booth. When the guest used a Session Pass while signed in, the sale is linked to their account.
-- Written only by the `photobooth` Edge Function (booth key); read only by SiquiCrafts owners through
-- public.sqc_booth_sales().

create table if not exists photobooth.sales (
  booth_id uuid not null references photobooth.booths (id) on delete cascade,
  session_id text not null check (char_length(session_id) between 8 and 64),
  short_code text not null check (char_length(short_code) between 4 and 12),
  mode text not null check (mode in ('tourist', 'event')),
  event_name text check (char_length(event_name) <= 120),
  location_name text check (char_length(location_name) <= 120),
  product_name text check (char_length(product_name) <= 120),
  copies int check (copies between 0 and 100),
  price_centavos bigint check (price_centavos between 0 and 100000000),
  started_at timestamptz not null,
  completed_at timestamptz,
  paid_at timestamptz,
  payment_method text check (payment_method in ('cash', 'gcash', 'other')),
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (booth_id, session_id)
);
create index if not exists sales_completed_idx on photobooth.sales (completed_at desc);
create index if not exists sales_user_idx on photobooth.sales (user_id) where user_id is not null;
alter table photobooth.sales enable row level security;
-- No policies on purpose: only the Edge Function and the owner-only function below read it.

-- Booth sales for SiquiCrafts Studio, newest first. Owners only.
create or replace function public.sqc_booth_sales(p_from timestamptz default null, p_to timestamptz default null)
returns table (
  booth_name text,
  session_id text,
  short_code text,
  mode text,
  event_name text,
  location_name text,
  product_name text,
  copies int,
  price_centavos bigint,
  started_at timestamptz,
  completed_at timestamptz,
  paid_at timestamptz,
  payment_method text,
  customer_user_id uuid,
  customer_name text,
  customer_email text,
  customer_phone text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_siquicraft_owner() then
    raise exception 'Only SiquiCrafts owners can see booth sales' using errcode = '42501';
  end if;
  return query
    select b.name, s.session_id, s.short_code, s.mode, s.event_name, s.location_name, s.product_name, s.copies,
           s.price_centavos, s.started_at, s.completed_at, s.paid_at, s.payment_method,
           s.user_id, c.name, u.email::text, c.phone
    from photobooth.sales s
    join photobooth.booths b on b.id = s.booth_id
    left join public.sqc_customers c on c.user_id = s.user_id
    left join auth.users u on u.id = s.user_id
    where (p_from is null or coalesce(s.completed_at, s.started_at) >= p_from)
      and (p_to is null or coalesce(s.completed_at, s.started_at) < p_to)
    order by coalesce(s.completed_at, s.started_at) desc
    limit 5000;
end $$;
revoke all on function public.sqc_booth_sales(timestamptz, timestamptz) from public, anon;
grant execute on function public.sqc_booth_sales(timestamptz, timestamptz) to authenticated;
