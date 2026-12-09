"use client";

import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/src/components/ui/Button";
import Modal from "@/src/components/ui/Modal";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import { ministryMembersApi } from "@/src/lib/api";
import { formatPersonName } from "@/src/lib/name";
import { getLocalTodayDateString } from "@/src/lib/date";
import { useAuth } from "@/src/contexts/AuthContext";
import { extractApiError, useMySchedule } from "@/src/hooks/useMinistrySchedule";
import { DutyAssignment, MinistryMember } from "@/src/types/ministry";
import ScheduleWarningList from "./ScheduleWarningList";
import {
  ASSIGNMENT_STATUS_CLASS,
  ASSIGNMENT_STATUS_LABEL,
  formatDutyDate,
  formatDutyWindow,
} from "./scheduleFormat";

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none";

const formatBlackoutRange = (start: string, end: string) => {
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  return start === end ? fmt(start) : `${fmt(start)} – ${fmt(end)}`;
};

export default function MyDutySchedule() {
  const { user } = useAuth();
  const {
    assignments,
    blackouts,
    exceptions,
    loading,
    error,
    respond,
    requestSwap,
    addBlackout,
    removeBlackout,
    addException,
    removeException,
  } = useMySchedule();

  const [swapTarget, setSwapTarget] = useState<DutyAssignment | null>(null);
  const [swapReason, setSwapReason] = useState("");
  const [swapReplacement, setSwapReplacement] = useState("");
  const [roster, setRoster] = useState<MinistryMember[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  const today = getLocalTodayDateString();
  const [blackoutStart, setBlackoutStart] = useState(today);
  const [blackoutEnd, setBlackoutEnd] = useState(today);
  const [blackoutReason, setBlackoutReason] = useState("");
  const [savingBlackout, setSavingBlackout] = useState(false);
  const [excWeekday, setExcWeekday] = useState("6");
  const [excPattern, setExcPattern] = useState<"weekday" | "nth_weekday">(
    "weekday",
  );
  const [excNth, setExcNth] = useState("1");
  const [excReason, setExcReason] = useState("");
  const [savingException, setSavingException] = useState(false);

  useEffect(() => {
    if (!swapTarget) return;
    setSwapReason("");
    setSwapReplacement("");
    ministryMembersApi
      .list({ ministry: swapTarget.duty_detail.ministry, is_active: true })
      .then((res) => setRoster(res.data))
      .catch(() => setRoster([]));
  }, [swapTarget]);

  const handleRespond = async (
    a: DutyAssignment,
    status: "acknowledged" | "accepted" | "declined",
  ) => {
    setBusyId(a.id);
    try {
      await respond(a.id, status);
      toast.success(
        status === "acknowledged"
          ? "Duty acknowledged."
          : status === "accepted"
            ? "You're back on this duty."
            : "Duty declined.",
      );
    } catch (err) {
      toast.error(extractApiError(err, "Failed to update duty"));
    } finally {
      setBusyId(null);
    }
  };

  const handleSwapSubmit = async () => {
    if (!swapTarget) return;
    setBusyId(swapTarget.id);
    try {
      await requestSwap(
        swapTarget.id,
        swapReason.trim(),
        swapReplacement ? Number(swapReplacement) : null,
      );
      toast.success("Swap request sent to your coordinator.");
      setSwapTarget(null);
    } catch (err) {
      toast.error(extractApiError(err, "Failed to request swap"));
    } finally {
      setBusyId(null);
    }
  };

  const handleAddBlackout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blackoutEnd < blackoutStart) {
      toast.error("End date must be on or after start date.");
      return;
    }
    setSavingBlackout(true);
    try {
      await addBlackout({
        start_date: blackoutStart,
        end_date: blackoutEnd,
        reason: blackoutReason.trim(),
      });
      setBlackoutReason("");
      toast.success("Unavailable dates saved.");
    } catch (err) {
      toast.error(extractApiError(err, "Failed to save dates"));
    } finally {
      setSavingBlackout(false);
    }
  };

  const conflictCount = assignments.filter((a) => a.warnings.length > 0).length;
  const replacementOptions = roster.filter(
    (m) => m.member.id !== user?.id && m.member.id !== swapTarget?.member.id,
  );

  return (
    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">My Schedule</h2>
        {conflictCount > 0 && (
          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
            {conflictCount} with conflicts
          </span>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading && assignments.length === 0 ? (
        <div className="py-4 flex justify-center">
          <LoadingSpinner />
        </div>
      ) : assignments.length === 0 ? (
        <p className="text-sm text-gray-500 italic">
          You have no upcoming ministry duties.
        </p>
      ) : (
        <ul className="space-y-2">
          {assignments.map((a) => {
            const d = a.duty_detail;
            const hasWarnings = a.warnings.length > 0;
            const isActive =
              a.status === "pending" || a.status === "accepted";
            const canAcknowledge = isActive && !a.responded_at;
            const canRejoin = a.status === "declined";
            const canDecline = isActive;
            const canSwap = isActive && !a.has_open_swap_request;
            const isAcknowledged = isActive && Boolean(a.responded_at);
            return (
              <li
                key={a.id}
                className={`rounded-lg border p-3 ${
                  hasWarnings
                    ? "border-amber-300 bg-amber-50"
                    : "border-gray-200 bg-gray-50"
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-gray-900">
                        {d.ministry_name}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${ASSIGNMENT_STATUS_CLASS[a.status]}`}
                      >
                        {ASSIGNMENT_STATUS_LABEL[a.status]}
                      </span>
                      {isAcknowledged && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-sky-100 text-sky-800">
                          Acknowledged
                        </span>
                      )}
                      {canAcknowledge && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-amber-100 text-amber-800">
                          Needs ack
                        </span>
                      )}
                      {a.has_open_swap_request && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-blue-100 text-blue-800">
                          Swap requested
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-700 mt-0.5">
                      {d.title || d.event_title || "Duty"}
                      {a.position ? ` · ${a.position}` : ""}
                    </p>
                    <p className="text-xs text-gray-600">
                      {formatDutyDate(a.call_time)} · Call{" "}
                      {formatDutyWindow(a.call_time, a.release_time)}
                    </p>
                    {hasWarnings && (
                      <div className="mt-1.5">
                        <ScheduleWarningList warnings={a.warnings} compact />
                      </div>
                    )}
                  </div>
                  <div className="flex gap-1.5 shrink-0 flex-wrap">
                    {canAcknowledge && (
                      <Button
                        className="!px-3 !py-1 text-xs"
                        disabled={busyId === a.id}
                        onClick={() => handleRespond(a, "acknowledged")}
                      >
                        Acknowledge
                      </Button>
                    )}
                    {canRejoin && (
                      <Button
                        className="!px-3 !py-1 text-xs"
                        disabled={busyId === a.id}
                        onClick={() => handleRespond(a, "accepted")}
                      >
                        Rejoin
                      </Button>
                    )}
                    {canDecline && (
                      <Button
                        variant="tertiary"
                        className="!px-3 !py-1 text-xs"
                        disabled={busyId === a.id}
                        onClick={() => handleRespond(a, "declined")}
                      >
                        Decline
                      </Button>
                    )}
                    {canSwap && (
                      <Button
                        variant="tertiary"
                        className="!px-3 !py-1 text-xs"
                        disabled={busyId === a.id}
                        onClick={() => setSwapTarget(a)}
                      >
                        Request swap
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="border-t border-gray-200 pt-4">
        <h3 className="text-sm font-semibold text-gray-900 mb-1">
          Unavailable dates
        </h3>
        <p className="text-xs text-gray-600 mb-2">
          Coordinators see a warning if they schedule you on these dates.
        </p>
        <form
          onSubmit={handleAddBlackout}
          className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end"
        >
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              From
            </label>
            <input
              type="date"
              required
              min={today}
              className={inputClass}
              value={blackoutStart}
              onChange={(e) => {
                setBlackoutStart(e.target.value);
                if (blackoutEnd < e.target.value) setBlackoutEnd(e.target.value);
              }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              To
            </label>
            <input
              type="date"
              required
              min={blackoutStart}
              className={inputClass}
              value={blackoutEnd}
              onChange={(e) => setBlackoutEnd(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Reason (optional)
            </label>
            <input
              className={inputClass}
              value={blackoutReason}
              onChange={(e) => setBlackoutReason(e.target.value)}
              placeholder="e.g. Out of town"
            />
          </div>
          <Button type="submit" disabled={savingBlackout} className="text-sm">
            {savingBlackout ? "Saving…" : "Add"}
          </Button>
        </form>
        {blackouts.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {blackouts.map((b) => (
              <li
                key={b.id}
                className="flex items-center justify-between rounded-md border border-gray-200 px-3 py-1.5"
              >
                <span className="text-sm text-gray-800">
                  {formatBlackoutRange(b.start_date, b.end_date)}
                  {b.ministry_name && (
                    <span className="text-gray-500"> · {b.ministry_name}</span>
                  )}
                  {b.reason && (
                    <span className="text-gray-500"> · {b.reason}</span>
                  )}
                </span>
                <button
                  type="button"
                  className="text-xs text-red-600 hover:underline"
                  onClick={async () => {
                    try {
                      await removeBlackout(b.id);
                    } catch (err) {
                      toast.error(extractApiError(err, "Failed to remove"));
                    }
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-gray-200 pt-4">
        <h3 className="text-sm font-semibold text-gray-900 mb-1">
          Recurring exceptions
        </h3>
        <p className="text-xs text-gray-600 mb-2">
          Skip the same weekday every week, or a specific week of the month
          (e.g. first Sunday).
        </p>
        <form
          className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_2fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingException(true);
            try {
              await addException({
                pattern: excPattern,
                weekday: Number(excWeekday),
                week_of_month:
                  excPattern === "nth_weekday" ? Number(excNth) : null,
                reason: excReason.trim(),
              });
              setExcReason("");
              toast.success("Exception saved.");
            } catch (err) {
              toast.error(extractApiError(err, "Failed to save exception"));
            } finally {
              setSavingException(false);
            }
          }}
        >
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Pattern
            </label>
            <select
              className={inputClass}
              value={excPattern}
              onChange={(e) =>
                setExcPattern(e.target.value as "weekday" | "nth_weekday")
              }
            >
              <option value="weekday">Every weekday</option>
              <option value="nth_weekday">Nth weekday of month</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Day
            </label>
            <select
              className={inputClass}
              value={excWeekday}
              onChange={(e) => setExcWeekday(e.target.value)}
            >
              {[
                "Monday",
                "Tuesday",
                "Wednesday",
                "Thursday",
                "Friday",
                "Saturday",
                "Sunday",
              ].map((label, i) => (
                <option key={label} value={i}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {excPattern === "nth_weekday" ? (
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Which
              </label>
              <select
                className={inputClass}
                value={excNth}
                onChange={(e) => setExcNth(e.target.value)}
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
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Reason (optional)
            </label>
            <input
              className={inputClass}
              value={excReason}
              onChange={(e) => setExcReason(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={savingException} className="text-sm">
            {savingException ? "Saving…" : "Add"}
          </Button>
        </form>
        {exceptions.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {exceptions.map((exc) => {
              const days = [
                "Monday",
                "Tuesday",
                "Wednesday",
                "Thursday",
                "Friday",
                "Saturday",
                "Sunday",
              ];
              const nthLabel =
                { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", [-1]: "Last" }[
                  exc.week_of_month ?? 0
                ] ?? "";
              const label =
                exc.pattern === "nth_weekday"
                  ? `${nthLabel} ${days[exc.weekday]} of the month`
                  : `Every ${days[exc.weekday]}`;
              return (
                <li
                  key={exc.id}
                  className="flex items-center justify-between rounded-md border border-gray-200 px-3 py-1.5"
                >
                  <span className="text-sm text-gray-800">
                    {label}
                    {exc.reason && (
                      <span className="text-gray-500"> · {exc.reason}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="text-xs text-red-600 hover:underline"
                    onClick={async () => {
                      try {
                        await removeException(exc.id);
                      } catch (err) {
                        toast.error(extractApiError(err, "Failed to remove"));
                      }
                    }}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Modal
        isOpen={swapTarget != null}
        onClose={() => setSwapTarget(null)}
        title="Request a Swap"
        className="md:max-w-md"
      >
        {swapTarget && (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              {swapTarget.duty_detail.ministry_name} ·{" "}
              {formatDutyDate(swapTarget.call_time)}{" "}
              {formatDutyWindow(swapTarget.call_time, swapTarget.release_time)}
            </p>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Suggested replacement (optional)
              </label>
              <select
                className={inputClass}
                value={swapReplacement}
                onChange={(e) => setSwapReplacement(e.target.value)}
              >
                <option value="">Let the coordinator decide</option>
                {replacementOptions.map((m) => (
                  <option key={m.member.id} value={m.member.id}>
                    {formatPersonName(m.member)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Reason
              </label>
              <textarea
                rows={2}
                className={inputClass}
                value={swapReason}
                onChange={(e) => setSwapReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="tertiary" onClick={() => setSwapTarget(null)}>
                Cancel
              </Button>
              <Button
                disabled={busyId === swapTarget.id}
                onClick={handleSwapSubmit}
              >
                Send request
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
