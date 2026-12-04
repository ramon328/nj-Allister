-- 0026: conexión con Google Merchant Center (OAuth de Google) para /admin/canales/google.
-- Additive e idempotente. Fila única (id = true), igual que meta_connection:
--   * El refresh token se guarda cifrado (AES-256-GCM, GOOGLE_TOKEN_KEY o MAIL_TOKEN_KEY) y la columna no es
--     legible por anon/authenticated (privilegios por columna).
--   * Lee solo un admin (RLS is_admin). Escribe solo el servidor (service role) tras verificar el rol.
--   * Activos elegidos por el dueño: cuenta de Merchant Center y la fuente de datos (feed) de la tienda.

create table if not exists public.google_connection (
  id boolean primary key default true check (id),
  email text check (length(email) <= 254),
  refresh_token_enc text,
  granted_scopes text[] not null default '{}' check (cardinality(granted_scopes) <= 40),
  connected_at timestamptz,
  connected_by text check (length(connected_by) <= 254),
  needs_reconnect boolean not null default false,
  last_error text check (length(last_error) <= 500),
  merchant_id text check (merchant_id is null or merchant_id ~ '^[0-9]{1,20}$'),
  merchant_name text check (length(merchant_name) <= 200),
  datasource_id text check (datasource_id is null or datasource_id ~ '^[0-9]{1,30}$'),
  datasource_name text check (length(datasource_name) <= 200),
  updated_at timestamptz not null default now()
);
comment on table public.google_connection is 'Conexión con Google Merchant Center (OAuth) y activos elegidos (cuenta y fuente de datos). El refresh token va cifrado y sin privilegio de lectura para authenticated.';
insert into public.google_connection (id) values (true) on conflict (id) do nothing;

drop trigger if exists google_connection_set_updated_at on public.google_connection;
create trigger google_connection_set_updated_at before update on public.google_connection for each row execute function public.set_updated_at();

alter table public.google_connection enable row level security;
drop policy if exists "google_connection: admin read" on public.google_connection;
create policy "google_connection: admin read" on public.google_connection for select to authenticated using ((select public.is_admin()));

-- Privilegios por columna: anon nada; authenticated solo columnas sin secretos y sin escritura.
revoke all on public.google_connection from anon, authenticated;
grant select (id, email, granted_scopes, connected_at, connected_by, needs_reconnect, last_error,
  merchant_id, merchant_name, datasource_id, datasource_name, updated_at)
  on public.google_connection to authenticated;
