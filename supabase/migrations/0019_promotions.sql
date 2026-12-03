-- 0019: promociones automáticas (sin código), administrables desde /admin/descuentos.
-- ADITIVO: tipos y tabla nuevos, columnas nuevas con default en orders/order_items, la vista
-- orders_view se reemplaza agregando columnas AL FINAL, y create_guest_order mantiene su firma.
--
-- Reglas (espejo exacto de src/features/promotions/compute.ts — si cambias una, cambia la otra):
--   * buy_x_get_y (2x1 = buy_qty 2, free_qty 1): se juntan TODAS las unidades elegibles del carro
--     (cantidad > 1 cuenta como varias unidades), se ordenan por precio unitario (incluye recargos
--     de opciones) de mayor a menor y salen gratis las floor(n / buy_qty) * free_qty MÁS BARATAS.
--     Ej. 2x1: 2 unidades → 1 gratis; 3 → la más barata; 4 → las 2 más baratas.
--     Empates de precio: se mantiene el orden de las líneas (la línea posterior recibe el "gratis").
--   * percent_collection: floor(subtotal elegible * percent / 100).
--   * Promociones automáticas no se acumulan entre sí: gana la de mayor descuento; empate → mayor
--     priority, luego la más antigua.
--   * Con código de descuento:
--       - promoción combinable: se aplican ambas (el % del código sobre el subtotal ya rebajado).
--       - NO combinable: se aplica la que más descuenta al cliente (empate → la promoción, así el
--         código no gasta un uso). El código se valida igual (si es inválido, error como siempre).
--   * Envío gratis: subtotal − descuento total >= mínimo (igual que antes).

do $$ begin
  create type public.promotion_type as enum ('buy_x_get_y', 'percent_collection');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.promotion_scope as enum ('all', 'collections', 'kinds');
exception when duplicate_object then null; end $$;

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 80),
  -- Etiqueta corta visible para el cliente ("2x1"): carro, checkout, pedido y correos.
  label text not null check (length(label) between 1 and 40),
  type public.promotion_type not null,
  buy_qty integer not null default 2 check (buy_qty between 2 and 10),
  free_qty integer not null default 1 check (free_qty >= 1),
  percent integer check (percent is null or percent between 1 and 90),
  active boolean not null default true,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  applies_to public.promotion_scope not null default 'all',
  collection_ids uuid[] not null default '{}' check (cardinality(collection_ids) <= 50),
  kinds public.product_kind[] not null default '{}',
  combinable_with_codes boolean not null default false,
  priority integer not null default 0 check (priority between -100 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint promotions_window check (ends_at is null or ends_at > starts_at),
  constraint promotions_free_lt_buy check (free_qty < buy_qty),
  constraint promotions_percent_required check (type <> 'percent_collection' or percent is not null),
  constraint promotions_scope_collections check (applies_to <> 'collections' or cardinality(collection_ids) > 0),
  constraint promotions_scope_kinds check (applies_to <> 'kinds' or cardinality(kinds) > 0)
);
drop trigger if exists promotions_set_updated_at on public.promotions;
create trigger promotions_set_updated_at before update on public.promotions for each row execute function public.set_updated_at();

alter table public.promotions enable row level security;
-- Lectura pública: solo las activas y dentro de su vigencia (la tienda muestra el badge y el
-- adelanto del descuento). El cálculo que vale es el del servidor (create_guest_order).
drop policy if exists "promotions: public read live" on public.promotions;
create policy "promotions: public read live" on public.promotions for select to anon, authenticated
  using (active and starts_at <= now() and (ends_at is null or ends_at > now()));
drop policy if exists "promotions: admin all" on public.promotions;
create policy "promotions: admin all" on public.promotions for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
-- anon: solo columnas seguras (sin nombre interno ni fechas de auditoría).
revoke all on public.promotions from anon;
grant select (id, label, type, buy_qty, free_qty, percent, starts_at, ends_at, applies_to, collection_ids, kinds, combinable_with_codes, priority, created_at)
  on public.promotions to anon;

-- ---------- pedidos: qué promoción se aplicó ----------
alter table public.orders
  add column if not exists promotion_id uuid references public.promotions(id) on delete set null,
  add column if not exists promotion_label text check (promotion_label is null or length(promotion_label) <= 40);
