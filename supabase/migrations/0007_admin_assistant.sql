-- 0007: Asistente IA del panel (/admin).
-- El modelo solo PROPONE cambios: cada propuesta se guarda aquí (ligada al admin y con
-- vencimiento de 10 min) y únicamente POST /api/admin/asistente/confirmar la ejecuta.
-- Todo lo ejecutado queda en admin_audit_log. Escrituras: solo el servidor (service_role),
-- después de verificar el rol. Lectura del historial: admins (RLS).

-- ---------- propuestas pendientes ----------
create table if not exists public.admin_assistant_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tool text not null check (tool ~ '^[a-z_]{3,60}$'),
  payload jsonb not null,
  summary text not null check (length(summary) between 1 and 300),
  preview jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'confirmed', 'cancelled', 'failed')),
  result jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists admin_assistant_actions_user_idx on public.admin_assistant_actions (user_id, created_at desc);

alter table public.admin_assistant_actions enable row level security;
-- Sin políticas: anon/authenticated no leen ni escriben. Solo service_role.
revoke all on public.admin_assistant_actions from anon, authenticated;

-- ---------- auditoría de cambios ejecutados ----------
create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid references public.profiles(id) on delete set null,
  user_email text not null default '',
  source text not null default 'asistente' check (source in ('asistente')),
  tool text not null,
  action_id uuid references public.admin_assistant_actions(id) on delete set null,
  summary text not null default '',
  args jsonb not null default '{}'::jsonb,
  ok boolean not null,
  result jsonb not null default '{}'::jsonb
);
create index if not exists admin_audit_log_created_idx on public.admin_audit_log (created_at desc);

alter table public.admin_audit_log enable row level security;
drop policy if exists "admin_audit_log: admin read" on public.admin_audit_log;
create policy "admin_audit_log: admin read" on public.admin_audit_log for select to authenticated using ((select public.is_admin()));
revoke all on public.admin_audit_log from anon, authenticated;
grant select on public.admin_audit_log to authenticated;
