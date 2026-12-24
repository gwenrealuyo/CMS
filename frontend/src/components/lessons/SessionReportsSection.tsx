import { useState, useMemo, useEffect } from "react";
import Card from "@/src/components/ui/Card";
import Button from "@/src/components/ui/Button";
import ViewModeToggle from "@/src/components/ui/ViewModeToggle";
import ErrorMessage from "@/src/components/ui/ErrorMessage";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import Pagination from "@/src/components/ui/Pagination";
import ScalableSelect from "@/src/components/ui/ScalableSelect";
import {
  hasNonDefaultSessionDateFilters,
  SessionFilterValues,
} from "@/src/lib/lessonsUtils";
import { Lesson, LessonSessionReport } from "@/src/types/lesson";
import {
  compareSessionReportsByStartThenLessonOrder,
  formatSessionTopicLabel,
} from "@/src/lib/sessionTopic";
import { formatPersonName } from "@/src/lib/name";
import { personDropdownChips } from "@/src/lib/peopleSelectors";
import {
  formatPersonClusterLabel,
  formatPersonStatusLabel,
  getPersonClusterChipClass,
  getPersonStatusColor,
} from "@/src/lib/personStatus";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PencilSquareIcon,
  TrashIcon,
  UserIcon,
} from "@heroicons/react/24/outline";

export type LessonPersonLike = {
  id?: string | number;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  suffix?: string;
  nickname?: string;
  username: string;
  role?: string | null;
  status?: string | null;
  cluster_codes?: string[] | null;
  member_id?: string | null;
  branch?: number | null;
};

const FILTER_LABEL_CLASS =
  "block text-xs font-semibold uppercase tracking-wide text-gray-600";
const COMPACT_FILTER_SELECT_CLASS =
  "box-border h-10 w-full rounded-md border border-gray-300 bg-white px-2 text-base md:text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring";
const PEOPLE_MENU_MIN_WIDTH = 420;
const LESSON_MENU_MIN_WIDTH = 280;

function lessonFilterLabel(lesson: Lesson): string {
  return lesson.short_title?.trim() || lesson.title;
}

const DEFAULT_SESSION_ITEMS_PER_PAGE = 10;
type SessionReportsViewMode = "cards" | "table";

function formatSessionDateTime(value?: string | null): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function reportTopicLabel(report: LessonSessionReport): string {
  return formatSessionTopicLabel(
    report.session_type,
    report.pre_lesson_kind,
    report.lesson?.title ?? null,
  );
}

interface SessionReportCardProps {
  report: LessonSessionReport;
  formatDateOnly: (value?: string | null) => string;
  onEditSession: (report: LessonSessionReport) => void;
  onRequestDelete?: (report: LessonSessionReport) => void;
  hideStudentHeader?: boolean;
}

