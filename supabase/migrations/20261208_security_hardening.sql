-- Security Hardening Migration (2026-12-08)
-- Safe to run multiple times (idempotent) in Supabase SQL Editor.
--
-- PRE-CHECK BEFORE CREATING UNIQUE INDEX:
-- If your existing database already has duplicate attendance rows for the same
-- (employee_id, attendance_date, attendance_type), inspect and clean them up first:
--
--   SELECT employee_id, attendance_date, attendance_type, COUNT(*)
--   FROM public.attendances
--   GROUP BY employee_id, attendance_date, attendance_type
--   HAVING COUNT(*) > 1;
--
-- Example cleanup keeping the earliest record per (employee_id, attendance_date, attendance_type):
--
--   DELETE FROM public.attendances a
--   USING public.attendances b
--   WHERE a.employee_id = b.employee_id
--     AND a.attendance_date = b.attendance_date
--     AND a.attendance_type = b.attendance_type
--     AND (a.server_timestamp > b.server_timestamp
--          OR (a.server_timestamp = b.server_timestamp AND a.id > b.id));

-- 1. Enable RLS & revoke direct client access on all tables (service_role bypasses RLS)
alter table public.store_settings enable row level security;
alter table public.shifts enable row level security;
alter table public.employees enable row level security;
alter table public.attendances enable row level security;
alter table public.leave_requests enable row level security;

revoke all on table public.store_settings from anon, authenticated;
revoke all on table public.shifts from anon, authenticated;
revoke all on table public.employees from anon, authenticated;
revoke all on table public.attendances from anon, authenticated;
revoke all on table public.leave_requests from anon, authenticated;

-- 2. Prevent duplicate concurrent clock-ins per employee/date/type
create unique index if not exists uq_attendances_emp_date_type
  on public.attendances (employee_id, attendance_date, attendance_type);

-- 3. Atomic distributed rate-limiting table & RPC
create table if not exists public.rate_limits (
  key text primary key,
  count int not null default 0,
  window_start timestamptz not null default now()
);

alter table public.rate_limits enable row level security;
revoke all on table public.rate_limits from anon, authenticated;

create or replace function public.check_rate_limit(
  p_key text,
  p_max int,
  p_window_seconds int
)
returns table (
  allowed boolean,
  retry_after_seconds int,
  remaining int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_window interval := make_interval(secs => greatest(p_window_seconds, 1));
  v_count int;
  v_window_start timestamptz;
  v_retry int;
begin
  insert into public.rate_limits (key, count, window_start)
  values (p_key, 1, v_now)
  on conflict (key) do update
  set
    count = case
      when public.rate_limits.window_start + v_window <= v_now then 1
      else public.rate_limits.count + 1
    end,
    window_start = case
      when public.rate_limits.window_start + v_window <= v_now then v_now
      else public.rate_limits.window_start
    end
  returning public.rate_limits.count, public.rate_limits.window_start
  into v_count, v_window_start;

  if v_count > p_max then
    v_retry := greatest(
      1,
      ceil(extract(epoch from ((v_window_start + v_window) - v_now)))::int
    );
    return query select false, v_retry, 0;
  else
    return query select true, 0, greatest(0, p_max - v_count);
  end if;
end;
$$;

revoke all on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, int, int) to service_role;

-- 4. Make attendance-photos storage bucket private (2 MB limit, image MIME types only)
update storage.buckets
set
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'attendance-photos';
