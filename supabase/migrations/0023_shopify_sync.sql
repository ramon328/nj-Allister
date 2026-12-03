-- 0023: sincronización automática Shopify (tienda original) → Allister.
-- ADITIVO e idempotente:
--   * products / collections: shopify_updated_at (updated_at de Shopify la última vez que se procesó),
--     shopify_synced_at y shopify_sync (instantánea por campo: hash del valor de Shopify y hash del valor
--     que escribió la sincronización). Con eso se detecta qué cambió en Shopify y qué editó el admin
--     después de la última sincronización: si cambiaron ambos, se conserva lo nuestro (conflicto).
--   * collections.shopify_id: vínculo estable con la colección de Shopify (las nuevas se crean solas).
--   * sync_runs: cada ejecución (manual o cron) con estadísticas, cambios, conflictos y RESPALDO de las
--     filas afectadas antes de escribir. Lectura solo admin; escritura solo service role (sin políticas).
--     Índice único parcial = una sola ejecución "running" por fuente (candado).
--   * sync_state: estado interno (ETags de las páginas de Shopify). Solo service role.

alter table public.products
  add column if not exists shopify_updated_at timestamptz,
  add column if not exists shopify_synced_at timestamptz,
  add column if not exists shopify_sync jsonb check (shopify_sync is null or jsonb_typeof(shopify_sync) = 'object');

alter table public.collections
  add column if not exists shopify_id bigint,
  add column if not exists shopify_updated_at timestamptz,
  add column if not exists shopify_synced_at timestamptz,
  add column if not exists shopify_sync jsonb check (shopify_sync is null or jsonb_typeof(shopify_sync) = 'object');
create unique index if not exists collections_shopify_id_key on public.collections (shopify_id) where shopify_id is not null;

comment on column public.products.shopify_sync is 'Sincronización Shopify: {v, src: {campo: hash Shopify}, db: {campo: hash escrito}, images: [{id, src, url}]}.';
comment on column public.collections.shopify_sync is 'Sincronización Shopify: {v, src: {campo: hash Shopify}, db: {campo: hash escrito}}.';

create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'shopify' check (source in ('shopify')),
  trigger text not null check (trigger in ('manual', 'cron')),
  status text not null default 'running' check (status in ('running', 'ok', 'partial', 'error', 'skipped')),
  dry_run boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  stats jsonb not null default '{}'::jsonb check (jsonb_typeof(stats) = 'object'),
  changes jsonb not null default '[]'::jsonb check (jsonb_typeof(changes) = 'array'),
  conflicts jsonb not null default '[]'::jsonb check (jsonb_typeof(conflicts) = 'array'),
  backup jsonb not null default '[]'::jsonb check (jsonb_typeof(backup) = 'array'),
  message text check (message is null or length(message) <= 2000),
  created_by uuid references public.profiles(id) on delete set null
);
comment on table public.sync_runs is 'Ejecuciones de la sincronización con Shopify: cambios aplicados, conflictos (se conservó lo editado en el panel) y respaldo de las filas antes de escribir.';
create index if not exists sync_runs_source_started_idx on public.sync_runs (source, started_at desc);
create index if not exists sync_runs_created_by_idx on public.sync_runs (created_by);
create unique index if not exists sync_runs_one_running on public.sync_runs (source) where status = 'running';

alter table public.sync_runs enable row level security;
drop policy if exists "sync_runs: admin read" on public.sync_runs;
create policy "sync_runs: admin read" on public.sync_runs for select to authenticated using ((select public.is_admin()));

create table if not exists public.sync_state (
  key text primary key check (length(key) between 1 and 80),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
comment on table public.sync_state is 'Estado interno de sincronizaciones (ETags). Solo service role.';
alter table public.sync_state enable row level security;
