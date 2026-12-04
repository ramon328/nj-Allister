-- 0008: CMS "Contenido del sitio" (v1).
-- El dueño edita portada, menús, footer, FAQ, marca/contacto y SEO desde /admin/contenido.
-- Seguridad:
--   * Tablas base con RLS: solo is_admin() lee y escribe (incluye la columna `draft`).
--   * El público lee SOLO vistas sin `draft` y filtradas (visible + vigencia): site_*_live.
--     Son vistas con los permisos del dueño (security definer) a propósito: exponen columnas
--     y filas publicadas, nunca borradores.
--   * site_settings no tiene borrador: lectura pública, escritura admin.
--   * site_revisions: historial para restaurar, solo admin.
-- Additive: no toca tablas existentes salvo un trigger que mantiene en sincronía el WhatsApp
-- de shop_settings (formulario /admin/configuracion) con site_settings.contact.whatsapp.

-- ---------- ajustes globales (singleton) ----------
create table if not exists public.site_settings (
  id smallint primary key default 1 check (id = 1),
  brand jsonb not null default '{}'::jsonb check (jsonb_typeof(brand) = 'object'),
  contact jsonb not null default '{}'::jsonb check (jsonb_typeof(contact) = 'object'),
  socials jsonb not null default '{}'::jsonb check (jsonb_typeof(socials) = 'object'),
  policies jsonb not null default '{}'::jsonb check (jsonb_typeof(policies) = 'object'),
  seo jsonb not null default '{}'::jsonb check (jsonb_typeof(seo) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
comment on table public.site_settings is 'CMS: marca, contacto, redes, políticas y SEO por defecto (una sola fila). Lo leen footer, menú, /contacto, FAQ, correos y metadata.';

-- ---------- secciones de páginas (portada) ----------
create table if not exists public.site_sections (
  id uuid primary key default gen_random_uuid(),
  page text not null default 'home' check (page ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  type text not null check (type in ('hero', 'category_tiles', 'product_row', 'banner', 'benefits', 'editorial', 'faq', 'instagram', 'text')),
  position integer not null default 0,
  visible boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  draft jsonb check (draft is null or jsonb_typeof(draft) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint site_sections_window check (starts_at is null or ends_at is null or starts_at < ends_at)
);
create index if not exists site_sections_page_position_idx on public.site_sections (page, position);
comment on column public.site_sections.data is 'Versión publicada (validada con Zod por tipo en el servidor).';
comment on column public.site_sections.draft is 'Cambios sin publicar (null = sin cambios). Nunca se expone al público.';

-- ---------- menús (header, móvil, footer) ----------
create table if not exists public.site_menus (
  key text primary key check (key in ('header', 'mobile', 'footer_1', 'footer_2', 'footer_3')),
  title text not null default '' check (length(title) <= 40),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  draft jsonb check (draft is null or jsonb_typeof(draft) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

-- ---------- preguntas frecuentes ----------
create table if not exists public.site_faqs (
  id uuid primary key default gen_random_uuid(),
  question text not null check (length(question) between 1 and 200),
  answer text not null check (length(answer) between 1 and 2000),
  placements text[] not null default '{home}' check (placements <@ array['home', 'envios', 'producto']::text[] and cardinality(placements) between 1 and 3),
  position integer not null default 0,
  visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists site_faqs_position_idx on public.site_faqs (position);

-- ---------- historial (restaurar) ----------
create table if not exists public.site_revisions (
  id bigint generated always as identity primary key,
  entity text not null check (entity in ('section', 'menu', 'faq', 'settings')),
  entity_id text not null check (length(entity_id) between 1 and 80),
  data jsonb not null,
  note text not null default '' check (length(note) <= 200),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists site_revisions_entity_idx on public.site_revisions (entity, entity_id, created_at desc);
create index if not exists site_revisions_created_by_idx on public.site_revisions (created_by);

-- ---------- updated_at ----------
drop trigger if exists site_settings_set_updated_at on public.site_settings;
create trigger site_settings_set_updated_at before update on public.site_settings for each row execute function public.set_updated_at();
drop trigger if exists site_sections_set_updated_at on public.site_sections;
create trigger site_sections_set_updated_at before update on public.site_sections for each row execute function public.set_updated_at();
drop trigger if exists site_menus_set_updated_at on public.site_menus;
create trigger site_menus_set_updated_at before update on public.site_menus for each row execute function public.set_updated_at();
drop trigger if exists site_faqs_set_updated_at on public.site_faqs;
create trigger site_faqs_set_updated_at before update on public.site_faqs for each row execute function public.set_updated_at();

-- ---------- RLS ----------
alter table public.site_settings enable row level security;
alter table public.site_sections enable row level security;
alter table public.site_menus enable row level security;
alter table public.site_faqs enable row level security;
alter table public.site_revisions enable row level security;

drop policy if exists "site_settings: public read" on public.site_settings;
create policy "site_settings: public read" on public.site_settings for select to anon, authenticated using (true);
drop policy if exists "site_settings: admin update" on public.site_settings;
create policy "site_settings: admin update" on public.site_settings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "site_sections: admin read" on public.site_sections;
create policy "site_sections: admin read" on public.site_sections for select to authenticated using ((select public.is_admin()));
drop policy if exists "site_sections: admin insert" on public.site_sections;
create policy "site_sections: admin insert" on public.site_sections for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "site_sections: admin update" on public.site_sections;
create policy "site_sections: admin update" on public.site_sections for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "site_sections: admin delete" on public.site_sections;
create policy "site_sections: admin delete" on public.site_sections for delete to authenticated using ((select public.is_admin()));

drop policy if exists "site_menus: admin read" on public.site_menus;
create policy "site_menus: admin read" on public.site_menus for select to authenticated using ((select public.is_admin()));
drop policy if exists "site_menus: admin update" on public.site_menus;
create policy "site_menus: admin update" on public.site_menus for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "site_faqs: admin read" on public.site_faqs;
create policy "site_faqs: admin read" on public.site_faqs for select to authenticated using ((select public.is_admin()));
drop policy if exists "site_faqs: admin insert" on public.site_faqs;
create policy "site_faqs: admin insert" on public.site_faqs for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "site_faqs: admin update" on public.site_faqs;
create policy "site_faqs: admin update" on public.site_faqs for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "site_faqs: admin delete" on public.site_faqs;
create policy "site_faqs: admin delete" on public.site_faqs for delete to authenticated using ((select public.is_admin()));

drop policy if exists "site_revisions: admin read" on public.site_revisions;
create policy "site_revisions: admin read" on public.site_revisions for select to authenticated using ((select public.is_admin()));
drop policy if exists "site_revisions: admin insert" on public.site_revisions;
create policy "site_revisions: admin insert" on public.site_revisions for insert to authenticated with check ((select public.is_admin()) and created_by = (select auth.uid()));

-- ---------- vistas públicas (solo lo publicado, sin draft) ----------
create or replace view public.site_sections_live with (security_barrier = true) as
  select id, page, type, position, data, updated_at
  from public.site_sections
  where visible and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now());
create or replace view public.site_menus_live with (security_barrier = true) as
  select key, title, items, updated_at from public.site_menus;
create or replace view public.site_faqs_live with (security_barrier = true) as
  select id, question, answer, placements, position from public.site_faqs where visible;
comment on view public.site_sections_live is 'Público: secciones visibles y vigentes, sin la columna draft.';

-- ---------- grants (Data API) ----------
revoke all on public.site_settings, public.site_sections, public.site_menus, public.site_faqs, public.site_revisions from anon, authenticated;
grant select on public.site_settings to anon, authenticated;
grant update (brand, contact, socials, policies, seo, updated_by) on public.site_settings to authenticated;
grant select, insert, update, delete on public.site_sections, public.site_faqs to authenticated;
grant select, update on public.site_menus to authenticated;
grant select, insert on public.site_revisions to authenticated;
revoke all on public.site_sections_live, public.site_menus_live, public.site_faqs_live from anon, authenticated;
grant select on public.site_sections_live, public.site_menus_live, public.site_faqs_live to anon, authenticated;

-- ---------- WhatsApp en un solo lugar ----------
-- /admin/configuracion escribe shop_settings.whatsapp; el CMS escribe site_settings.contact.whatsapp.
-- Cada lado copia el cambio al otro (sin recursión: solo si el valor es distinto).
create or replace function public.sync_whatsapp_from_shop()
returns trigger language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(new.whatsapp, ''), '\D', '', 'g');
begin
  if v <> '' and new.whatsapp is distinct from old.whatsapp then
    update public.site_settings set contact = jsonb_set(contact, '{whatsapp}', to_jsonb(v))
      where id = 1 and contact->>'whatsapp' is distinct from v;
  end if;
  return new;
end $$;
create or replace function public.sync_whatsapp_from_site()
returns trigger language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(new.contact->>'whatsapp', ''), '\D', '', 'g');
begin
  if v <> '' and (new.contact->>'whatsapp') is distinct from (old.contact->>'whatsapp') then
    update public.shop_settings set whatsapp = v where id = 1 and whatsapp is distinct from v;
  end if;
  return new;
end $$;
revoke all on function public.sync_whatsapp_from_shop() from public, anon, authenticated;
revoke all on function public.sync_whatsapp_from_site() from public, anon, authenticated;
drop trigger if exists shop_settings_sync_whatsapp on public.shop_settings;
create trigger shop_settings_sync_whatsapp after update of whatsapp on public.shop_settings for each row execute function public.sync_whatsapp_from_shop();
drop trigger if exists site_settings_sync_whatsapp on public.site_settings;
create trigger site_settings_sync_whatsapp after update of contact on public.site_settings for each row execute function public.sync_whatsapp_from_site();

-- ---------- storage: imágenes del sitio ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sitio', 'sitio', true, 26214400, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true;
drop policy if exists "sitio: public read" on storage.objects;
create policy "sitio: public read" on storage.objects for select using (bucket_id = 'sitio');
drop policy if exists "sitio: admin insert" on storage.objects;
create policy "sitio: admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'sitio' and (select public.is_admin()));
drop policy if exists "sitio: admin update" on storage.objects;
create policy "sitio: admin update" on storage.objects for update to authenticated using (bucket_id = 'sitio' and (select public.is_admin()));
drop policy if exists "sitio: admin delete" on storage.objects;
create policy "sitio: admin delete" on storage.objects for delete to authenticated using (bucket_id = 'sitio' and (select public.is_admin()));

-- Seed: contenido que estaba escrito en el código (generado desde src/features/cms/defaults.ts).
-- WhatsApp: se toma el valor actual de shop_settings (admin) para no cambiar lo visible.
insert into public.site_settings (id, brand, contact, socials, policies, seo) values (1,
  $j${"name":"Allister Eyewear","legal_name":"Allister Eyewear","claim":"Calidad que se nota.\nEstilo que perdura.","logo_url":"/assets/web/logo.png","logo_light_url":"/assets/web/logo-light.png","favicon_url":"/assets/img/brand/logo-icon.webp"}$j$::jsonb,
  jsonb_set($j${"whatsapp":"56950006843","phone_display":"","hours":"Lunes a sábado, 10:00 a 19:00","email":"contacto@allister-eyewear.com","email_note":"Respondemos dentro de 24 h hábiles","address":"Av. Sergio Viera de Mello 4524, Macul, Santiago","address_note":"Tienda exclusivamente online.","address_detail":"Tienda exclusivamente online, sin atención presencial"}$j$::jsonb, '{whatsapp}', to_jsonb(coalesce(nullif(regexp_replace(coalesce((select whatsapp from public.shop_settings where id = 1), ''), '\D', '', 'g'), ''), '56950006843'))),
  $j${"instagram":"https://www.instagram.com/allistereyewear/","instagram_handle":"@allistereyewear","tiktok":"https://tiktok.com/@allistereyewear","facebook":"https://www.facebook.com/allistereyewear"}$j$::jsonb,
  $j${"warranty_years":3,"return_days":10,"cutoff_hour":"14:00","rm_days":"1 a 3","regions_days":"2 a 6","payments_title":"Pago seguro con Flow","payments_text":"Webpay · Tarjetas de crédito y débito · Transferencia"}$j$::jsonb,
  $j${"title_default":"Allister Eyewear — Anteojos de sol polarizados, filtro azul y lectura","title_template":"%s · Allister Eyewear","description":"Allister Eyewear®. Anteojos de sol polarizados con protección UV400, ópticos con filtro azul y lectura magnéticos. Envío gratis sobre $39.900 a todo Chile. 3 años de garantía.","og_image":"/assets/web/og-image-1200x628.jpg"}$j$::jsonb
) on conflict (id) do nothing;

insert into public.site_sections (page, type, position, visible, data)
select 'home', v.type, v.position, true, v.data from (values
  ('hero', 10, $j${"offer":"Envío gratis desde {envio_gratis_desde} · Protección UV 400","title":"Mira el mundo","title_em":"sin reflejos.","lead":"Anteojos de sol polarizados con protección UV400, ópticos con filtro azul y lectura magnéticos. Diseñados en Chile para el día a día.","image":{"src":"/assets/web/hero-sol-sin-reflejos.jpg","alt":"Hombre con sombrero y anteojos de sol espejados","focal":"60% 40%"},"ctas":[{"label":"Comprar anteojos de sol","href":"/coleccion?c=luxe","variant":"light","fallback_label":""},{"label":"Ofertas · {etiqueta_oferta}","href":"/coleccion?c=oferta","variant":"ghost-light","fallback_label":"Ver ofertas"}]}$j$::jsonb),
  ('category_tiles', 20, $j${"title":"Encuentra","title_em":"tus anteojos.","link":{"label":"Ver todo el catálogo","href":"/coleccion"},"collections":[]}$j$::jsonb),
  ('product_row', 30, $j${"anchor":"destacados","title":"Los favoritos","title_em":"de esta temporada.","source":"destacados","collection_slug":"","limit":8,"link":{"label":"Ver los {total_modelos} modelos","href":"/coleccion","fallback_label":"Ver todo el catálogo"}}$j$::jsonb),
  ('banner', 40, $j${"image":{"src":"/assets/web/banner-hombre-jeep.jpg","alt":"Pareja con anteojos de sol Allister caminando junto a un muro de acero","focal":""},"title":"Hechos para","title_em":"el sol de verdad.","text":"Sin reflejos en la ciudad, en el agua ni en el asfalto. Contraste real donde más importa.","cta":{"label":"Ver anteojos de sol","href":"/coleccion?c=luxe"}}$j$::jsonb),
  ('benefits', 50, $j${"items":[{"icon":"ship","title":"Envío a todo Chile","text":"Gratis en compras desde {envio_gratis_desde}.","href":"/envios"},{"icon":"pay","title":"Pago seguro","text":"Webpay, tarjetas y transferencia vía Flow.","href":""},{"icon":"guarantee","title":"{garantia_anos} años de garantía","text":"Por defectos de fabricación en marco y bisagras.","href":"/envios"},{"icon":"uv","title":"Protección UV 400","text":"Bloqueo de rayos UVA y UVB en anteojos de sol.","href":""},{"icon":"chat","title":"Te ayudamos","text":"WhatsApp y correo, lunes a sábado.","href":"/contacto"}]}$j$::jsonb),
  ('editorial', 60, $j${"title":"Lo que nadie","title_em":"te dice.","link":{"label":"Todos los artículos","href":"https://allister-eyewear.com/blogs/news"},"items":[{"href":"https://allister-eyewear.com/blogs/news/%F0%9F%91%93-lentes-polarizadas-organicas-o-policarbonato","img":"/assets/web/blog-lentes-polarizadas.jpg","date":"2026-02-04","category":"Anteojos de sol","title":"Lentes polarizadas: ¿orgánicas o policarbonato?"},{"href":"https://allister-eyewear.com/blogs/calidad-de-los-cristales-o-lentes/lo-que-nadie-te-dice","img":"/assets/web/blog-lo-que-nadie-te-dice.jpg","date":"2026-04-10","category":"Calidad de cristales","title":"Lo que nadie te dice sobre la calidad de los lentes"},{"href":"https://allister-eyewear.com/blogs/news/la-importancia-de-proteger-los-ojos-con-anteojos","img":"/assets/web/blog-proteger-ojos.jpg","date":"2025-03-28","category":"Salud visual","title":"La importancia de proteger los ojos con anteojos"},{"href":"https://allister-eyewear.com/blogs/news/beneficios-de-usar-anteojos-de-sol","img":"/assets/web/blog-beneficios-sol.jpg","date":"2025-03-25","category":"Anteojos de sol","title":"Beneficios de usar anteojos de sol todo el año"}]}$j$::jsonb),
  ('faq', 70, $j${"title":"Antes de","title_em":"comprar.","link":{"label":"¿Otra duda? Escríbenos","href":"/contacto"},"placement":"home"}$j$::jsonb),
  ('instagram', 80, $j${"title":"@allistereyewear","link":{"label":"Ver lookbook","href":"/lookbook"},"follow_label":"Seguir en Instagram","images":[{"src":"/assets/web/ig-01.jpg","alt":"Hombre con anteojos ópticos negros","focal":""},{"src":"/assets/web/ig-02.jpg","alt":"Mujer con anteojos carey y cuello alto","focal":""},{"src":"/assets/web/ig-03.jpg","alt":"Mujer pelirroja con anteojos carey","focal":""},{"src":"/assets/web/ig-05.jpg","alt":"Mujer con anteojos negros en biblioteca","focal":""},{"src":"/assets/web/ig-06.jpg","alt":"Hombre con anteojos filtro azul en oficina","focal":""},{"src":"/assets/web/ig-07.jpg","alt":"Hombre pelirrojo con anteojos redondos","focal":""},{"src":"/assets/web/ig-08.jpg","alt":"Mujer rubia con anteojos de sol negros","focal":""},{"src":"/assets/web/ig-09.jpg","alt":"Hombre con anteojos de sol frente al mar","focal":""},{"src":"/assets/web/ig-10.jpg","alt":"Mujer con anteojos de sol mirando al cielo","focal":""},{"src":"/assets/web/ig-11.jpg","alt":"Hombre en velero con anteojos de sol","focal":""},{"src":"/assets/web/ig-12.jpg","alt":"Mujer con anteojos de sol y helado","focal":""},{"src":"/assets/web/ig-04.jpg","alt":"Mujer con anteojos ópticos translúcidos","focal":""}]}$j$::jsonb),
  ('product_row', 90, $j${"anchor":"ofertas","title":"Precios rebajados,","title_em":"mismo estilo.","source":"ofertas","collection_slug":"","limit":4,"link":{"label":"Ver todas las ofertas","href":"/coleccion?c=oferta","fallback_label":""}}$j$::jsonb)
) as v(type, position, data)
where not exists (select 1 from public.site_sections where page = 'home');

insert into public.site_menus (key, title, items) values
  ('header', '', $j$[{"label":"Sol","href":"/coleccion?c=luxe","highlight":false},{"label":"Generación-A","href":"/coleccion?c=generacion-a","highlight":false},{"label":"Filtro Azul","href":"/coleccion?c=filtro-azul","highlight":false},{"label":"Lectura","href":"/coleccion?c=lectura","highlight":false},{"label":"Ofertas","href":"/coleccion?c=oferta","highlight":true}]$j$::jsonb),
  ('mobile', '', $j$[{"label":"Sol · LUXE","href":"/coleccion?c=luxe","highlight":false},{"label":"Generación-A","href":"/coleccion?c=generacion-a","highlight":false},{"label":"Filtro Azul","href":"/coleccion?c=filtro-azul","highlight":false},{"label":"Lectura Magnéticos","href":"/coleccion?c=lectura","highlight":false},{"label":"Ofertas","href":"/coleccion?c=oferta","highlight":false},{"label":"Lookbook","href":"/lookbook","highlight":false},{"label":"Quiénes somos","href":"/nosotros","highlight":false},{"label":"Blog","href":"https://allister-eyewear.com/blogs/news","highlight":false},{"label":"Mi cuenta","href":"/cuenta","highlight":false},{"label":"Seguir pedido","href":"/pedido","highlight":false}]$j$::jsonb),
  ('footer_1', 'Categorías', $j$[{"label":"Sol · LUXE","href":"/coleccion?c=luxe","highlight":false},{"label":"Generación-A","href":"/coleccion?c=generacion-a","highlight":false},{"label":"Filtro Azul","href":"/coleccion?c=filtro-azul","highlight":false},{"label":"Lectura Magnéticos","href":"/coleccion?c=lectura","highlight":false},{"label":"Ofertas","href":"/coleccion?c=oferta","highlight":false},{"label":"Todo el catálogo","href":"/coleccion","highlight":false}]$j$::jsonb),
  ('footer_2', 'Información', $j$[{"label":"Quiénes somos","href":"/nosotros","highlight":false},{"label":"Lookbook","href":"/lookbook","highlight":false},{"label":"Blog","href":"https://allister-eyewear.com/blogs/news","highlight":false},{"label":"Seguir mi pedido","href":"/pedido","highlight":false},{"label":"Envíos y cambios","href":"/envios","highlight":false},{"label":"Términos y condiciones","href":"/terminos#cambios","highlight":false},{"label":"Política de privacidad","href":"/privacidad","highlight":false}]$j$::jsonb),
  ('footer_3', 'Contacto', $j$[{"label":"Formulario y horarios","href":"/contacto","highlight":false}]$j$::jsonb)
on conflict (key) do nothing;

insert into public.site_faqs (question, answer, placements, position, visible)
select v.question, v.answer, v.placements, v.position, true from (values
  ('¿Cuánto cuesta el envío y cuánto demora?', 'Enviamos a todo Chile desde Santiago. El despacho cuesta {envio} y es gratis en compras desde {envio_gratis_desde}. Los pedidos pagados antes de las {hora_corte} (días hábiles) se preparan el mismo día: Región Metropolitana {plazo_rm} días hábiles, regiones {plazo_regiones} días hábiles. Te enviamos el número de seguimiento por correo. [Más sobre envíos](/envios).', array['home']::text[], 10),
  ('¿Puedo cambiar o devolver mis anteojos?', 'Tienes {dias_cambio} días desde la recepción para cambios de modelo o color, con el producto sin uso y en su estuche original. Si llega con un defecto, lo cambiamos sin costo dentro de la garantía legal. [Ver términos](/terminos#cambios).', array['home']::text[], 20),
  ('¿Qué cubre la garantía?', 'Todos los anteojos Allister tienen {garantia_anos} años de garantía por defectos de fabricación (marco y bisagras). No cubre rayas por uso, golpes ni pérdida.', array['home']::text[], 30),
  ('¿Los anteojos de sol protegen de los rayos UV?', 'Sí. Nuestros anteojos de sol tienen protección UV 400, que bloquea los rayos UVA y UVB. Los modelos polarizados además eliminan los reflejos en el agua, la nieve y el asfalto.', array['home']::text[], 40),
  ('¿Qué medios de pago aceptan?', 'Pagas de forma segura con Flow: Webpay, tarjetas de crédito y débito, y transferencia. Los precios están en pesos chilenos e incluyen IVA.', array['home']::text[], 50),
  ('¿Cómo los contacto?', 'Por [WhatsApp al {whatsapp}]({whatsapp_url}) (lunes a sábado, 10:00 a 19:00) o a [{email}](mailto:{email}). Para un cambio, ten a mano tu número de pedido.', array['home']::text[], 60)
) as v(question, answer, placements, position)
where not exists (select 1 from public.site_faqs);
