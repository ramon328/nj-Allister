-- 0012: compatibilidad durante el despliegue de 0010.
-- La versión publicada de la tienda (antes de este cambio) no envía "options" en los ítems.
-- Para no bloquear sus compras mientras se despliega, si un ítem NO trae la clave "options"
-- se acepta sin elegir una opción obligatoria SOLO si esa opción tiene un valor sin recargo
-- (nunca se cobra de menos). La tienda nueva siempre envía "options" y queda estricta.

-- ---------- create_guest_order: compatibilidad con clientes sin "options" ----------
-- Misma firma que 0002. Cambios: valida las opciones elegidas contra products.options
-- (obligatorias, valor existente), suma el recargo al precio unitario, guarda la etiqueta
-- legible en variant_label, el detalle en order_items.options y las instrucciones por ítem.
create or replace function public.create_guest_order(
  p_items jsonb, p_contact jsonb, p_address jsonb, p_request_id uuid, p_terms_version text,
  p_notes text default null, p_promo_code text default null, p_user_id uuid default null)
returns table (new_order_id uuid, access_token text)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_email text := lower(trim(p_contact->>'email'));
  v_order uuid; v_token text; v_item jsonb; v_product public.products%rowtype;
  v_qty int; v_subtotal int := 0; v_units int := 0; v_pct int := 0; v_discount int := 0;
  v_shipping int; v_free_min int; v_updated int; v_variant text;
  v_sel jsonb; v_def jsonb; v_pick jsonb; v_val jsonb; v_delta int; v_unit int;
  v_norm jsonb; v_labels text[]; v_instr text;
