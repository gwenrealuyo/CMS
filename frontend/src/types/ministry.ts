export type MinistryCategory =
  | "worship"
  | "outreach"
  | "care"
  | "logistics"
  | "other"
  | "";

export type MinistryCadence =
  | "weekly"
  | "monthly"
  | "seasonal"
  | "event_driven"
  | "holiday"
  | "ad_hoc";

export type MinistryRole =
  | "primary_coordinator"
  | "coordinator"
  | "team_member"
  | "guest_helper";

export type MinistryScope = "BRANCH" | "NATIONAL";

export type MinistryVisibility = "DIRECTORY" | "INTERNAL";

export interface UserSummary {
  id: number;
  username: string;
  first_name: string;
  nickname?: string;
  middle_name?: string;
  last_name: string;
  suffix?: string;
  email: string;
}

export interface MinistryMember {
  id: number;
  ministry: number;
  member: UserSummary;
  member_id?: number; // For write operations (create/update)
  role: MinistryRole;
  join_date: string;
  is_active: boolean;
  availability: Record<string, unknown>;
  skills: string;
  notes: string;
  allowed_position_ids?: number[];
  allowed_positions?: Array<{ id: number; name: string; sort_order: number }>;
  grant_lessons_teacher_access?: boolean;
  has_lessons_teacher_access?: boolean;
  grant_evangelism_bible_sharer_access?: boolean;
  has_evangelism_bible_sharer_access?: boolean;
  evangelism_group_names?: string[];
}

export interface Ministry {
  id: number;
  name: string;
  code?: string | null;
  /** Present on retrieve/write payloads; omitted from slim directory list. */
  description?: string;
  category: MinistryCategory;
  scope: MinistryScope;
  branch?: number | null;
  branch_name?: string | null;
  activity_cadence: MinistryCadence;
  primary_coordinator: UserSummary | null;
  /** Present on retrieve/write payloads; omitted from slim directory list. */
  support_coordinators?: UserSummary[];
  meeting_location: string;
  meeting_schedule: Record<string, unknown> | null;
  default_call_offset_minutes?: number;
  default_release_offset_minutes?: number;
  communication_channel?: string;
  is_active: boolean;
  visibility?: MinistryVisibility;
  is_system?: boolean;
  created_at?: string;
  updated_at?: string;
  /** Present on retrieve/write payloads; empty when viewer cannot see roster. */
  memberships?: MinistryMember[];
  /** Annotated count on slim directory list rows. */
  member_count?: number;
  viewer_can_edit?: boolean;
  viewer_can_view_roster?: boolean;
  /** Retrieve only: may create duties and assign members. */
  viewer_can_schedule?: boolean;
}

export interface MinistryCreateInput {
  name: string;
  code?: string;
  description?: string;
  category?: MinistryCategory | "";
  scope?: MinistryScope;
  branch?: number | null;
  activity_cadence: MinistryCadence;
  primary_coordinator_id?: number | string | null;
  support_coordinator_ids?: Array<number | string>;
  meeting_location?: string;
  meeting_schedule?: Record<string, unknown> | null;
  default_call_offset_minutes?: number;
  default_release_offset_minutes?: number;
  communication_channel?: string;
  is_active?: boolean;
  visibility?: MinistryVisibility;
}

export type DutyAssignmentStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "swapped"
  | "cancelled";

export interface ScheduleConflictWarning {
  type: "conflict";
  message: string;
  assignment_id: number;
  duty_id: number;
  ministry_id: number;
  ministry: string;
  call_time: string;
  release_time: string;
  status: DutyAssignmentStatus;
}

export interface ScheduleBlackoutWarning {
  type: "blackout";
  message: string;
  blackout_id: number;
  start_date: string;
  end_date: string;
  reason: string;
  ministry_id?: number | null;
}

export interface ScheduleExceptionWarning {
  type: "exception";
  message: string;
  exception_id: number;
  pattern: string;
  weekday: number;
  week_of_month: number | null;
  reason: string;
  ministry_id?: number | null;
}

export interface SchedulePositionWarning {
  type: "position";
  message: string;
  position_id: number | null;
  position: string;
  ministry_id: number;
}

export type ScheduleWarning =
  | ScheduleConflictWarning
  | ScheduleBlackoutWarning
  | ScheduleExceptionWarning
  | SchedulePositionWarning;

export interface MinistryPosition {
  id: number;
  ministry: number;
  name: string;
  sort_order: number;
  notes: string;
  created_at?: string;
}

