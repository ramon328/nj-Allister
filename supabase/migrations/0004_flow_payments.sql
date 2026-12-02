-- Flow (flow.cl) pasa a ser la pasarela de pago. Mercado Pago se mantiene en el
-- check para los pedidos históricos pagados por esa vía. Idempotente.
do $$
declare c record;
begin
  -- El check original (0001) es de columna y Postgres le pone nombre automático:
  -- se borra cualquier check de orders que mencione payment_method.
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.orders'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%payment_method%'
  loop
    execute format('alter table public.orders drop constraint if exists %I', c.conname);
  end loop;
end $$;

alter table public.orders
  add constraint orders_payment_method_check
  check (payment_method is null or payment_method in ('mercadopago', 'flow'));
