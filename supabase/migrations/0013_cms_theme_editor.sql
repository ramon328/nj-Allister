-- 0013: Editor visual de la tienda (estilo Shopify) sobre el CMS de 0008.
-- Todo es ADITIVO: columnas nuevas con valores nulos/por defecto que no cambian lo publicado.
--   * site_sections: además del borrador de contenido (`draft`), ahora también son borrador
--     la visibilidad, el orden y la eliminación. El público sigue leyendo site_sections_live
--     (visible/position/data), así que nada de esto se ve hasta Publicar.
--       draft_visible  null = igual que lo publicado
--       draft_position null = igual que lo publicado
--       draft_deleted  true = se elimina al publicar (al descartar, vuelve)
--       published_at   null = sección nueva que nunca se publicó (al descartar, se borra)
--   * site_settings.publish_version: contador para avisar si otro admin publicó mientras editabas.
--   * Tipo de sección nuevo "prose" (página de texto) y páginas Nosotros/Envíos/Términos/Privacidad
--     sembradas con el texto que estaba en el código (solo si la página aún no tiene secciones).

alter table public.site_sections
  add column if not exists draft_visible boolean,
  add column if not exists draft_position integer,
  add column if not exists draft_deleted boolean not null default false,
  add column if not exists published_at timestamptz;
update public.site_sections set published_at = coalesce(updated_at, now()) where published_at is null;
comment on column public.site_sections.draft_visible is 'Visibilidad en borrador (null = la publicada). Solo admin.';
comment on column public.site_sections.draft_position is 'Orden en borrador (null = el publicado). Solo admin.';
comment on column public.site_sections.draft_deleted is 'Eliminada en borrador: se borra al publicar.';
comment on column public.site_sections.published_at is 'Última publicación (null = sección nueva, nunca publicada).';

alter table public.site_sections drop constraint if exists site_sections_type_check;
alter table public.site_sections add constraint site_sections_type_check
  check (type in ('hero', 'category_tiles', 'product_row', 'banner', 'benefits', 'editorial', 'faq', 'instagram', 'text', 'prose'));

alter table public.site_settings
  add column if not exists publish_version integer not null default 0,
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references public.profiles(id) on delete set null;
create index if not exists site_settings_published_by_idx on public.site_settings (published_by);
grant update (publish_version, published_at, published_by) on public.site_settings to authenticated;

-- Páginas de contenido (texto que antes estaba escrito en el código; generado desde src/features/cms/defaults.ts).
insert into public.site_sections (page, type, position, visible, data, published_at)
  select 'nosotros', 'prose', 10, true, $j${"eyebrow":"Quiénes somos","title":"Calidad que se nota.","title_em":"Estilo que perdura.","body":"Allister Eyewear® nació con una misión clara: llevar anteojos de calidad a quienes valoran el estilo, el cuidado visual y los detalles que marcan la diferencia.\n\nSomos una marca que se preocupa por la calidad, desde anteojos de sol con protección UV real hasta lentes de uso diario. En todas nuestras colecciones encontrarás materiales de alta calidad, lentes cuidadosamente seleccionados y diseños atemporales que trascienden las tendencias.\n\nCreemos que protegerse del sol o de las pantallas no debería ser un sacrificio estético ni de calidad. Por eso cada pieza Allister está pensada para acompañarte desde el día a día hasta los momentos que más importan.\n\nSomos una tienda exclusivamente online con despacho a todo Chile desde Santiago. Cada par viene con estuche, paño de limpieza y {garantia_anos} años de garantía.","image":{"src":"/assets/web/banner-mujer-rubia-terraza.jpg","alt":"Mujer sonriendo con anteojos de sol Allister","focal":""}}$j$::jsonb, now()
  where not exists (select 1 from public.site_sections where page = 'nosotros');
