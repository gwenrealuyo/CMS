import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/src/components/ui/Button";
import ConfirmationModal from "@/src/components/ui/ConfirmationModal";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import { formatPersonName } from "@/src/lib/name";
import {
  calendarMonthRange,
  extractApiError,
  useMinistrySchedule,
} from "@/src/hooks/useMinistrySchedule";
import {
  DutyAssignment,
  Ministry,
  MinistryDuty,
  RandomAssignProposal,
} from "@/src/types/ministry";
import AssignMemberModal from "./AssignMemberModal";
import DutyFormModal from "./DutyFormModal";
import GenerateDutiesModal from "./GenerateDutiesModal";
import PositionLocksPanel from "./PositionLocksPanel";
import RandomAssignPreviewModal from "./RandomAssignPreviewModal";
import RosterExceptionsPanel from "./RosterExceptionsPanel";
import ScheduleWarningList from "./ScheduleWarningList";
import {
  ASSIGNMENT_STATUS_CLASS,
  ASSIGNMENT_STATUS_LABEL,
  formatDutyDate,
  formatDutyWindow,
  localDateKey,
} from "./scheduleFormat";

interface MinistrySchedulePanelProps {
  ministry: Ministry;
  canManage: boolean;
  onMinistryRefresh?: () => void;
}

