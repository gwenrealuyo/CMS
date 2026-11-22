import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/src/components/ui/Button";
import ConfirmationModal from "@/src/components/ui/ConfirmationModal";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import { formatPersonName } from "@/src/lib/name";
import {
  extractApiError,
  useMinistrySchedule,
} from "@/src/hooks/useMinistrySchedule";
import { DutyAssignment, Ministry, MinistryDuty } from "@/src/types/ministry";
import AssignMemberModal from "./AssignMemberModal";
import DutyFormModal from "./DutyFormModal";
import GenerateDutiesModal from "./GenerateDutiesModal";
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
}

const dateInputClass =
  "rounded-md border border-gray-300 px-2 py-1.5 text-xs focus:border-primary focus:outline-none";

export default function MinistrySchedulePanel({
  ministry,
  canManage,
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
  const [assignDutyId, setAssignDutyId] = useState<number | null>(null);
  const [deleteDuty, setDeleteDuty] = useState<MinistryDuty | null>(null);
  const [removeAssignment, setRemoveAssignment] =
    useState<DutyAssignment | null>(null);
  const [busy, setBusy] = useState(false);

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
        <span>From</span>
        <input
          type="date"
          className={dateInputClass}
          value={range.date_from}
          onChange={(e) =>
            setRange((prev) => ({ ...prev, date_from: e.target.value }))
          }
        />
        <span>to</span>
        <input
          type="date"
          className={dateInputClass}
          value={range.date_to}
          onChange={(e) =>
            setRange((prev) => ({ ...prev, date_to: e.target.value }))
          }
        />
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

      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}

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
            onClose={() => setGenerateOpen(false)}
            onGenerate={async (payload) => {
              const res = await schedule.generateDuties({
                ministry: ministry.id,
                ...payload,
              });
              toast.success(
                res.created
                  ? `Created ${res.created} duties.`
                  : "No new duties; all occurrences already scheduled.",
              );
              return res.created;
            }}
          />
          <AssignMemberModal
            isOpen={assignDutyId != null}
            duty={assignDuty}
            onClose={() => setAssignDutyId(null)}
            onAssign={schedule.assignMember}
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
