-- Session Passes made while a customer is signed in to the SiquiCrafts website belong to that account
-- (shown under "Photo booth" in My account). Applied after the customer app migration.
alter table photobooth.passes add column if not exists user_id uuid references auth.users (id) on delete set null;
create index if not exists passes_user_idx on photobooth.passes (user_id);
