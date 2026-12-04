-- 0015: conexión con Meta (Facebook Login de la app "EmiBrok") para /admin/canales/meta.
-- Additive e idempotente. Fila única (id = true), igual que mail_settings:
--   * El token de usuario de larga duración se guarda cifrado (AES-256-GCM, META_TOKEN_KEY o MAIL_TOKEN_KEY)
--     y además la columna no es legible por anon/authenticated (privilegios por columna).
--   * Lee solo un admin (RLS is_admin). Escribe solo el servidor (service role) tras verificar el rol.
--   * Activos elegidos por el dueño: cuenta publicitaria, página, cuenta de Instagram y pixel (ids + nombres).

create table if not exists public.meta_connection (
  id boolean primary key default true check (id),
  fb_user_id text check (length(fb_user_id) <= 40),
  fb_user_name text check (length(fb_user_name) <= 200),
  access_token_enc text,
  token_expires_at timestamptz,
  granted_scopes text[] not null default '{}' check (cardinality(granted_scopes) <= 60),
  connected_at timestamptz,
  connected_by text check (length(connected_by) <= 254),
  needs_reconnect boolean not null default false,
  last_error text check (length(last_error) <= 500),
  business_id text check (length(business_id) <= 40),
  business_name text check (length(business_name) <= 200),
  ad_account_id text check (ad_account_id is null or ad_account_id ~ '^[0-9]{1,30}$'),
  ad_account_name text check (length(ad_account_name) <= 200),
  ad_account_currency text check (length(ad_account_currency) <= 8),
  page_id text check (page_id is null or page_id ~ '^[0-9]{1,30}$'),
  page_name text check (length(page_name) <= 200),
  ig_user_id text check (ig_user_id is null or ig_user_id ~ '^[0-9]{1,30}$'),
  ig_username text check (length(ig_username) <= 100),
  pixel_id text check (pixel_id is null or pixel_id ~ '^[0-9]{10,20}$'),
  pixel_name text check (length(pixel_name) <= 200),
  updated_at timestamptz not null default now()
);
comment on table public.meta_connection is 'Conexión con Meta (Facebook Login) y activos elegidos (cuenta publicitaria, página, Instagram, pixel). El token va cifrado y sin privilegio de lectura para authenticated.';
insert into public.meta_connection (id) values (true) on conflict (id) do nothing;

drop trigger if exists meta_connection_set_updated_at on public.meta_connection;
create trigger meta_connection_set_updated_at before update on public.meta_connection for each row execute function public.set_updated_at();

alter table public.meta_connection enable row level security;
drop policy if exists "meta_connection: admin read" on public.meta_connection;
create policy "meta_connection: admin read" on public.meta_connection for select to authenticated using ((select public.is_admin()));

-- Privilegios por columna: anon nada; authenticated solo columnas sin secretos y sin escritura.
revoke all on public.meta_connection from anon, authenticated;
grant select (id, fb_user_id, fb_user_name, token_expires_at, granted_scopes, connected_at, connected_by, needs_reconnect, last_error,
  business_id, business_name, ad_account_id, ad_account_name, ad_account_currency, page_id, page_name, ig_user_id, ig_username,
  pixel_id, pixel_name, updated_at)
  on public.meta_connection to authenticated;
