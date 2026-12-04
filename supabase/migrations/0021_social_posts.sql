-- 0021: "Contenido social" — reels, posts y anuncios de Meta (o subidos a mano) anclados a productos.
-- ADITIVO e idempotente:
--   * social_posts: una publicación (Instagram, Facebook, anuncio de Meta, TikTok o manual) con su
--     video/fotos copiados al bucket público `social` (las URLs de Meta vencen), métricas y estado.
--     Lo que llega por sincronización entra OCULTO (visible = false, "Nuevos") hasta que el admin
--     vincula un producto y lo publica: nunca se publica solo en la tienda.
--   * social_post_products: productos que aparecen en cada publicación (uno principal).
--   * Contadores clicks / add_to_cart: los sube solo el servidor (rpc social_post_track, service role)
--     tras su propio límite por IP. No son legibles por anon/authenticated (privilegios por columna).
--   * Lectura pública: solo publicaciones visibles y sus vínculos. Escritura: admin (RLS is_admin);
--     el panel escribe con service role después de verificar el rol en el servidor.
--   * Bucket público `social` (mp4/mov/webm + webp/jpg/png, máx. 80 MB), escritura solo admin.
--   * Tipo de sección nuevo "social_reels" y una sección en BORRADOR (no publicada) en la portada.

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'manual' check (source in ('instagram', 'facebook', 'meta_ad', 'tiktok', 'manual')),
  external_id text unique check (external_id is null or length(external_id) between 1 and 120),
  media_type text not null default 'video' check (media_type in ('image', 'video', 'carousel')),
  permalink text check (permalink is null or (length(permalink) <= 500 and permalink ~ '^https://')),
  caption text not null default '' check (length(caption) <= 2200),
  posted_at timestamptz,
  video_path text check (video_path is null or (length(video_path) <= 300 and video_path !~ '\.\.')),
  poster_path text check (poster_path is null or (length(poster_path) <= 300 and poster_path !~ '\.\.')),
  image_paths jsonb not null default '[]'::jsonb check (jsonb_typeof(image_paths) = 'array' and jsonb_array_length(image_paths) <= 10),
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  metrics_updated_at timestamptz,
  featured boolean not null default false,
  badge_text text not null default '' check (length(badge_text) <= 80),
  visible boolean not null default false,
  position integer not null default 0,
  clicks integer not null default 0 check (clicks >= 0),
  add_to_cart integer not null default 0 check (add_to_cart >= 0),
  suggested_product_ids uuid[] not null default '{}' check (cardinality(suggested_product_ids) <= 5),
  sync_note text check (length(sync_note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
comment on table public.social_posts is 'Reels/posts/anuncios (Meta, TikTok o manuales) con su media copiada al bucket social, métricas y productos vinculados. Ocultos hasta que el admin los publica.';
comment on column public.social_posts.metrics is '{views, plays, reach, likes, comments, shares, saves, ad_spend, ad_purchases, roas} (números; faltantes = sin dato).';
create index if not exists social_posts_visible_position_idx on public.social_posts (visible, position);
create index if not exists social_posts_updated_by_idx on public.social_posts (updated_by);

drop trigger if exists social_posts_set_updated_at on public.social_posts;
create trigger social_posts_set_updated_at before update on public.social_posts for each row execute function public.set_updated_at();

create table if not exists public.social_post_products (
  post_id uuid not null references public.social_posts(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  position integer not null default 0,
  is_primary boolean not null default false,
  primary key (post_id, product_id)
);
create index if not exists social_post_products_product_idx on public.social_post_products (product_id);
create unique index if not exists social_post_products_one_primary on public.social_post_products (post_id) where is_primary;

-- ---------- RLS ----------
alter table public.social_posts enable row level security;
alter table public.social_post_products enable row level security;

drop policy if exists "social_posts: public read visible" on public.social_posts;
create policy "social_posts: public read visible" on public.social_posts for select using (visible or (select public.is_admin()));
drop policy if exists "social_posts: admin insert" on public.social_posts;
create policy "social_posts: admin insert" on public.social_posts for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "social_posts: admin update" on public.social_posts;
create policy "social_posts: admin update" on public.social_posts for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "social_posts: admin delete" on public.social_posts;
create policy "social_posts: admin delete" on public.social_posts for delete to authenticated using ((select public.is_admin()));

drop policy if exists "social_post_products: public read visible" on public.social_post_products;
create policy "social_post_products: public read visible" on public.social_post_products for select
  using (exists (select 1 from public.social_posts p where p.id = post_id and p.visible) or (select public.is_admin()));
drop policy if exists "social_post_products: admin insert" on public.social_post_products;
create policy "social_post_products: admin insert" on public.social_post_products for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "social_post_products: admin update" on public.social_post_products;
create policy "social_post_products: admin update" on public.social_post_products for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "social_post_products: admin delete" on public.social_post_products;
create policy "social_post_products: admin delete" on public.social_post_products for delete to authenticated using ((select public.is_admin()));

-- Privilegios por columna: el público no ve contadores, sugerencias ni notas internas.
revoke all on public.social_posts from anon, authenticated;
grant select (id, source, media_type, permalink, caption, posted_at, video_path, poster_path, image_paths, metrics, featured, badge_text, visible, position)
  on public.social_posts to anon, authenticated;
grant insert, update, delete on public.social_posts to authenticated;
revoke all on public.social_post_products from anon, authenticated;
grant select on public.social_post_products to anon, authenticated;
grant insert, update, delete on public.social_post_products to authenticated;

-- Contadores (clic en el reel / agregar al carro desde el reel). Solo service role.
create or replace function public.social_post_track(p_post uuid, p_kind text)
returns void language sql security definer set search_path = public as $$
  update public.social_posts
     set clicks = clicks + case when p_kind = 'click' then 1 else 0 end,
         add_to_cart = add_to_cart + case when p_kind = 'add_to_cart' then 1 else 0 end
   where id = p_post and visible and p_kind in ('click', 'add_to_cart');
$$;
revoke all on function public.social_post_track(uuid, text) from public, anon, authenticated;

-- ---------- storage: bucket público `social` ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('social', 'social', true, 83886080, array['video/mp4', 'video/quicktime', 'video/webm', 'image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = 83886080, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "social: public read" on storage.objects;
create policy "social: public read" on storage.objects for select using (bucket_id = 'social');
drop policy if exists "social: admin insert" on storage.objects;
create policy "social: admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'social' and (select public.is_admin()));
drop policy if exists "social: admin update" on storage.objects;
create policy "social: admin update" on storage.objects for update to authenticated using (bucket_id = 'social' and (select public.is_admin()));
drop policy if exists "social: admin delete" on storage.objects;
create policy "social: admin delete" on storage.objects for delete to authenticated using (bucket_id = 'social' and (select public.is_admin()));

-- ---------- CMS: sección "social_reels" ----------
alter table public.site_sections drop constraint if exists site_sections_type_check;
alter table public.site_sections add constraint site_sections_type_check
  check (type in ('hero', 'category_tiles', 'product_row', 'banner', 'benefits', 'editorial', 'faq', 'instagram', 'text', 'prose', 'social_reels'));

-- Borrador en la portada, justo después de la primera fila de productos (no se ve hasta Publicar).
do $$
declare v_pos integer;
begin
  if exists (select 1 from public.site_sections where page = 'home' and type = 'social_reels') then return; end if;
  select coalesce(draft_position, position) + 5 into v_pos from public.site_sections
   where page = 'home' and type = 'product_row' and not draft_deleted
   order by coalesce(draft_position, position) limit 1;
  if v_pos is null then
    select coalesce(max(greatest(position, coalesce(draft_position, 0))), 0) + 10 into v_pos from public.site_sections where page = 'home';
  end if;
  insert into public.site_sections (page, type, position, draft_position, visible, draft_visible, published_at, data)
  values ('home', 'social_reels', v_pos, v_pos, false, true, null,
    '{"title":"Compra el look","title_em":"de nuestros reels.","subtitle":"Los lentes que salen en nuestros videos de Instagram, listos para tu carro.","source":"most_viewed","limit":8}'::jsonb);
end $$;
