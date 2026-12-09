import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/src/components/ui/Button";
import ScalableSelect from "@/src/components/ui/ScalableSelect";
import { ministryMembersApi } from "@/src/lib/api";
import { extractApiError } from "@/src/hooks/useMinistrySchedule";
import { formatPersonName } from "@/src/lib/name";
import { Ministry, MinistryPosition } from "@/src/types/ministry";

interface PositionLocksPanelProps {
  ministry: Ministry;
  positions: MinistryPosition[];
  onUpdated?: () => void;
}

export default function PositionLocksPanel({
  ministry,
  positions,
  onUpdated,
}: PositionLocksPanelProps) {
  const members = useMemo(
    () => (ministry.memberships || []).filter((m) => m.is_active),
    [ministry.memberships],
  );
  const memberOptions = useMemo(
    () =>
      members.map((m) => ({
        value: String(m.member.id),
        label: `${formatPersonName(m.member)}${
          (m.allowed_positions || []).length
            ? ` (${m.allowed_positions!.map((p) => p.name).join(", ")})`
            : ""
        }`,
      })),
    [members],
  );
  const [memberId, setMemberId] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  if (!positions.length || !members.length) return null;

  const pickMember = (id: string) => {
    setMemberId(id);
    const membership = members.find((m) => String(m.member.id) === id);
    setSelected((membership?.allowed_positions || []).map((p) => p.id));
  };

  const toggle = (positionId: number) => {
    setSelected((prev) =>
      prev.includes(positionId)
        ? prev.filter((id) => id !== positionId)
        : [...prev, positionId],
    );
  };

  const save = async () => {
    const membership = members.find((m) => String(m.member.id) === memberId);
    if (!membership) return;
    setSaving(true);
    try {
      await ministryMembersApi.update(membership.id, {
        allowed_position_ids: selected,
      });
      toast.success("Position locks saved.");
      onUpdated?.();
    } catch (err) {
      toast.error(extractApiError(err, "Failed to save locks"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-3 rounded-md border border-gray-200 bg-gray-50 p-3">
      <p className="text-xs font-semibold text-gray-800 mb-1">Position locks</p>
      <p className="text-[11px] text-gray-500 mb-2">
        Leave none selected to allow any position. Selecting locks the member
        to those positions only.
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label className="block text-[11px] font-medium text-gray-700 mb-1">
            Member
          </label>
          <ScalableSelect
            options={memberOptions}
            value={memberId}
            onChange={pickMember}
            placeholder="Select member"
            searchPlaceholder="Search members…"
            emptyMessage="No matching members"
            className="w-full"
            triggerClassName="!h-auto px-2 py-1.5 text-xs shadow-none"
            showSearch
          />
        </div>
        <Button
          className="!px-3 !py-1.5 text-xs"
          disabled={!memberId || saving}
          onClick={save}
        >
          {saving ? "Saving…" : "Save locks"}
        </Button>
      </div>
      {memberId && (
        <div className="mt-2 flex flex-wrap gap-2">
          {positions.map((p) => {
            const on = selected.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id)}
                className={`rounded-full border px-2.5 py-1 text-[11px] ${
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
      )}
    </div>
  );
}