insert into public.site_sections (page, type, position, visible, data, published_at)
  select 'envios', 'prose', 10, true, $j${"eyebrow":"Envíos","title":"Envíos","title_em":"y cambios.","body":"## Despacho\n\nEnviamos a todo Chile desde Santiago. El despacho cuesta {envio} y es **gratis en compras desde {envio_gratis_desde}**. El costo se muestra antes de pagar.\n\nLos pedidos pagados antes de las {hora_corte} (días hábiles) se preparan el mismo día. Plazos estimados: Región Metropolitana {plazo_rm} días hábiles, regiones {plazo_regiones} días hábiles. Te avisamos por correo con el número de seguimiento cuando el pedido sale.\n\n## Cambios y devoluciones\n\nTienes {dias_cambio} días desde la recepción para cambios por talla, modelo o color, con el producto sin uso y en su estuche original. Si el producto llega con un defecto, lo cambiamos sin costo dentro de la garantía legal.\n\n## Garantía\n\nTodos los anteojos Allister tienen {garantia_anos} años de garantía por defectos de fabricación (marco y bisagras). No cubre rayas por uso, golpes ni pérdida.\n\nPara gestionar un cambio escríbenos por WhatsApp o a {email} con tu número de pedido.","image":{"src":"","alt":"","focal":""}}$j$::jsonb, now()
  where not exists (select 1 from public.site_sections where page = 'envios');
insert into public.site_sections (page, type, position, visible, data, published_at)
  select 'terminos', 'prose', 10, true, $j${"eyebrow":"Legal · versión {version_legal}","title":"Términos","title_em":"y condiciones.","body":"## 1. Vendedor\n\n{razon_social}, {direccion}, Chile. {nota_direccion} Contacto: {email}.\n\n## 2. Compra y pago\n\nAl confirmar un pedido reservamos las unidades por 48 horas. El pedido queda confirmado cuando el pago es aprobado por Flow. Los precios están en pesos chilenos e incluyen IVA. El costo de despacho se informa antes de pagar y el comprador acepta expresamente el total.\n\n## 3. Despacho\n\nDespachamos a todo Chile con los plazos indicados en la página de [envíos](/envios). Los plazos son estimados y dependen del transportista.\n\n## 4. Cambios, devoluciones y garantía {#cambios}\n\nConforme a la Ley 19.496, el comprador puede retractarse dentro de 10 días desde la recepción cuando la compra se realizó por medios electrónicos, devolviendo el producto sin uso y en su empaque original. La garantía legal de 3 meses y la garantía voluntaria Allister de 3 años cubren defectos de fabricación.\n\n## 5. Códigos de descuento\n\nLos códigos son personales, no acumulables y pueden tener condiciones de compra mínima o vigencia. Allister puede desactivarlos en cualquier momento.\n\n## 6. Datos personales\n\nTratamos los datos según la [política de privacidad](/privacidad), solo para gestionar la compra, el despacho y la comunicación relacionada.\n\n## 7. Ley aplicable\n\nEstos términos se rigen por la legislación chilena. Cualquier controversia se someterá a los tribunales de Santiago, sin perjuicio de los derechos del consumidor ante el SERNAC.","image":{"src":"","alt":"","focal":""}}$j$::jsonb, now()
  where not exists (select 1 from public.site_sections where page = 'terminos');
insert into public.site_sections (page, type, position, visible, data, published_at)
  select 'privacidad', 'prose', 10, true, $j${"eyebrow":"Legal","title":"Política de","title_em":"privacidad.","body":"Allister Eyewear trata tus datos personales conforme a la Ley 19.628 y la Ley 21.719 sobre protección de datos personales.\n\n## Qué datos recogemos\n\nNombre, correo, teléfono y dirección de entrega al hacer un pedido; correo al suscribirte a novedades. No almacenamos datos de tarjetas: el pago lo procesa Flow (flow.cl) en sus propios sistemas.\n\n## Para qué\n\nGestionar tu compra, despacho, garantía y comunicación relacionada. Solo enviamos promociones si aceptaste recibirlas, y puedes darte de baja cuando quieras.\n\n## Con quién se comparten\n\nFlow (pago), la empresa de transporte (despacho) y los proveedores técnicos que alojan la tienda (Vercel, Supabase). Nunca vendemos datos.\n\n## Tus derechos\n\nPuedes pedir acceso, rectificación o eliminación de tus datos escribiendo a {email}. Conservamos los datos de pedidos el tiempo exigido por la normativa tributaria.\n\n## Cookies\n\nUsamos solo cookies técnicas: el carro se guarda en tu navegador y el acceso al pedido usa una cookie de sesión. No usamos cookies publicitarias de terceros.","image":{"src":"","alt":"","focal":""}}$j$::jsonb, now()
  where not exists (select 1 from public.site_sections where page = 'privacidad');