export default function MinistrySchedulePanel({
  ministry,
  canManage,
  onMinistryRefresh,
}: MinistrySchedulePanelProps) {
  const schedule = useMinistrySchedule(ministry.id);
  const {
    duties,
    swapRequests,
    range,
    setRange,
    loading,
    error,
  } = schedule;

  const [dutyFormOpen, setDutyFormOpen] = useState(false);
  const [editingDuty, setEditingDuty] = useState<MinistryDuty | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [randomPreviewOpen, setRandomPreviewOpen] = useState(false);
  const [randomProposals, setRandomProposals] = useState<
    RandomAssignProposal[]
  >([]);
  const [randomUnfilled, setRandomUnfilled] = useState(0);
  const [randomPreviewLoading, setRandomPreviewLoading] = useState(false);
  const [randomPreviewError, setRandomPreviewError] = useState<string | null>(
    null,
  );
  const [fillPreviewDutyId, setFillPreviewDutyId] = useState<number | null>(
    null,
  );
  const [randomRange, setRandomRange] = useState<{
    start_date: string;
    end_date: string;
  } | null>(null);
  const [assignDutyId, setAssignDutyId] = useState<number | null>(null);
  const [deleteDuty, setDeleteDuty] = useState<MinistryDuty | null>(null);
  const [removeAssignment, setRemoveAssignment] =
    useState<DutyAssignment | null>(null);
  const [busy, setBusy] = useState(false);
  const [newPositionName, setNewPositionName] = useState("");

  const loadRandomPreview = async (
    dates?: { start_date: string; end_date: string } | null,
  ) => {
    setRandomPreviewLoading(true);
    setRandomPreviewError(null);
    let useDates: { start_date: string; end_date: string } | undefined;
    if (dates === null) {
      setRandomRange(null);
      useDates = undefined;
    } else if (dates) {
      setRandomRange(dates);
      useDates = dates;
    } else {
      useDates = randomRange ?? undefined;
    }
    try {
      const res = await schedule.previewRandomAssign(useDates);
      setRandomProposals(res.proposals || []);
      setRandomUnfilled(res.unfilled_slots || 0);
    } catch (err) {
      setRandomProposals([]);
      setRandomPreviewError(extractApiError(err, "Failed to preview"));
    } finally {
      setRandomPreviewLoading(false);
    }
  };

  const openRandomPreview = async () => {
    setFillPreviewDutyId(null);
    setRandomPreviewOpen(true);
    await loadRandomPreview(null);
  };

  const openFillAfterGenerate = async (dates: {
    start_date: string;
    end_date: string;
  }) => {
    setGenerateOpen(false);
    setFillPreviewDutyId(null);
    setRandomPreviewOpen(true);
    await loadRandomPreview(dates);
  };

  const loadFillPreview = async (dutyId: number) => {
    setRandomPreviewLoading(true);
    setRandomPreviewError(null);
    try {
      const res = await schedule.previewRandomFill(dutyId);
      setRandomProposals(res.proposals || []);
      setRandomUnfilled(res.unfilled_slots || 0);
    } catch (err) {
      setRandomProposals([]);
      setRandomPreviewError(extractApiError(err, "Failed to preview"));
    } finally {
      setRandomPreviewLoading(false);
    }
  };

  const monthLabel = useMemo(() => {
    const [y, m] = range.date_from.split("-").map(Number);
    if (!y || !m) return "";
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });
  }, [range.date_from]);

  const shiftMonth = (delta: number) => {
    const [y, m] = range.date_from.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setRange(calendarMonthRange(d.getFullYear(), d.getMonth()));
  };

  const goThisMonth = () => {
    const now = new Date();
    setRange(calendarMonthRange(now.getFullYear(), now.getMonth()));
  };

  const distribution = useMemo(() => {
    const byMember = new Map<
      number,
      {
        id: number;
        name: string;
        count: number;
        needsAck: number;
        acknowledged: number;
      }
    >();
    for (const duty of duties) {
      for (const a of duty.assignments) {
        if (a.status !== "pending" && a.status !== "accepted") continue;
        const existing = byMember.get(a.member.id) ?? {
          id: a.member.id,
          name: formatPersonName(a.member),
          count: 0,
          needsAck: 0,
          acknowledged: 0,
        };
        existing.count += 1;
        if (a.responded_at) existing.acknowledged += 1;
        else existing.needsAck += 1;
        byMember.set(a.member.id, existing);
      }
    }
    for (const membership of ministry.memberships || []) {
      if (!membership.is_active) continue;
      if (byMember.has(membership.member.id)) continue;
      byMember.set(membership.member.id, {
        id: membership.member.id,
        name: formatPersonName(membership.member),
        count: 0,
        needsAck: 0,
        acknowledged: 0,
      });
    }
    return Array.from(byMember.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
  }, [duties, ministry.memberships]);

  const monthOpenSlots = useMemo(
    () =>
      duties.reduce(
        (sum, duty) =>
          sum + Math.max(0, duty.slots_needed - duty.filled_count),
        0,
      ),
    [duties],
  );

  const assignDuty = useMemo(
    () => duties.find((d) => d.id === assignDutyId) ?? null,
    [duties, assignDutyId],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, MinistryDuty[]>();
    for (const duty of duties) {
      const key = localDateKey(duty.call_time);
      const list = map.get(key) ?? [];
      list.push(duty);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [duties]);

  const handleApproveSwap = async (id: number) => {
    try {
      const res = await schedule.approveSwap(id);
      if (res.warnings.length) {
        toast(
          `Swap approved. Replacement has ${res.warnings.length} scheduling warning(s).`,
        );
      } else {
        toast.success("Swap approved.");
      }
    } catch (err) {
      toast.error(extractApiError(err, "Failed to approve swap"));
    }
  };

  const handleRejectSwap = async (id: number) => {
    try {
      await schedule.rejectSwap(id);
      toast.success("Swap request rejected.");
    } catch (err) {
      toast.error(extractApiError(err, "Failed to reject swap"));
    }
  };

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-3">
        <h3 className="text-sm font-semibold text-gray-900">Duty Schedule</h3>
        {canManage && (
          <div className="flex gap-2 flex-wrap">
            <Button
              variant="tertiary"
              className="!px-3 !py-1.5 text-xs"
              onClick={openRandomPreview}
            >
              Random assign
            </Button>
            <Button
              variant="tertiary"
              className="!px-3 !py-1.5 text-xs"
              onClick={() => setGenerateOpen(true)}
            >
              Generate from event
            </Button>
            <Button
              className="!px-3 !py-1.5 text-xs"
              onClick={() => {
                setEditingDuty(null);
                setDutyFormOpen(true);
              }}
            >
              Add duty
            </Button>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 flex-wrap mb-3 text-xs text-gray-600">
        <Button
          variant="tertiary"
          className="!px-2 !py-1 text-xs"
          onClick={() => shiftMonth(-1)}
        >
          Prev
        </Button>
        <span className="min-w-[8.5rem] text-center text-sm font-medium text-gray-900">
          {monthLabel}
        </span>
        <Button
          variant="tertiary"
          className="!px-2 !py-1 text-xs"
          onClick={() => shiftMonth(1)}
        >
          Next
        </Button>
        <Button
          variant="tertiary"
          className="!px-2 !py-1 text-xs"
          onClick={goThisMonth}
        >
          This month
        </Button>
      </div>

      {canManage && swapRequests.length > 0 && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3">
          <p className="text-xs font-semibold text-amber-900 mb-2">
            Open swap requests ({swapRequests.length})
          </p>
          <ul className="space-y-2">
            {swapRequests.map((swap) => {
              const detail = swap.assignment_detail;
              return (
                <li
                  key={swap.id}
                  className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="text-xs text-gray-800">
                    <span className="font-medium">
                      {formatPersonName(swap.requested_by)}
                    </span>{" "}
                    · {formatDutyDate(detail.call_time)}{" "}
                    {formatDutyWindow(detail.call_time, detail.release_time)}
                    {swap.proposed_replacement && (
                      <>
                        {" "}
                        → proposes{" "}
                        <span className="font-medium">
                          {formatPersonName(swap.proposed_replacement)}
                        </span>
                      </>
                    )}
                    {swap.reason && (
                      <p className="text-gray-600 mt-0.5">“{swap.reason}”</p>
                    )}
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <Button
                      variant="tertiary"
                      className="!px-3 !py-1 text-xs"
                      onClick={() => handleRejectSwap(swap.id)}
                    >
                      Reject
                    </Button>
                    <Button
                      className="!px-3 !py-1 text-xs"
                      onClick={() => handleApproveSwap(swap.id)}
                    >
                      Approve
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {canManage && (
        <div className="mb-3 rounded-md border border-gray-200 bg-gray-50 p-3">
          <p className="text-xs font-semibold text-gray-800 mb-1">Positions</p>
          <p className="text-[11px] text-gray-500 mb-2">
            Lock roster members to positions like Pre-service or Post-service.
            Empty allow-list means any position.
          </p>
          {schedule.positions.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 mb-2">
              {schedule.positions.map((p) => (
                <li
                  key={p.id}
                  className="inline-flex items-center gap-1 rounded-full bg-white border border-gray-200 px-2 py-0.5 text-[11px]"
                >
                  {p.name}
                  <button
                    type="button"
                    className="text-red-500 hover:underline"
                    onClick={async () => {
                      try {
                        await schedule.deletePosition(p.id);
                      } catch (err) {
                        toast.error(extractApiError(err, "Failed to delete position"));
                      }
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newPositionName.trim()) return;
              try {
                await schedule.createPosition({ name: newPositionName.trim() });
                setNewPositionName("");
                toast.success("Position added.");
              } catch (err) {
                toast.error(extractApiError(err, "Failed to add position"));
              }
            }}
          >
            <input
              className="flex-1 rounded-md border border-gray-300 px-2 py-1 text-xs"
              placeholder="New position name"
              value={newPositionName}
              onChange={(e) => setNewPositionName(e.target.value)}
            />
            <Button type="submit" className="!px-2.5 !py-1 text-xs">
              Add
            </Button>
          </form>
        </div>
      )}

      {canManage && (
        <>
          <PositionLocksPanel
            ministry={ministry}
            positions={schedule.positions}
            onUpdated={onMinistryRefresh}
          />
          <RosterExceptionsPanel ministry={ministry} />
        </>
      )}

      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}

      {distribution.length > 0 && (
        <div className="mb-3 rounded-md border border-gray-200 overflow-hidden">
          <p className="text-xs font-semibold text-gray-800 px-3 py-2 bg-gray-50 border-b border-gray-200">
            {monthLabel} distribution
          </p>
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white">
                <tr className="text-left text-[11px] text-gray-500">
                  <th className="px-3 py-1.5 font-medium">Member</th>
                  <th className="px-3 py-1.5 font-medium text-right">Duties</th>
                  <th className="px-3 py-1.5 font-medium text-right">Ack</th>
                </tr>
              </thead>
              <tbody>
                {distribution.map((row) => (
                  <tr key={row.id} className="border-t border-gray-100">
                    <td className="px-3 py-1.5 text-gray-900">{row.name}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-gray-800">
                      {row.count}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {row.count === 0 ? (
                        <span className="text-gray-400">—</span>
                      ) : row.needsAck > 0 ? (
                        <span className="text-amber-700">
                          {row.acknowledged}/{row.count}
                        </span>
                      ) : (
                        <span className="text-sky-800">
                          {row.acknowledged}/{row.count}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loading && duties.length === 0 ? (
        <div className="py-6 flex justify-center">
          <LoadingSpinner />
        </div>
      ) : duties.length === 0 ? (
        <p className="text-sm text-gray-500 italic">
          No duties scheduled in this range.
        </p>
      ) : (
        <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1">
          {grouped.map(([day, dayDuties]) => (
            <div key={day}>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">
                {formatDutyDate(dayDuties[0].call_time)}
              </p>
              <div className="space-y-2">
                {dayDuties.map((duty) => {
                  const open = Math.max(0, duty.slots_needed - duty.filled_count);
                  return (
                    <div
                      key={duty.id}
                      className="rounded-lg border border-gray-200 bg-gray-50 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900 truncate">
                            {duty.title || duty.event_title || "Duty"}
                            {duty.position_name ? (
                              <span className="ml-1.5 text-[10px] font-medium text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                                {duty.position_name}
                              </span>
                            ) : null}
                          </p>
                          <p className="text-xs text-gray-600">
                            Call {formatDutyWindow(duty.call_time, duty.release_time)}
                          </p>
                          <p
                            className={`text-xs mt-0.5 ${
                              open > 0 ? "text-amber-700" : "text-green-700"
                            }`}
                          >
                            {duty.filled_count} of {duty.slots_needed} filled
                            {open > 0 ? ` · ${open} open` : ""}
                          </p>
                        </div>
                        {canManage && (
                          <div className="flex gap-1 shrink-0">
                            <Button
                              className="!px-2.5 !py-1 text-xs"
                              onClick={() => setAssignDutyId(duty.id)}
                            >
                              Assign
                            </Button>
                            <Button
                              variant="tertiary"
                              className="!px-2.5 !py-1 text-xs"
                              onClick={() => {
                                setEditingDuty(duty);
                                setDutyFormOpen(true);
                              }}
                            >
                              Edit
                            </Button>
                            <Button
                              variant="tertiary"
                              className="!px-2.5 !py-1 text-xs !text-red-600"
                              onClick={() => setDeleteDuty(duty)}
                            >
                              Delete
                            </Button>
                          </div>
                        )}
                      </div>
                      {duty.assignments.length > 0 && (
                        <ul className="mt-2 space-y-1.5">
                          {duty.assignments.map((a) => (
                            <li
                              key={a.id}
                              className="rounded-md bg-white border border-gray-200 px-2.5 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                  <span className="text-xs font-medium text-gray-900 truncate">
                                    {formatPersonName(a.member)}
                                  </span>
                                  {a.position && (
                                    <span className="text-[11px] text-gray-500">
                                      {a.position}
                                    </span>
                                  )}
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${ASSIGNMENT_STATUS_CLASS[a.status]}`}
                                  >
                                    {ASSIGNMENT_STATUS_LABEL[a.status]}
                                  </span>
                                  {(a.status === "pending" ||
                                    a.status === "accepted") &&
                                    (a.responded_at ? (
                                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-sky-100 text-sky-800">
                                        Acknowledged
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-amber-100 text-amber-800">
                                        Needs ack
                                      </span>
                                    ))}
                                </div>
                                {canManage && (
                                  <button
                                    type="button"
                                    className="text-[11px] text-red-600 hover:underline shrink-0"
                                    onClick={() => setRemoveAssignment(a)}
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                              {a.warnings.length > 0 && (
                                <div className="mt-1">
                                  <ScheduleWarningList warnings={a.warnings} compact />
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {canManage && (
        <>
          <DutyFormModal
            isOpen={dutyFormOpen}
            ministryId={ministry.id}
            duty={editingDuty}
            positions={schedule.positions}
            onClose={() => {
              setDutyFormOpen(false);
              setEditingDuty(null);
            }}
            onSubmit={async (payload) => {
              if (editingDuty) {
                await schedule.updateDuty(editingDuty.id, payload);
                toast.success("Duty updated.");
              } else {
                await schedule.createDuty(payload);
                toast.success("Duty added.");
              }
            }}
          />
          <GenerateDutiesModal
            isOpen={generateOpen}
            ministry={ministry}
            positions={schedule.positions}
            monthLabel={monthLabel}
            distribution={distribution}
            monthOpenSlots={monthOpenSlots}
            onClose={() => setGenerateOpen(false)}
            onFillRandomly={openFillAfterGenerate}
            onGenerate={async (payload) => {
              const res = await schedule.generateDuties({
                ministry: ministry.id,
                ...payload,
              });
              const [y, m] = payload.start_date.split("-").map(Number);
              if (y && m) {
                const next = calendarMonthRange(y, m - 1);
                if (next.date_from !== range.date_from) setRange(next);
              }
              const createdOpenSlots = (res.duties || []).reduce(
                (sum, duty) =>
                  sum + Math.max(0, duty.slots_needed - duty.filled_count),
                0,
              );
              return { created: res.created, createdOpenSlots };
            }}
          />
          <AssignMemberModal
            isOpen={assignDutyId != null}
            duty={assignDuty}
            positions={schedule.positions}
            onClose={() => setAssignDutyId(null)}
            onAssign={schedule.assignMember}
            onRandomFill={async (dutyId) => {
              setAssignDutyId(null);
              setFillPreviewDutyId(dutyId);
              setRandomPreviewOpen(true);
              await loadFillPreview(dutyId);
            }}
          />
          <RandomAssignPreviewModal
            isOpen={randomPreviewOpen}
            title={
              fillPreviewDutyId != null
                ? "Fill randomly — preview"
                : "Random assign — preview"
            }
            loading={randomPreviewLoading}
            confirming={busy}
            proposals={randomProposals}
            unfilledSlots={randomUnfilled}
            error={randomPreviewError}
            onClose={() => {
              setRandomPreviewOpen(false);
              setFillPreviewDutyId(null);
              setRandomRange(null);
              setRandomProposals([]);
              setRandomPreviewError(null);
            }}
            onReshuffle={() =>
              fillPreviewDutyId != null
                ? loadFillPreview(fillPreviewDutyId)
                : loadRandomPreview()
            }
            onConfirm={async (selected) => {
              setBusy(true);
              try {
                const res =
                  fillPreviewDutyId != null
                    ? await schedule.commitRandomFill(
                        fillPreviewDutyId,
                        selected,
                      )
                    : await schedule.commitRandomAssign(
                        selected,
                        randomRange ?? undefined,
                      );
                toast.success(
                  res.assigned
                    ? `Assigned ${res.assigned}.${
                        res.skipped_proposals
                          ? ` ${res.skipped_proposals} skipped.`
                          : ""
                      }`
                    : "No assignments were created.",
                );
                setRandomPreviewOpen(false);
                setFillPreviewDutyId(null);
                setRandomRange(null);
                setRandomProposals([]);
              } catch (err) {
                toast.error(extractApiError(err, "Random assign failed"));
              } finally {
                setBusy(false);
              }
            }}
          />
          <ConfirmationModal
            isOpen={deleteDuty != null}
            onClose={() => setDeleteDuty(null)}
            title="Delete duty"
            message="This removes the duty and all of its assignments."
            confirmText="Delete"
            loading={busy}
            zIndex={80}
            onConfirm={async () => {
              if (!deleteDuty) return;
              setBusy(true);
              try {
                await schedule.deleteDuty(deleteDuty.id);
                toast.success("Duty deleted.");
                setDeleteDuty(null);
              } catch (err) {
                toast.error(extractApiError(err, "Failed to delete duty"));
              } finally {
                setBusy(false);
              }
            }}
          />
          <ConfirmationModal
            isOpen={removeAssignment != null}
            onClose={() => setRemoveAssignment(null)}
            title="Remove assignment"
            message={
              removeAssignment
                ? `Remove ${formatPersonName(removeAssignment.member)} from this duty?`
                : ""
            }
            confirmText="Remove"
            loading={busy}
            zIndex={80}
            onConfirm={async () => {
              if (!removeAssignment) return;
              setBusy(true);
              try {
                await schedule.removeAssignment(removeAssignment.id);
                setRemoveAssignment(null);
              } catch (err) {
                toast.error(extractApiError(err, "Failed to remove assignment"));
              } finally {
                setBusy(false);
              }
            }}
          />
        </>
      )}
    </div>
  );
}
