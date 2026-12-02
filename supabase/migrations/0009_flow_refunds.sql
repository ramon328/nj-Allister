-- 0009: Reembolsos de Flow desde /admin/pagos (solo superadmin).
-- Cada solicitud queda en order_refunds, ligada al pedido. La escribe solo el servidor
-- (service_role) después de verificar el rol; los admins la leen (RLS).
-- Una sola solicitud en curso por pedido (índice único parcial): dos clics simultáneos
-- no pueden crear dos reembolsos. Additive e idempotente.

create table if not exists public.order_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  method text not null default 'flow' check (method in ('flow')),
  -- refundCommerceOrder enviado a Flow (único).
  commerce_order text not null unique check (length(commerce_order) between 3 and 45),
  amount_clp integer not null check (amount_clp > 0),
  -- requested: reservado antes de llamar a Flow · error: Flow lo rechazó al crearlo.
  status text not null default 'requested' check (status in ('requested', 'created', 'accepted', 'rejected', 'refunded', 'canceled', 'error')),
  flow_token text unique,
  flow_refund_order text,
  fee_clp integer,
  receiver_email text not null,
  error text,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists order_refunds_order_idx on public.order_refunds (order_id, created_at desc);
create unique index if not exists order_refunds_one_in_flight on public.order_refunds (order_id) where status in ('requested', 'created', 'accepted');

drop trigger if exists order_refunds_set_updated_at on public.order_refunds;
create trigger order_refunds_set_updated_at before update on public.order_refunds for each row execute function public.set_updated_at();

alter table public.order_refunds enable row level security;
drop policy if exists "order_refunds: admin read" on public.order_refunds;
create policy "order_refunds: admin read" on public.order_refunds for select to authenticated using ((select public.is_admin()));
revoke all on public.order_refunds from anon, authenticated;
grant select on public.order_refunds to authenticated;

-- admin_audit_log: además del asistente, registra acciones sensibles del panel (reembolsos).
do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.admin_audit_log'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%source%'
  loop
    execute format('alter table public.admin_audit_log drop constraint if exists %I', c.conname);
  end loop;
end $$;
alter table public.admin_audit_log
  add constraint admin_audit_log_source_check check (source in ('asistente', 'panel'));
