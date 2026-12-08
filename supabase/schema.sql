-- Sistem Absensi Coffeeshop Schema
create extension if not exists "pgcrypto";

create table if not exists public.store_settings (
  id uuid primary key default gen_random_uuid(),
  store_name varchar not null default 'Coffeeshop',
  latitude double precision not null default -6.5971,
  longitude double precision not null default 106.8060,
  max_radius_meters int not null default 50,
  owner_wa_number varchar not null default '',
  max_break_minutes int not null default 45,
  updated_at timestamptz default now()
);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  name varchar not null,
  open_time time not null,
  on_time_deadline time not null,
  close_deadline time not null,
  clock_out_time time not null,
  requires_closing_checklist boolean not null default false,
  is_active boolean not null default true
);

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  name varchar not null,
  role varchar not null,
  access_token varchar unique not null,
  registered_device_id varchar,
  is_active boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists public.attendances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id) on delete cascade,
  shift_id uuid references public.shifts(id) on delete set null,
  attendance_type varchar not null check (attendance_type in ('CLOCK_IN', 'BREAK_START', 'BREAK_END', 'CLOCK_OUT')),
  attendance_date date not null,
  server_timestamp timestamptz not null default now(),
  status varchar not null check (status in ('TEPAT_WAKTU', 'TERLAMBAT', 'LEBIH_ISTIRAHAT', 'NORMAL')),
  late_minutes int not null default 0,
  latitude double precision not null,
  longitude double precision not null,
  distance_meters int not null,
  gps_accuracy double precision not null,
  photo_url text not null,
  device_id varchar not null,
  is_different_device boolean not null default false,
  closing_checklist jsonb
);

create index if not exists idx_attendances_emp_date on public.attendances (employee_id, attendance_date);
create index if not exists idx_attendances_date on public.attendances (attendance_date);
create unique index if not exists uq_attendances_emp_date_type on public.attendances (employee_id, attendance_date, attendance_type);

create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id) on delete cascade,
  type varchar not null check (type in ('IZIN', 'SAKIT', 'TUKAR_SHIFT')),
  date date not null,
  reason text not null,
  attachment_url text,
  status varchar not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  approval_token varchar unique not null,
  created_at timestamptz default now()
);

create table if not exists public.rate_limits (
  key text primary key,
  count int not null default 0,
  window_start timestamptz not null default now()
);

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

-- Row-Level Security & least privilege: all app access goes through server-side service_role
alter table public.store_settings enable row level security;
alter table public.shifts enable row level security;
alter table public.employees enable row level security;
alter table public.attendances enable row level security;
alter table public.leave_requests enable row level security;
alter table public.rate_limits enable row level security;

revoke all on table public.store_settings from anon, authenticated;
revoke all on table public.shifts from anon, authenticated;
revoke all on table public.employees from anon, authenticated;
revoke all on table public.attendances from anon, authenticated;
revoke all on table public.leave_requests from anon, authenticated;
revoke all on table public.rate_limits from anon, authenticated;

revoke all on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, int, int) to service_role;
