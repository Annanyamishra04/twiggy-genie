-- Phase 3 correction. Additive: two columns on order_previews. No policy, grant or row changes.
-- Neither column is granted to clients (earlier grants are column-level), so only the server sees them.
--   second_token_hash: hash of the second confirmation id issued for orders above the threshold.
--   rejected_at: the user said no. A rejected preview is also marked consumed, so it cannot be placed.
alter table public.order_previews
  add column second_token_hash text,
  add column rejected_at timestamptz;