create index if not exists orders_promotion_idx on public.orders (promotion_id) where promotion_id is not null;
alter table public.order_items
  add column if not exists promo_free_units integer not null default 0 check (promo_free_units >= 0);
alter table public.order_items drop constraint if exists order_items_promo_free_units_le_qty;
alter table public.order_items add constraint order_items_promo_free_units_le_qty check (promo_free_units <= quantity);

-- Misma vista, columnas nuevas al final.
create or replace view public.orders_view with (security_invoker = true) as
select o.id, o.number, o.user_id, o.status, o.subtotal_clp, o.discount_clp, o.shipping_clp, o.total_clp, o.promo_code,
  o.address, o.notes, o.admin_notes, o.guest_email, o.guest_name, o.guest_phone, o.guest_token, o.checkout_key,
  o.terms_version, o.payment_method, o.payment_id, o.payment_url, o.payment_amount_clp, o.payment_state, o.paid_at,
  o.tracking, o.reminder_sent_at, o.created_at, o.updated_at,
  (select count(*) from public.order_items i where i.order_id = o.id)::int as item_count,
  (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = o.id)::int as units,
  o.promotion_id, o.promotion_label
from public.orders o;

-- ---------- cálculo de la mejor promoción para un carro ----------
-- p_lines: [{product_id, unit_price_clp, quantity}] en el orden de las líneas.
-- Devuelve siempre una fila: promoción ganadora (o nulls), descuento y unidades gratis por línea.
create or replace function public.compute_promotion(p_lines jsonb, p_at timestamptz default now())
returns table (promotion_id uuid, label text, combinable boolean, discount_clp integer, free_units jsonb)
language plpgsql stable security definer set search_path = public as $$
declare
  r public.promotions%rowtype;
  v_disc int; v_free jsonb;
  v_best_disc int := 0;
  v_zero jsonb;
begin
  select coalesce(jsonb_agg(0), '[]'::jsonb) into v_zero from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb));
  promotion_id := null; label := null; combinable := null; discount_clp := 0; free_units := v_zero;
  for r in
    select * from public.promotions pr
    where pr.active and pr.starts_at <= p_at and (pr.ends_at is null or pr.ends_at > p_at)
    order by pr.priority desc, pr.created_at, pr.id
  loop
    -- Unidades elegibles (una fila por unidad), de la más cara a la más barata; empate → orden de línea.
    with lines as (
      select (e.n - 1)::int as idx, (e.value->>'product_id')::uuid as pid,
             (e.value->>'unit_price_clp')::int as price, (e.value->>'quantity')::int as qty
      from jsonb_array_elements(p_lines) with ordinality e(value, n)
    ), units as (
      select l.idx, l.price, row_number() over (order by l.price desc, l.idx, g)::int as rn
      from lines l
      join public.products p on p.id = l.pid
      cross join lateral generate_series(1, greatest(l.qty, 0)) g
      where r.applies_to = 'all'
         or (r.applies_to = 'kinds' and p.kind = any(r.kinds))
         or (r.applies_to = 'collections' and exists (
               select 1 from public.product_collections pc where pc.product_id = p.id and pc.collection_id = any(r.collection_ids)))
    ), tot as (
      select count(*)::int as n, coalesce(sum(price), 0)::bigint as amount from units
    ), free as (
      -- buy_x_get_y: las floor(n / buy_qty) * free_qty unidades más baratas.
      select u.idx, count(*)::int as c, sum(u.price)::bigint as s
      from units u, tot
      where r.type = 'buy_x_get_y' and u.rn > tot.n - (tot.n / r.buy_qty) * r.free_qty
      group by u.idx
    )
    select
      case when r.type = 'buy_x_get_y' then coalesce((select sum(f.s) from free f), 0)::int
           else ((select amount from tot) * coalesce(r.percent, 0) / 100)::int end,
      (select coalesce(jsonb_agg(coalesce(f.c, 0) order by z.idx), '[]'::jsonb)
         from generate_series(0, jsonb_array_length(p_lines) - 1) z(idx)
         left join free f on f.idx = z.idx)
    into v_disc, v_free;
    if v_disc > v_best_disc then
      v_best_disc := v_disc;
      promotion_id := r.id; label := r.label; combinable := r.combinable_with_codes;
      discount_clp := v_disc; free_units := v_free;
    end if;
  end loop;
  return next;
