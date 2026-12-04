-- 0006: "Me gusta" de clientes y teléfono editable en el perfil.

-- ---------- favoritos ----------
create table if not exists public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);
-- Listado "Me gusta" (más recientes primero) y borrado en cascada al eliminar un producto.
create index if not exists favorites_user_created_idx on public.favorites (user_id, created_at desc);
create index if not exists favorites_product_idx on public.favorites (product_id);

alter table public.favorites enable row level security;
drop policy if exists "favorites: read own" on public.favorites;
create policy "favorites: read own" on public.favorites for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "favorites: insert own" on public.favorites;
create policy "favorites: insert own" on public.favorites for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists "favorites: delete own" on public.favorites;
create policy "favorites: delete own" on public.favorites for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.favorites from anon, authenticated;
grant select, insert, delete on public.favorites to authenticated;

-- ---------- teléfono del perfil ----------
alter table public.profiles add column if not exists phone text;
alter table public.profiles drop constraint if exists profiles_phone_format;
alter table public.profiles add constraint profiles_phone_format check (phone is null or phone ~ '^\+[0-9 ]{8,20}$');
grant update (phone) on public.profiles to authenticated;
