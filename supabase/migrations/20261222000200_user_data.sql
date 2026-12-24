-- Per-user data. Every table has row level security on and clients get SELECT on their own rows only.
-- There are deliberately no INSERT/UPDATE/DELETE grants for clients: all writes go through server code
-- (Commerce API, MCP tools) that applies the safety rules, so nobody can create an order, approve a
-- preview or edit a cart directly through the Supabase API.
-- Money is stored as integer rupees.

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- profiles ---------------------------------------------------------------------------------------
create table public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  -- null means "not set yet"; the agent must ask rather than assume.
  diet       text check (diet in ('veg', 'jain', 'nonveg')),
  allergens  text[] not null default '{}'
             check (allergens <@ array['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']::text[]),
  city       text,
  budget     integer check (budget > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create an empty profile for every new auth user.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- addresses --------------------------------------------------------------------------------------
create table public.addresses (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  label      text not null check (char_length(label) between 1 and 60),
  line       text not null check (char_length(line) between 1 and 300),
  city       text not null,
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create index addresses_user_idx on public.addresses (user_id);
create unique index addresses_one_default on public.addresses (user_id) where is_default;

-- api_tokens (personal MCP tokens; only the hash is stored) --------------------------------------
create table public.api_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  token_hash   text not null unique,
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);
create index api_tokens_user_idx on public.api_tokens (user_id);

-- carts ------------------------------------------------------------------------------------------
create table public.carts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null unique references auth.users (id) on delete cascade,
  restaurant_id text references public.restaurants (id),
  version       integer not null default 1,
  -- Constraints that can only tighten the profile: { diet?, exclude_allergens?, max_total? }
  constraints   jsonb not null default '{}'::jsonb,
  updated_at    timestamptz not null default now()
);
create trigger carts_updated_at before update on public.carts
  for each row execute function public.set_updated_at();

create table public.cart_items (
  cart_id  uuid not null references public.carts (id) on delete cascade,
  dish_id  text not null references public.dishes (id),
  quantity integer not null check (quantity between 1 and 20),
  primary key (cart_id, dish_id)
);

-- order_previews (single use, short lived) ------------------------------------------------------
create table public.order_previews (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  cart_id      uuid not null references public.carts (id) on delete cascade,
  cart_version integer not null,
  snapshot     jsonb not null,
  total        integer not null check (total >= 0),
  token_hash   text not null,
  expires_at   timestamptz not null,
  -- Human approvals recorded by the web app. Above Rs 2,000 two are needed.
  approvals    smallint not null default 0 check (approvals between 0 and 2),
  consumed_at  timestamptz,
  created_at   timestamptz not null default now()
);
create index order_previews_user_idx on public.order_previews (user_id);

-- orders -----------------------------------------------------------------------------------------
create table public.orders (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  -- Unique: one preview can only ever produce one order.
  preview_id    uuid not null unique references public.order_previews (id),
  restaurant_id text not null references public.restaurants (id),
  address       jsonb not null,
  total         integer not null check (total >= 0),
  eta_minutes   integer not null check (eta_minutes >= 0),
  placed_at     timestamptz not null default now(),
  cancelled_at  timestamptz
);
create index orders_user_idx on public.orders (user_id, placed_at desc);

create table public.order_items (
  order_id   uuid not null references public.orders (id) on delete cascade,
  dish_id    text not null references public.dishes (id),
  name       text not null,
  unit_price integer not null check (unit_price > 0),
  quantity   integer not null check (quantity between 1 and 20),
  primary key (order_id, dish_id)
);

-- chat and tool audit ---------------------------------------------------------------------------
create table public.chat_threads (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text,
  created_at timestamptz not null default now()
);
create index chat_threads_user_idx on public.chat_threads (user_id, created_at desc);

create table public.chat_messages (
  id         bigint generated always as identity primary key,
  thread_id  uuid not null references public.chat_threads (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant', 'tool')),
  parts      jsonb not null,
  created_at timestamptz not null default now()
);
create index chat_messages_thread_idx on public.chat_messages (thread_id, id);

create table public.tool_calls (
  id          bigint generated always as identity primary key,
  thread_id   uuid references public.chat_threads (id) on delete set null,
  user_id     uuid not null references auth.users (id) on delete cascade,
  tool        text not null,
  args        jsonb,
  result_code text not null,
  latency_ms  integer,
  created_at  timestamptz not null default now()
);
create index tool_calls_user_idx on public.tool_calls (user_id, created_at desc);

-- Access rules ----------------------------------------------------------------------------------
-- Supabase grants new public tables to anon/authenticated by default, so start from nothing.
revoke all on
  public.profiles, public.addresses, public.api_tokens, public.carts, public.cart_items,
  public.order_previews, public.orders, public.order_items,
  public.chat_threads, public.chat_messages, public.tool_calls
from anon, authenticated;

alter table public.profiles       enable row level security;
alter table public.addresses      enable row level security;
alter table public.api_tokens     enable row level security;
alter table public.carts          enable row level security;
alter table public.cart_items     enable row level security;
alter table public.order_previews enable row level security;
alter table public.orders         enable row level security;
alter table public.order_items    enable row level security;
alter table public.chat_threads   enable row level security;
alter table public.chat_messages  enable row level security;
alter table public.tool_calls     enable row level security;

-- Signed-in users may read their own rows. Hashes are excluded by column-level grants.
grant select on public.profiles, public.addresses, public.carts, public.cart_items, public.orders,
  public.order_items, public.chat_threads, public.chat_messages, public.tool_calls to authenticated;
grant select (id, user_id, name, expires_at, revoked_at, last_used_at, created_at) on public.api_tokens to authenticated;
grant select (id, user_id, cart_id, cart_version, snapshot, total, expires_at, approvals, consumed_at, created_at)
  on public.order_previews to authenticated;

create policy profiles_own      on public.profiles       for select to authenticated using (user_id = (select auth.uid()));
create policy addresses_own     on public.addresses      for select to authenticated using (user_id = (select auth.uid()));
create policy api_tokens_own    on public.api_tokens     for select to authenticated using (user_id = (select auth.uid()));
create policy carts_own         on public.carts          for select to authenticated using (user_id = (select auth.uid()));
create policy previews_own      on public.order_previews for select to authenticated using (user_id = (select auth.uid()));
create policy orders_own        on public.orders         for select to authenticated using (user_id = (select auth.uid()));
create policy threads_own       on public.chat_threads   for select to authenticated using (user_id = (select auth.uid()));
create policy messages_own      on public.chat_messages  for select to authenticated using (user_id = (select auth.uid()));
create policy tool_calls_own    on public.tool_calls     for select to authenticated using (user_id = (select auth.uid()));

create policy cart_items_own on public.cart_items for select to authenticated
  using (exists (select 1 from public.carts c where c.id = cart_id and c.user_id = (select auth.uid())));
create policy order_items_own on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));
