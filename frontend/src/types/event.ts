import { PersonRole, PersonStatus } from "@/src/types/person";

export interface EventOccurrence {
  event_id: string | number;
  occurrence_id: string;
  start_date: string;
  end_date: string;
  occurrence_date?: string;
  is_base_occurrence: boolean;
  /** Per-day override when present (multi-day series). */
  title?: string;
  description?: string;
  location?: string;
}

export type RecurrenceFrequency = "daily" | "weekly" | "monthly";
export type MonthlyRecurrenceMode = "by_date" | "by_weekday";

export interface RecurrencePattern {
  frequency: RecurrenceFrequency;
  interval?: number;
  weekdays: number[];
  monthly_mode?: MonthlyRecurrenceMode;
  month_day?: number;
  week_of_month?: number;
  through: string;
  excluded_dates?: string[];
  /** Multi-day per-day title/description/location patches (YYYY-MM-DD keys). */
  occurrence_overrides?: Record<
    string,
    { title?: string; description?: string; location?: string }
  >;
}

/** @deprecated Use RecurrencePattern */
export type WeeklyRecurrencePattern = RecurrencePattern;

export type AttendanceStatus = "PRESENT" | "ABSENT" | "EXCUSED";
export type AttendanceMode = "ONSITE" | "ONLINE";

export interface AttendanceVenueOption {
  code: string;
  label: string;
  color: string;
  sort_order: number;
  is_active: boolean;
  is_system?: boolean;
  attendance_count?: number;
}

export interface EventAttendancePerson {
  id: string;
  first_name: string;
  middle_name?: string;
  last_name: string;
  suffix?: string;
  nickname?: string;
  role: PersonRole;
  status: PersonStatus;
  member_id?: string;
  phone?: string;
  full_name: string;
  cluster_codes?: string[];
  family_names?: string[];
}

export interface EventAttendanceRecord {
  id: number;
  occurrence_date: string;
  status: AttendanceStatus;
  attendance_mode?: AttendanceMode;
  attendance_venue?: string | null;
  attendance_venue_label?: string | null;
  attendance_venue_color?: string | null;
  notes?: string;
  recorded_by?: number | null;
  recorded_by_name?: string | null;
  catchup_reason?: string;
  catchup_note?: string;
  /** Onsite only: true = QR scanned, false = came without QR, null = not tracked. */
  qr_presented?: boolean | null;
  journey_id?: number | null;
  recorded_at: string;
  updated_at: string;
  person: EventAttendancePerson;
}

export interface EventTypeOption {
  code: string;
  label: string;
  color: string;
  sort_order: number;
  is_system?: boolean;
  counts_as_activity?: boolean;
  event_count?: number;
}

export interface EventRoom {
  id: number;
  branch: number;
  branch_name?: string | null;
  name: string;
  capacity?: number | null;
  notes?: string;
  is_active: boolean;
  is_last_minute_fallback?: boolean;
  sort_order: number;
  event_count?: number;
}

export interface Event {
  id: string;
  title: string;
  description: string;
  start_date: string;
  end_date: string;
  type: string;
  type_display: string;
  location: string;
  room?: number | null;
  room_name?: string | null;
  branch?: number | null;
  branch_name?: string | null;
  branch_is_headquarters?: boolean | null;
  is_recurring: boolean;
  booking_status?: "pending" | "approved" | "rejected";
  reviewed_by?: number | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  review_note?: string;
  expected_include_active?: boolean;
  expected_include_semiactive?: boolean;
  expected_include_inactive?: boolean;
  expected_include_ongoing_visitors?: boolean;
  track_expected_attendees?: boolean;
  allow_cross_branch_attendance?: boolean;
  registration_enabled?: boolean;
  onsite_registration_required?: boolean;
  online_registration_required?: boolean;
  onsite_capacity?: number | null;
  online_capacity?: number | null;
  tardy_grace_minutes?: number;
  is_room_hold?: boolean;
  estimated_headcount?: number | null;
  counts_toward_first_activity?: boolean;
  self_checkin_enabled?: boolean;
  attendance_format?: "hybrid" | "online_only" | "onsite_only";
  recurrence_pattern?: RecurrencePattern | null;
  occurrences?: EventOccurrence[];
  next_occurrence?: EventOccurrence | null;
  attendee_badges?: Array<{
    id: string;
    full_name: string;
    cluster_code?: string | null;
    family_name?: string | null;
  }>;
  attendance_count?: number;
  attendance_records?: EventAttendanceRecord[];
  created_by?: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_by?: number | null;
  updated_by_name?: string | null;
  updated_at?: string;
}

export type EventRegistrationStatus =
  | "pending_payment"
  | "confirmed"
  | "cancelled"
  | "refunded"
  | "waitlisted";

export type EventRegistrationPaymentMethod =
  | "CASH"
  | "CHECK"
  | "BANK_TRANSFER"
  | "CARD"
  | "DIGITAL_WALLET";

export interface EventRegistrationTier {
  id: number;
  event: number;
  code: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  onsite_offered: boolean;
  online_offered: boolean;
  onsite_price: string;
  online_price: string;
  available_from?: string | null;
  available_until?: string | null;
}

export interface EventRegistrationPayment {
  id: number;
  registration: number;
  amount: string;
  method: EventRegistrationPaymentMethod;
  paid_at: string;
  recorded_by?: number | null;
  recorded_by_name?: string | null;
  note?: string;
  provider?: string;
  provider_ref?: string;
  created_at: string;
}

export interface EventRegistration {
  id: number;
  event: number;
  person: number;
  person_name?: string | null;
  occurrence_date?: string | null;
  mode: AttendanceMode;
  tier?: number | null;
  tier_label?: string | null;
  status: EventRegistrationStatus;
  amount_due: string;
  amount_paid: string;
  payments?: EventRegistrationPayment[];
  created_by?: number | null;
  created_at: string;
  updated_at: string;
}
