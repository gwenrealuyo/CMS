import { useCallback, useEffect, useState } from "react";
import {
  dutyAssignmentsApi,
  dutyExceptionsApi,
  dutySwapRequestsApi,
  memberBlackoutsApi,
  ministryDutiesApi,
  ministryPositionsApi,
  myScheduleApi,
} from "@/src/lib/api";
import {
  DutyAssignment,
  DutyAssignmentInput,
  DutyException,
  DutyExceptionInput,
  DutySwapRequest,
  GenerateDutiesInput,
  MemberBlackout,
  MemberBlackoutInput,
  MinistryDuty,
  MinistryDutyInput,
  MinistryPosition,
  RandomAssignProposal,
  RandomAssignResult,
} from "@/src/types/ministry";

const toIsoDate = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

export const calendarMonthRange = (year: number, monthIndex: number) => {
  const start = new Date(year, monthIndex, 1);
  const end = new Date(year, monthIndex + 1, 0);
  return { date_from: toIsoDate(start), date_to: toIsoDate(end) };
};

export const defaultScheduleRange = () => {
  const now = new Date();
  return calendarMonthRange(now.getFullYear(), now.getMonth());
};

/** From today through one calendar month ahead (generate-from-event default). */
export const defaultGenerateDutiesRange = () => {
  const start = new Date();
  const end = new Date();
  end.setMonth(end.getMonth() + 1);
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
  const [positions, setPositions] = useState<MinistryPosition[]>([]);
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

  const fetchPositions = useCallback(async () => {
    if (!ministryId) return;
    try {
      const response = await ministryPositionsApi.list({ ministry: ministryId });
      setPositions(response.data);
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

  useEffect(() => {
    fetchPositions();
  }, [fetchPositions]);

  const refresh = useCallback(async () => {
    await Promise.all([fetchDuties(), fetchSwapRequests(), fetchPositions()]);
  }, [fetchDuties, fetchSwapRequests, fetchPositions]);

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

  const previewRandomAssign = async (dates?: {
    start_date: string;
    end_date: string;
  }): Promise<RandomAssignResult> => {
    if (!ministryId) {
      throw new Error("Ministry is required");
    }
    const response = await ministryDutiesApi.randomAssign({
      ministry: ministryId,
      start_date: dates?.start_date ?? range.date_from,
      end_date: dates?.end_date ?? range.date_to,
      preview: true,
    });
    return response.data;
  };

  const commitRandomAssign = async (
    proposals: Array<Pick<RandomAssignProposal, "duty_id" | "member_id">>,
    dates?: { start_date: string; end_date: string },
  ): Promise<RandomAssignResult> => {
    if (!ministryId) {
      throw new Error("Ministry is required");
    }
    const response = await ministryDutiesApi.randomAssign({
      ministry: ministryId,
      start_date: dates?.start_date ?? range.date_from,
      end_date: dates?.end_date ?? range.date_to,
      proposals,
    });
    await fetchDuties();
    return response.data;
  };

  const previewRandomFill = async (
    dutyId: number,
  ): Promise<RandomAssignResult> => {
    const response = await ministryDutiesApi.randomFill(dutyId, {
      preview: true,
    });
    return response.data;
  };

  const commitRandomFill = async (
    dutyId: number,
    proposals: Array<Pick<RandomAssignProposal, "duty_id" | "member_id">>,
  ): Promise<RandomAssignResult> => {
    const response = await ministryDutiesApi.randomFill(dutyId, { proposals });
    await fetchDuties();
    return response.data;
  };

  /** @deprecated Prefer preview + commit. Kept for one-shot callers. */
  const randomAssign = async (): Promise<RandomAssignResult> => {
    if (!ministryId) {
      throw new Error("Ministry is required");
    }
    const response = await ministryDutiesApi.randomAssign({
      ministry: ministryId,
      start_date: range.date_from,
      end_date: range.date_to,
    });
    await fetchDuties();
    return response.data;
  };

  const randomFill = async (dutyId: number): Promise<RandomAssignResult> => {
    const response = await ministryDutiesApi.randomFill(dutyId);
    await fetchDuties();
    return response.data;
  };

  const createPosition = async (payload: {
    name: string;
    sort_order?: number;
    notes?: string;
  }) => {
    if (!ministryId) throw new Error("Ministry is required");
    const response = await ministryPositionsApi.create({
      ministry: ministryId,
      ...payload,
    });
    await fetchPositions();
    return response.data;
  };

  const deletePosition = async (id: number) => {
    await ministryPositionsApi.delete(id);
    await fetchPositions();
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
    positions,
    range,
    setRange,
    loading,
    error,
    refresh,
    createDuty,
    updateDuty,
    deleteDuty,
    generateDuties,
    previewRandomAssign,
    commitRandomAssign,
    previewRandomFill,
    commitRandomFill,
    randomAssign,
    randomFill,
    createPosition,
    deletePosition,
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
  const [exceptions, setExceptions] = useState<DutyException[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    try {
      setLoading(true);
      const [scheduleRes, blackoutRes, exceptionRes] = await Promise.all([
        myScheduleApi.list(),
        memberBlackoutsApi.list({ upcoming: true }),
        dutyExceptionsApi.list(),
      ]);
      setAssignments(scheduleRes.data);
      setBlackouts(blackoutRes.data);
      setExceptions(exceptionRes.data);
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
    status: "acknowledged" | "accepted" | "declined",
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

  const addException = async (payload: DutyExceptionInput) => {
    await dutyExceptionsApi.create(payload);
    await fetchAll();
  };

  const removeException = async (id: number) => {
    await dutyExceptionsApi.delete(id);
    setExceptions((prev) => prev.filter((e) => e.id !== id));
  };

  return {
    assignments,
    blackouts,
    exceptions,
    loading,
    error,
    refresh: fetchAll,
    respond,
    requestSwap,
    addBlackout,
    removeBlackout,
    addException,
    removeException,
  };
};
