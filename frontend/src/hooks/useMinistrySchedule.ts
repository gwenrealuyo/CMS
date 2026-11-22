import { useCallback, useEffect, useState } from "react";
import {
  dutyAssignmentsApi,
  dutySwapRequestsApi,
  memberBlackoutsApi,
  ministryDutiesApi,
  myScheduleApi,
} from "@/src/lib/api";
import {
  DutyAssignment,
  DutyAssignmentInput,
  DutySwapRequest,
  GenerateDutiesInput,
  MemberBlackout,
  MemberBlackoutInput,
  MinistryDuty,
  MinistryDutyInput,
} from "@/src/types/ministry";

const toIsoDate = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

export const defaultScheduleRange = () => {
  const start = new Date();
  const end = new Date();
  end.setDate(end.getDate() + 56);
  return { date_from: toIsoDate(start), date_to: toIsoDate(end) };
};

export const extractApiError = (err: unknown, fallback: string): string => {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (!data) return fallback;
  if (typeof data === "string") return data;
  if (typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (typeof record.detail === "string") return record.detail;
    const first = Object.values(record)[0];
    if (Array.isArray(first) && first.length) return String(first[0]);
    if (typeof first === "string") return first;
  }
  return fallback;
};

export const useMinistrySchedule = (ministryId: number | null | undefined) => {
  const [duties, setDuties] = useState<MinistryDuty[]>([]);
  const [swapRequests, setSwapRequests] = useState<DutySwapRequest[]>([]);
  const [range, setRange] = useState(defaultScheduleRange);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDuties = useCallback(async () => {
    if (!ministryId) return;
    try {
      setLoading(true);
      const response = await ministryDutiesApi.list({
        ministry: ministryId,
        ...range,
      });
      setDuties(response.data);
      setError(null);
    } catch (err) {
      console.error(err);
      setError(extractApiError(err, "Failed to load schedule"));
    } finally {
      setLoading(false);
    }
  }, [ministryId, range]);

  const fetchSwapRequests = useCallback(async () => {
    if (!ministryId) return;
    try {
      const response = await dutySwapRequestsApi.list({
        ministry: ministryId,
        status: "open",
      });
      setSwapRequests(response.data);
    } catch (err) {
      console.error(err);
    }
  }, [ministryId]);

  useEffect(() => {
    fetchDuties();
  }, [fetchDuties]);

  useEffect(() => {
    fetchSwapRequests();
  }, [fetchSwapRequests]);

  const refresh = useCallback(async () => {
    await Promise.all([fetchDuties(), fetchSwapRequests()]);
  }, [fetchDuties, fetchSwapRequests]);

  const createDuty = async (payload: MinistryDutyInput) => {
    const response = await ministryDutiesApi.create(payload);
    await fetchDuties();
    return response.data;
  };

  const updateDuty = async (
    id: number,
    payload: Partial<MinistryDutyInput>,
  ) => {
    const response = await ministryDutiesApi.patch(id, payload);
    await fetchDuties();
    return response.data;
  };

  const deleteDuty = async (id: number) => {
    await ministryDutiesApi.delete(id);
    setDuties((prev) => prev.filter((d) => d.id !== id));
  };

  const generateDuties = async (payload: GenerateDutiesInput) => {
    const response = await ministryDutiesApi.generate(payload);
    await fetchDuties();
    return response.data;
  };

  /** Saves even when conflicts exist; caller shows returned warnings. */
  const assignMember = async (payload: DutyAssignmentInput) => {
    const response = await dutyAssignmentsApi.create(payload);
    await fetchDuties();
    return response.data;
  };

  const updateAssignment = async (
    id: number,
    payload: Partial<DutyAssignment>,
  ) => {
    const response = await dutyAssignmentsApi.patch(id, payload);
    await fetchDuties();
    return response.data;
  };

  const removeAssignment = async (id: number) => {
    await dutyAssignmentsApi.delete(id);
    await fetchDuties();
  };

  const approveSwap = async (id: number, replacementId?: number) => {
    const response = await dutySwapRequestsApi.approve(
      id,
      replacementId ? { replacement_id: replacementId } : undefined,
    );
    await refresh();
    return response.data;
  };

  const rejectSwap = async (id: number, reviewNote?: string) => {
    const response = await dutySwapRequestsApi.reject(id, {
      review_note: reviewNote,
    });
    await fetchSwapRequests();
    return response.data;
  };

  return {
    duties,
    swapRequests,
    range,
    setRange,
    loading,
    error,
    refresh,
    createDuty,
    updateDuty,
    deleteDuty,
    generateDuties,
    assignMember,
    updateAssignment,
    removeAssignment,
    approveSwap,
    rejectSwap,
  };
};

export const useMySchedule = () => {
  const [assignments, setAssignments] = useState<DutyAssignment[]>([]);
  const [blackouts, setBlackouts] = useState<MemberBlackout[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    try {
      setLoading(true);
      const [scheduleRes, blackoutRes] = await Promise.all([
        myScheduleApi.list(),
        memberBlackoutsApi.list({ upcoming: true }),
      ]);
      setAssignments(scheduleRes.data);
      setBlackouts(blackoutRes.data);
      setError(null);
    } catch (err) {
      console.error(err);
      setError(extractApiError(err, "Failed to load your schedule"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const respond = async (
    id: number,
    status: "accepted" | "declined",
    note?: string,
  ) => {
    await dutyAssignmentsApi.respond(id, { status, note });
    await fetchAll();
  };

  const requestSwap = async (
    assignmentId: number,
    reason: string,
    proposedReplacementId?: number | null,
  ) => {
    await dutySwapRequestsApi.create({
      assignment: assignmentId,
      reason,
      proposed_replacement_id: proposedReplacementId ?? null,
    });
    await fetchAll();
  };

  const addBlackout = async (payload: MemberBlackoutInput) => {
    await memberBlackoutsApi.create(payload);
    await fetchAll();
  };

  const removeBlackout = async (id: number) => {
    await memberBlackoutsApi.delete(id);
    setBlackouts((prev) => prev.filter((b) => b.id !== id));
  };

  return {
    assignments,
    blackouts,
    loading,
    error,
    refresh: fetchAll,
    respond,
    requestSwap,
    addBlackout,
    removeBlackout,
  };
};
