alter table public.profiles
  add column if not exists is_suspended boolean not null default false;

alter table public.profiles
  add column if not exists auth_user_id uuid unique
  references auth.users(id) on delete cascade;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.auth_user_id = (select auth.uid()) and p.role = 'admin'
  );
$$;

create or replace function public.is_lecturer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.auth_user_id = (select auth.uid()) and p.role = 'lecturer'
  );
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.is_lecturer() from public;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_lecturer() to authenticated;

alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select (id, auth_user_id, full_name, reg_num, role, program, student_class, is_suspended)
  on public.profiles to authenticated;
grant update (program, student_class) on public.profiles to authenticated;

drop policy if exists profiles_select_self_or_admin on public.profiles;
drop policy if exists profiles_insert_admin_only on public.profiles;
drop policy if exists profiles_update_admin_only on public.profiles;
drop policy if exists profiles_delete_non_admin_only on public.profiles;
drop policy if exists profiles_select_authorized on public.profiles;
drop policy if exists profiles_update_self_or_admin on public.profiles;

create policy profiles_select_authorized
on public.profiles for select to authenticated
using (
  auth_user_id = (select auth.uid())
  or (select public.is_admin())
  or role = 'lecturer'
  or (role = 'student' and (select public.is_lecturer()))
);

create policy profiles_update_self_or_admin
on public.profiles for update to authenticated
using (
  auth_user_id = (select auth.uid())
  or (select public.is_admin())
)
with check (
  auth_user_id = (select auth.uid())
  or (select public.is_admin())
);
