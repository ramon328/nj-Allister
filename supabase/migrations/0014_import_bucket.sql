-- Importador de productos (/admin/productos/importar): bucket PRIVADO para los archivos que sube
-- el admin (planillas, PDF, Word, fotos). Sin políticas para anon/authenticated: el servidor
-- (service_role) firma URLs de subida de un solo uso y lee/borra por ruta. Las fotos aprobadas
-- se convierten a webp y se copian al bucket público `productos`.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('importaciones', 'importaciones', false, 20971520, null)
on conflict (id) do update set public = false, file_size_limit = 20971520;
