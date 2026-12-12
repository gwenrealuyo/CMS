import React, { useEffect, useMemo, useState } from "react";
import Modal from "@/src/components/ui/Modal";
import Button from "@/src/components/ui/Button";
import ScalableSelect from "@/src/components/ui/ScalableSelect";
import { eventsApi } from "@/src/lib/api";
import { Event } from "@/src/types/event";
import { Ministry, MinistryPosition } from "@/src/types/ministry";
import {
  defaultGenerateDutiesRange,
  extractApiError,
} from "@/src/hooks/useMinistrySchedule";
import { formatDutyDate, formatDutyTime, localDateKey } from "./scheduleFormat";

interface GenerateDutiesModalProps {
  isOpen: boolean;
  ministry: Ministry;
  positions?: MinistryPosition[];
  onClose: () => void;
  onGenerate: (payload: {
    event: number;
    start_date: string;
    end_date: string;
    slots_needed: number;
    position_id?: number | null;
    call_time?: string | null;
    release_time?: string | null;
  }) => Promise<number>;
}

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none";

function shiftLocalTime(iso: string, offsetMinutes: number): string {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() + offsetMinutes);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function defaultWindowForEvent(
  event: Event,
  callOffset: number,
  releaseOffset: number,
) {
  return {
    callTime: shiftLocalTime(event.start_date, -callOffset),
    releaseTime: shiftLocalTime(
      event.end_date || event.start_date,
      releaseOffset,
    ),
  };
}

/** Inclusive YYYY-MM-DD window → API datetime bounds (local wall clock). */
function rangeApiBounds(dateFrom: string, dateTo: string) {
  return {
    start: `${dateFrom}T00:00:00`,
    end: `${dateTo}T23:59:59`,
  };
}

function occurrencesInRange(event: Event, dateFrom: string, dateTo: string) {
  const list = event.occurrences ?? [];
  if (list.length === 0) return [];
  return list.filter((occ) => {
    const key = occ.occurrence_date || localDateKey(occ.start_date);
    return key >= dateFrom && key <= dateTo;
  });
}

const shortDayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

const shortDateFmt = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

function formatOccurrenceDays(starts: string[]): string {
  if (starts.length === 1) return formatDutyDate(starts[0]);
  const firstDate = new Date(starts[0]);
  const lastDate = new Date(starts[starts.length - 1]);
  const first = shortDayFmt.format(firstDate);
  const last =
    firstDate.getDay() === lastDate.getDay()
      ? shortDateFmt.format(lastDate)
      : shortDayFmt.format(lastDate);
  return `${first} – ${last}`;
}

function eventOptionLabel(
  event: Event,
  dateFrom: string,
  dateTo: string,
): string {
  const recurringTag = event.is_recurring ? " (recurring)" : "";
  if (event.is_recurring) {
    const inRange = occurrencesInRange(event, dateFrom, dateTo);
    if (inRange.length > 0) {
      const days = formatOccurrenceDays(inRange.map((occ) => occ.start_date));
      const time = formatDutyTime(inRange[0].start_date);
      return `${event.title}${recurringTag} · ${days} · ${time}`;
    }
  }
  return `${event.title}${recurringTag} · ${formatDutyTime(event.start_date)}`;
}

