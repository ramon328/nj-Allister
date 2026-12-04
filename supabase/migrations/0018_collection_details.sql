-- 0018: detalles de colección como en la tienda original (texto de introducción, banner y SEO)
-- y orden manual de los productos dentro de cada colección.
-- ADITIVO: columnas nuevas nullable; la vista collections_view se reemplaza agregando las
-- columnas al final (mismas columnas y permisos que antes).
--   * collections.intro: texto largo que se muestra bajo el título en /coleccion?c=<slug>.
--     description sigue siendo el texto corto de las tarjetas de la portada.
--   * collections.banner_url: foto ancha bajo la introducción (vacío = sin banner).
--   * collections.seo_title / seo_description: <title> y meta description de la colección.
--   * product_collections.position: orden manual (null = al final, por fecha).

alter table public.collections
  add column if not exists intro text check (intro is null or length(intro) <= 2000),
  add column if not exists banner_url text check (banner_url is null or length(banner_url) <= 600),
  add column if not exists seo_title text check (seo_title is null or length(seo_title) <= 120),
  add column if not exists seo_description text check (seo_description is null or length(seo_description) <= 320);

alter table public.product_collections
  add column if not exists position integer check (position is null or position >= 0);
create index if not exists product_collections_position_idx on public.product_collections (collection_id, position);

create or replace view public.collections_view with (security_invoker = true) as
select c.id, c.slug, c.name, c.tagline, c.description, c.image_url, c.badge, c.sort, c.active, c.created_at, c.updated_at,
  (select count(*) from public.product_collections pc join public.products p on p.id = pc.product_id where pc.collection_id = c.id and p.active) as product_count,
  c.intro, c.banner_url, c.seo_title, c.seo_description
from public.collections c;

comment on column public.collections.intro is 'Texto de introducción de la página de la colección (la tienda original lo muestra bajo el título).';
comment on column public.collections.banner_url is 'Foto ancha bajo la introducción de la colección. Vacío = sin banner.';
comment on column public.product_collections.position is 'Orden manual dentro de la colección (menor primero; null al final).';
