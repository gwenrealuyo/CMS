import {
  Lesson,
  LessonPersonSummary,
  LessonProgressStatus,
  LessonSessionReport,
  LessonStudentEnrollment,
  LessonTeacherRosterEntry,
  PersonLessonProgress,
  PersonProgressSummary,
} from "@/src/types/lesson";
import { formatPersonName } from "@/src/lib/name";
import { resolveMediaUrl } from "@/src/lib/mediaUrl";
import { isSelectablePerson } from "@/src/lib/peopleSelectors";

export type LessonPersonLike = {
  id?: string | number;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  suffix?: string;
  nickname?: string;
  username: string;
  role?: string | null;
  branch?: number | string | null;
  branch_id?: number | string | null;
};

export const NCC_TEACHER_ROSTER_EMPTY_MESSAGE =
  "No other teachers on this branch's NCC / Lessons roster. Add them under Ministries.";

export function personBranchId(
  person: { branch?: number | string | null; branch_id?: number | string | null } | null | undefined,
): string | null {
  if (person == null) {
    return null;
  }
  const value = person.branch ?? person.branch_id;
  if (value == null || value === "") {
    return null;
  }
  return String(value);
}

/** Matches lesson session / enrollment teacher pickers (excludes VISITOR and ADMIN). */
export function isLessonTeacherCandidate(
  person: Pick<LessonPersonLike, "role" | "username">,
): boolean {
  const role = (person.role || "").toUpperCase();
  return role !== "VISITOR" && isSelectablePerson(person);
}

export type SessionFilterValues = {
  teacherId: string;
  studentId: string;
  lessonId: string;
  month: string;
  year: string;
};

export function getDefaultSessionMonthYear(): { month: string; year: string } {
  const now = new Date();
  return {
    month: String(now.getMonth() + 1),
    year: String(now.getFullYear()),
  };
}

export const createDefaultSessionFilters = (
  teacherId = "",
): SessionFilterValues => {
  const { month, year } = getDefaultSessionMonthYear();
  return {
    teacherId,
    studentId: "",
    lessonId: "",
    month,
    year,
  };
};

/** Active enrollment students, optionally limited to one lessons teacher. */
export function studentsFromActiveEnrollments(
  enrollments: LessonStudentEnrollment[],
  teacherId?: string | number | null,
): LessonPersonSummary[] {
  const teacherKey =
    teacherId != null && String(teacherId) !== "" ? String(teacherId) : null;
  const seen = new Set<string>();
  const students: LessonPersonSummary[] = [];
  for (const enrollment of enrollments) {
    if (!enrollment.is_active || !enrollment.student?.id) {
      continue;
    }
    if (teacherKey && String(enrollment.teacher?.id) !== teacherKey) {
      continue;
    }
    const id = String(enrollment.student.id);
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    students.push(enrollment.student);
  }
  return students;
}

/** @deprecated Use createDefaultSessionFilters */
export const createEmptySessionFilters = createDefaultSessionFilters;

export function hasNonDefaultSessionDateFilters(
  filters: SessionFilterValues
): boolean {
  const { month: defaultMonth, year: defaultYear } = getDefaultSessionMonthYear();
  if (!filters.month || !filters.year) {
    return true;
  }
  return filters.month !== defaultMonth || filters.year !== defaultYear;
}

export function sanitizeNumericValue(value: unknown): number | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const num = Number(value);
  return Number.isNaN(num) ? undefined : num;
}

