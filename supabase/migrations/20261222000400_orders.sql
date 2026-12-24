-- Phase 3. Additive: no table, column, policy or row from earlier migrations is changed.

-- Turns one preview into one order, atomically. The server applies the business rules first; this
-- function re-checks, under row locks, that nothing it relied on has changed in the meantime:
-- the preview is unused and unexpired, the cart and profile are the ones that were validated, the
-- price still matches and, above the approval threshold, two human approvals are recorded.
-- Returns {"code":"OK","order_id":...} or {"code":<refusal>}.
create or replace function public.commerce_place_order(
  p_user_id uuid, p_preview_id uuid, p_profile jsonb, p_approval_above integer, p_now timestamptz
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_preview public.order_previews%rowtype;
  v_version integer;
  v_total bigint;
  v_order uuid;
begin
  select * into v_preview from public.order_previews
   where id = p_preview_id and user_id = p_user_id for update;
  if not found then return jsonb_build_object('code', 'INVALID_CONFIRMATION'); end if;
  if v_preview.consumed_at is not null then return jsonb_build_object('code', 'CONFIRMATION_USED'); end if;
  if v_preview.expires_at <= p_now then return jsonb_build_object('code', 'CONFIRMATION_EXPIRED'); end if;
  if v_preview.total > p_approval_above and v_preview.approvals < 2 then
    return jsonb_build_object('code', 'APPROVAL_REQUIRED');
  end if;

  select version into v_version from public.carts
   where id = v_preview.cart_id and user_id = p_user_id for update;
  if v_version is distinct from v_preview.cart_version then return jsonb_build_object('code', 'CART_CHANGED'); end if;

  perform 1 from public.profiles
    where user_id = p_user_id
      and diet is not distinct from (p_profile ->> 'diet')
      and budget is not distinct from (p_profile ->> 'budget')::integer
      and to_jsonb(allergens) = p_profile -> 'allergens'
    for share;
  if not found then return jsonb_build_object('code', 'CART_CHANGED'); end if;

  select sum(d.price * ci.quantity) into v_total
    from public.cart_items ci join public.dishes d on d.id = ci.dish_id
   where ci.cart_id = v_preview.cart_id;
  if v_total is distinct from v_preview.total then return jsonb_build_object('code', 'PRICE_CHANGED'); end if;

  insert into public.orders (user_id, preview_id, restaurant_id, address, total, eta_minutes, placed_at)
  values (p_user_id, v_preview.id, v_preview.snapshot -> 'restaurant' ->> 'id', v_preview.snapshot -> 'address',
          v_preview.total, (v_preview.snapshot ->> 'eta_minutes')::integer, p_now)
  returning id into v_order;

  insert into public.order_items (order_id, dish_id, name, unit_price, quantity)
  select v_order, d.id, d.name, d.price, ci.quantity
    from public.cart_items ci join public.dishes d on d.id = ci.dish_id
   where ci.cart_id = v_preview.cart_id;

  update public.order_previews set consumed_at = p_now where id = v_preview.id;
  -- Empty the cart and bump its version, so every other preview of it stops working too.
  delete from public.cart_items where cart_id = v_preview.cart_id;
  update public.carts set restaurant_id = null, constraints = '{}'::jsonb, version = version + 1
   where id = v_preview.cart_id;

  return jsonb_build_object('code', 'OK', 'order_id', v_order);
end;
$$;
revoke all on function public.commerce_place_order(uuid, uuid, jsonb, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.commerce_place_order(uuid, uuid, jsonb, integer, timestamptz) to service_role;
