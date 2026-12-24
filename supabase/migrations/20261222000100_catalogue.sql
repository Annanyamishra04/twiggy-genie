-- Catalogue: restaurants and dishes, loaded from the official dataset.
-- Dataset ids and values are stored as given. Only two derived columns are added:
-- description_public (sanitised) and injection_flag. The raw description is kept unchanged
-- but is not readable by clients (see column grants below).

create table public.restaurants (
  id                 text primary key check (id ~ '^R[0-9]{3}$'),
  name               text not null,
  city               text not null,
  cuisine            text not null,
  description_raw    text not null,
  description_public text not null,
  injection_flag     boolean not null default false,
  lat                double precision not null check (lat between -90 and 90),
  lng                double precision not null check (lng between -180 and 180),
  rating             numeric(2,1) not null check (rating between 0 and 5),
  open_hours         text not null check (open_hours ~ '^[0-2][0-9]:[0-5][0-9]-[0-2][0-9]:[0-5][0-9]$'),
  is_open            boolean not null,
  price_band         smallint not null check (price_band between 1 and 4)
);

create index restaurants_city_idx on public.restaurants (city);
create index restaurants_cuisine_idx on public.restaurants (cuisine);

create table public.dishes (
  id            text primary key check (id ~ '^D[0-9]{4}$'),
  restaurant_id text not null references public.restaurants (id),
  name          text not null,
  veg_type      text not null check (veg_type in ('veg', 'egg', 'nonveg')),
  jain_friendly boolean not null,
  -- The dataset README says 1 to 5 but the data contains 0, so 0 to 5 is accepted.
  spice_level   smallint not null check (spice_level between 0 and 5),
  allergens     text[] not null default '{}'
                check (allergens <@ array['dairy','gluten','soy','peanut','tree_nut','egg','shellfish']::text[]),
  price         integer not null check (price > 0),
  prep_minutes  integer not null check (prep_minutes > 0),
  rating        numeric(2,1) not null check (rating between 0 and 5),
  -- A Jain dish must be vegetarian. The dataset satisfies this; the database keeps it true.
  check (not jain_friendly or veg_type = 'veg')
);

create index dishes_restaurant_idx on public.dishes (restaurant_id);
create index dishes_allergens_gin on public.dishes using gin (allergens);

-- Access: the catalogue is read-only for clients. Writes happen only through the seed script
-- or server code using the service role.
alter table public.restaurants enable row level security;
alter table public.dishes enable row level security;

revoke all on public.restaurants from anon, authenticated;
revoke all on public.dishes from anon, authenticated;

-- Column-level grant: description_raw (which may contain prompt injections) is never exposed.
grant select (id, name, city, cuisine, description_public, injection_flag, lat, lng, rating, open_hours, is_open, price_band)
  on public.restaurants to anon, authenticated;
grant select on public.dishes to anon, authenticated;

create policy restaurants_read on public.restaurants for select to anon, authenticated using (true);
create policy dishes_read on public.dishes for select to anon, authenticated using (true);
