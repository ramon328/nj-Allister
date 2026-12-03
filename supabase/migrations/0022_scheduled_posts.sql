-- 0022: Calendario de publicaciones (Marketing → Calendario). ADITIVO e idempotente.
--   * scheduled_posts: post planificado para Instagram (a futuro Facebook/TikTok) con sus fotos/video en el
--     bucket `social` (carpeta scheduled/<id>/), texto, hashtags, productos y hora (se guarda en UTC; la zona
--     se guarda para mostrarla). Estados: draft → scheduled → publishing → published | failed | canceled.
--   * Publicación automática: el cron /api/cron/publicar-posts toma los vencidos con claim_scheduled_posts
--     (FOR UPDATE SKIP LOCKED: dos ejecuciones simultáneas nunca toman el mismo post). container_id y
--     published_media_id hacen que un reintento nunca publique dos veces.
--   * RLS: solo admin (el panel escribe con service role tras verificar el rol en el servidor).
--   * admin_audit_log.source admite 'cron' (publicaciones automáticas).

create table if not exists public.scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  channel text not null default 'instagram' check (channel in ('instagram', 'facebook', 'tiktok')),
  kind text not null default 'feed' check (kind in ('feed', 'carousel', 'reel', 'story')),
  media jsonb not null default '[]'::jsonb check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) <= 10),
  thumb_path text check (thumb_path is null or (length(thumb_path) <= 300 and thumb_path !~ '\.\.')),
  caption text not null default '' check (length(caption) <= 2200),
  hashtags text not null default '' check (length(hashtags) <= 2200),
  product_ids uuid[] not null default '{}' check (cardinality(product_ids) <= 10),
  scheduled_at timestamptz,
  timezone text not null default 'America/Santiago' check (length(timezone) <= 60),
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'publishing', 'published', 'failed', 'canceled')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  container_id text check (container_id is null or length(container_id) <= 80),
  publish_requested_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  published_media_id text unique check (published_media_id is null or length(published_media_id) <= 80),
  published_at timestamptz,
  permalink text check (permalink is null or (length(permalink) <= 500 and permalink ~ '^https://')),
  create_social_post boolean not null default true,
  social_post_id uuid references public.social_posts(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scheduled_posts_needs_time check (status in ('draft', 'canceled') or scheduled_at is not null)
);
comment on table public.scheduled_posts is 'Calendario de Marketing: posts de Instagram planificados y su publicación automática (cron cada 5 min).';
comment on column public.scheduled_posts.media is '[{path, type: image|video, width, height, duration?, codec?}] en el bucket social (scheduled/<id>/).';
comment on column public.scheduled_posts.container_id is 'Contenedor de Instagram ya creado: un reintento lo reutiliza en vez de crear otro (nunca doble publicación).';

create index if not exists scheduled_posts_due_idx on public.scheduled_posts (scheduled_at) where status in ('scheduled', 'publishing');
create index if not exists scheduled_posts_when_idx on public.scheduled_posts (scheduled_at);
create index if not exists scheduled_posts_created_by_idx on public.scheduled_posts (created_by);
create index if not exists scheduled_posts_updated_by_idx on public.scheduled_posts (updated_by);
create index if not exists scheduled_posts_social_post_idx on public.scheduled_posts (social_post_id);

drop trigger if exists scheduled_posts_set_updated_at on public.scheduled_posts;
create trigger scheduled_posts_set_updated_at before update on public.scheduled_posts for each row execute function public.set_updated_at();

alter table public.scheduled_posts enable row level security;
drop policy if exists "scheduled_posts: admin select" on public.scheduled_posts;
create policy "scheduled_posts: admin select" on public.scheduled_posts for select to authenticated using ((select public.is_admin()));
drop policy if exists "scheduled_posts: admin insert" on public.scheduled_posts;
create policy "scheduled_posts: admin insert" on public.scheduled_posts for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "scheduled_posts: admin update" on public.scheduled_posts;
create policy "scheduled_posts: admin update" on public.scheduled_posts for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "scheduled_posts: admin delete" on public.scheduled_posts;
create policy "scheduled_posts: admin delete" on public.scheduled_posts for delete to authenticated using ((select public.is_admin()));
revoke all on public.scheduled_posts from anon;

-- Toma atómica de los posts que tocan: programados vencidos (respetando el reintento con espera) y
-- "publicando" abandonados (claimed_at nulo = esperando a que Instagram procese el video, o viejo = la
-- ejecución anterior murió). p_only limita a un post (Publicar ahora / pruebas). Solo service role.
create or replace function public.claim_scheduled_posts(p_limit integer default 5, p_stale_minutes integer default 6, p_only uuid default null)
returns setof public.scheduled_posts
language sql security definer set search_path = public as $$
  with due as (
    select id from public.scheduled_posts
     where published_media_id is null
       and (p_only is null or id = p_only)
       and (
         (status = 'scheduled' and scheduled_at <= now() and (next_attempt_at is null or next_attempt_at <= now()))
         or (status = 'publishing' and (claimed_at is null or claimed_at < now() - make_interval(mins => greatest(p_stale_minutes, 1))))
       )
     order by scheduled_at
     limit greatest(least(p_limit, 25), 1)
     for update skip locked
  )
  update public.scheduled_posts s
     set status = 'publishing',
         claimed_at = now(),
         attempts = case when s.status = 'scheduled' then s.attempts + 1 else s.attempts end
    from due
   where s.id = due.id
  returning s.*;
$$;
revoke all on function public.claim_scheduled_posts(integer, integer, uuid) from public, anon, authenticated;

-- Auditoría: las publicaciones automáticas se registran con source = 'cron'.
alter table public.admin_audit_log drop constraint if exists admin_audit_log_source_check;
alter table public.admin_audit_log add constraint admin_audit_log_source_check check (source in ('asistente', 'panel', 'cron'));
