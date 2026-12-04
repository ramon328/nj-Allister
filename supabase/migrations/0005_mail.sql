-- Correo: cuenta de Google Workspace conectada (Gmail API) + plantillas + registro de envíos.
-- Idempotente. Las escrituras las hace el servidor con service_role (que salta RLS)
-- después de verificar el rol admin. El refresh token se guarda cifrado (AES-256-GCM)
-- y además la columna no es legible por anon/authenticated.

-- ---------- ajustes (fila única) ----------
create table if not exists public.mail_settings (
  id boolean primary key default true check (id),
  google_email text,
  google_refresh_token_enc text,
  connected_at timestamptz,
  needs_reconnect boolean not null default false,
  last_error text,
  from_name text not null default 'Allister Eyewear' check (length(from_name) between 1 and 80),
  reply_to text check (reply_to is null or length(reply_to) <= 254),
  notify_emails text[] not null default '{}' check (cardinality(notify_emails) <= 10),
  enabled jsonb not null default '{"received": true, "paid": true, "preparing": true, "shipped": true, "delivered": true, "cancelled": true, "sale_notice": true}'::jsonb,
  overrides jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.mail_settings (id) values (true) on conflict (id) do nothing;

drop trigger if exists mail_settings_set_updated_at on public.mail_settings;
create trigger mail_settings_set_updated_at before update on public.mail_settings for each row execute function public.set_updated_at();

alter table public.mail_settings enable row level security;
drop policy if exists "mail_settings: admin read" on public.mail_settings;
create policy "mail_settings: admin read" on public.mail_settings for select to authenticated using ((select public.is_admin()));

-- Privilegios por columna: anon nada; authenticated solo columnas sin secretos y sin escritura.
revoke all on public.mail_settings from anon, authenticated;
grant select (id, google_email, connected_at, needs_reconnect, last_error, from_name, reply_to, notify_emails, enabled, overrides, updated_at)
  on public.mail_settings to authenticated;

-- ---------- registro de envíos ----------
create table if not exists public.mail_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  template_key text not null,
  order_id uuid references public.orders(id) on delete set null,
  to_email text not null default '',
  subject text not null default '',
  status text not null check (status in ('sending', 'sent', 'failed', 'skipped')),
  provider text check (provider is null or provider in ('gmail', 'resend')),
  error text,
  gmail_message_id text,
  idempotency_key text unique
);
create index if not exists mail_log_created_at_idx on public.mail_log (created_at desc);
create index if not exists mail_log_order_id_idx on public.mail_log (order_id) where order_id is not null;

alter table public.mail_log enable row level security;
drop policy if exists "mail_log: admin read" on public.mail_log;
create policy "mail_log: admin read" on public.mail_log for select to authenticated using ((select public.is_admin()));
revoke all on public.mail_log from anon, authenticated;
grant select on public.mail_log to authenticated;
