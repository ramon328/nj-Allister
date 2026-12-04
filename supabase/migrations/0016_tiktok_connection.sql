-- 0016: conexión con TikTok API for Business para /admin/canales/tiktok.
-- Additive e idempotente. Fila única (id = true), igual que meta_connection:
--   * Dos autorizaciones: anunciante (Marketing API: reportes de anuncios) y cuenta de TikTok (estadísticas orgánicas).
--   * Tokens cifrados (AES-256-GCM, TIKTOK_TOKEN_KEY o MAIL_TOKEN_KEY) y sin privilegio de lectura para anon/authenticated.
--   * Lee solo un admin (RLS is_admin). Escribe solo el servidor (service role) tras verificar el rol.

create table if not exists public.tiktok_connection (
  id boolean primary key default true check (id),
  -- Anunciante (Ads)
  ads_token_enc text,
  ads_refresh_token_enc text,
  ads_token_expires_at timestamptz,
  ads_scopes text[] not null default '{}' check (cardinality(ads_scopes) <= 80),
  advertiser_ids text[] not null default '{}' check (cardinality(advertiser_ids) <= 200),
  advertiser_id text check (advertiser_id is null or advertiser_id ~ '^[0-9]{1,30}$'),
  advertiser_name text check (length(advertiser_name) <= 200),
  advertiser_currency text check (length(advertiser_currency) <= 8),
  ads_connected_at timestamptz,
  ads_connected_by text check (length(ads_connected_by) <= 254),
  ads_needs_reconnect boolean not null default false,
  ads_last_error text check (length(ads_last_error) <= 500),
  -- Cuenta de TikTok (orgánico)
  account_token_enc text,
  account_refresh_token_enc text,
  account_token_expires_at timestamptz,
  account_refresh_expires_at timestamptz,
  account_open_id text check (length(account_open_id) <= 200),
  account_username text check (length(account_username) <= 100),
  account_display_name text check (length(account_display_name) <= 200),
  account_scopes text[] not null default '{}' check (cardinality(account_scopes) <= 60),
  account_connected_at timestamptz,
  account_connected_by text check (length(account_connected_by) <= 254),
  account_needs_reconnect boolean not null default false,
  account_last_error text check (length(account_last_error) <= 500),
  updated_at timestamptz not null default now()
);
comment on table public.tiktok_connection is 'Conexión con TikTok API for Business (anunciante + cuenta de TikTok). Tokens cifrados y sin privilegio de lectura para authenticated.';
insert into public.tiktok_connection (id) values (true) on conflict (id) do nothing;

drop trigger if exists tiktok_connection_set_updated_at on public.tiktok_connection;
create trigger tiktok_connection_set_updated_at before update on public.tiktok_connection for each row execute function public.set_updated_at();

alter table public.tiktok_connection enable row level security;
drop policy if exists "tiktok_connection: admin read" on public.tiktok_connection;
create policy "tiktok_connection: admin read" on public.tiktok_connection for select to authenticated using ((select public.is_admin()));

-- Privilegios por columna: anon nada; authenticated solo columnas sin secretos y sin escritura.
revoke all on public.tiktok_connection from anon, authenticated;
grant select (id, ads_token_expires_at, ads_scopes, advertiser_ids, advertiser_id, advertiser_name, advertiser_currency, ads_connected_at, ads_connected_by,
  ads_needs_reconnect, ads_last_error, account_token_expires_at, account_refresh_expires_at, account_open_id, account_username, account_display_name,
  account_scopes, account_connected_at, account_connected_by, account_needs_reconnect, account_last_error, updated_at)
  on public.tiktok_connection to authenticated;
