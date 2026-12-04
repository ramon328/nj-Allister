-- 0017: TODO el editor "Personalizar tienda" trabaja en borrador (antes marca/contacto/SEO,
-- preguntas frecuentes y barra de anuncios se publicaban al guardar).
-- ADITIVO: tabla nueva solo-admin y columnas nuevas; las vistas y lecturas públicas no cambian.
--   * site_drafts: borradores de ajustes globales. key 'settings' = { brand?, contact?, socials?,
--     policies?, seo? } (grupos completos ya validados); key 'announcement' = { lines: [...] }.
--     Nunca se expone al público (RLS is_admin()); Publicar la aplica y la borra.
--   * site_faqs: borrador por fila, igual que site_sections (draft / draft_position /
--     draft_deleted / published_at null = nueva, oculta en la tienda hasta publicar).

create table if not exists public.site_drafts (
  key text primary key check (key in ('settings', 'announcement')),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
comment on table public.site_drafts is 'CMS: borradores de ajustes globales (marca, contacto, redes, políticas, SEO, barra de anuncios). Solo admin.';
create index if not exists site_drafts_updated_by_idx on public.site_drafts (updated_by);
drop trigger if exists site_drafts_set_updated_at on public.site_drafts;
create trigger site_drafts_set_updated_at before update on public.site_drafts for each row execute function public.set_updated_at();

alter table public.site_drafts enable row level security;
drop policy if exists "site_drafts: admin read" on public.site_drafts;
create policy "site_drafts: admin read" on public.site_drafts for select to authenticated using ((select public.is_admin()));
drop policy if exists "site_drafts: admin insert" on public.site_drafts;
create policy "site_drafts: admin insert" on public.site_drafts for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "site_drafts: admin update" on public.site_drafts;
create policy "site_drafts: admin update" on public.site_drafts for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "site_drafts: admin delete" on public.site_drafts;
create policy "site_drafts: admin delete" on public.site_drafts for delete to authenticated using ((select public.is_admin()));
revoke all on public.site_drafts from anon, authenticated;
grant select, insert, update, delete on public.site_drafts to authenticated;

alter table public.site_faqs
  add column if not exists draft jsonb check (draft is null or jsonb_typeof(draft) = 'object'),
  add column if not exists draft_position integer,
  add column if not exists draft_deleted boolean not null default false,
  add column if not exists published_at timestamptz;
update public.site_faqs set published_at = coalesce(updated_at, now()) where published_at is null;
comment on column public.site_faqs.draft is 'Borrador {question, answer, placements, visible} (null = sin cambios). Solo admin.';
comment on column public.site_faqs.published_at is 'Última publicación (null = pregunta nueva, oculta hasta publicar).';