begin
  if p_request_id is null then raise exception 'request id required' using errcode = '22023'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email' using errcode = '22023'; end if;
  if length(coalesce(p_contact->>'name', '')) < 2 or length(coalesce(p_contact->>'phone', '')) < 7 then
    raise exception 'invalid contact' using errcode = '22023';
  end if;
  select o.id, o.guest_token into v_order, v_token from public.orders o where o.guest_email = v_email and o.checkout_key = p_request_id;
  if found then new_order_id := v_order; access_token := v_token; return next; return; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'invalid cart' using errcode = '22023';
  end if;
  if (select count(distinct (item->>'product_id') || '|' || coalesce(item->>'variant', '') || '|' || coalesce((item->'options')::text, '') || '|' || coalesce(item->>'instructions', ''))
      from jsonb_array_elements(p_items) item) <> jsonb_array_length(p_items) then
    raise exception 'duplicate or missing product' using errcode = '22023';
  end if;
  if length(coalesce(p_notes, '')) > 300 then raise exception 'notes too long' using errcode = '22023'; end if;
  if (select count(*) from public.orders where guest_email = v_email and status = 'pending') >= 3 then
    raise exception 'pending order limit' using errcode = '22023';
  end if;
  select shipping_clp, free_shipping_min_clp into v_shipping, v_free_min from public.shop_settings where id = 1;
  v_token := encode(gen_random_bytes(24), 'hex');
  insert into public.orders(address, notes, checkout_key, terms_version, guest_email, guest_name, guest_phone, guest_token, user_id)
  values (p_address, nullif(trim(p_notes), ''), p_request_id, p_terms_version, v_email, left(trim(p_contact->>'name'), 80), left(trim(p_contact->>'phone'), 20), v_token, p_user_id)
  returning id into v_order;
  for v_item in select value from jsonb_array_elements(p_items) order by value->>'product_id' loop
    if coalesce(v_item->>'quantity', '') !~ '^[0-9]{1,2}$' then raise exception 'invalid quantity' using errcode = '22023'; end if;
    v_qty := (v_item->>'quantity')::int;
    if v_qty not between 1 and 20 then raise exception 'invalid quantity' using errcode = '22023'; end if;
    v_units := v_units + v_qty;
    if v_units > 12 then raise exception 'guest unit limit' using errcode = 'P0001'; end if;
    select * into v_product from public.products where id = (v_item->>'product_id')::uuid and active for update;
    if not found then raise exception 'product unavailable' using errcode = 'P0002'; end if;

    v_variant := nullif(trim(coalesce(v_item->>'variant', '')), '');
    if v_variant is not null and jsonb_array_length(v_product.variants) > 0
       and not exists (select 1 from jsonb_array_elements(v_product.variants) v where v->>'title' = v_variant) then
      raise exception 'invalid variant' using errcode = '22023';
    end if;

    -- Opciones: cada elegida debe existir; las obligatorias no pueden faltar.
    v_sel := coalesce(v_item->'options', '[]'::jsonb);
    if jsonb_typeof(v_sel) <> 'array' or jsonb_array_length(v_sel) > 3 then raise exception 'invalid option' using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(v_sel) s
               where jsonb_typeof(s.value) <> 'object'
                  or not exists (select 1 from jsonb_array_elements(v_product.options) d where d->>'name' = s.value->>'name'))
       or (select count(distinct s.value->>'name') from jsonb_array_elements(v_sel) s) <> jsonb_array_length(v_sel) then
      raise exception 'invalid option' using errcode = '22023';
    end if;
    v_delta := 0; v_norm := '[]'::jsonb; v_labels := '{}';
    for v_def in select d.value from jsonb_array_elements(v_product.options) with ordinality d(value, n) order by d.n loop
      v_pick := null; v_val := null;
      select s.value into v_pick from jsonb_array_elements(v_sel) s where s.value->>'name' = v_def->>'name' limit 1;
      if v_pick is null then
        -- Clientes antiguos (sin la clave "options") pueden omitirla solo si existe un valor sin recargo:
        -- así nunca se cobra de menos. Quien envía "options" debe elegir las obligatorias.
        if coalesce((v_def->>'required')::boolean, true)
           and (v_item ? 'options' or not exists (select 1 from jsonb_array_elements(v_def->'values') x where coalesce((x.value->>'price_delta_clp')::int, 0) = 0)) then
          raise exception 'missing option' using errcode = '22023';
        end if;
        continue;
      end if;
      select x.value into v_val from jsonb_array_elements(v_def->'values') x where x.value->>'label' = v_pick->>'value' limit 1;
      if v_val is null then raise exception 'invalid option' using errcode = '22023'; end if;
      v_delta := v_delta + coalesce((v_val->>'price_delta_clp')::int, 0);
      v_norm := v_norm || jsonb_build_array(jsonb_build_object('name', v_def->>'name', 'value', v_val->>'label', 'price_delta_clp', coalesce((v_val->>'price_delta_clp')::int, 0)));
      v_labels := v_labels || ((v_def->>'name') || ': ' || (v_val->>'label'));
    end loop;
    v_unit := v_product.price_clp + v_delta;
    if (v_item->>'unit_price_clp')::numeric is distinct from v_unit::numeric then
      raise exception 'price changed' using errcode = '22023';
    end if;
    v_instr := nullif(trim(coalesce(v_item->>'instructions', '')), '');
    if length(coalesce(v_instr, '')) > 300 then raise exception 'instructions too long' using errcode = '22023'; end if;

    update public.products set stock = stock - v_qty where id = v_product.id and stock >= v_qty;
    get diagnostics v_updated = row_count;
    if v_updated = 0 then raise exception 'insufficient stock for %', v_product.name using errcode = 'P0001'; end if;
    insert into public.order_items(order_id, product_id, name, sku, variant_label, unit_price_clp, quantity, image_url, options, instructions)
    values (v_order, v_product.id, v_product.name, v_product.sku,
      nullif(array_to_string(array_remove(array[v_variant] || v_labels, null), ' · '), ''),
      v_unit, v_qty, v_product.image_url,
      case when jsonb_array_length(v_norm) > 0 then v_norm end, v_instr);
    v_subtotal := v_subtotal + v_unit * v_qty;
  end loop;
  if p_promo_code is not null and p_promo_code <> '' then
    v_pct := public.promo_pct(p_promo_code, v_subtotal);
    if v_pct = 0 then raise exception 'invalid promo' using errcode = '22023'; end if;
    v_discount := (v_subtotal * v_pct) / 100;
    update public.promo_codes set uses = uses + 1 where code = upper(trim(p_promo_code));
  end if;
  if v_subtotal - v_discount >= v_free_min then v_shipping := 0; end if;
  update public.orders set subtotal_clp = v_subtotal, discount_clp = v_discount, shipping_clp = v_shipping,
    promo_code = case when v_pct > 0 then upper(trim(p_promo_code)) end where id = v_order;
  new_order_id := v_order; access_token := v_token; return next;
end $$;
revoke all on function public.create_guest_order(jsonb, jsonb, jsonb, uuid, text, text, text, uuid) from public, anon, authenticated;