export default function GenerateDutiesModal({
  isOpen,
  ministry,
  positions = [],
  onClose,
  onGenerate,
}: GenerateDutiesModalProps) {
  const initialRange = useMemo(defaultGenerateDutiesRange, []);
  const callOffset = ministry.default_call_offset_minutes ?? 60;
  const releaseOffset = ministry.default_release_offset_minutes ?? 0;

  const [startDate, setStartDate] = useState(initialRange.date_from);
  const [endDate, setEndDate] = useState(initialRange.date_to);
  const [events, setEvents] = useState<Event[]>([]);
  const [eventId, setEventId] = useState<string>("");
  const [positionId, setPositionId] = useState("");
  const [callTime, setCallTime] = useState("08:00");
  const [releaseTime, setReleaseTime] = useState("11:00");
  const [slots, setSlots] = useState("1");

  const normalizeSlots = (raw: string) => {
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 1 ? String(n) : "1";
  };
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !startDate || !endDate) return;
    let cancelled = false;
    setLoadingEvents(true);
    const bounds = rangeApiBounds(startDate, endDate);
    eventsApi
      .getAll({
        start: bounds.start,
        end: bounds.end,
        booking_status: "approved",
      })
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
      const range = defaultGenerateDutiesRange();
      setStartDate(range.date_from);
      setEndDate(range.date_to);
      setSlots("1");
      setCallTime("08:00");
      setReleaseTime("11:00");
      setError(null);
      setEventId("");
      setPositionId("");
    }
  }, [isOpen]);

  const eventOptions = useMemo(
    () =>
      events.map((ev) => ({
        value: String(ev.id),
        label: eventOptionLabel(ev, startDate, endDate),
      })),
    [events, startDate, endDate],
  );

  const pickEvent = (id: string) => {
    setEventId(id);
    const event = events.find((ev) => String(ev.id) === id);
    if (!event) return;
    const window = defaultWindowForEvent(event, callOffset, releaseOffset);
    setCallTime(window.callTime);
    setReleaseTime(window.releaseTime);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventId) {
      setError("Choose an event.");
      return;
    }
    if (!callTime || !releaseTime) {
      setError("Call time and release time are required.");
      return;
    }
    if (releaseTime <= callTime) {
      setError("Release time must be after call time.");
      return;
    }
    const slotsNeeded = Number.parseInt(normalizeSlots(slots), 10);
    setSlots(String(slotsNeeded));
    setSaving(true);
    setError(null);
    try {
      await onGenerate({
        event: Number(eventId),
        start_date: startDate,
        end_date: endDate,
        slots_needed: slotsNeeded,
        position_id: positionId ? Number(positionId) : null,
        call_time: callTime.length === 5 ? `${callTime}:00` : callTime,
        release_time:
          releaseTime.length === 5 ? `${releaseTime}:00` : releaseTime,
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
          Creates one duty per event occurrence in the date range, using the
          call and release times below on each occurrence day. Defaults follow
          the ministry offsets ({callOffset} min before start / {releaseOffset}{" "}
          min after end) when you pick an event. Occurrences that already have
          a duty are skipped.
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
          <ScalableSelect
            options={eventOptions}
            value={eventId}
            onChange={pickEvent}
            placeholder={
              loadingEvents
                ? "Loading events…"
                : events.length
                  ? "Select an event"
                  : "No events in this range"
            }
            searchPlaceholder="Search events…"
            emptyMessage="No matching events"
            showSearch
            loading={loadingEvents}
            disabled={loadingEvents || events.length === 0}
            className="w-full"
            triggerClassName="!h-auto py-2"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Call time
            </label>
            <input
              type="time"
              required
              className={inputClass}
              value={callTime}
              onChange={(e) => setCallTime(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Release time
            </label>
            <input
              type="time"
              required
              className={inputClass}
              value={releaseTime}
              onChange={(e) => setReleaseTime(e.target.value)}
            />
          </div>
        </div>
        {positions.length > 0 && (
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Position for this batch
            </label>
            <select
              className={inputClass}
              value={positionId}
              onChange={(e) => setPositionId(e.target.value)}
            >
              <option value="">Any / none</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-gray-500">
              Run generate once per position (e.g. Pre-service, then Post-service)
              when you need separate duty rows.
            </p>
          </div>
        )}
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            People needed per duty
          </label>
          <input
            type="number"
            min={1}
            className={inputClass}
            value={slots}
            onChange={(e) => setSlots(e.target.value)}
            onBlur={() => setSlots((prev) => normalizeSlots(prev))}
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
