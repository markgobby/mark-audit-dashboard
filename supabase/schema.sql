-- Mark Gobby · Audit Dashboard · Supabase schema
-- Run once in Supabase > SQL Editor. Safe to re-run (idempotent).
-- Every row belongs to the signed-in user; RLS keeps each user's data private.

create table if not exists public.companies (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  code          text not null,                 -- 'A', 'P'
  name          text not null,
  colour        text not null default '#24407A',
  heads_up_days int  not null default 14,
  sort          int  not null default 0,
  created_at    timestamptz not null default now(),
  unique (user_id, code)
);

create table if not exists public.templates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  company_id  uuid not null references public.companies on delete cascade,
  sort        int  not null default 0,
  name        text not null,
  kind        text not null default 'dated' check (kind in ('dated','tick')),
  anchor      text not null default 'S1' check (anchor in ('S1','S2')),
  offset_days int  not null default 0,
  roles       text[] not null default '{L}'   -- role codes from roles
);

create table if not exists public.audits (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  company_id  uuid not null references public.companies on delete restrict,
  audit_no    text not null,
  audit_type  text not null,                  -- from audit_types
  role        text not null,                  -- code from roles
  stage1      date not null,
  stage2      date not null,                  -- Stage 2 start
  stage2_end  date,                           -- optional, for multi-day Stage 2
  notes       text,
  archived_at timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.actions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  audit_id    uuid not null references public.audits on delete cascade,
  sort        int  not null default 0,
  name        text not null,
  kind        text not null default 'dated' check (kind in ('dated','tick')),
  anchor      text check (anchor in ('S1','S2')),
  offset_days int,
  due_date    date,
  manual      boolean not null default false,  -- true once a date is hand-edited (stops auto-recalc)
  done_at     timestamptz,
  note        text
);

create table if not exists public.roles (
  id      uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  code    text not null,                       -- 'L', 'S', 'TR'
  name    text not null,
  sort    int  not null default 0,
  unique (user_id, code)
);

create table if not exists public.audit_types (
  id      uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name    text not null,
  sort    int  not null default 0,
  unique (user_id, name)
);

-- Roles and audit types are user-editable (v1.1): drop the old fixed-value checks
alter table public.audits drop constraint if exists audits_audit_type_check;
alter table public.audits drop constraint if exists audits_role_check;
alter table public.audits add column if not exists stage2_end date;

create index if not exists actions_audit_idx on public.actions (audit_id);
create index if not exists actions_due_idx   on public.actions (user_id, due_date) where done_at is null;
create index if not exists audits_user_idx   on public.audits (user_id, archived_at);
create index if not exists templates_co_idx  on public.templates (company_id, sort);
create index if not exists audits_company_idx on public.audits (company_id);
create index if not exists templates_user_idx on public.templates (user_id);
create index if not exists actions_user_idx on public.actions (user_id);

-- Row-level security: owner-only on every table
do $$
declare t text;
begin
  foreach t in array array['companies','templates','audits','actions','roles','audit_types'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format($p$create policy owner_all on public.%I for all to authenticated
                     using ((select auth.uid()) = user_id)
                     with check ((select auth.uid()) = user_id)$p$, t);
  end loop;
end $$;
