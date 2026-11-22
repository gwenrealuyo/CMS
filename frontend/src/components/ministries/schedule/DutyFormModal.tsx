import React, { useEffect, useState } from "react";
import Modal from "@/src/components/ui/Modal";
import Button from "@/src/components/ui/Button";
import { MinistryDuty, MinistryDutyInput } from "@/src/types/ministry";
import { getLocalTodayDateString } from "@/src/lib/date";
import {
  combineLocalDateTime,
  localDateKey,
  localTimeValue,
} from "./scheduleFormat";

interface DutyFormModalProps {
  isOpen: boolean;
  ministryId: number;
  duty?: MinistryDuty | null;
  onClose: () => void;
  onSubmit: (payload: MinistryDutyInput) => Promise<void>;
}

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none";

export default function DutyFormModal({
  isOpen,
  ministryId,
  duty,
  onClose,
  onSubmit,
}: DutyFormModalProps) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(getLocalTodayDateString());
  const [callTime, setCallTime] = useState("08:00");
  const [releaseTime, setReleaseTime] = useState("11:00");
  const [slots, setSlots] = useState(1);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (duty) {
      setTitle(duty.title);
      setDate(localDateKey(duty.call_time));
      setCallTime(localTimeValue(duty.call_time));
      setReleaseTime(localTimeValue(duty.release_time));
      setSlots(duty.slots_needed);
      setNotes(duty.notes);
    } else {
      setTitle("");
      setDate(getLocalTodayDateString());
      setCallTime("08:00");
      setReleaseTime("11:00");
      setSlots(1);
      setNotes("");
    }
  }, [isOpen, duty]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (releaseTime <= callTime) {
      setError("Release time must be after call time.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        ministry: ministryId,
        title,
        call_time: combineLocalDateTime(date, callTime),
        release_time: combineLocalDateTime(date, releaseTime),
        slots_needed: slots,
        notes,
      });
      onClose();
    } catch (err) {
      const data = (err as { response?: { data?: Record<string, unknown> } })
        ?.response?.data;
      const first = data ? Object.values(data)[0] : null;
      setError(
        Array.isArray(first) ? String(first[0]) : "Failed to save duty.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={duty ? "Edit Duty" : "Add Duty"}
      className="md:max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Title
          </label>
          <input
            className={inputClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Sunday Service, Rehearsal"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Date
          </label>
          <input
            type="date"
            required
            className={inputClass}
            value={date}
            onChange={(e) => setDate(e.target.value)}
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
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            People needed
          </label>
          <input
            type="number"
            min={1}
            className={inputClass}
            value={slots}
            onChange={(e) => setSlots(Math.max(1, Number(e.target.value) || 1))}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Notes
          </label>
          <textarea
            className={inputClass}
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="tertiary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
