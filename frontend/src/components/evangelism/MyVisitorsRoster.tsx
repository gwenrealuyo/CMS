"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowsUpDownIcon,
  PencilSquareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import toast from "react-hot-toast";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import ErrorMessage from "@/src/components/ui/ErrorMessage";
import Button from "@/src/components/ui/Button";
import ConfirmationModal from "@/src/components/ui/ConfirmationModal";
import Pagination from "@/src/components/ui/Pagination";
import ScalableSelect from "@/src/components/ui/ScalableSelect";
import ToolbarSearch from "@/src/components/ui/ToolbarSearch";
import CompleteFollowUpTaskModal, {
  type CompleteFollowUpTaskPayload,
} from "@/src/components/evangelism/CompleteFollowUpTaskModal";
import { evangelismApi } from "@/src/lib/api";
import { DESKTOP_MIN } from "@/src/lib/breakpoints";
import { formatLongDisplayDate, getLocalTodayDateString } from "@/src/lib/date";
import { useIsDesktopUp } from "@/src/lib/listViewMode";
import {
  LOW_PRIORITY_REASON_PLACEHOLDER,
  VISITOR_FOLLOW_UP_TASK_TYPES,
  visitorAffiliationClass,
  visitorAffiliationLabels,
  visitorClusterCodes,
  visitorFollowUpStatusClass,
  visitorFollowUpStatusLabel,
  visitorNeedsAttentionClass,
  visitorPipelineStageClass,
  visitorPipelineStageLabel,
} from "@/src/lib/visitorFollowUp";
import type {
  FollowUpTask,
  TaskType,
  VisitorFollowUpCase,
  VisitorFollowUpSummary,
} from "@/src/types/evangelism";

type Scope = "mine" | "group" | "branch";

type SortKey = "quietest" | "recent" | "name" | "updated" | "opened";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "quietest", label: "Quietest first" },
  { value: "recent", label: "Most recent activity" },
  { value: "name", label: "Name A–Z" },
  { value: "updated", label: "Recently updated" },
  { value: "opened", label: "Newest opened" },
];

type Props = {
  canUseOversightScope?: boolean;
  defaultScope?: Scope;
  /** Page-header branch id; "" means all branches. */
  branch?: number | "";
};

type TaskDraft = {
  task_type: TaskType;
  custom_label: string;
  due_date: string;
  notes: string;
};

function prospectLabel(row: VisitorFollowUpCase): string {
  const p = row.prospect;
  if (!p) return `Prospect #${row.id}`;
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
  return name || p.facebook_name || `Prospect #${p.id}`;
}

function stageCode(row: VisitorFollowUpCase): string {
  return row.prospect?.pipeline_stage || "";
}

function stageLabel(row: VisitorFollowUpCase): string {
  return visitorPipelineStageLabel(
    row.prospect?.pipeline_stage,
    row.prospect?.pipeline_stage_display,
  );
}

function caseStatusLabel(row: VisitorFollowUpCase): string {
  return visitorFollowUpStatusLabel(
    row.case_status,
    row.case_status_display,
    row.closed_reason,
  );
}

/** Open: due before today. Completed: done after due (late). */
function isFollowUpTaskPastDue(task: FollowUpTask): boolean {
  const due = (task.due_date || "").slice(0, 10);
  if (!due) return false;
  if (task.status === "COMPLETED") {
    const done = (task.completed_date || "").slice(0, 10);
    if (done) return done > due;
    return due < getLocalTodayDateString();
  }
  return due < getLocalTodayDateString();
}

function AffiliationChips({ row }: { row: VisitorFollowUpCase }) {
  const labels = visitorAffiliationLabels(row);
  if (labels.length === 0) return null;
  return (
    <>
      {labels.map((label) => (
        <span key={label} className={visitorAffiliationClass()}>
          {label}
        </span>
      ))}
    </>
  );
}

function unwrapList(payload: unknown): VisitorFollowUpCase[] {
  if (Array.isArray(payload)) return payload;
  if (
    payload &&
    typeof payload === "object" &&
    Array.isArray((payload as any).results)
  ) {
    return (payload as any).results;
  }
  return [];
}

function unwrapCount(payload: unknown, fallback: number): number {
  if (
    payload &&
    typeof payload === "object" &&
    typeof (payload as any).count === "number"
  ) {
    return (payload as any).count;
  }
  return fallback;
}

