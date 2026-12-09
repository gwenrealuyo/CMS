import React, { useEffect, useMemo, useState } from "react";
import Modal from "@/src/components/ui/Modal";
import Button from "@/src/components/ui/Button";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import { RandomAssignProposal } from "@/src/types/ministry";
import { formatDutyDate, formatDutyWindow } from "./scheduleFormat";

interface RandomAssignPreviewModalProps {
  isOpen: boolean;
  title?: string;
  loading?: boolean;
  confirming?: boolean;
  proposals: RandomAssignProposal[];
  unfilledSlots?: number;
  error?: string | null;
  onClose: () => void;
  onReshuffle?: () => void;
  onConfirm: (
    selected: Array<Pick<RandomAssignProposal, "duty_id" | "member_id">>,
  ) => void;
}

function proposalKey(p: Pick<RandomAssignProposal, "duty_id" | "member_id">) {
  return `${p.duty_id}:${p.member_id}`;
}

export default function RandomAssignPreviewModal({
  isOpen,
  title = "Random assign preview",
  loading = false,
  confirming = false,
  proposals,
  unfilledSlots = 0,
  error = null,
  onClose,
  onReshuffle,
  onConfirm,
}: RandomAssignPreviewModalProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!isOpen) return;
    setSelected(new Set(proposals.map(proposalKey)));
  }, [isOpen, proposals]);

  const selectedCount = selected.size;
  const rows = useMemo(() => proposals, [proposals]);

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(rows.map(proposalKey)));
  const clearAll = () => setSelected(new Set());

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} className="md:max-w-lg">
      <div className="space-y-3">
        <p className="text-xs text-gray-600">
          Review who would be assigned. Uncheck anyone to skip them, then
          confirm. Reshuffle runs the fair random pick again.
        </p>
        {loading ? (
          <div className="py-10 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-gray-500 italic">
            No free members available for open slots
            {unfilledSlots ? ` (${unfilledSlots} still open)` : ""}.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-gray-700">
                {selectedCount} of {rows.length} selected
                {unfilledSlots > 0
                  ? ` · ${unfilledSlots} slot(s) still unfilled`
                  : ""}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="text-[11px] text-primary hover:underline"
                  onClick={selectAll}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="text-[11px] text-gray-600 hover:underline"
                  onClick={clearAll}
                >
                  Clear
                </button>
              </div>
            </div>
            <ul className="max-h-[50vh] overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-md">
              {rows.map((p) => {
                const key = proposalKey(p);
                const on = selected.has(key);
                return (
                  <li key={key} className="flex items-start gap-2.5 p-2.5">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={on}
                      onChange={() => toggle(key)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900 truncate">
                        {p.member_name}
                        {p.position ? (
                          <span className="ml-1.5 text-[11px] font-normal text-gray-500">
                            · {p.position}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-gray-700 truncate">
                        {p.duty_title}
                      </p>
                      <p className="text-[11px] text-gray-500">
                        {formatDutyDate(p.call_time)} ·{" "}
                        {formatDutyWindow(p.call_time, p.release_time)}
                        {" · "}
                        {p.assignment_count} other dut
                        {p.assignment_count === 1 ? "y" : "ies"} this month
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="tertiary" onClick={onClose} disabled={confirming}>
            Cancel
          </Button>
          {onReshuffle && (
            <Button
              variant="tertiary"
              onClick={onReshuffle}
              disabled={loading || confirming}
            >
              Reshuffle
            </Button>
          )}
          <Button
            disabled={loading || confirming || selectedCount === 0}
            onClick={() =>
              onConfirm(
                rows
                  .filter((p) => selected.has(proposalKey(p)))
                  .map((p) => ({
                    duty_id: p.duty_id,
                    member_id: p.member_id,
                  })),
              )
            }
          >
            {confirming
              ? "Assigning…"
              : `Assign ${selectedCount || ""}`.trim()}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
