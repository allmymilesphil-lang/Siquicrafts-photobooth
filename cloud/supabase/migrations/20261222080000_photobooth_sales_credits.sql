-- Booth sessions paid with SiquiCrafts credits (Session Pass account) are recorded as payment_method 'credits'.
-- The credits themselves are spent in public.sqc_credit_ledger (ref_type 'booth_session') by the photobooth function.
alter table photobooth.sales drop constraint if exists sales_payment_method_check;
alter table photobooth.sales add constraint sales_payment_method_check
  check (payment_method in ('cash', 'gcash', 'other', 'credits'));
