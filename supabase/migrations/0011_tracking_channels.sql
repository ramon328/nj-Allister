-- 0011: canales de venta y medición (Meta / Instagram, TikTok, Google Analytics 4).
-- Additive: no cambia columnas existentes.
--   * site_settings.tracking: IDs PÚBLICOS (pixel de Meta, GA4, pixel de TikTok, códigos de verificación
--     de dominio). Son visibles en el HTML del sitio por naturaleza, así que heredan la lectura pública
--     de site_settings. Los tokens secretos (Conversions API, Events API) NO van aquí: viven en variables
--     de entorno del servidor (META_CAPI_TOKEN, TIKTOK_EVENTS_TOKEN).
--   * order_attribution: de dónde vino cada pedido (UTM, referente) y los identificadores de clic/navegador
--     (fbp, fbc, ttclid, ttp, gclid, IP, user agent) que usan las APIs de conversiones. Tabla aparte (1:1 con
--     orders) a propósito: contiene IP y user agent, así que solo la leen los admin; el cliente que lee su
--     propio pedido (policy "orders: customer read own") no la ve. Escribe solo el servidor (service role).

-- ---------- ajustes de seguimiento ----------
alter table public.site_settings add column if not exists tracking jsonb not null default '{}'::jsonb;
alter table public.site_settings drop constraint if exists site_settings_tracking_is_object;
alter table public.site_settings add constraint site_settings_tracking_is_object check (jsonb_typeof(tracking) = 'object');
comment on column public.site_settings.tracking is 'IDs públicos de medición (Meta Pixel, GA4, TikTok Pixel) y códigos de verificación de dominio. Validado con Zod en src/features/channels/schemas.ts. Sin secretos.';
grant update (tracking) on public.site_settings to authenticated;

-- ---------- atribución por pedido ----------
create table if not exists public.order_attribution (
  order_id uuid primary key references public.orders(id) on delete cascade,
  utm_source text check (length(utm_source) <= 200),
  utm_medium text check (length(utm_medium) <= 200),
  utm_campaign text check (length(utm_campaign) <= 200),
  utm_content text check (length(utm_content) <= 200),
  utm_term text check (length(utm_term) <= 200),
  referrer text check (length(referrer) <= 300),
  landing_path text check (length(landing_path) <= 300),
  first_seen_at timestamptz,
  fbp text check (length(fbp) <= 300),
  fbc text check (length(fbc) <= 500),
  ttclid text check (length(ttclid) <= 500),
  ttp text check (length(ttp) <= 300),
  gclid text check (length(gclid) <= 500),
  client_ip text check (length(client_ip) <= 64),
  user_agent text check (length(user_agent) <= 600),
  created_at timestamptz not null default now()
);
comment on table public.order_attribution is 'Origen del pedido (UTM, referente) e identificadores para Meta Conversions API / TikTok Events API. Solo admin lee; escribe el servidor.';
create index if not exists order_attribution_source_idx on public.order_attribution (utm_source, utm_medium);

alter table public.order_attribution enable row level security;
drop policy if exists "order_attribution: admin read" on public.order_attribution;
create policy "order_attribution: admin read" on public.order_attribution for select to authenticated using ((select public.is_admin()));
revoke all on public.order_attribution from anon, authenticated;
grant select on public.order_attribution to authenticated;
