import React, { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import Modal from "@/src/components/ui/Modal";
import Button from "@/src/components/ui/Button";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import { ministryDutiesApi } from "@/src/lib/api";
import { extractApiError } from "@/src/hooks/useMinistrySchedule";
import {
  DutyAssignment,
  DutyAssignmentInput,
  DutyAvailabilityRow,
  MinistryDuty,
  MinistryPosition,
} from "@/src/types/ministry";
import ScheduleWarningList from "./ScheduleWarningList";
import {
  ASSIGNMENT_STATUS_LABEL,
  AVAILABILITY_CLASS,
  AVAILABILITY_LABEL,
  formatDutyDate,
  formatDutyWindow,
} from "./scheduleFormat";

interface AssignMemberModalProps {
  isOpen: boolean;
  duty: MinistryDuty | null;
  positions?: MinistryPosition[];
  onClose: () => void;
  onAssign: (payload: DutyAssignmentInput) => Promise<DutyAssignment>;
  /** Opens preview flow; parent handles confirm. */
  onRandomFill?: (dutyId: number) => void | Promise<void>;
}

const CUSTOM_POSITION = "__custom__";

export default function AssignMemberModal({
  isOpen,
  duty,
  positions = [],
  onClose,
  onAssign,
  onRandomFill,
}: AssignMemberModalProps) {
  const [rows, setRows] = useState<DutyAvailabilityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [positionSelect, setPositionSelect] = useState("");
  const [customPosition, setCustomPosition] = useState("");
  const [pending, setPending] = useState<DutyAvailabilityRow | null>(null);
  const [overrideNote, setOverrideNote] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [filling, setFilling] = useState(false);

  const positionById = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of positions) map.set(p.id, p.name);
    return map;
  }, [positions]);

  const resolvedPosition = useMemo(() => {
    if (positionSelect === CUSTOM_POSITION) return customPosition.trim();
    if (positionSelect) return positionSelect;
    return "";
  }, [positionSelect, customPosition]);

  const load = useCallback(async () => {
    if (!duty) return;
    setLoading(true);
    try {
      const res = await ministryDutiesApi.availability(duty.id);
      setRows(res.data);
    } catch (err) {
      toast.error(extractApiError(err, "Failed to load availability"));
    } finally {
      setLoading(false);
    }
  }, [duty]);

  useEffect(() => {
    if (!isOpen || !duty) return;
    const dutyName = duty.position_name || "";
    if (dutyName && positions.some((p) => p.name === dutyName)) {
      setPositionSelect(dutyName);
      setCustomPosition("");
    } else if (dutyName) {
      setPositionSelect(CUSTOM_POSITION);
      setCustomPosition(dutyName);
    } else {
      setPositionSelect("");
      setCustomPosition("");
    }
    setPending(null);
    setOverrideNote("");
    load();
  }, [isOpen, duty, positions, load]);

  const doAssign = async (row: DutyAvailabilityRow, acknowledged: boolean) => {
    if (!duty) return;
    setSavingId(row.member_id);
    try {
      const created = await onAssign({
        duty: duty.id,
        member_id: row.member_id,
        position: resolvedPosition || undefined,
        conflict_acknowledged: acknowledged,
        override_note: acknowledged ? overrideNote.trim() : undefined,
      });
      if (created.warnings.length && !acknowledged) {
        toast(
          `${row.member_name} assigned with ${created.warnings.length} scheduling warning(s).`,
        );
      } else {
        toast.success(`${row.member_name} assigned.`);
      }
      setPending(null);
      setOverrideNote("");
      await load();
    } catch (err) {
      toast.error(extractApiError(err, "Failed to assign member"));
    } finally {
      setSavingId(null);
    }
  };

  const handlePick = (row: DutyAvailabilityRow) => {
    if (row.state === "free") {
      doAssign(row, false);
    } else {
      setPending(row);
    }
  };

  const filled = duty?.filled_count ?? 0;

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Assign Members"
        className="md:max-w-xl"
      >
        {duty && (
          <div className="space-y-3">
            <div className="rounded-md bg-gray-50 border border-gray-200 p-3">
              <p className="text-sm font-medium text-gray-900">
                {duty.title || duty.event_title || "Duty"}
              </p>
              <p className="text-xs text-gray-600">
                {formatDutyDate(duty.call_time)} ·{" "}
                {formatDutyWindow(duty.call_time, duty.release_time)}
              </p>
              <p className="text-xs text-gray-600 mt-0.5">
                {filled} of {duty.slots_needed} filled
                {duty.position_name ? ` · ${duty.position_name}` : ""}
              </p>
            </div>
            {onRandomFill && (
              <div className="flex justify-end">
                <Button
                  variant="tertiary"
                  className="!px-3 !py-1.5 text-xs"
                  disabled={filling || filled >= duty.slots_needed}
                  onClick={async () => {
                    setFilling(true);
                    try {
                      await onRandomFill(duty.id);
                    } catch (err) {
                      toast.error(extractApiError(err, "Random fill failed"));
                    } finally {
                      setFilling(false);
                    }
                  }}
                >
                  {filling ? "Loading…" : "Fill randomly"}
                </Button>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Position (optional)
              </label>
              {positions.length > 0 ? (
                <div className="space-y-2">
                  <select
                    className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                    value={positionSelect}
                    onChange={(e) => setPositionSelect(e.target.value)}
                  >
                    <option value="">Any / none</option>
                    {positions.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                    <option value={CUSTOM_POSITION}>Custom…</option>
                  </select>
                  {positionSelect === CUSTOM_POSITION && (
                    <input
                      className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                      value={customPosition}
                      onChange={(e) => setCustomPosition(e.target.value)}
                      placeholder="e.g. Keyboard, Door 1"
                    />
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {positions.map((p) => {
                      const on = positionSelect === p.name;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setPositionSelect(p.name);
                            setCustomPosition("");
                          }}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                            on
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-gray-300 bg-white text-gray-700"
                          }`}
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <input
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                  value={customPosition}
                  onChange={(e) => {
                    setPositionSelect(CUSTOM_POSITION);
                    setCustomPosition(e.target.value);
                  }}
                  placeholder="e.g. Keyboard, Door 1"
                />
              )}
            </div>
            {loading ? (
              <div className="py-8 flex justify-center">
                <LoadingSpinner />
              </div>
            ) : rows.length === 0 ? (
              <p className="text-sm text-gray-500 italic">
                No active members on this ministry&apos;s roster.
              </p>
            ) : (
              <ul className="divide-y divide-gray-100 border border-gray-200 rounded-md max-h-[50vh] overflow-y-auto">
                {rows.map((row) => {
                  const assigned = row.assignment_id != null;
                  const allowedNames = (row.allowed_position_ids || [])
                    .map((id) => positionById.get(id))
                    .filter(Boolean) as string[];
                  return (
                    <li
                      key={row.member_id}
                      className="flex items-start justify-between gap-3 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-gray-900">
                            {row.member_name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${AVAILABILITY_CLASS[row.state]}`}
                          >
                            {AVAILABILITY_LABEL[row.state]}
                          </span>
                          {row.skills && (
                            <span className="text-[11px] text-gray-500">
                              {row.skills}
                            </span>
                          )}
                        </div>
                        {positions.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-gray-500">
                            {allowedNames.length
                              ? `Locked to: ${allowedNames.join(", ")}`
                              : "Locked to: any"}
                          </p>
                        )}
                        <div className="mt-1">
                          <ScheduleWarningList warnings={row.warnings} compact />
                        </div>
                      </div>
                      {assigned ? (
                        <span className="text-xs text-gray-500 shrink-0">
                          {row.assignment_status
                            ? ASSIGNMENT_STATUS_LABEL[row.assignment_status]
                            : "Assigned"}
                        </span>
                      ) : (
                        <Button
                          variant={row.state === "free" ? "primary" : "tertiary"}
                          className="!px-3 !py-1.5 text-xs shrink-0"
                          disabled={savingId != null}
                          onClick={() => handlePick(row)}
                        >
                          {savingId === row.member_id ? "Assigning…" : "Assign"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex justify-end pt-1">
              <Button variant="tertiary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={pending != null}
        onClose={() => setPending(null)}
        title="Scheduling Conflict"
        className="md:max-w-md"
      >
        {pending && (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              <span className="font-medium">{pending.member_name}</span> may not
              be able to serve this duty:
            </p>
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
              <ScheduleWarningList warnings={pending.warnings} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Note (optional)
              </label>
              <textarea
                rows={2}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="e.g. Coordinated with Ushers lead"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="tertiary" onClick={() => setPending(null)}>
                Cancel
              </Button>
              <Button
                disabled={savingId != null}
                onClick={() => doAssign(pending, true)}
                className="!bg-amber-600 hover:!bg-amber-700"
              >
                {savingId != null ? "Assigning…" : "Assign anyway"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