export function escapeCsvValue(
  value: string | number | null | undefined
): string {
  if (value === null || value === undefined) {
    return "";
  }
  const stringValue = String(value);
  const needsEscaping = /[",\n]/.test(stringValue);
  const sanitized = stringValue.replace(/"/g, '""');
  return needsEscaping ? `"${sanitized}"` : stringValue;
}

export function extractErrorMessage(
  error: unknown,
  defaultMessage: string
): string {
  if (error && typeof error === "object") {
    if ("response" in error && error.response) {
      const response = error.response as {
        data?: {
          detail?: string;
          message?: string;
          details?: Record<string, unknown>;
        };
      };
      if (response.data?.detail) {
        return response.data.detail;
      }
      if (response.data?.message && response.data.message !== "Invalid request") {
        return response.data.message;
      }
      const details = response.data?.details;
      if (details && typeof details === "object") {
        for (const value of Object.values(details)) {
          if (typeof value === "string" && value.trim()) {
            return value;
          }
          if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim()) {
            return value[0];
          }
        }
      }
      if (response.data?.message) {
        return response.data.message;
      }
    }
    if ("message" in error && typeof error.message === "string") {
      return error.message;
    }
  }
  return defaultMessage;
}

/** Person-level course status: not started, in progress, or completed. */
export function getPersonLessonLifecycleStatus(
  summary: Pick<
    PersonProgressSummary,
    "totalLessons" | "completedCount" | "lifecycleStatus"
  >,
): LessonProgressStatus {
  if (summary.lifecycleStatus) {
    return summary.lifecycleStatus;
  }
  if (summary.totalLessons <= 0 || summary.completedCount <= 0) {
    return "ASSIGNED";
  }
  if (summary.completedCount >= summary.totalLessons) {
    return "COMPLETED";
  }
  return "IN_PROGRESS";
}

export function personHasSkippedLessons(summary: PersonProgressSummary): boolean {
  if (summary.hasSkipped != null) {
    return summary.hasSkipped;
  }
  return (
    summary.allProgress?.some((record) => record.status === "SKIPPED") ?? false
  );
}

export function lessonProgressStatusLabel(
  status: LessonProgressStatus | string,
): string {
  switch (status) {
    case "ASSIGNED":
      return "Not started";
    case "IN_PROGRESS":
      return "In Progress";
    case "COMPLETED":
      return "Completed";
    case "SKIPPED":
      return "Skipped";
    default:
      return status;
  }
}

export type TeacherProgressGroup = {
  key: string;
  teacher: LessonPersonSummary | null;
  students: PersonProgressSummary[];
  total: number;
  inProgress: number;
  completed: number;
  notStarted: number;
  number: number | null;
  isActive?: boolean | null;
};

export function groupStudentsByTeacher(
  students: PersonProgressSummary[],
  studentTeacherById: Map<number, LessonPersonSummary>,
  teacherSortDirection: "asc" | "desc" = "asc",
): TeacherProgressGroup[] {
  const buckets = new Map<
    string,
    { teacher: LessonPersonSummary | null; students: PersonProgressSummary[] }
  >();

  for (const summary of students) {
    const teacher =
      summary.teacher ??
      studentTeacherById.get(summary.person.id) ??
      null;
    const key = teacher?.id != null ? String(teacher.id) : "no-teacher";
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.students.push(summary);
    } else {
      buckets.set(key, { teacher, students: [summary] });
    }
  }

  const named: TeacherProgressGroup[] = [];
  let noTeacher: TeacherProgressGroup | null = null;

  buckets.forEach((bucket, key) => {
    let notStarted = 0;
    let inProgress = 0;
    let completed = 0;
    for (const summary of bucket.students) {
      const status = getPersonLessonLifecycleStatus(summary);
      if (status === "COMPLETED") {
        completed += 1;
      } else if (status === "IN_PROGRESS") {
        inProgress += 1;
      } else {
        notStarted += 1;
      }
    }
    const group: TeacherProgressGroup = {
      key,
      teacher: bucket.teacher,
      students: bucket.students,
      total: bucket.students.length,
      inProgress,
      completed,
      notStarted,
      number: null,
    };
    if (bucket.teacher) {
      named.push(group);
    } else {
      noTeacher = group;
    }
  });

  named.sort((first, second) =>
    formatPersonName(first.teacher).localeCompare(
      formatPersonName(second.teacher),
    ),
  );
  if (teacherSortDirection === "desc") {
    named.reverse();
  }
  named.forEach((group, index) => {
    group.number = index + 1;
  });

  return noTeacher ? [...named, noTeacher] : named;
}

