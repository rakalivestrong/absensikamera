-- Sistem Absensi Coffeeshop Schema
create extension if not exists "pgcrypto";

create table if not exists store_settings (
  id uuid primary key default gen_random_uuid(),
  store_name varchar not null default 'Coffeeshop',
  latitude double precision not null default -6.5971,
  longitude double precision not null default 106.8060,
  max_radius_meters int not null default 50,
  owner_wa_number varchar not null default '',
  max_break_minutes int not null default 45,
  updated_at timestamptz default now()
);

create table if not exists shifts (
  id uuid primary key default gen_random_uuid(),
  name varchar not null,
  open_time time not null,
  on_time_deadline time not null,
  close_deadline time not null,
  clock_out_time time not null,
  requires_closing_checklist boolean not null default false,
  is_active boolean not null default true
);

create table if not exists employees (
  id uuid primary key default gen_random_uuid(),
  name varchar not null,
  role varchar not null,
  access_token varchar unique not null,
  registered_device_id varchar,
  is_active boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists attendances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  shift_id uuid references shifts(id) on delete set null,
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

create index if not exists idx_attendances_emp_date on attendances (employee_id, attendance_date);
create index if not exists idx_attendances_date on attendances (attendance_date);

create table if not exists leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references employees(id) on delete cascade,
  type varchar not null check (type in ('IZIN', 'SAKIT', 'TUKAR_SHIFT')),
  date date not null,
  reason text not null,
  attachment_url text,
  status varchar not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  approval_token varchar unique not null,
  created_at timestamptz default now()
);
