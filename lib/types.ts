export type AttendanceType =
  | "CLOCK_IN"
  | "BREAK_START"
  | "BREAK_END"
  | "CLOCK_OUT";

export type AttendanceStatus =
  | "TEPAT_WAKTU"
  | "TERLAMBAT"
  | "LEBIH_ISTIRAHAT"
  | "NORMAL";

export type LeaveType = "IZIN" | "SAKIT" | "TUKAR_SHIFT";
export type LeaveStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface StoreSettings {
  id: string;
  store_name: string;
  latitude: number;
  longitude: number;
  max_radius_meters: number;
  owner_wa_number: string;
  max_break_minutes: number;
  updated_at?: string;
}

export interface Shift {
  id: string;
  name: string;
  open_time: string;
  on_time_deadline: string;
  close_deadline?: string;
  clock_out_time?: string;
  requires_closing_checklist?: boolean;
  is_active: boolean;
}

export interface Employee {
  id: string;
  name: string;
  role: string;
  access_token: string;
  registered_device_id: string | null;
  is_active: boolean;
  created_at?: string;
}

export interface ClosingChecklistItem {
  key: string;
  label: string;
  checked: boolean;
}

export interface AttendanceRecord {
  id: string;
  employee_id: string;
  shift_id: string | null;
  attendance_type: AttendanceType;
  attendance_date: string;
  server_timestamp: string;
  status: AttendanceStatus;
  late_minutes: number;
  latitude: number;
  longitude: number;
  distance_meters: number;
  gps_accuracy: number;
  photo_url: string;
  device_id: string;
  is_different_device: boolean;
  closing_checklist: ClosingChecklistItem[] | null;
  employees?: { name: string; role: string } | null;
  shifts?: { name: string; on_time_deadline?: string | null } | null;
}

export interface LeaveRequest {
  id: string;
  employee_id: string;
  type: LeaveType;
  date: string;
  reason: string;
  attachment_url: string | null;
  status: LeaveStatus;
  approval_token: string;
  created_at?: string;
}

export type PublicLeaveRequest = Omit<LeaveRequest, "approval_token">;

export interface EvaluatedShift extends Shift {
  window_state: "BEFORE_OPEN" | "ON_TIME" | "LATE_ALLOWED" | "CLOSED";
  late_minutes: number;
  late_seconds: number;
}

export interface ServerStatusResponse {
  employee: {
    id: string;
    name: string;
    role: string;
    has_registered_device: boolean;
    is_different_device: boolean;
  };
  store: StoreSettings;
  serverWib: {
    iso: string;
    dateStr: string;
    timeStr: string;
    displayStr: string;
    epochMs: number;
  };
  shifts: EvaluatedShift[];
  todayAttendances: AttendanceRecord[];
  state: {
    stage: "NOT_CLOCKED_IN" | "WORKING" | "ON_BREAK" | "COMPLETED";
    allowedActions: AttendanceType[];
    activeShift: EvaluatedShift | null;
    clockInLockReason: string | null;
    breakStartedAt: string | null;
  };
  recentLeaves: PublicLeaveRequest[];
}

export const CLOSING_CHECKLIST_ITEMS: ReadonlyArray<{
  key: string;
  label: string;
}> = [
  {
    key: "espresso_backflush",
    label: "Mesin espresso sudah di-backflush & dibersihkan",
  },
  {
    key: "gas_electric_off",
    label: "Gas, kompor & peralatan listrik dimatikan",
  },
  {
    key: "cashier_recap",
    label: "Rekap kasir & laci uang aman",
  },
  {
    key: "doors_locked",
    label: "Pintu & gerbang toko terkunci",
  },
];
