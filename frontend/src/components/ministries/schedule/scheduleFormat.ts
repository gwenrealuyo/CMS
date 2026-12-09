import {
  DutyAssignmentStatus,
  DutyAvailabilityState,
} from "@/src/types/ministry";

const dateFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

const timeFmt = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

export const formatDutyDate = (iso: string) => dateFmt.format(new Date(iso));

export const formatDutyTime = (iso: string) => timeFmt.format(new Date(iso));

export const formatDutyWindow = (callIso: string, releaseIso: string) => {
  const call = new Date(callIso);
  const release = new Date(releaseIso);
  const sameDay = call.toDateString() === release.toDateString();
  return sameDay
    ? `${timeFmt.format(call)} – ${timeFmt.format(release)}`
    : `${timeFmt.format(call)} – ${dateFmt.format(release)} ${timeFmt.format(release)}`;
};

/** Local calendar key (YYYY-MM-DD) for grouping. */
export const localDateKey = (iso: string) => {
  const d = new Date(iso);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
};

export const localTimeValue = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Combine a local date (YYYY-MM-DD) and time (HH:MM) into an ISO instant. */
export const combineLocalDateTime = (date: string, time: string) =>
  new Date(`${date}T${time}`).toISOString();

export const ASSIGNMENT_STATUS_LABEL: Record<DutyAssignmentStatus, string> = {
  pending: "Assigned",
  accepted: "Assigned",
  declined: "Declined",
  swapped: "Swapped",
  cancelled: "Cancelled",
};

export const ASSIGNMENT_STATUS_CLASS: Record<DutyAssignmentStatus, string> = {
  pending: "bg-amber-100 text-amber-800",
  accepted: "bg-green-100 text-green-800",
  declined: "bg-red-100 text-red-700",
  swapped: "bg-gray-100 text-gray-600",
  cancelled: "bg-gray-100 text-gray-600",
};

export const AVAILABILITY_LABEL: Record<DutyAvailabilityState, string> = {
  free: "Free",
  conflict: "Conflict",
  blackout: "Unavailable",
  position: "Wrong position",
};

export const AVAILABILITY_CLASS: Record<DutyAvailabilityState, string> = {
  free: "bg-green-100 text-green-800",
  conflict: "bg-amber-100 text-amber-800",
  blackout: "bg-red-100 text-red-700",
  position: "bg-purple-100 text-purple-800",
};
