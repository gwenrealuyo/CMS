"use client";

import { useEffect, useMemo, useState } from "react";
import Button from "@/src/components/ui/Button";
import Modal from "@/src/components/ui/Modal";
import ScalableSelect, {
  type SelectOption,
} from "@/src/components/ui/ScalableSelect";
import { useAuth } from "@/src/contexts/AuthContext";
import { clustersApi, evangelismApi } from "@/src/lib/api";
import { getLocalTodayDateString } from "@/src/lib/date";
import type { FollowUpTask, VisitorFollowUpCase } from "@/src/types/evangelism";

export type CompleteFollowUpTaskPayload = {
  completed_date: string;
  completed_by_id: number | string;
  remarks?: string;
  notes?: string;
};

type Props = {
  open: boolean;
  task: FollowUpTask | null;
  caseRow: VisitorFollowUpCase | null;
  visitorLabel: string;
  saving?: boolean;
  mode?: "complete" | "edit";
  onClose: () => void;
  onConfirm: (payload: CompleteFollowUpTaskPayload) => void | Promise<void>;
  onReopen?: () => void;
  onDelete?: () => void;
};

type PersonLike = {
  id?: number | string;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

function personLabel(person: PersonLike): string {
  const full = (person.full_name || "").trim();
  if (full) return full;
  const joined = [person.first_name, person.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (joined) return joined;
  return person.id != null ? `Person #${person.id}` : "Unknown";
}

function sortLabel(a: SelectOption, b: SelectOption): number {
  return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
}

function taskTypeLabel(task: FollowUpTask): string {
  if (task.task_type === "OTHER" && task.custom_label) {
    return task.custom_label;
  }
  return task.task_type_display || task.task_type;
}

const FIELD_CLASS =
  "h-11 w-full rounded-md border border-gray-300 bg-white px-3 text-sm shadow-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-ring";

export default function CompleteFollowUpTaskModal({
  open,
  task,
  caseRow,
  visitorLabel,
  saving = false,
  mode = "complete",
  onClose,
  onConfirm,
  onReopen,
  onDelete,
}: Props) {
  const isEdit = mode === "edit";
  const { user } = useAuth();
  const [completedDate, setCompletedDate] = useState(getLocalTodayDateString());
  const [completedById, setCompletedById] = useState("");
  const [remarks, setRemarks] = useState("");
  const [clusterPeople, setClusterPeople] = useState<PersonLike[]>([]);
  const [groupPeople, setGroupPeople] = useState<PersonLike[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);

  useEffect(() => {
    if (!open || !task || !caseRow) {
      setClusterPeople([]);
      setGroupPeople([]);
      setLoadingMembers(false);
      return;
    }

    const prospect = caseRow.prospect;
    const clusterIds = Array.from(
      new Set(
        [prospect?.inviter_cluster?.id, prospect?.endorsed_cluster?.id].filter(
          (id): id is number => id != null && Number.isFinite(Number(id)),
        ),
      ),
    );
    const groupId =
      prospect?.evangelism_group_id ?? prospect?.evangelism_group?.id ?? null;

    let cancelled = false;
    setLoadingMembers(true);

    void (async () => {
      try {
        const [clusterResults, groupResult] = await Promise.all([
          Promise.all(
            clusterIds.map((id) =>
              clustersApi
                .getById(id)
                .then((res) => res.data)
                .catch(() => null),
            ),
          ),
          groupId != null && groupId !== ""
            ? evangelismApi
                .getGroup(groupId)
                .then((res) => res.data)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;

        const clusterMembers: PersonLike[] = [];
        const seenCluster = new Set<string>();
        for (const cluster of clusterResults) {
          for (const member of cluster?.members_details || []) {
            const key = String(member.id);
            if (seenCluster.has(key)) continue;
            seenCluster.add(key);
            clusterMembers.push(member);
          }
        }
        setClusterPeople(clusterMembers);
        setGroupPeople((groupResult?.members || []) as PersonLike[]);
      } finally {
        if (!cancelled) setLoadingMembers(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, task?.id, caseRow?.id]);

  const completerOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: SelectOption[] = [];

    const SECTION_STYLES = {
      Assigned: "border-amber-200 bg-amber-100 text-amber-900",
      Cluster: "border-sky-200 bg-sky-100 text-sky-900",
      "Evangelism group": "border-emerald-200 bg-emerald-100 text-emerald-900",
    } as const;

    const pushPerson = (
      person: PersonLike | null | undefined,
      section: keyof typeof SECTION_STYLES,
    ) => {
      if (person?.id == null) return;
      const key = String(person.id);
      if (seen.has(key)) return;
      seen.add(key);
      options.push({
        value: key,
        label: personLabel(person),
        section,
        sectionClassName: SECTION_STYLES[section],
      });
    };

    pushPerson(task?.assigned_to, "Assigned");
    pushPerson(caseRow?.assigned_to, "Assigned");
    pushPerson(task?.completed_by, "Assigned");

    const clusterOpts: SelectOption[] = [];
    for (const person of clusterPeople) {
      if (person?.id == null) continue;
      const key = String(person.id);
      if (seen.has(key)) continue;
      seen.add(key);
      clusterOpts.push({
        value: key,
        label: personLabel(person),
        section: "Cluster",
        sectionClassName: SECTION_STYLES.Cluster,
      });
    }
    clusterOpts.sort(sortLabel);
    options.push(...clusterOpts);

    const groupOpts: SelectOption[] = [];
    for (const person of groupPeople) {
      if (person?.id == null) continue;
      const key = String(person.id);
      if (seen.has(key)) continue;
      seen.add(key);
      groupOpts.push({
        value: key,
        label: personLabel(person),
        section: "Evangelism group",
        sectionClassName: SECTION_STYLES["Evangelism group"],
      });
    }
    groupOpts.sort(sortLabel);
    options.push(...groupOpts);

    if (options.length === 0 && user?.id != null) {
      pushPerson(user, "Assigned");
    }

    return options;
  }, [
    task?.assigned_to,
    task?.completed_by,
    caseRow?.assigned_to,
    clusterPeople,
    groupPeople,
    user,
  ]);

  useEffect(() => {
    if (!open || !task) return;
    if (isEdit) {
      setCompletedDate(
        (task.completed_date || "").slice(0, 10) || getLocalTodayDateString(),
      );
      setRemarks(task.notes || "");
      const editId =
        task.completed_by?.id != null
          ? String(task.completed_by.id)
          : task.assigned_to?.id != null
            ? String(task.assigned_to.id)
            : caseRow?.assigned_to?.id != null
              ? String(caseRow.assigned_to.id)
              : user?.id != null
                ? String(user.id)
                : "";
      setCompletedById(editId);
      return;
    }
    setCompletedDate(getLocalTodayDateString());
    setRemarks("");
    const defaultId =
      task.assigned_to?.id != null
        ? String(task.assigned_to.id)
        : caseRow?.assigned_to?.id != null
          ? String(caseRow.assigned_to.id)
          : user?.id != null
            ? String(user.id)
            : "";
    setCompletedById(defaultId);
  }, [
    open,
    isEdit,
    task?.id,
    task?.completed_date,
    task?.notes,
    task?.completed_by?.id,
    task?.assigned_to?.id,
    caseRow?.assigned_to?.id,
    user?.id,
  ]);

  useEffect(() => {
    if (!open || !task) return;
    if (
      completedById &&
      completerOptions.some((o) => o.value === completedById)
    ) {
      return;
    }
    const fallback =
      task.assigned_to?.id != null
        ? String(task.assigned_to.id)
        : caseRow?.assigned_to?.id != null
          ? String(caseRow.assigned_to.id)
          : completerOptions[0]?.value || "";
    if (fallback) setCompletedById(fallback);
  }, [
    open,
    task?.id,
    completedById,
    completerOptions,
    task?.assigned_to?.id,
    caseRow?.assigned_to?.id,
  ]);

  if (!task) return null;

  const canSubmit =
    Boolean(completedDate && completedById) && !saving && !loadingMembers;

  return (
    <Modal
      isOpen={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={isEdit ? "Edit completion" : "Complete follow-up task"}
      className="max-w-lg"
      closeOnOutsideClick={!saving}
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          <span className="font-medium text-slate-900">{visitorLabel}</span>
          <span className="mx-1.5 text-slate-400">·</span>
          {taskTypeLabel(task)}
          <span className="mx-1.5 text-slate-400">·</span>
          Due {task.due_date}
        </p>

        {!isEdit && task.notes ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
            <div className="mb-0.5 text-xs font-medium uppercase tracking-wide text-slate-500">
              Existing notes
            </div>
            <div className="whitespace-pre-wrap">{task.notes}</div>
          </div>
        ) : null}

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">
            Date done
          </span>
          <input
            type="date"
            value={completedDate}
            max={getLocalTodayDateString()}
            onChange={(e) => setCompletedDate(e.target.value)}
            className={FIELD_CLASS}
            required
            disabled={saving}
          />
        </label>

        <div className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">
            Completed by
          </span>
          <ScalableSelect
            value={completedById}
            onChange={setCompletedById}
            showSearch={completerOptions.length > 8}
            loading={loadingMembers}
            options={completerOptions}
            placeholder="Select who completed this"
            disabled={
              saving || (!loadingMembers && completerOptions.length === 0)
            }
            triggerClassName="!h-auto py-2.5"
            maxHeight={280}
          />
        </div>

        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">
            {isEdit ? "Notes" : "Remarks"}{" "}
            <span className="font-normal text-slate-500">(optional)</span>
          </span>
          <textarea
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            rows={3}
            placeholder="Outcome, notes from the call or visit…"
            className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-ring"
            disabled={saving}
          />
        </label>

        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          {isEdit && (onReopen || onDelete) ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {onReopen ? (
                <button
                  type="button"
                  onClick={onReopen}
                  disabled={saving}
                  className="min-h-[44px] text-left text-sm font-medium text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0"
                >
                  Reopen task
                </button>
              ) : null}
              {onDelete ? (
                <button
                  type="button"
                  onClick={onDelete}
                  disabled={saving}
                  className="min-h-[44px] text-left text-sm font-medium text-red-700 underline-offset-2 hover:text-red-900 hover:underline disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0"
                >
                  Delete task
                </button>
              ) : null}
            </div>
          ) : (
            <span className="hidden sm:block" />
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => {
                if (!canSubmit) return;
                void onConfirm({
                  completed_date: completedDate,
                  completed_by_id: completedById,
                  remarks: isEdit ? undefined : remarks.trim() || undefined,
                  notes: isEdit ? remarks.trim() : undefined,
                });
              }}
            >
              {saving ? "Saving…" : isEdit ? "Save changes" : "Mark complete"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
