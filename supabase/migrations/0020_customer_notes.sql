-- 0020: notas internas por cliente (/admin/clientes). ADITIVO: solo una tabla nueva.
-- Los clientes no son una tabla propia: se derivan de los pedidos (guest_email) y de las cuentas
-- (profiles). La nota se ancla al correo en minúsculas, que es lo que une ambas fuentes.
-- Privacidad: solo administradores leen y escriben (RLS). Nada se expone a anon ni a clientes.

create table if not exists public.customer_notes (
  email text primary key check (email = lower(email) and length(email) between 3 and 160),
  note text not null default '' check (length(note) <= 2000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
comment on table public.customer_notes is 'Nota interna del equipo sobre un cliente (por correo). Solo admin.';

drop trigger if exists customer_notes_set_updated_at on public.customer_notes;
create trigger customer_notes_set_updated_at before update on public.customer_notes for each row execute function public.set_updated_at();

alter table public.customer_notes enable row level security;
drop policy if exists "customer_notes: admin read" on public.customer_notes;
create policy "customer_notes: admin read" on public.customer_notes for select to authenticated using ((select public.is_admin()));
drop policy if exists "customer_notes: admin insert" on public.customer_notes;
create policy "customer_notes: admin insert" on public.customer_notes for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "customer_notes: admin update" on public.customer_notes;
create policy "customer_notes: admin update" on public.customer_notes for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "customer_notes: admin delete" on public.customer_notes;
create policy "customer_notes: admin delete" on public.customer_notes for delete to authenticated using ((select public.is_admin()));

revoke all on public.customer_notes from anon, authenticated;
grant select, insert, update, delete on public.customer_notes to authenticated;
