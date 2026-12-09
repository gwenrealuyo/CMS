import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/src/components/ui/Button";
import ScalableSelect from "@/src/components/ui/ScalableSelect";
import { dutyExceptionsApi, memberBlackoutsApi } from "@/src/lib/api";
import { extractApiError } from "@/src/hooks/useMinistrySchedule";
import { formatPersonName } from "@/src/lib/name";
import { getLocalTodayDateString } from "@/src/lib/date";
import { Ministry } from "@/src/types/ministry";

const inputClass =
  "w-full rounded-md border border-gray-300 px-2 py-1.5 text-xs focus:border-primary focus:outline-none";

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

interface RosterExceptionsPanelProps {
  ministry: Ministry;
}

export default function RosterExceptionsPanel({
  ministry,
}: RosterExceptionsPanelProps) {
  const members = useMemo(
    () => (ministry.memberships || []).filter((m) => m.is_active),
    [ministry.memberships],
  );
  const memberOptions = useMemo(
    () =>
      members.map((m) => ({
        value: String(m.member.id),
        label: formatPersonName(m.member),
      })),
    [members],
  );
  const today = getLocalTodayDateString();
  const [memberId, setMemberId] = useState("");
  const [mode, setMode] = useState<"blackout" | "exception">("blackout");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [weekday, setWeekday] = useState("6");
  const [pattern, setPattern] = useState<"weekday" | "nth_weekday">("weekday");
  const [nth, setNth] = useState("1");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  if (!members.length) return null;

  const save = async () => {
    if (!memberId) {
      toast.error("Select a member.");
      return;
    }
    setSaving(true);
    try {
      if (mode === "blackout") {
        await memberBlackoutsApi.create({
          member_id: Number(memberId),
          ministry: ministry.id,
          start_date: start,
          end_date: end,
          reason: reason.trim(),
        });
        toast.success("Blackout saved for member.");
      } else {
        await dutyExceptionsApi.create({
          member_id: Number(memberId),
          ministry: ministry.id,
          pattern,
          weekday: Number(weekday),
          week_of_month: pattern === "nth_weekday" ? Number(nth) : null,
          reason: reason.trim(),
        });
        toast.success("Exception saved for member.");
      }
      setReason("");
    } catch (err) {
      toast.error(extractApiError(err, "Failed to save"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-3 rounded-md border border-gray-200 bg-gray-50 p-3">
      <p className="text-xs font-semibold text-gray-800 mb-1">
        Member exceptions
      </p>
      <p className="text-[11px] text-gray-500 mb-2">
        Set a date blackout or recurring pattern for someone on this roster.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="block text-[11px] font-medium text-gray-700 mb-1">
            Member
          </label>
          <ScalableSelect
            options={memberOptions}
            value={memberId}
            onChange={setMemberId}
            placeholder="Select member"
            searchPlaceholder="Search members…"
            emptyMessage="No matching members"
            className="w-full"
            triggerClassName="!h-auto px-2 py-1.5 text-xs shadow-none"
            showSearch
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-gray-700 mb-1">
            Type
          </label>
          <select
            className={inputClass}
            value={mode}
            onChange={(e) =>
              setMode(e.target.value as "blackout" | "exception")
            }
          >
            <option value="blackout">Date blackout</option>
            <option value="exception">Recurring exception</option>
          </select>
        </div>
      </div>
      {mode === "blackout" ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium text-gray-700 mb-1">
              From
            </label>
            <input
              type="date"
              className={inputClass}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-gray-700 mb-1">
              To
            </label>
            <input
              type="date"
              className={inputClass}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-medium text-gray-700 mb-1">
              Pattern
            </label>
            <select
              className={inputClass}
              value={pattern}
              onChange={(e) =>
                setPattern(e.target.value as "weekday" | "nth_weekday")
              }
            >
              <option value="weekday">Every weekday</option>
              <option value="nth_weekday">Nth weekday</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-gray-700 mb-1">
              Day
            </label>
            <select
              className={inputClass}
              value={weekday}
              onChange={(e) => setWeekday(e.target.value)}
            >
              {WEEKDAYS.map((label, i) => (
                <option key={label} value={i}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {pattern === "nth_weekday" ? (
            <div>
              <label className="block text-[11px] font-medium text-gray-700 mb-1">
                Which
              </label>
              <select
                className={inputClass}
                value={nth}
                onChange={(e) => setNth(e.target.value)}
              >
                <option value="1">1st</option>
                <option value="2">2nd</option>
                <option value="3">3rd</option>
                <option value="4">4th</option>
                <option value="-1">Last</option>
              </select>
            </div>
          ) : (
            <div />
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="min-w-[12rem] flex-1">
          <label className="block text-[11px] font-medium text-gray-700 mb-1">
            Reason (optional)
          </label>
          <input
            className={inputClass}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <Button
          className="!px-3 !py-1.5 text-xs"
          disabled={!memberId || saving}
          onClick={save}
        >
          {saving ? "Saving…" : "Add"}
        </Button>
      </div>
    </div>
  );
}
