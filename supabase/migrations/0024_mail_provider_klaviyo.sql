-- 0024: proveedor de los correos al cliente (Gmail o Klaviyo).
-- ADITIVO e idempotente:
--   * mail_settings.provider: 'gmail' (por defecto, envío directo) o 'klaviyo' (la tienda registra un evento
--     "Allister Pedido …" y un Flow de Klaviyo envía el correo). Si Klaviyo falla, el servidor vuelve a Gmail.
--     El aviso interno de venta siempre sale por Gmail.
--   * mail_log.provider admite 'klaviyo' para registrar los correos delegados a Klaviyo.
-- RLS: mail_settings ya tiene RLS (lectura solo admin, escritura solo service role). Se agrega el privilegio
-- de columna de lectura para authenticated, igual que las demás columnas sin secretos.

alter table public.mail_settings
  add column if not exists provider text not null default 'gmail';

alter table public.mail_settings drop constraint if exists mail_settings_provider_check;
alter table public.mail_settings add constraint mail_settings_provider_check check (provider in ('gmail', 'klaviyo'));

grant select (provider) on public.mail_settings to authenticated;

comment on column public.mail_settings.provider is 'Proveedor de correos al cliente: gmail (directo) o klaviyo (evento + Flow, con respaldo Gmail).';

alter table public.mail_log drop constraint if exists mail_log_provider_check;
alter table public.mail_log add constraint mail_log_provider_check check (provider is null or provider in ('gmail', 'resend', 'klaviyo'));
