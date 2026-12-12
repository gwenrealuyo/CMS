"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import DashboardLayout from "@/src/components/layout/DashboardLayout";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import ErrorMessage from "@/src/components/ui/ErrorMessage";
import Button from "@/src/components/ui/Button";
import MinistrySchedulePanel from "@/src/components/ministries/schedule/MinistrySchedulePanel";
import { ministriesApi } from "@/src/lib/api";
import { Ministry } from "@/src/types/ministry";
import { usePageTitle } from "@/src/hooks/usePageTitle";

function MinistryScheduleContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get("id");
  const [ministry, setMinistry] = useState<Ministry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  usePageTitle(ministry ? `${ministry.name} · Schedule` : "Duty Schedule");

  const loadMinistry = useCallback(async () => {
    if (!id) {
      setLoading(false);
      setError("Choose a ministry to view its schedule.");
      setMinistry(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await ministriesApi.retrieve(id);
      const data = response.data;
      if (data.viewer_can_view_roster === false) {
        setError("You do not have access to this ministry schedule.");
        setMinistry(null);
        return;
      }
      setMinistry(data);
    } catch (err) {
      console.error("Failed to load ministry schedule", err);
      setError("Failed to load ministry schedule.");
      setMinistry(null);
      toast.error("Failed to load ministry schedule.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadMinistry();
  }, [loadMinistry]);

  return (
    <div className="flex flex-col gap-4 max-w-5xl">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
            <Link
              href="/ministries"
              className="hover:text-primary hover:underline"
            >
              Ministries
            </Link>
            <span aria-hidden>/</span>
            <span className="truncate text-gray-700">
              {ministry?.name || "…"}
            </span>
            <span aria-hidden>/</span>
            <span className="text-gray-900">Schedule</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground truncate">
            {ministry ? `${ministry.name} schedule` : "Duty schedule"}
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Monthly duties, assignments, and random fill for this ministry.
          </p>
        </div>
        <Button
          variant="tertiary"
          className="!px-3 !py-1.5 text-sm shrink-0"
          onClick={() => router.push("/ministries")}
        >
          Back to ministries
        </Button>
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <LoadingSpinner />
        </div>
      ) : error ? (
        <ErrorMessage message={error} />
      ) : ministry ? (
        <MinistrySchedulePanel
          ministry={ministry}
          canManage={Boolean(ministry.viewer_can_schedule)}
          onMinistryRefresh={loadMinistry}
        />
      ) : null}
    </div>
  );
}

export default function MinistrySchedulePage() {
  return (
    <DashboardLayout>
      <Suspense
        fallback={
          <div className="py-16 flex justify-center">
            <LoadingSpinner />
          </div>
        }
      >
        <MinistryScheduleContent />
      </Suspense>
    </DashboardLayout>
  );
}
