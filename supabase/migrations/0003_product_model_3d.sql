-- Probador virtual en vivo: cada lente puede tener su modelo 3D (.glb).
-- Los genera scripts/meshy-3d.mjs (Meshy, desde las fotos del producto) y los
-- deja en el bucket público `modelos3d`. Vacío = el lente no aparece en el probador.
alter table public.products add column if not exists model_3d_url text
  check (model_3d_url is null or model_3d_url ~ '^(/models/glasses/[a-z0-9._-]+\.glb|https://[^\s?#]+\.glb(\?[^\s#]*)?)$');

comment on column public.products.model_3d_url is
  'Modelo 3D para el probador en vivo: /models/glasses/*.glb o URL https a un .glb. Vacío = sin probador.';

create index if not exists products_model_3d_idx on public.products (kind) where model_3d_url is not null and active;

-- ---------- storage: modelos 3D ----------
-- Lectura pública (el navegador baja el .glb); escritura solo admin o service role.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('modelos3d', 'modelos3d', true, 20971520, array['model/gltf-binary', 'application/octet-stream'])
on conflict (id) do update set public = true;
drop policy if exists "modelos3d: public read" on storage.objects;
create policy "modelos3d: public read" on storage.objects for select using (bucket_id = 'modelos3d');
drop policy if exists "modelos3d: admin insert" on storage.objects;
create policy "modelos3d: admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'modelos3d' and (select public.is_admin()));
drop policy if exists "modelos3d: admin update" on storage.objects;
create policy "modelos3d: admin update" on storage.objects for update to authenticated using (bucket_id = 'modelos3d' and (select public.is_admin()));
drop policy if exists "modelos3d: admin delete" on storage.objects;
create policy "modelos3d: admin delete" on storage.objects for delete to authenticated using (bucket_id = 'modelos3d' and (select public.is_admin()));
