-- Phase 2. Additive: earlier migrations and all catalogue rows are left as they were.

-- Eggetarian: may eat veg and egg dishes, never nonveg.
alter table public.profiles drop constraint profiles_diet_check;
alter table public.profiles add constraint profiles_diet_check
  check (diet in ('jain', 'veg', 'eggetarian', 'nonveg'));

-- Atomic cart write with an optimistic version check. Business rules are applied by the server
-- before calling this; the version check makes sure they were applied to the cart being replaced.
-- Returns the new version, or null if the cart changed since it was read.
create or replace function public.commerce_save_cart(
  p_user_id uuid, p_expected_version integer, p_restaurant_id text, p_constraints jsonb, p_items jsonb
) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_cart uuid;
  v_version integer;
begin
  insert into public.carts (user_id) values (p_user_id) on conflict (user_id) do nothing;
  update public.carts
     set restaurant_id = p_restaurant_id, constraints = p_constraints, version = version + 1
   where user_id = p_user_id and version = p_expected_version
  returning id, version into v_cart, v_version;
  if v_cart is null then return null; end if;

  delete from public.cart_items where cart_id = v_cart;
  insert into public.cart_items (cart_id, dish_id, quantity)
  select v_cart, i.dish_id, i.quantity
    from jsonb_to_recordset(p_items) as i(dish_id text, quantity integer);

  if exists (
    select 1 from public.cart_items ci join public.dishes d on d.id = ci.dish_id
     where ci.cart_id = v_cart and d.restaurant_id is distinct from p_restaurant_id
  ) then
    raise exception 'cart items must belong to the cart restaurant';
  end if;
  return v_version;
end;
$$;
revoke all on function public.commerce_save_cart(uuid, integer, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.commerce_save_cart(uuid, integer, text, jsonb, jsonb) to service_role;