end $$;
revoke all on function public.compute_promotion(jsonb, timestamptz) from public, anon, authenticated;

-- ---------- create_guest_order con promociones ----------
-- Misma firma y validaciones que 0012. Cambios: arma las líneas (precio con recargos), calcula
-- la mejor promoción, resuelve código vs promoción y guarda promotion_id/label y las unidades
-- gratis por ítem (order_items.promo_free_units).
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
  v_item_id uuid; v_lines jsonb := '[]'::jsonb; v_item_ids uuid[] := '{}';
  v_promo record; v_promo_disc int := 0; v_code_disc int := 0;
  v_use_promo boolean := false; v_use_code boolean := false; i int;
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
      case when jsonb_array_length(v_norm) > 0 then v_norm end, v_instr)
    returning id into v_item_id;
    v_subtotal := v_subtotal + v_unit * v_qty;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('product_id', v_product.id, 'unit_price_clp', v_unit, 'quantity', v_qty));
    v_item_ids := v_item_ids || v_item_id;
  end loop;

  -- Promoción automática (precio del servidor, nunca el del cliente).
  select * into v_promo from public.compute_promotion(v_lines);
  v_promo_disc := coalesce(v_promo.discount_clp, 0);

  if p_promo_code is not null and p_promo_code <> '' then
    v_pct := public.promo_pct(p_promo_code, v_subtotal);
    if v_pct = 0 then raise exception 'invalid promo' using errcode = '22023'; end if;
  end if;

  if v_promo_disc > 0 and v_pct > 0 and v_promo.combinable then
    v_use_promo := true; v_use_code := true;
    v_code_disc := ((v_subtotal - v_promo_disc) * v_pct) / 100;
  elsif v_pct > 0 then
    v_code_disc := (v_subtotal * v_pct) / 100;
    -- No combinables: gana el mayor descuento para el cliente (empate → promoción).
    if v_code_disc > v_promo_disc then v_use_code := true; else v_use_promo := v_promo_disc > 0; v_code_disc := 0; end if;
    if not v_use_code and not v_use_promo then v_use_code := true; end if;
  else
    v_use_promo := v_promo_disc > 0;
  end if;

  v_discount := (case when v_use_promo then v_promo_disc else 0 end) + (case when v_use_code then v_code_disc else 0 end);
  if v_use_code then
    update public.promo_codes set uses = uses + 1 where code = upper(trim(p_promo_code));
  end if;
  if v_use_promo then
    for i in 1 .. coalesce(array_length(v_item_ids, 1), 0) loop
      if coalesce((v_promo.free_units->>(i - 1))::int, 0) > 0 then
        update public.order_items set promo_free_units = (v_promo.free_units->>(i - 1))::int where id = v_item_ids[i];
      end if;
    end loop;
  end if;

  if v_subtotal - v_discount >= v_free_min then v_shipping := 0; end if;
  update public.orders set subtotal_clp = v_subtotal, discount_clp = v_discount, shipping_clp = v_shipping,
    promo_code = case when v_use_code then upper(trim(p_promo_code)) end,
    promotion_id = case when v_use_promo then v_promo.promotion_id end,
    promotion_label = case when v_use_promo then v_promo.label end
  where id = v_order;
  new_order_id := v_order; access_token := v_token; return next;
end $$;
revoke all on function public.create_guest_order(jsonb, jsonb, jsonb, uuid, text, text, text, uuid) from public, anon, authenticated;

-- ---------- semilla: el 2x1 de la tienda original ----------
-- "2x1 en toda la tienda, combinando colecciones; el de menor precio sale gratis. No se acumula
-- con códigos. Vence el 23-12-2026 a las 23:59 (hora Chile, verano = UTC−3)."
insert into public.promotions (name, label, type, buy_qty, free_qty, active, starts_at, ends_at, applies_to, combinable_with_codes, priority)
select '2x1 en toda la tienda', '2x1', 'buy_x_get_y', 2, 1, true, now(), '2026-12-23 23:59:59-03', 'all', false, 0
where not exists (select 1 from public.promotions where name = '2x1 en toda la tienda');

comment on table public.promotions is 'Promociones automáticas (sin código). Cálculo: compute_promotion() en SQL y src/features/promotions/compute.ts en TS (espejo).';
comment on column public.order_items.promo_free_units is 'Unidades de esta línea que salieron gratis por la promoción (ej. 2x1).';
