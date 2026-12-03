-- Developer API keys (read-only access to the audit app data).
-- Run this once in the Supabase SQL Editor. Safe to run again.
-- Only the HMAC-SHA256 digest of each key is stored. The plaintext is shown once at creation.
-- RLS is enabled with no policies: only the service role (server code) can read or write.

create table if not exists public.developer_api_keys (
  id text primary key,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{}',
  owner_email text,
  created_by_email text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  last_used_path text,
  request_count bigint not null default 0
);

create index if not exists developer_api_keys_created_at_idx
  on public.developer_api_keys (created_at desc);

alter table public.developer_api_keys enable row level security;

-- Atomic usage counter used by the API (service role only).
create or replace function public.touch_developer_api_key(p_id text, p_path text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.developer_api_keys
     set request_count = request_count + 1,
         last_used_at = now(),
         last_used_path = left(coalesce(p_path, ''), 300)
   where id = p_id;
$$;

revoke all on function public.touch_developer_api_key(text, text) from public, anon, authenticated;
grant execute on function public.touch_developer_api_key(text, text) to service_role;