export function buildTeacherOverviewRows(
  studentGroups: TeacherProgressGroup[],
  roster: LessonTeacherRosterEntry[],
): TeacherProgressGroup[] {
  const byKey = new Map<string, TeacherProgressGroup>();

  for (const group of studentGroups) {
    byKey.set(group.key, { ...group, isActive: group.key === "no-teacher" ? null : true });
  }

  for (const teacher of roster) {
    const key = String(teacher.id);
    const existing = byKey.get(key);
    if (existing) {
      existing.isActive = teacher.is_active ?? true;
      continue;
    }
    byKey.set(key, {
      key,
      teacher,
      students: [],
      total: 0,
      inProgress: 0,
      completed: 0,
      notStarted: 0,
      number: null,
      isActive: teacher.is_active ?? true,
    });
  }

  const named: TeacherProgressGroup[] = [];
  let noTeacher: TeacherProgressGroup | null = null;
  byKey.forEach((group) => {
    if (group.teacher) {
      named.push(group);
    } else {
      noTeacher = group;
    }
  });

  named.sort((first, second) =>
    formatPersonName(first.teacher).localeCompare(
      formatPersonName(second.teacher),
    ),
  );
  named.forEach((group, index) => {
    group.number = index + 1;
  });

  return noTeacher ? [...named, noTeacher] : named;
}

function formatCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatStudentsPerTeacher(students: number, teachers: number): string {
  const value = Math.round((students / teachers) * 10) / 10;
  const ratio = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `1:${ratio}`;
}

/** Branch staffing line for the Teachers tab. Ignores the unassigned group and teachers with no students. */
export function formatTeacherStudentRatio(rows: TeacherProgressGroup[]): string {
  const assignedRows = rows.filter((row) => row.teacher && row.total > 0);
  const students = assignedRows.reduce((sum, row) => sum + row.total, 0);
  const teachers = assignedRows.length;
  if (students === 0 || teachers === 0) {
    return "0 students assigned to a teacher.";
  }
  return `${formatCount(students, "student", "students")} across ${formatCount(teachers, "teacher", "teachers")} · ${formatStudentsPerTeacher(students, teachers)}`;
}

export function formatTeacherGroupHeader(group: TeacherProgressGroup): string {
  const teacherName = group.teacher
    ? `Tr. ${formatPersonName(group.teacher)}`
    : "No teacher";
  const prefix = group.number != null ? `${group.number}. ` : "";
  return (
    `${prefix}${teacherName} (Total assigned: ${group.total}) ` +
    `[In progress: ${group.inProgress}, Completed: ${group.completed}, Not started: ${group.notStarted}]`
  );
}

export function groupProgressByPerson(
  progress: PersonLessonProgress[],
  allLessons: Lesson[]
): PersonProgressSummary[] {
  // Group progress by person
  const progressByPerson = new Map<number, PersonLessonProgress[]>();

  for (const record of progress) {
    if (!record.person) continue;
    const personId = record.person.id;
    if (!progressByPerson.has(personId)) {
      progressByPerson.set(personId, []);
    }
    progressByPerson.get(personId)!.push(record);
  }

  // Calculate summary for each person
  const summaries: PersonProgressSummary[] = [];

  progressByPerson.forEach((personProgress) => {
    const person = personProgress[0].person!;
    const summary = calculatePersonProgress(person, personProgress, allLessons);
    summaries.push(summary);
  });

  return summaries;
}

export function calculatePersonProgress(
  person: LessonPersonSummary,
  personProgress: PersonLessonProgress[],
  allLessons: Lesson[]
): PersonProgressSummary {
  // Get active latest lessons only
  const activeLatestLessons = allLessons
    .filter((lesson) => lesson.is_latest && lesson.is_active)
    .sort((a, b) => a.order - b.order);

  const totalLessons = activeLatestLessons.length;

  // Find previous lesson (highest order COMPLETED)
  const completedLessonsByOrder = personProgress
    .filter((p) => p.status === "COMPLETED")
    .map((p) => p.lesson)
    .sort((a, b) => b.order - a.order);
  const previousLesson =
    completedLessonsByOrder.length > 0 ? completedLessonsByOrder[0] : null;

  // Count completed lessons
  const completedCount = personProgress.filter(
    (p) => p.status === "COMPLETED"
  ).length;

  // Find next lesson (first lesson in order that's not completed)
  const completedLessonIds = new Set(
    personProgress
      .filter((p) => p.status === "COMPLETED")
      .map((p) => p.lesson.id)
  );

  const nextLesson =
    activeLatestLessons.find((lesson) => !completedLessonIds.has(lesson.id)) ||
    null;

  // Calculate progress percentage
  const progressPercentage =
    totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

  return {
    person,
    previousLesson,
    completedCount,
    totalLessons,
    nextLesson,
    progressPercentage,
    allProgress: personProgress,
  };
}