export default function MyVisitorsRoster({
  canUseOversightScope = false,
  defaultScope = "mine",
  branch = "",
}: Props) {
  const [scope, setScope] = useState<Scope>(defaultScope);
  const [rows, setRows] = useState<VisitorFollowUpCase[]>([]);
  const [summary, setSummary] = useState<VisitorFollowUpSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "needs" | "low_priority">(
    "open",
  );
  const [sortKey, setSortKey] = useState<SortKey>("quietest");
  const [searchValue, setSearchValue] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [taskDraft, setTaskDraft] = useState<TaskDraft>({
    task_type: "PHONE_CALL",
    custom_label: "",
    due_date: getLocalTodayDateString(),
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  const [pauseReason, setPauseReason] = useState("");
  const [showPauseForm, setShowPauseForm] = useState(false);
  const [completeTaskTarget, setCompleteTaskTarget] =
    useState<FollowUpTask | null>(null);
  const [editCompletionTarget, setEditCompletionTarget] =
    useState<FollowUpTask | null>(null);
  const [reopenTaskTarget, setReopenTaskTarget] = useState<FollowUpTask | null>(
    null,
  );
  const [deleteTaskTarget, setDeleteTaskTarget] = useState<FollowUpTask | null>(
    null,
  );
  const [completingTask, setCompletingTask] = useState(false);
  const [reopeningTask, setReopeningTask] = useState(false);
  const [deletingTask, setDeletingTask] = useState(false);
  const isDesktopUp = useIsDesktopUp();
  const detailPanelRef = useRef<HTMLDivElement | null>(null);

  const selected = useMemo(
    () => rows.find((r) => r.id === selectedId) || null,
    [rows, selectedId],
  );

  const showListPane = isDesktopUp || !mobileDetailOpen;
  const showDetailPane = isDesktopUp || mobileDetailOpen;

  useEffect(() => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => {
      setDebouncedSearch(searchValue.trim());
    }, 300);
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [searchValue]);

  const totalPages = Math.max(1, Math.ceil(totalCount / itemsPerPage) || 1);

  useEffect(() => {
    setCurrentPage(1);
    setMobileDetailOpen(false);
  }, [scope, filter, sortKey, branch, debouncedSearch, itemsPerPage]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  useEffect(() => {
    if (!selected) {
      setMobileDetailOpen(false);
    }
  }, [selected]);

  useEffect(() => {
    if (isDesktopUp) {
      setMobileDetailOpen(false);
    }
  }, [isDesktopUp]);

  useEffect(() => {
    if (!mobileDetailOpen || isDesktopUp) return;
    detailPanelRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [mobileDetailOpen, selectedId, isDesktopUp]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string | number | boolean> = {
        scope,
        page: currentPage,
        page_size: itemsPerPage,
      };
      if (sortKey === "quietest" || sortKey === "recent") {
        params.order = sortKey;
      } else if (sortKey === "name") {
        params.ordering = "prospect__last_name,prospect__first_name";
      } else if (sortKey === "updated") {
        params.ordering = "-updated_at";
      } else if (sortKey === "opened") {
        params.ordering = "-opened_at";
      }
      if (filter === "needs") params.needs_attention = true;
      if (filter === "low_priority") params.case_status = "NO_ACTION";
      if (debouncedSearch) params.search = debouncedSearch;
      if (branch !== "") params.branch = branch;
      const summaryParams: { scope: Scope; branch?: number } = { scope };
      if (branch !== "") summaryParams.branch = branch;
      const [listRes, summaryRes] = await Promise.all([
        evangelismApi.listVisitorFollowUpCases(params),
        evangelismApi.getVisitorFollowUpSummary(summaryParams),
      ]);
      const list = unwrapList(listRes.data);
      const count = unwrapCount(listRes.data, list.length);
      setRows(list);
      setTotalCount(count);
      setSummary(summaryRes.data as VisitorFollowUpSummary);
      setSelectedId((prev) => {
        if (prev && list.some((r) => r.id === prev)) return prev;
        // Auto-select first row on desktop split view only.
        if (typeof window !== "undefined" && window.innerWidth >= DESKTOP_MIN) {
          return list[0]?.id ?? null;
        }
        return null;
      });
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to load My Visitors.");
      setRows([]);
      setTotalCount(0);
      setSummary(null);
      setMobileDetailOpen(false);
    } finally {
      setLoading(false);
    }
  }, [
    scope,
    filter,
    sortKey,
    branch,
    debouncedSearch,
    currentPage,
    itemsPerPage,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setShowPauseForm(false);
    setPauseReason("");
  }, [selectedId]);

  const addTask = async () => {
    if (!selected) return;
    if (!taskDraft.due_date) {
      toast.error("Pick a due date for the task.");
      return;
    }
    if (taskDraft.task_type === "OTHER" && !taskDraft.custom_label.trim()) {
      toast.error("Add a short label for Other tasks.");
      return;
    }
    setSaving(true);
    try {
      await evangelismApi.createFollowUpTask({
        prospect_id: selected.prospect.id,
        case_id: selected.id,
        task_type: taskDraft.task_type,
        custom_label: taskDraft.custom_label,
        due_date: taskDraft.due_date,
        notes: taskDraft.notes,
        status: "PENDING",
        priority: "MEDIUM",
      });
      toast.success("Task added");
      setTaskDraft({
        task_type: "PHONE_CALL",
        custom_label: "",
        due_date: getLocalTodayDateString(),
        notes: "",
      });
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      const msg =
        data?.custom_label?.[0] ||
        data?.assigned_to_id?.[0] ||
        data?.detail ||
        "Could not add task.";
      toast.error(String(msg));
    } finally {
      setSaving(false);
    }
  };

  const submitCompleteTask = async (payload: CompleteFollowUpTaskPayload) => {
    if (!completeTaskTarget) return;
    setCompletingTask(true);
    try {
      await evangelismApi.completeTask(completeTaskTarget.id, {
        completed_date: payload.completed_date,
        completed_by_id: payload.completed_by_id,
        remarks: payload.remarks,
      });
      toast.success("Task completed");
      setCompleteTaskTarget(null);
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      const msg =
        data?.completed_date?.[0] ||
        data?.completed_by_id?.[0] ||
        data?.detail ||
        "Could not complete task.";
      toast.error(String(msg));
    } finally {
      setCompletingTask(false);
    }
  };

  const submitEditCompletion = async (payload: CompleteFollowUpTaskPayload) => {
    if (!editCompletionTarget) return;
    setCompletingTask(true);
    try {
      await evangelismApi.updateTaskCompletion(editCompletionTarget.id, {
        completed_date: payload.completed_date,
        completed_by_id: payload.completed_by_id,
        notes: payload.notes ?? "",
      });
      toast.success("Completion updated");
      setEditCompletionTarget(null);
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      const msg =
        data?.completed_date?.[0] ||
        data?.completed_by_id?.[0] ||
        data?.detail ||
        "Could not update completion.";
      toast.error(String(msg));
    } finally {
      setCompletingTask(false);
    }
  };

  const confirmReopenTask = async () => {
    if (!reopenTaskTarget) return;
    setReopeningTask(true);
    try {
      await evangelismApi.reopenTask(reopenTaskTarget.id);
      toast.success("Task reopened");
      setReopenTaskTarget(null);
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      toast.error(String(data?.detail || "Could not reopen task."));
    } finally {
      setReopeningTask(false);
    }
  };

  const confirmDeleteTask = async () => {
    if (!deleteTaskTarget) return;
    setDeletingTask(true);
    try {
      await evangelismApi.deleteFollowUpTask(deleteTaskTarget.id);
      toast.success("Task deleted");
      setDeleteTaskTarget(null);
      await load();
    } catch (err: any) {
      const data = err?.response?.data;
      toast.error(String(data?.detail || "Could not delete task."));
    } finally {
      setDeletingTask(false);
    }
  };

  const caseActionParams = useMemo(() => {
    const params: Record<string, string | number | boolean> = { scope };
    if (branch !== "") params.branch = branch;
    return params;
  }, [scope, branch]);

  const markLowPriority = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await evangelismApi.markVisitorFollowUpLowPriority(
        selected.id,
        { reason: pauseReason.trim() },
        caseActionParams,
      );
      toast.success("Marked low priority");
      setShowPauseForm(false);
      setPauseReason("");
      await load();
    } catch (err: any) {
      toast.error(
        err?.response?.data?.detail || "Could not mark low priority.",
      );
    } finally {
      setSaving(false);
    }
  };

  const resumeCase = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await evangelismApi.resumeVisitorFollowUp(selected.id, caseActionParams);
      toast.success("Follow-up resumed");
      await load();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Could not resume.");
    } finally {
      setSaving(false);
    }
  };

  const markDeceased = async () => {
    if (!selected) return;
    const name = prospectLabel(selected);
    const ok = window.confirm(
      `Mark ${name} as deceased? This closes their visitor follow-up` +
        (selected.prospect?.person
          ? " and updates their person profile status to Deceased."
          : "."),
    );
    if (!ok) return;
    setSaving(true);
    try {
      await evangelismApi.markVisitorFollowUpDeceased(
        selected.id,
        undefined,
        caseActionParams,
      );
      toast.success("Marked deceased");
      await load();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Could not mark deceased.");
    } finally {
      setSaving(false);
    }
  };

  const isLowPriority = selected?.case_status === "NO_ACTION";
  const isClosed = selected?.case_status === "CLOSED";

  const openTasks = useMemo(
    () =>
      (selected?.tasks || []).filter(
        (task) => task.status === "PENDING" || task.status === "IN_PROGRESS",
      ),
    [selected?.tasks],
  );
  const completedTasks = useMemo(
    () => (selected?.tasks || []).filter((task) => task.status === "COMPLETED"),
    [selected?.tasks],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">My Visitors</h2>
          <p className="text-sm text-slate-600">
            Follow up invited and attending visitors until they enroll in
            Lessons. Status updates from your tasks. Needs attention after 14
            days without activity (including report attendance).
          </p>
        </div>
        {canUseOversightScope ? (
          <div className="w-full sm:w-48">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Scope
            </label>
            <ScalableSelect
              value={scope}
              onChange={(value) => setScope(value as Scope)}
              showSearch={false}
              options={[
                { value: "mine", label: "Mine" },
                { value: "group", label: "My groups / clusters" },
                { value: "branch", label: "Branch" },
              ]}
            />
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(
          [
            ["open", "Open caseload", summary?.open_caseload],
            ["needs", "Needs attention", summary?.needs_attention],
            [
              "low_priority",
              "Low priority",
              summary?.low_priority ?? summary?.no_action,
            ],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-xl border px-4 py-3 text-left transition ${
              filter === key
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"
            }`}
          >
            <div className="text-xs uppercase tracking-wide opacity-80">
              {label}
            </div>
            <div className="text-2xl font-semibold">{count ?? "—"}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <ToolbarSearch
          fullWidth
          value={searchValue}
          onChange={setSearchValue}
          placeholder="Search by name, cluster, or group…"
          ariaLabel="Search My Visitors"
          className="flex-1"
        />
        <div className="relative w-full sm:w-56" aria-label="Sort">
          <ArrowsUpDownIcon
            className="pointer-events-none absolute left-3 top-1/2 z-10 h-5 w-5 -translate-y-1/2 text-gray-400"
            aria-hidden
          />
          <ScalableSelect
            value={sortKey}
            onChange={(value) => setSortKey(value as SortKey)}
            showSearch={false}
            options={SORT_OPTIONS}
            placeholder="Sort"
            triggerClassName="!h-auto py-2 pl-10 rounded-lg shadow-none text-base md:text-sm"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <LoadingSpinner />
        </div>
      ) : error ? (
        <ErrorMessage message={error} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
          <div
            className={`flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-2 lg:max-h-[calc(100vh-14rem)] lg:self-start ${
              showListPane ? "flex" : "hidden"
            }`}
          >
            {rows.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">
                {debouncedSearch
                  ? `No visitors match “${debouncedSearch}”.`
                  : "No visitor cases in this view."}
              </p>
            ) : (
              <>
                <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2">
                  {rows.map((row, index) => {
                    const active = row.id === selectedId;
                    const isLowPriorityRow = row.case_status === "NO_ACTION";
                    const needsAttention = Boolean(row.needs_attention);
                    const isOngoing = row.case_status === "IN_PROGRESS";
                    const stripeClass = needsAttention
                      ? "bg-orange-500"
                      : isLowPriorityRow
                        ? "bg-slate-400"
                        : isOngoing
                          ? "bg-amber-400"
                          : "bg-transparent";
                    const showLowPriorityDivider =
                      filter === "open" &&
                      (sortKey === "quietest" || sortKey === "recent") &&
                      isLowPriorityRow &&
                      (index === 0 ||
                        rows[index - 1]?.case_status !== "NO_ACTION");
                    return (
                      <li key={row.id}>
                        {showLowPriorityDivider ? (
                          <div
                            role="presentation"
                            className="mb-1 rounded-md border border-slate-200 bg-slate-100 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700"
                          >
                            Low priority
                          </div>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(row.id);
                            setMobileDetailOpen(true);
                          }}
                          className={`relative flex w-full min-h-[56px] flex-col gap-1.5 overflow-hidden rounded-lg border pl-3.5 pr-3 py-2.5 text-left transition-colors ${
                            active
                              ? "border-violet-300 bg-violet-50 shadow-sm ring-1 ring-violet-200"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            aria-hidden
                            className={`absolute inset-y-0 left-0 w-1 ${stripeClass}`}
                          />
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                              <span
                                className={`text-sm font-semibold leading-snug ${
                                  active ? "text-violet-950" : "text-slate-900"
                                }`}
                              >
                                {prospectLabel(row)}
                              </span>
                              {visitorClusterCodes(row).map((code) => (
                                <span
                                  key={code}
                                  className={visitorAffiliationClass()}
                                >
                                  {code}
                                </span>
                              ))}
                            </div>
                            <span
                              className={visitorFollowUpStatusClass(
                                row.case_status,
                                row.closed_reason,
                              )}
                            >
                              {caseStatusLabel(row)}
                            </span>
                          </div>
                          <div
                            className={`text-xs ${
                              needsAttention
                                ? "font-medium text-orange-800"
                                : "text-slate-500"
                            }`}
                          >
                            {row.days_since_activity != null
                              ? `${row.days_since_activity}d since activity`
                              : "No activity date"}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {totalCount > 0 ? (
                  <div className="shrink-0 border-t border-slate-100 px-3 py-3">
                    <Pagination
                      currentPage={currentPage}
                      totalPages={totalPages}
                      onPageChange={setCurrentPage}
                      itemsPerPage={itemsPerPage}
                      totalItems={totalCount}
                      onItemsPerPageChange={setItemsPerPage}
                      showItemsPerPage
                    />
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div
            ref={detailPanelRef}
            className={`rounded-xl border border-slate-200 bg-white p-4 lg:col-span-3 ${
              showDetailPane ? "block" : "hidden lg:block"
            }`}
          >
            {!isDesktopUp && selected ? (
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 lg:hidden"
              >
                <span aria-hidden="true">←</span>
                Back to list
              </button>
            ) : null}
            {!selected ? (
              <p className="text-sm text-slate-500">
                Select a visitor to add follow-up tasks.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/40 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      {prospectLabel(selected)}
                    </h3>
                    <span
                      className={visitorPipelineStageClass(stageCode(selected))}
                    >
                      {stageLabel(selected)}
                    </span>
                    <span
                      className={visitorFollowUpStatusClass(
                        selected.case_status,
                        selected.closed_reason,
                      )}
                    >
                      {caseStatusLabel(selected)}
                    </span>
                    {selected.needs_attention ? (
                      <span className={visitorNeedsAttentionClass()}>
                        Needs attention
                      </span>
                    ) : null}
                  </div>
                  {(visitorAffiliationLabels(selected).length > 0 ||
                    selected.last_activity_date ||
                    selected.assigned_to ||
                    selected.prospect?.invited_by) && (
                    <div className="mt-2 space-y-1.5">
                      {visitorAffiliationLabels(selected).length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <AffiliationChips row={selected} />
                        </div>
                      ) : null}
                      <p className="text-sm text-slate-600">
                        {selected.last_activity_date
                          ? `Last activity ${formatLongDisplayDate(selected.last_activity_date) ?? selected.last_activity_date}`
                          : "No activity date"}
                        {selected.assigned_to ? (
                          <>
                            {" · Inviter "}
                            <span className="font-medium text-slate-900">
                              {(selected.assigned_to as any).full_name ||
                                [
                                  (selected.assigned_to as any).first_name,
                                  (selected.assigned_to as any).last_name,
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                            </span>
                          </>
                        ) : null}
                        {!selected.assigned_to &&
                        selected.prospect?.invited_by ? (
                          <>
                            {" · Inviter "}
                            <span className="font-semibold text-slate-900">
                              {(selected.prospect.invited_by as any)
                                .full_name ||
                                [
                                  (selected.prospect.invited_by as any)
                                    .first_name,
                                  (selected.prospect.invited_by as any)
                                    .last_name,
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  )}
                </div>

                {isLowPriority ? (
                  <div className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          Paused — low priority
                        </p>
                        <p className="mt-0.5 text-sm text-slate-600">
                          {selected.remarks
                            ? selected.remarks
                            : "Not actively following up right now. They stay on your list."}
                        </p>
                      </div>
                      <Button
                        onClick={() => void resumeCase()}
                        disabled={saving}
                        className="shrink-0"
                      >
                        Resume follow-up
                      </Button>
                    </div>
                  </div>
                ) : null}

                {!isClosed ? (
                  <>
                    <section className="overflow-hidden rounded-xl border border-sky-200 bg-white">
                      <div className="flex items-center justify-between gap-2 border-b border-sky-100 bg-sky-50 px-4 py-2.5">
                        <h4 className="text-sm font-semibold text-sky-950">
                          Open tasks
                        </h4>
                        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                          {openTasks.length}
                        </span>
                      </div>
                      <div className="p-3">
                        {openTasks.length === 0 ? (
                          <p className="px-1 py-2 text-sm text-slate-500">
                            {completedTasks.length === 0
                              ? "No tasks yet — add one below."
                              : "No open tasks. Add a new one below if needed."}
                          </p>
                        ) : (
                          <ul className="space-y-2">
                            {openTasks.map((task) => {
                              const pastDue = isFollowUpTaskPastDue(task);
                              return (
                                <li
                                  key={task.id}
                                  className="flex items-start justify-between gap-3 rounded-lg border border-sky-100 bg-sky-50/40 px-3 py-2.5 text-sm"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900">
                                      {task.task_type === "OTHER" &&
                                      task.custom_label
                                        ? task.custom_label
                                        : task.task_type_display ||
                                          task.task_type}
                                    </div>
                                    <div className="text-xs text-slate-500">
                                      Due{" "}
                                      <span
                                        className={
                                          pastDue
                                            ? "font-medium text-red-600"
                                            : undefined
                                        }
                                      >
                                        {task.due_date}
                                      </span>{" "}
                                      · {task.status_display || task.status}
                                    </div>
                                    {task.notes ? (
                                      <div className="mt-1 text-slate-600">
                                        {task.notes}
                                      </div>
                                    ) : null}
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setDeleteTaskTarget(task)}
                                      aria-label="Delete task"
                                      title="Delete task"
                                      className="flex h-9 w-9 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-red-50 hover:text-red-700"
                                    >
                                      <TrashIcon className="h-4 w-4" />
                                    </button>
                                    <Button
                                      variant="secondary"
                                      onClick={() =>
                                        setCompleteTaskTarget(task)
                                      }
                                    >
                                      Complete
                                    </Button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    </section>

                    {completedTasks.length > 0 ? (
                      <section className="overflow-hidden rounded-xl border border-emerald-200 bg-white">
                        <div className="flex items-center justify-between gap-2 border-b border-emerald-100 bg-emerald-50 px-4 py-2.5">
                          <h4 className="text-sm font-semibold text-emerald-950">
                            Completed
                          </h4>
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            {completedTasks.length}
                          </span>
                        </div>
                        <ul className="max-h-48 space-y-2 overflow-y-auto overscroll-contain p-3 sm:max-h-56">
                          {completedTasks.map((task) => {
                            const pastDue = isFollowUpTaskPastDue(task);
                            return (
                              <li
                                key={task.id}
                                className="flex items-start justify-between gap-3 rounded-lg border border-emerald-100 bg-emerald-50/30 px-3 py-2.5 text-sm"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-800">
                                    {task.task_type === "OTHER" &&
                                    task.custom_label
                                      ? task.custom_label
                                      : task.task_type_display ||
                                        task.task_type}
                                  </div>
                                  <div className="text-xs text-slate-500">
                                    Due{" "}
                                    <span
                                      className={
                                        pastDue
                                          ? "font-medium text-red-600"
                                          : undefined
                                      }
                                    >
                                      {task.due_date}
                                    </span>
                                    {task.completed_date
                                      ? ` · Done ${formatLongDisplayDate(task.completed_date) ?? task.completed_date}`
                                      : ` · ${task.status_display || task.status}`}
                                    {task.completed_by
                                      ? ` · ${
                                          (
                                            task.completed_by as {
                                              full_name?: string;
                                            }
                                          ).full_name ||
                                          [
                                            (
                                              task.completed_by as {
                                                first_name?: string;
                                              }
                                            ).first_name,
                                            (
                                              task.completed_by as {
                                                last_name?: string;
                                              }
                                            ).last_name,
                                          ]
                                            .filter(Boolean)
                                            .join(" ")
                                        }`
                                      : ""}
                                  </div>
                                  {task.notes ? (
                                    <div className="mt-1 whitespace-pre-wrap text-slate-600">
                                      {task.notes}
                                    </div>
                                  ) : null}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setEditCompletionTarget(task)}
                                  aria-label="Edit completion"
                                  title="Edit completion"
                                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-emerald-800 transition-colors hover:bg-emerald-100"
                                >
                                  <PencilSquareIcon className="h-4 w-4" />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ) : null}

                    <section className="overflow-hidden rounded-xl border border-indigo-200 bg-white">
                      <div className="border-b border-indigo-100 bg-indigo-50 px-4 py-2.5">
                        <h4 className="text-sm font-semibold text-indigo-950">
                          Add a task
                        </h4>
                        <p className="mt-0.5 text-xs text-indigo-900/70">
                          Schedule the next call, visit, or invite.
                        </p>
                      </div>
                      <div className="space-y-3 p-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <label className="block min-w-0 text-sm">
                            <span className="mb-1 block text-slate-600">
                              Task type
                            </span>
                            <ScalableSelect
                              value={taskDraft.task_type}
                              onChange={(value) =>
                                setTaskDraft({
                                  ...taskDraft,
                                  task_type: value as TaskType,
                                })
                              }
                              showSearch={false}
                              options={VISITOR_FOLLOW_UP_TASK_TYPES.map(
                                (o) => ({
                                  value: o.value,
                                  label: o.label,
                                }),
                              )}
                            />
                          </label>
                          <label className="block min-w-0 text-sm">
                            <span className="mb-1 block text-slate-600">
                              Due date
                            </span>
                            <input
                              type="date"
                              className="h-11 w-full rounded-md border border-gray-300 bg-white px-3 text-sm shadow-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-ring"
                              value={taskDraft.due_date}
                              onChange={(e) =>
                                setTaskDraft({
                                  ...taskDraft,
                                  due_date: e.target.value,
                                })
                              }
                            />
                          </label>
                          {taskDraft.task_type === "OTHER" ? (
                            <label className="block text-sm sm:col-span-2">
                              <span className="mb-1 block text-slate-600">
                                Custom label
                              </span>
                              <input
                                className="h-11 w-full rounded-md border border-gray-300 bg-white px-3 text-sm shadow-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-ring"
                                value={taskDraft.custom_label}
                                onChange={(e) =>
                                  setTaskDraft({
                                    ...taskDraft,
                                    custom_label: e.target.value,
                                  })
                                }
                              />
                            </label>
                          ) : null}
                          <label className="block text-sm sm:col-span-2">
                            <span className="mb-1 block text-slate-600">
                              Notes
                            </span>
                            <input
                              className="h-11 w-full rounded-md border border-gray-300 bg-white px-3 text-sm shadow-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-ring"
                              value={taskDraft.notes}
                              onChange={(e) =>
                                setTaskDraft({
                                  ...taskDraft,
                                  notes: e.target.value,
                                })
                              }
                            />
                          </label>
                        </div>
                        <div className="flex justify-end">
                          <Button
                            onClick={() => void addTask()}
                            disabled={saving}
                          >
                            Add task
                          </Button>
                        </div>
                      </div>
                    </section>

                    <section className="space-y-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Case outcomes
                      </h4>
                      {!isLowPriority ? (
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3">
                          <p className="text-sm font-semibold text-amber-950">
                            Pause follow-up
                          </p>
                          <p className="mt-0.5 text-xs text-amber-900/80">
                            Soft pause when they expressed disinterest — stays
                            on Low priority, not closed.
                          </p>
                          {showPauseForm ? (
                            <div className="mt-3 space-y-2">
                              <label className="block text-sm">
                                <span className="mb-1 block text-amber-950/80">
                                  Reason (optional)
                                </span>
                                <input
                                  className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-slate-900 placeholder:text-slate-400"
                                  value={pauseReason}
                                  onChange={(e) =>
                                    setPauseReason(e.target.value)
                                  }
                                  placeholder={LOW_PRIORITY_REASON_PLACEHOLDER}
                                />
                              </label>
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  variant="secondary"
                                  onClick={() => void markLowPriority()}
                                  disabled={saving}
                                  className="!bg-amber-600 !text-white hover:!bg-amber-500 disabled:!bg-amber-200 disabled:!text-amber-700/70"
                                >
                                  Confirm pause
                                </Button>
                                <Button
                                  variant="tertiary"
                                  onClick={() => {
                                    setShowPauseForm(false);
                                    setPauseReason("");
                                  }}
                                  disabled={saving}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="mt-3">
                              <Button
                                variant="tertiary"
                                onClick={() => setShowPauseForm(true)}
                                disabled={saving}
                                className="border-amber-300 text-amber-950 hover:bg-amber-100"
                              >
                                Mark low priority
                              </Button>
                            </div>
                          )}
                        </div>
                      ) : null}

                      <details className="group rounded-xl border border-stone-200 bg-stone-50/80 px-4 py-3">
                        <summary className="cursor-pointer list-none text-sm font-medium text-stone-700 outline-none marker:content-none [&::-webkit-details-marker]:hidden">
                          <span className="inline-flex items-center gap-2">
                            <span>Other outcomes</span>
                            <span className="text-xs font-normal text-stone-500 group-open:hidden">
                              (deceased only)
                            </span>
                          </span>
                        </summary>
                        <div className="mt-3 border-t border-stone-200 pt-3">
                          <p className="text-xs text-stone-600">
                            Use only if this person has passed away. Closes
                            follow-up
                            {selected.prospect?.person
                              ? " and updates their person profile to Deceased"
                              : ""}
                            {isLowPriority
                              ? "."
                              : ". For “not now,” use low priority above."}
                          </p>
                          <button
                            type="button"
                            onClick={() => void markDeceased()}
                            disabled={saving}
                            className="mt-3 inline-flex min-h-[44px] items-center rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 transition-colors hover:border-stone-400 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0"
                          >
                            Mark deceased
                          </button>
                        </div>
                      </details>
                    </section>
                  </>
                ) : null}
              </div>
            )}
          </div>
        </div>
      )}

      <CompleteFollowUpTaskModal
        open={Boolean(completeTaskTarget)}
        task={completeTaskTarget}
        caseRow={selected}
        visitorLabel={selected ? prospectLabel(selected) : ""}
        saving={completingTask}
        onClose={() => {
          if (!completingTask) setCompleteTaskTarget(null);
        }}
        onConfirm={submitCompleteTask}
      />
      <CompleteFollowUpTaskModal
        open={Boolean(editCompletionTarget)}
        task={editCompletionTarget}
        caseRow={selected}
        visitorLabel={selected ? prospectLabel(selected) : ""}
        saving={completingTask}
        mode="edit"
        onClose={() => {
          if (!completingTask) setEditCompletionTarget(null);
        }}
        onConfirm={submitEditCompletion}
        onReopen={() => {
          if (!editCompletionTarget || completingTask) return;
          setReopenTaskTarget(editCompletionTarget);
          setEditCompletionTarget(null);
        }}
        onDelete={() => {
          if (!editCompletionTarget || completingTask) return;
          setDeleteTaskTarget(editCompletionTarget);
          setEditCompletionTarget(null);
        }}
      />
      <ConfirmationModal
        isOpen={Boolean(deleteTaskTarget)}
        onClose={() => {
          if (!deletingTask) setDeleteTaskTarget(null);
        }}
        onConfirm={() => void confirmDeleteTask()}
        title="Delete follow-up task"
        message="This removes the task from the visitor. Completed tasks also drop out of Followed up counts."
        confirmText="Delete"
        variant="danger"
        loading={deletingTask}
      />
      <ConfirmationModal
        isOpen={Boolean(reopenTaskTarget)}
        onClose={() => {
          if (!reopeningTask) setReopenTaskTarget(null);
        }}
        onConfirm={() => void confirmReopenTask()}
        title="Reopen follow-up task"
        message="This returns the task to the open list and clears the completed date and person."
        confirmText="Reopen"
        variant="warning"
        loading={reopeningTask}
      />
    </div>
  );
}