function SessionReportCard({
  report,
  formatDateOnly,
  onEditSession,
  onRequestDelete,
  hideStudentHeader = false,
}: SessionReportCardProps) {
  const topicLabel = reportTopicLabel(report);
  const isPreLesson = report.session_type === "PRE_LESSON";

  return (
    <article className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm transition-shadow hover:shadow-md">
      <div className="border-b border-gray-100 bg-gradient-to-r from-gray-50/90 to-white px-4 py-3.5 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            {!hideStudentHeader && (
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-base font-semibold text-foreground">
                  {formatPersonName(report.student)}
                </h4>
                {report.student && (
                  <>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${getPersonStatusColor(report.student.status)}`}
                    >
                      {formatPersonStatusLabel(report.student.status)}
                    </span>
                    <span
                      className={getPersonClusterChipClass(
                        (report.student.cluster_codes?.length ?? 0) > 0,
                      )}
                    >
                      {formatPersonClusterLabel(report.student.cluster_codes)}
                    </span>
                  </>
                )}
              </div>
            )}
            <span
              className={`inline-flex max-w-full min-w-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-normal break-words ${
                isPreLesson
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : "border-blue-200 bg-blue-50 text-blue-900"
              } ${hideStudentHeader ? "" : "mt-2"}`}
            >
              <span className="whitespace-normal break-words">
                {topicLabel}
              </span>
            </span>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <Button
              variant="secondary"
              className="!text-primary min-h-[36px] px-3 py-1.5 text-xs font-normal bg-white border border-primary/20 hover:bg-primary/10 hover:border-primary/30 inline-flex items-center gap-1.5"
              onClick={() => onEditSession(report)}
            >
              <PencilSquareIcon className="h-3.5 w-3.5" />
              Edit
            </Button>
            {onRequestDelete && (
              <Button
                variant="secondary"
                className="!text-red-600 min-h-[36px] px-3 py-1.5 text-xs font-normal bg-white border border-red-200 hover:bg-red-50 hover:border-red-300 inline-flex items-center gap-1.5"
                onClick={() => onRequestDelete(report)}
                aria-label="Delete session report"
              >
                <TrashIcon className="h-3.5 w-3.5" />
                Delete
              </Button>
            )}
          </div>
        </div>
        <dl className="mt-3 flex flex-col gap-1.5 text-sm text-gray-600 sm:flex-row sm:flex-wrap sm:gap-x-5">
          <div className="flex items-center gap-1.5 min-w-0">
            <UserIcon
              className="h-4 w-4 shrink-0 text-gray-400"
              aria-hidden="true"
            />
            <dt className="sr-only">Teacher</dt>
            <dd className="truncate">{formatPersonName(report.teacher)}</dd>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <CalendarIcon
              className="h-4 w-4 shrink-0 text-gray-400"
              aria-hidden="true"
            />
            <dt className="sr-only">Actual session</dt>
            <dd>{formatSessionDateTime(report.session_start)}</dd>
          </div>
        </dl>
        <dl className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 border-t border-gray-100 pt-2.5 text-xs text-gray-600">
          <div className="inline-flex items-baseline gap-1">
            <dt className="text-gray-500">Score</dt>
            <dd className="text-gray-800">{report.score || "—"}</dd>
          </div>
          <div className="inline-flex items-baseline gap-1">
            <dt className="text-gray-500">Scheduled</dt>
            <dd className="text-gray-800">
              {formatDateOnly(report.session_date)}
            </dd>
          </div>
          <div className="inline-flex items-baseline gap-1">
            <dt className="text-gray-500">Next</dt>
            <dd className="text-gray-800">
              {formatDateOnly(report.next_session_date)}
            </dd>
          </div>
          <div className="inline-flex items-baseline gap-1">
            <dt className="text-gray-500">Progress</dt>
            <dd className="text-gray-800">
              {report.progress ? `#${report.progress}` : "—"}
            </dd>
          </div>
        </dl>
      </div>

      {report.remarks ? (
        <div className="border-t border-gray-100 px-4 py-2.5 sm:px-5">
          <p className="text-xs text-gray-500">Notes</p>
          <p className="mt-0.5 text-sm text-gray-700 whitespace-pre-line">
            {report.remarks}
          </p>
        </div>
      ) : null}
    </article>
  );
}

type SessionReportsSortField =
  | "student"
  | "teacher"
  | "scheduledDate"
  | "actualDate"
  | "nextScheduledDate"
  | "score"
  | "linkedProgress";

type StudentReportGroup = {
  key: string;
  student: LessonSessionReport["student"];
  reports: LessonSessionReport[];
  latestSessionStart: string | null;
  lessonCount: number;
  preLessonCount: number;
  latestLessonTopic: string;
};

interface SessionReportsSectionProps {
  lessonChoices: Lesson[];
  sessionReports: LessonSessionReport[];
  sessionReportsLoading: boolean;
  sessionReportsError: string | null;
  sessionFilterDraft: SessionFilterValues;
  sessionYearOptions: string[];
  teacherChoices: LessonPersonLike[];
  studentChoices: LessonPersonLike[];
  /** When set, the teacher filter is locked to this id (lessons teachers). */
  lockedTeacherId?: string | null;
  onFilterChange: (field: keyof SessionFilterValues, value: string) => void;
  onResetFilters: () => void;
  onExport: () => void;
  onOpenSessionModal: () => void;
  onEditSession: (report: LessonSessionReport) => void;
  onRequestDelete?: (report: LessonSessionReport) => void;
  formatDateOnly: (value?: string | null) => string;
  formatDateTime: (value?: string | null) => string;
  /** When false, the Log Session button is hidden (no Lessons write access). */
  canLogSession: boolean;
  /** When false, Log Session is shown but disabled (e.g. no lessons in catalog). */
  logSessionEnabled?: boolean;
  canExport: boolean;
  /** When set, `sessionReports` is one server page; Pagination uses these counts. */
  serverPagination?: {
    totalCount: number;
    currentPage: number;
    pageSize: number;
    onPageChange: (page: number) => void;
    onPageSizeChange: (size: number) => void;
  };
}

function hasActiveSessionFilters(
  filters: SessionFilterValues,
  lockedTeacherId?: string | null,
): boolean {
  const teacherIsCustom =
    Boolean(filters.teacherId) &&
    (!lockedTeacherId || filters.teacherId !== lockedTeacherId);
  return Boolean(
    teacherIsCustom ||
    filters.studentId ||
    filters.lessonId ||
    hasNonDefaultSessionDateFilters(filters),
  );
}

export default function SessionReportsSection({
  lessonChoices,
  sessionReports,
  sessionReportsLoading,
  sessionReportsError,
  sessionFilterDraft,
  sessionYearOptions,
  teacherChoices,
  studentChoices,
  lockedTeacherId = null,
  onFilterChange,
  onResetFilters,
  onExport,
  onOpenSessionModal,
  onEditSession,
  onRequestDelete,
  formatDateOnly,
  formatDateTime,
  canLogSession,
  logSessionEnabled = true,
  canExport,
  serverPagination,
}: SessionReportsSectionProps) {
  const serverDriven = Boolean(serverPagination);
  const lessonFilterOptions = useMemo(
    () =>
      lessonChoices.map((lesson) => ({
        value: String(lesson.id),
        label: lessonFilterLabel(lesson),
        searchText: [lesson.short_title, lesson.title, lesson.code]
          .map((part) => part?.trim())
          .filter(Boolean)
          .join(" "),
      })),
    [lessonChoices],
  );

  const teacherFilterOptions = useMemo(
    () =>
      teacherChoices
        .map((teacher) => {
          const chips = personDropdownChips(teacher);
          return {
            value: teacher.id != null ? String(teacher.id) : "",
            label: formatPersonName(teacher),
            nickname: teacher.nickname?.trim() || null,
            firstName: teacher.first_name?.trim() || null,
            roleLabel: chips.roleLabel,
            roleClassName: chips.roleClassName,
          };
        })
        .filter((option) => option.value),
    [teacherChoices],
  );

  const studentFilterOptions = useMemo(
    () =>
      studentChoices
        .map((student) => {
          const chips = personDropdownChips(student);
          return {
            value: student.id != null ? String(student.id) : "",
            label: formatPersonName(student),
            nickname: student.nickname?.trim() || null,
            firstName: student.first_name?.trim() || null,
            memberId: student.member_id?.trim() || student.username || null,
            statusLabel: student.status ? chips.statusLabel : null,
            statusClassName: student.status ? chips.statusClassName : null,
            clusterCode: chips.clusterCode,
            clusterBranchId: chips.clusterBranchId,
          };
        })
        .filter((option) => option.value),
    [studentChoices],
  );

  const monthOptions = useMemo(
    () => [
      { value: "", label: "All" },
      { value: "1", label: "Jan" },
      { value: "2", label: "Feb" },
      { value: "3", label: "Mar" },
      { value: "4", label: "Apr" },
      { value: "5", label: "May" },
      { value: "6", label: "Jun" },
      { value: "7", label: "Jul" },
      { value: "8", label: "Aug" },
      { value: "9", label: "Sep" },
      { value: "10", label: "Oct" },
      { value: "11", label: "Nov" },
      { value: "12", label: "Dec" },
    ],
    [],
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(
    DEFAULT_SESSION_ITEMS_PER_PAGE,
  );
  const [viewMode, setViewMode] = useState<SessionReportsViewMode>("cards");
  const [sortField, setSortField] =
    useState<SessionReportsSortField>("actualDate");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<string[]>([]);

  const sortedReports = useMemo(() => {
    if (viewMode !== "table") {
      return sessionReports;
    }

    return [...sessionReports].sort((first, second) => {
      const direction = sortDirection === "asc" ? 1 : -1;

      if (sortField === "student") {
        return (
          formatPersonName(first.student).localeCompare(
            formatPersonName(second.student),
          ) * direction
        );
      }
      if (sortField === "teacher") {
        return (
          formatPersonName(first.teacher).localeCompare(
            formatPersonName(second.teacher),
          ) * direction
        );
      }
      if (sortField === "scheduledDate") {
        return (
          (new Date(first.session_date).getTime() -
            new Date(second.session_date).getTime()) *
          direction
        );
      }
      if (sortField === "actualDate") {
        return compareSessionReportsByStartThenLessonOrder(
          first,
          second,
          direction === 1 ? 1 : -1,
        );
      }
      if (sortField === "nextScheduledDate") {
        const firstValue = first.next_session_date
          ? new Date(first.next_session_date).getTime()
          : Number.POSITIVE_INFINITY;
        const secondValue = second.next_session_date
          ? new Date(second.next_session_date).getTime()
          : Number.POSITIVE_INFINITY;
        return (firstValue - secondValue) * direction;
      }
      if (sortField === "score") {
        return (
          ((first.score || "").localeCompare(second.score || "") || 0) *
          direction
        );
      }

      const firstProgress = first.progress ?? Number.POSITIVE_INFINITY;
      const secondProgress = second.progress ?? Number.POSITIVE_INFINITY;
      return (firstProgress - secondProgress) * direction;
    });
  }, [sessionReports, sortDirection, sortField, viewMode]);

  const handleSort = (field: SessionReportsSortField) => {
    if (sortField === field) {
      setSortDirection((previous) => (previous === "asc" ? "desc" : "asc"));
      return;
    }
    setSortField(field);
    setSortDirection("asc");
  };

  const SortIcon = ({ field }: { field: SessionReportsSortField }) => {
    if (sortField !== field) return null;
    return sortDirection === "asc" ? (
      <ChevronUpIcon className="h-4 w-4 text-gray-500" />
    ) : (
      <ChevronDownIcon className="h-4 w-4 text-gray-500" />
    );
  };

  const groupedReports = useMemo<StudentReportGroup[]>(() => {
    const groups = new Map<string, StudentReportGroup>();
    sessionReports.forEach((report) => {
      const student = report.student;
      const key = String(student?.id ?? `unknown-${report.id}`);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          student,
          reports: [],
          latestSessionStart: null,
          lessonCount: 0,
          preLessonCount: 0,
          latestLessonTopic: "—",
        });
      }
      const group = groups.get(key)!;
      group.reports.push(report);
      if (report.session_type === "LESSON") {
        group.lessonCount += 1;
        if (group.latestLessonTopic === "—") {
          group.latestLessonTopic = formatSessionTopicLabel(
            report.session_type,
            report.pre_lesson_kind,
            report.lesson?.title ?? null,
          );
        }
      } else {
        group.preLessonCount += 1;
      }
      if (
        !group.latestSessionStart ||
        new Date(report.session_start).getTime() >
          new Date(group.latestSessionStart).getTime()
      ) {
        group.latestSessionStart = report.session_start ?? null;
      }
    });

    return Array.from(groups.values())
      .map((group) => ({
        ...group,
        reports: [...group.reports].sort(
          compareSessionReportsByStartThenLessonOrder,
        ),
      }))
      .sort(
        (a, b) =>
          new Date(b.latestSessionStart || 0).getTime() -
          new Date(a.latestSessionStart || 0).getTime(),
      );
  }, [sessionReports]);

  useEffect(() => {
    setExpandedGroupKeys(groupedReports.map((group) => group.key));
  }, [groupedReports]);

  const paginatedCardGroups = useMemo(() => {
    if (serverDriven) {
      return groupedReports;
    }
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return groupedReports.slice(startIndex, endIndex);
  }, [groupedReports, currentPage, itemsPerPage, serverDriven]);

  const groupedTableReports = useMemo<StudentReportGroup[]>(() => {
    const groups = new Map<string, StudentReportGroup>();
    sortedReports.forEach((report) => {
      const student = report.student;
      const key = String(student?.id ?? `unknown-${report.id}`);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          student,
          reports: [],
          latestSessionStart: null,
          lessonCount: 0,
          preLessonCount: 0,
          latestLessonTopic: "—",
        });
      }
      const group = groups.get(key)!;
      group.reports.push(report);
      if (report.session_type === "LESSON") {
        group.lessonCount += 1;
      } else {
        group.preLessonCount += 1;
      }
      if (
        !group.latestSessionStart ||
        new Date(report.session_start).getTime() >
          new Date(group.latestSessionStart).getTime()
      ) {
        group.latestSessionStart = report.session_start ?? null;
      }
      if (group.latestLessonTopic === "—" && report.session_type === "LESSON") {
        group.latestLessonTopic = formatSessionTopicLabel(
          report.session_type,
          report.pre_lesson_kind,
          report.lesson?.title ?? null,
        );
      }
    });

    return Array.from(groups.values());
  }, [sortedReports]);

  const paginatedTableGroups = useMemo(() => {
    if (serverDriven) {
      return groupedTableReports;
    }
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return groupedTableReports.slice(startIndex, endIndex);
  }, [groupedTableReports, currentPage, itemsPerPage, serverDriven]);

  const paginationTotalItems = serverDriven
    ? (serverPagination?.totalCount ?? 0)
    : viewMode === "table"
      ? groupedTableReports.length
      : groupedReports.length;
  const paginationPageSize = serverDriven
    ? (serverPagination?.pageSize ?? itemsPerPage)
    : itemsPerPage;
  const paginationCurrentPage = serverDriven
    ? (serverPagination?.currentPage ?? currentPage)
    : currentPage;
  const totalPages = Math.max(
    1,
    Math.ceil(paginationTotalItems / Math.max(1, paginationPageSize)),
  );

  const toggleGroup = (groupKey: string) => {
    setExpandedGroupKeys((previous) =>
      previous.includes(groupKey)
        ? previous.filter((key) => key !== groupKey)
        : [...previous, groupKey],
    );
  };

  const expandAllGroups = () => {
    setExpandedGroupKeys(groupedReports.map((group) => group.key));
  };

  const collapseAllGroups = () => {
    setExpandedGroupKeys([]);
  };

  useEffect(() => {
    if (serverDriven) {
      return;
    }
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(1);
    }
  }, [currentPage, totalPages, serverDriven]);

  return (
    <Card title="Session Reports" className="min-w-0">
      <div className="min-w-0 space-y-5">
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <p className="text-sm text-gray-500 lg:max-w-lg">
            {lockedTeacherId
              ? "View and log lesson and pre-lesson sessions for your assigned students. Use the filters below to narrow by student, lesson, or date."
              : "View and log all lesson and pre-lesson sessions across the catalog. Use the filters below to narrow by teacher, student, lesson, or date."}
          </p>
          <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center lg:w-auto lg:shrink-0 justify-end">
            <ViewModeToggle
              className="w-full sm:w-auto"
              viewMode={viewMode}
              onViewModeChange={setViewMode}
            />
            <Button
              variant="secondary"
              onClick={onExport}
              disabled={!canExport}
              className="w-full min-h-[44px] text-sm sm:w-auto"
            >
              Download CSV
            </Button>
            {canLogSession ? (
              <Button
                variant="primary"
                onClick={onOpenSessionModal}
                disabled={!logSessionEnabled}
                className="w-full min-h-[44px] text-sm sm:w-auto"
              >
                Log Session
              </Button>
            ) : null}
          </div>
        </div>

        <div className="min-w-0 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-end">
            <div className="flex min-w-0 flex-1 flex-col gap-3 xl:flex-row xl:items-end">
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="min-w-0 space-y-1">
                  <label className={FILTER_LABEL_CLASS}>Lesson</label>
                  <ScalableSelect
                    value={sessionFilterDraft.lessonId}
                    onChange={(value) => onFilterChange("lessonId", value)}
                    options={lessonFilterOptions}
                    placeholder="All lessons"
                    searchPlaceholder="Search lessons..."
                    emptyMessage="No lessons found"
                    triggerClassName="!h-10"
                    menuMinWidth={LESSON_MENU_MIN_WIDTH}
                    maxHeight={280}
                    pinnedOption={{ value: "", label: "All lessons" }}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <label className={FILTER_LABEL_CLASS}>Teacher</label>
                  <ScalableSelect
                    value={sessionFilterDraft.teacherId}
                    onChange={(value) => onFilterChange("teacherId", value)}
                    options={teacherFilterOptions}
                    placeholder="All teachers"
                    searchPlaceholder="Search teachers..."
                    emptyMessage="No teachers found"
                    disabled={Boolean(lockedTeacherId)}
                    triggerClassName="!h-10"
                    menuMinWidth={PEOPLE_MENU_MIN_WIDTH}
                    maxHeight={280}
                    pinnedOption={
                      lockedTeacherId
                        ? undefined
                        : { value: "", label: "All teachers" }
                    }
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <label className={FILTER_LABEL_CLASS}>Student</label>
                  <ScalableSelect
                    value={sessionFilterDraft.studentId}
                    onChange={(value) => onFilterChange("studentId", value)}
                    options={studentFilterOptions}
                    placeholder="All students"
                    searchPlaceholder="Search students..."
                    emptyMessage="No students found"
                    triggerClassName="!h-10"
                    menuMinWidth={PEOPLE_MENU_MIN_WIDTH}
                    maxHeight={280}
                    pinnedOption={{ value: "", label: "All students" }}
                  />
                </div>
              </div>
              <div className="flex shrink-0 items-end gap-3">
                <div className="w-[5.75rem] space-y-1">
                  <label className={FILTER_LABEL_CLASS}>Month</label>
                  <select
                    className={COMPACT_FILTER_SELECT_CLASS}
                    aria-label="Filter by month"
                    value={sessionFilterDraft.month}
                    onChange={(event) =>
                      onFilterChange("month", event.target.value)
                    }
                  >
                    {monthOptions.map((month) => (
                      <option key={month.value || "all"} value={month.value}>
                        {month.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="w-[5.25rem] space-y-1">
                  <label className={FILTER_LABEL_CLASS}>Year</label>
                  <select
                    className={COMPACT_FILTER_SELECT_CLASS}
                    aria-label="Filter by year"
                    value={sessionFilterDraft.year}
                    onChange={(event) =>
                      onFilterChange("year", event.target.value)
                    }
                  >
                    <option value="">All</option>
                    {sessionYearOptions.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            <div className="flex w-full sm:justify-end xl:w-auto xl:shrink-0">
              <Button
                variant="tertiary"
                onClick={onResetFilters}
                className="w-full min-h-[44px] text-sm sm:w-auto"
              >
                Reset Filters
              </Button>
            </div>
          </div>
        </div>

        {sessionReportsError && <ErrorMessage message={sessionReportsError} />}

        {sessionReportsLoading ? (
          <div className="flex items-center justify-center rounded-lg border border-dashed border-gray-200 py-10">
            <LoadingSpinner />
          </div>
        ) : sessionReports.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 p-6 text-center text-gray-500">
            {hasActiveSessionFilters(sessionFilterDraft, lockedTeacherId)
              ? "No session reports match the current filters."
              : "No session reports recorded yet."}
          </div>
        ) : viewMode === "table" ? (
          <div className="space-y-3">
            <div className="flex justify-end gap-2">
              <Button
                variant="tertiary"
                className="text-xs"
                onClick={expandAllGroups}
              >
                Expand all
              </Button>
              <Button
                variant="tertiary"
                className="text-xs"
                onClick={collapseAllGroups}
              >
                Collapse all
              </Button>
            </div>
            <div className="overflow-hidden rounded-md border border-gray-200">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("student")}
                        >
                          Student
                          <SortIcon field="student" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("teacher")}
                        >
                          Teacher
                          <SortIcon field="teacher" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        Session
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("scheduledDate")}
                        >
                          Scheduled Session
                          <SortIcon field="scheduledDate" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("actualDate")}
                        >
                          Actual Session
                          <SortIcon field="actualDate" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("nextScheduledDate")}
                        >
                          Next Schedule
                          <SortIcon field="nextScheduledDate" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("score")}
                        >
                          Score / Rating
                          <SortIcon field="score" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-gray-700"
                          onClick={() => handleSort("linkedProgress")}
                        >
                          Linked Progress
                          <SortIcon field="linkedProgress" />
                        </button>
                      </th>
                      <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wider text-gray-500">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {paginatedTableGroups.map((group) => {
                      const isExpanded = expandedGroupKeys.includes(group.key);
                      return (
                        <>
                          <tr
                            key={`${group.key}-header`}
                            className="border-t border-gray-200 bg-gray-50/70"
                          >
                            <td className="px-3 py-2 text-sm font-semibold text-foreground">
                              <button
                                type="button"
                                className="inline-flex items-center gap-1.5"
                                onClick={() => toggleGroup(group.key)}
                                aria-expanded={isExpanded}
                              >
                                {isExpanded ? (
                                  <ChevronUpIcon className="h-4 w-4 text-gray-500" />
                                ) : (
                                  <ChevronDownIcon className="h-4 w-4 text-gray-500" />
                                )}
                                {formatPersonName(group.student)}
                              </button>
                            </td>
                            <td className="px-3 py-2 text-xs text-gray-600">
                              {group.reports.length} session
                              {group.reports.length === 1 ? "" : "s"}
                            </td>
                            <td className="px-3 py-2 text-xs text-gray-600">
                              {group.latestLessonTopic}
                            </td>
                            <td
                              className="px-3 py-2 text-xs text-gray-600"
                              colSpan={2}
                            >
                              Latest:{" "}
                              {formatSessionDateTime(group.latestSessionStart)}
                            </td>
                            <td
                              className="px-3 py-2 text-xs text-gray-600"
                              colSpan={2}
                            >
                              Lesson: {group.lessonCount} | Pre-lesson:{" "}
                              {group.preLessonCount}
                            </td>
                            <td className="px-3 py-2 text-xs text-gray-600">
                              —
                            </td>
                            <td className="px-3 py-2 text-right text-xs text-gray-500">
                              Group
                            </td>
                          </tr>
                          {isExpanded &&
                            group.reports.map((report) => (
                              <tr
                                key={report.id}
                                className="border-t border-gray-100"
                              >
                                <td className="px-3 py-2 text-sm font-semibold text-primary">
                                  <span className="pl-5">
                                    {formatPersonName(report.student)}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {formatPersonName(report.teacher)}
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {reportTopicLabel(report)}
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {formatDateOnly(report.session_date)}
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {formatSessionDateTime(report.session_start)}
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {formatDateOnly(report.next_session_date)}
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {report.score || "—"}
                                </td>
                                <td className="px-3 py-2 text-sm text-gray-700">
                                  {report.progress
                                    ? `Record #${report.progress}`
                                    : "—"}
                                </td>
                                <td className="px-3 py-2 text-right text-sm">
                                  <div className="inline-flex items-center gap-2">
                                    <Button
                                      variant="secondary"
                                      className="!text-primary min-h-[32px] px-2.5 py-1 text-xs font-normal bg-white border border-primary/20 hover:bg-primary/10 hover:border-primary/30 inline-flex items-center gap-1.5"
                                      onClick={() => onEditSession(report)}
                                      aria-label="Edit session report"
                                      title="Edit session report"
                                    >
                                      <PencilSquareIcon className="h-3.5 w-3.5" />
                                    </Button>
                                    {onRequestDelete && (
                                      <Button
                                        variant="secondary"
                                        className="!text-red-600 min-h-[32px] px-2.5 py-1 text-xs font-normal bg-white border border-red-200 hover:bg-red-50 hover:border-red-300 inline-flex items-center gap-1.5"
                                        onClick={() => onRequestDelete(report)}
                                        aria-label="Delete session report"
                                        title="Delete session report"
                                      >
                                        <TrashIcon className="h-3.5 w-3.5" />
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex justify-end gap-2">
              <Button
                variant="tertiary"
                className="text-xs"
                onClick={expandAllGroups}
              >
                Expand all
              </Button>
              <Button
                variant="tertiary"
                className="text-xs"
                onClick={collapseAllGroups}
              >
                Collapse all
              </Button>
            </div>
            {paginatedCardGroups.map((group) => {
              const isExpanded = expandedGroupKeys.includes(group.key);
              return (
                <article
                  key={group.key}
                  className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
                >
                  <button
                    type="button"
                    className="flex w-full items-start justify-between gap-3 border-b border-gray-100 bg-gray-50/70 px-4 py-3 text-left hover:bg-gray-50 sm:px-5"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={isExpanded}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold text-foreground">
                          {formatPersonName(group.student)}
                        </h4>
                        {group.student && (
                          <>
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${getPersonStatusColor(group.student.status)}`}
                            >
                              {formatPersonStatusLabel(group.student.status)}
                            </span>
                            <span
                              className={getPersonClusterChipClass(
                                (group.student.cluster_codes?.length ?? 0) > 0,
                              )}
                            >
                              {formatPersonClusterLabel(
                                group.student.cluster_codes,
                              )}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600">
                        <span className="chip-gray-sm font-medium">
                          {group.reports.length} session
                          {group.reports.length === 1 ? "" : "s"}
                        </span>
                        <span className="rounded-full bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
                          Lesson: {group.lessonCount}
                        </span>
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                          Pre-lesson: {group.preLessonCount}
                        </span>
                        <span>
                          Latest:{" "}
                          {formatSessionDateTime(group.latestSessionStart)}
                        </span>
                        <span>Latest topic: {group.latestLessonTopic}</span>
                      </div>
                    </div>
                    <div className="shrink-0 pt-1">
                      {isExpanded ? (
                        <ChevronUpIcon className="h-5 w-5 text-gray-500" />
                      ) : (
                        <ChevronDownIcon className="h-5 w-5 text-gray-500" />
                      )}
                    </div>
                  </button>
                  {isExpanded && (
                    <div className="space-y-3 p-3 sm:p-4">
                      {group.reports.map((report) => (
                        <SessionReportCard
                          key={report.id}
                          report={report}
                          formatDateOnly={formatDateOnly}
                          onEditSession={onEditSession}
                          onRequestDelete={onRequestDelete}
                          hideStudentHeader
                        />
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {paginationTotalItems > paginationPageSize && (
          <Pagination
            currentPage={paginationCurrentPage}
            totalPages={totalPages}
            totalItems={paginationTotalItems}
            itemsPerPage={paginationPageSize}
            onPageChange={
              serverDriven && serverPagination
                ? serverPagination.onPageChange
                : setCurrentPage
            }
            onItemsPerPageChange={(value) => {
              if (serverDriven && serverPagination) {
                serverPagination.onPageSizeChange(value);
              } else {
                setItemsPerPage(value);
              }
            }}
            showItemsPerPage={true}
          />
        )}
      </div>
    </Card>
  );
}