export function buildStudentTeacherMapFromEnrollments(
  enrollments: LessonStudentEnrollment[],
): Map<number, LessonPersonSummary> {
  const map = new Map<number, LessonPersonSummary>();
  for (const enrollment of enrollments) {
    if (enrollment.is_active && enrollment.student?.id && enrollment.teacher) {
      map.set(enrollment.student.id, enrollment.teacher);
    }
  }
  return map;
}

/** Label for enrollment teacher, including former/unknown historical names. */
export function enrollmentTeacherLabel(
  enrollment:
    | Pick<
        LessonStudentEnrollment,
        | "teacher"
        | "teacher_display_name"
        | "historical_teacher_first_name"
        | "historical_teacher_last_name"
      >
    | null
    | undefined,
  formatName: (person: LessonPersonSummary) => string = (p) => {
    const name = formatPersonName(p);
    if (name && name !== "Unknown person") return name;
    return p.username || "Teacher";
  },
): string {
  if (!enrollment) return "No teacher";
  if (enrollment.teacher) {
    return formatName(enrollment.teacher);
  }
  if (enrollment.teacher_display_name?.trim()) {
    return enrollment.teacher_display_name.trim();
  }
  const historical = [
    enrollment.historical_teacher_first_name,
    enrollment.historical_teacher_last_name,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  return historical || "Former / unknown teacher";
}

export function enrollmentByStudentId(
  enrollments: LessonStudentEnrollment[],
): Map<number, LessonStudentEnrollment> {
  const map = new Map<number, LessonStudentEnrollment>();
  for (const enrollment of enrollments) {
    if (enrollment.student?.id) {
      map.set(enrollment.student.id, enrollment);
    }
  }
  return map;
}

export function parseTimestampMs(value?: string | null): number {
  if (!value) {
    return 0;
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function buildLatestSessionAtByStudent(
  reports: LessonSessionReport[],
): Map<number, string> {
  const map = new Map<number, string>();
  for (const report of reports) {
    const studentId = report.student?.id;
    if (studentId == null) {
      continue;
    }
    const iso = report.session_start || report.session_date;
    const ms = parseTimestampMs(iso);
    if (!ms) {
      continue;
    }
    if (ms > parseTimestampMs(map.get(studentId))) {
      map.set(studentId, iso);
    }
  }
  return map;
}

export function getPersonLastActivityIso(
  summary: PersonProgressSummary,
  enrollment: LessonStudentEnrollment | undefined,
  latestSessionIso: string | undefined,
): string | null {
  const candidates: Array<string | null | undefined> = [
    enrollment?.assigned_at,
    latestSessionIso,
    ...(summary.allProgress ?? []).map((record) => record.assigned_at),
  ];

  let bestIso: string | null = null;
  let bestMs = 0;
  for (const candidate of candidates) {
    const ms = parseTimestampMs(candidate);
    if (ms > bestMs) {
      bestMs = ms;
      bestIso = candidate ?? null;
    }
  }
  return bestIso;
}

/**
 * Build a browser-reachable media URL for lesson PDFs (commitment form, NCC booklet).
 * Prefers the API origin from NEXT_PUBLIC_API_URL so view/download still work
 * when Django's build_absolute_uri() returns an internal or wrong host.
 */
export function resolveLessonMediaUrl(
  url: string | null | undefined,
): string {
  return resolveMediaUrl(url);
}

/** @deprecated Use resolveLessonMediaUrl */
export function resolveCommitmentFormUrl(
  url: string | null | undefined,
): string {
  return resolveLessonMediaUrl(url);
}

export async function downloadLessonMediaFile(
  url: string,
  fileName: string,
): Promise<void> {
  try {
    // HTML download= is ignored for cross-origin URLs (frontend ≠ API host).
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Download failed (${response.status})`);
    }
    const blob = await response.blob();
    const objectUrl = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(objectUrl);
  } catch {
    // Fallback: open the PDF if blob download is blocked (e.g. CORS).
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
