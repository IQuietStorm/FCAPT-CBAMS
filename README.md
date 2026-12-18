# FCAPT-Cloud-Based-Attendance-Management-System
A system of marking attendance and saving it on the cloud

## Logo
Place your institutional logo as `logo.png` in the project root (optional). The app ships with `logo.svg` and uses it on the login page and dashboard headers.

## Login session
Select **Remember me** to keep the login session in browser storage across visits. If it is not selected, the session is limited to the current browser tab and is cleared when that tab is closed. The password visibility control only reveals the password on screen; browser password managers can save credentials using the standard login form fields.

## Lecturer presence notifications
When a student marks presence in the student portal, the assigned lecturer is notified on `lecturer_dashboard.html` via:
- Real-time attendance inserts (Supabase Realtime)
- Polling every 15 seconds
- Optional persisted rows in a `notifications` table

Create this table in Supabase SQL Editor if you want notifications to survive page reloads:

```sql
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  lecturer_id uuid references profiles(id) on delete cascade,
  student_id uuid references profiles(id) on delete set null,
  course_id uuid references courses(id) on delete set null,
  student_name text,
  course_code text,
  week_number int,
  message text,
  read boolean default false,
  created_at timestamptz default now()
);
```

Enable **Realtime** for the `attendance` table in Supabase (Database → Replication) for instant toast alerts while the lecturer dashboard is open.

## One check-in per course per week
Students cannot mark presence twice for the same course in the same week (enforced in the student portal UI). For database-level protection, run:

```sql
create unique index if not exists attendance_student_course_week_unique
  on attendance (student_id, course_id, week_number);
```

## Demo users
For a non-production Supabase project, create three Auth users first with the aliases below and assign each a unique temporary password. Confirm the users in Supabase Auth if confirmation is required. Then run [`demo_seed.sql`](./demo_seed.sql) in the Supabase SQL Editor. The seed links the Auth users to demo profiles, adds a demo course and attendance record, and creates default settings only if none exist. Sign in with the listed ID and the password you set in Auth.

| Role | ID | Supabase Auth email |
| --- | --- | --- |
| Admin | `DEMO-ADMIN` | `user-7669eba497c17962402dea60e5161dc4671380585471462d4988bf08f6121ffe@login.fcapt.invalid` |
| Lecturer | `DEMO-LECTURER` | `user-7ee596665ea5ce140861a0db6764cee60ac04bbca5b3fd85f5fb7265193fb69b@login.fcapt.invalid` |
| Student | `DEMO-STUDENT` | `user-4d9b7d7b7e6df82f174cd6b4d92a2bb606093eaa3660055de6a577089a296051@login.fcapt.invalid` |

These are shared demo identities, not real institutional accounts. Do not run this seed against production; remove the demo Auth users and seeded rows when finished.

## Admin user management
The app now authenticates users through Supabase Auth. Profiles are linked with a separate `auth_user_id` column so existing profile IDs and attendance/course references stay unchanged. Run this SQL in the Supabase SQL Editor:

```sql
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
```

Before applying these policies, inspect existing `profiles` policies and remove any that grant broad access. RLS policies are additive by default.

Use a maintenance window and back up the database first. Keep the updated frontend unpublished until every profile has migrated successfully; old browser-stored `fcapt_user` sessions are not trusted and users must sign in again. Enable the Email provider in Supabase Auth, then deploy the server-side function and set its secrets. Never put a secret API key in the browser or source control. If using a new Supabase secret API key for this function, store it as the Edge Function secret `PROFILE_ADMIN_SERVICE_ROLE_KEY`; the function prefers it over the platform-provided legacy service-role key.

```sh
supabase secrets set PROFILE_MIGRATION_SECRET=YOUR_RANDOM_MIGRATION_SECRET
supabase functions deploy profile-admin
```

Run the one-time migration using the same `PROFILE_MIGRATION_SECRET` in the `x-profile-migration-secret` header and `{"action":"migrate"}` as the JSON body. It creates internal, non-deliverable Auth aliases for registration numbers and transfers each existing password directly to Supabase Auth. Re-run it for any profiles listed under `failures`; do not proceed until `failures` is empty. These aliases cannot receive password-reset emails; users retain registration-number/password login.

```sh
curl --fail-with-body --request POST "$SUPABASE_URL/functions/v1/profile-admin" \
  --header "apikey: $SUPABASE_ANON_KEY" \
  --header "Authorization: Bearer $SUPABASE_ANON_KEY" \
  --header "x-profile-migration-secret: $PROFILE_MIGRATION_SECRET" \
  --header "Content-Type: application/json" \
  --data '{"action":"migrate"}'
```

After every profile has an `auth_user_id`, remove the plaintext password column:

```sql
alter table public.profiles drop column if exists password;
```

The same function can bootstrap an admin with `{"action":"bootstrap-admin","username":"Administrator","password":"<password>"}` and an `x-admin-bootstrap-secret` header. Set `ADMIN_BOOTSTRAP_SECRET` as a Supabase secret before calling it, then unset the secret immediately afterward. Bootstrap refuses to duplicate a username. Do not put the password or bootstrap secret in source control; change the requested initial password after the first login.

Unset `PROFILE_MIGRATION_SECRET` after migration with `supabase secrets unset PROFILE_MIGRATION_SECRET`, then publish the updated frontend. The Edge Function verifies the caller's Supabase Auth session and admin role before creating, suspending, or deleting a profile. Suspension blocks sign-in on the next portal load; deletion also deletes the linked Auth account. Related attendance/course records follow their configured foreign-key behavior.