export interface DutySummary {
  id: number;
  ministry: number;
  ministry_name: string;
  event: number | null;
  event_title: string | null;
  occurrence_date: string | null;
  position: number | null;
  position_name: string | null;
  title: string;
  call_time: string;
  release_time: string;
}

export interface DutyAssignment {
  id: number;
  duty: number;
  duty_detail: DutySummary;
  member: UserSummary;
  position: string;
  status: DutyAssignmentStatus;
  call_time: string;
  release_time: string;
  responded_at: string | null;
  conflict_acknowledged: boolean;
  override_note: string;
  assigned_by: number | null;
  created_at: string;
  warnings: ScheduleWarning[];
  /** Only on my-schedule rows. */
  has_open_swap_request?: boolean;
}

export interface DutyAssignmentInput {
  duty: number;
  member_id: number;
  position?: string;
  conflict_acknowledged?: boolean;
  override_note?: string;
}

export interface MinistryDuty {
  id: number;
  ministry: number;
  ministry_name: string;
  event: number | null;
  event_title: string | null;
  occurrence_date: string | null;
  position: number | null;
  position_name: string | null;
  title: string;
  call_time: string;
  release_time: string;
  slots_needed: number;
  notes: string;
  assignments: DutyAssignment[];
  filled_count: number;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface MinistryDutyInput {
  ministry: number;
  event?: number | null;
  occurrence_date?: string | null;
  position_id?: number | null;
  title?: string;
  call_time: string;
  release_time: string;
  slots_needed?: number;
  notes?: string;
}

export interface GenerateDutiesInput {
  ministry: number;
  event: number;
  start_date: string;
  end_date: string;
  slots_needed?: number;
  position_id?: number | null;
  /** HH:MM or HH:MM:SS — applied to each occurrence date when set. */
  call_time?: string | null;
  release_time?: string | null;
}

export interface RandomAssignProposal {
  duty_id: number;
  member_id: number;
  duty_title: string;
  position: string;
  call_time: string;
  release_time: string;
  member_name: string;
  assignment_count: number;
  month?: string;
}

export interface RandomAssignResult {
  assigned: number;
  duties_touched: number;
  unfilled_slots: number;
  skipped_duties: number;
  preview?: boolean;
  proposals?: RandomAssignProposal[];
  skipped_proposals?: number;
  assignments: DutyAssignment[];
}

export type DutyAvailabilityState = "free" | "conflict" | "blackout" | "position";

export interface DutyAvailabilityRow {
  member_id: number;
  member_name: string;
  role: MinistryRole;
  skills: string;
  state: DutyAvailabilityState;
  warnings: ScheduleWarning[];
  assignment_id: number | null;
  assignment_status: DutyAssignmentStatus | null;
  allowed_position_ids?: number[];
}

export interface MemberBlackout {
  id: number;
  member: UserSummary;
  ministry: number | null;
  ministry_name?: string | null;
  start_date: string;
  end_date: string;
  reason: string;
  created_by?: UserSummary | null;
  created_at: string;
}

export interface MemberBlackoutInput {
  member_id?: number;
  ministry?: number | null;
  start_date: string;
  end_date: string;
  reason?: string;
}

export type DutyExceptionPattern = "weekday" | "nth_weekday";

export interface DutyException {
  id: number;
  member: UserSummary;
  ministry: number | null;
  ministry_name?: string | null;
  pattern: DutyExceptionPattern;
  weekday: number;
  week_of_month: number | null;
  reason: string;
  active_from: string | null;
  active_until: string | null;
  created_by?: UserSummary | null;
  created_at: string;
}

export interface DutyExceptionInput {
  member_id?: number;
  ministry?: number | null;
  pattern: DutyExceptionPattern;
  weekday: number;
  week_of_month?: number | null;
  reason?: string;
  active_from?: string | null;
  active_until?: string | null;
}

export type SwapRequestStatus = "open" | "approved" | "rejected" | "cancelled";

export interface DutySwapRequest {
  id: number;
  assignment: number;
  assignment_detail: DutyAssignment;
  requested_by: UserSummary;
  proposed_replacement: UserSummary | null;
  reason: string;
  status: SwapRequestStatus;
  reviewed_by: UserSummary | null;
  reviewed_at: string | null;
  review_note: string;
  created_at: string;
}

export interface DutySwapApproveResponse extends DutySwapRequest {
  new_assignment: DutyAssignment | null;
  warnings: ScheduleWarning[];
}
