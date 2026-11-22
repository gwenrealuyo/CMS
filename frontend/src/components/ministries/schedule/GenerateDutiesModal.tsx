import React, { useEffect, useMemo, useState } from "react";
import Modal from "@/src/components/ui/Modal";
import Button from "@/src/components/ui/Button";
import { eventsApi } from "@/src/lib/api";
import { Event } from "@/src/types/event";
import { Ministry } from "@/src/types/ministry";
import { defaultScheduleRange, extractApiError } from "@/src/hooks/useMinistrySchedule";
import { formatDutyTime } from "./scheduleFormat";

interface GenerateDutiesModalProps {
  isOpen: boolean;
  ministry: Ministry;
  onClose: () => void;
  onGenerate: (payload: {
    event: number;
    start_date: string;
    end_date: string;
    slots_needed: number;
  }) => Promise<number>;
}

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none";

export default function GenerateDutiesModal({
  isOpen,
  ministry,
  onClose,
  onGenerate,
}: GenerateDutiesModalProps) {
  const initialRange = useMemo(defaultScheduleRange, []);
  const [startDate, setStartDate] = useState(initialRange.date_from);
  const [endDate, setEndDate] = useState(initialRange.date_to);
  const [events, setEvents] = useState<Event[]>([]);
  const [eventId, setEventId] = useState<string>("");
  const [slots, setSlots] = useState(1);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !startDate || !endDate) return;
    let cancelled = false;
    setLoadingEvents(true);
    eventsApi
      .getAll({ start: startDate, end: endDate, booking_status: "approved" })
      .then((res) => {
        if (cancelled) return;
        const raw = Array.isArray(res.data)
          ? res.data
          : ((res.data as unknown as { results?: Event[] })?.results ?? []);
        const seen = new Set<string>();
        const list = raw.filter((ev) => {
          if (seen.has(String(ev.id))) return false;
          seen.add(String(ev.id));
          if (ministry.scope === "BRANCH" && ministry.branch != null) {
            return ev.branch == null || ev.branch === ministry.branch;
          }
          return true;
        });
        setEvents(list);
      })
      .catch(() => !cancelled && setEvents([]))
      .finally(() => !cancelled && setLoadingEvents(false));
    return () => {
      cancelled = true;
    };
  }, [isOpen, startDate, endDate, ministry.scope, ministry.branch]);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setEventId("");
    }
  }, [isOpen]);

  const callOffset = ministry.default_call_offset_minutes ?? 0;
  const releaseOffset = ministry.default_release_offset_minutes ?? 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventId) {
      setError("Choose an event.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onGenerate({
        event: Number(eventId),
        start_date: startDate,
        end_date: endDate,
        slots_needed: slots,
      });
      onClose();
    } catch (err) {
      setError(extractApiError(err, "Failed to generate duties."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Generate Duties from Event"
      className="md:max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-xs text-gray-600">
          Creates one duty per event occurrence in the date range. Members are
          called {callOffset} min before the event starts and released{" "}
          {releaseOffset} min after it ends (set these defaults when editing
          the ministry). Occurrences that already have a duty are skipped.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              From
            </label>
            <input
              type="date"
              required
              className={inputClass}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              To
            </label>
            <input
              type="date"
              required
              className={inputClass}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Event
          </label>
          <select
            className={inputClass}
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            disabled={loadingEvents}
          >
            <option value="">
              {loadingEvents
                ? "Loading events…"
                : events.length
                  ? "Select an event"
                  : "No events in this range"}
            </option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
                {ev.is_recurring ? " (recurring)" : ""} ·{" "}
                {formatDutyTime(ev.start_date)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            People needed per duty
          </label>
          <input
            type="number"
            min={1}
            className={inputClass}
            value={slots}
            onChange={(e) => setSlots(Math.max(1, Number(e.target.value) || 1))}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="tertiary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !eventId}>
            {saving ? "Generating…" : "Generate"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
