"use client";

import { AxiosError } from "axios";
import { useMemo, useState, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import DashboardLayout from "@/src/components/layout/DashboardLayout";
import Button from "@/src/components/ui/Button";
import Card from "@/src/components/ui/Card";
import ErrorMessage from "@/src/components/ui/ErrorMessage";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import Table from "@/src/components/ui/Table";
import Modal from "@/src/components/ui/Modal";
import ConfirmationModal from "@/src/components/ui/ConfirmationModal";
import MinistryForm, {
  MinistryFormValues,
} from "@/src/components/ministries/MinistryForm";
import MinistryView from "@/src/components/ministries/MinistryView";
import { useMinistries } from "@/src/hooks/useMinistries";
import { usePageTitle } from "@/src/hooks/usePageTitle";
import { usePeople } from "@/src/hooks/usePeople";
import { useBranches } from "@/src/hooks/useBranches";
import { ministriesApi } from "@/src/lib/api";
import { Ministry, MinistryMember } from "@/src/types/ministry";
import { useAuth } from "@/src/contexts/AuthContext";
import { useModuleSettings } from "@/src/hooks/useModuleSettings";
import { canHardDelete } from "@/src/lib/canHardDelete";
import { canWriteMinistries } from "@/src/lib/ministries/ministryPermissions";
import {
  isNccRoster,
  isBibleSharersRoster,
  isClusterCommitteeRoster,
  isSystemMinistry,
} from "@/src/lib/ministries/systemMinistries";
import { TABLE_ENTITY_LINK_CLASS } from "@/src/lib/tableEntityLink";
import {
  CLUSTER_BRANCH_CHIP_CLASSNAME,
  getBranchOutlineBadgeStyle,
} from "@/src/lib/branchChipColor";
import { formatPersonName } from "@/src/lib/name";

const toOffsetMinutes = (value: string) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export default function MinistriesPage() {
  usePageTitle("Ministries");
  const {
    ministries,
    filters,
    setFilter,
    loading,
    error,
    cadenceOptions,
    categoryOptions,
    fetchMinistries,
    createMinistry,
    updateMinistry,
    deleteMinistry,
    addMember,
    updateMember,
    removeMember,
  } = useMinistries();
  const [needPeopleCatalog, setNeedPeopleCatalog] = useState(false);
  const {
    people,
    loading: peopleLoading,
    error: peopleError,
  } = usePeople(needPeopleCatalog);
  const { branches } = useBranches();
  const branchById = useMemo(
    () => new Map(branches.map((branch) => [Number(branch.id), branch])),
    [branches],
  );
  const branchFilterOptions = useMemo(
    () =>
      [...branches]
        .filter((branch) => branch.is_active)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [branches],
  );
  const { user } = useAuth();
  const { moduleEnabled } = useModuleSettings();
  const canWriteMinistriesAccess = useMemo(
    () => canWriteMinistries({ user, moduleEnabled }),
    [user, moduleEnabled],
  );
  const userCanEditMinistry = (ministry: Ministry) => {
    if (ministry.viewer_can_edit != null) return Boolean(ministry.viewer_can_edit);
    if (!isClusterCommitteeRoster(ministry)) return canWriteMinistriesAccess;
    if (user?.role === "ADMIN" || user?.role === "PASTOR") return true;
    if (
      user?.cluster_committee_role === "PRIMARY" &&
      ministry.primary_coordinator?.id != null &&
      Number(ministry.primary_coordinator.id) === Number(user.id)
    ) {
      return true;
    }
    const hqSenior = Boolean(
      user?.branch_is_headquarters &&
      user.module_coordinator_assignments?.some(
        (assignment) =>
          assignment.module === "CLUSTER" &&
          assignment.level === "SENIOR_COORDINATOR",
      ),
    );
    if (hqSenior) return true;
    if (
      ministry.primary_coordinator?.id != null &&
      Number(ministry.primary_coordinator.id) === Number(user?.id)
    ) {
      return true;
    }
    return canWriteMinistriesAccess;
  };
  const canViewInternalMinistries = Boolean(user?.can_view_internal_ministries);
  const defaultBranchFilter = useMemo((): number | "all" => {
    if (!user) return "all";
    if (user.branch != null) return Number(user.branch);
    return "all";
  }, [user]);
  const branchFilterUserIdRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!user) {
      branchFilterUserIdRef.current = undefined;
      return;
    }
    if (branchFilterUserIdRef.current === user.id) return;
    branchFilterUserIdRef.current = user.id;
    setFilter("branch", defaultBranchFilter);
  }, [user, defaultBranchFilter, setFilter]);

  const userCanHardDelete = canHardDelete(user);
  const [searchQuery, setSearchQuery] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [viewMinistry, setViewMinistry] = useState<Ministry | null>(null);
  const [isViewOpen, setIsViewOpen] = useState(false);
  const [editMinistry, setEditMinistry] = useState<Ministry | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    isOpen: boolean;
    ministry: Ministry | null;
    loading: boolean;
  }>({
    isOpen: false,
    ministry: null,
    loading: false,
  });
  const [markInactiveConfirmation, setMarkInactiveConfirmation] = useState<{
    isOpen: boolean;
    ministry: Ministry | null;
    loading: boolean;
  }>({
    isOpen: false,
    ministry: null,
    loading: false,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);

  const cadenceOptionsForForm = useMemo(
    () => cadenceOptions.filter((option) => option.value !== "all"),
    [cadenceOptions],
  );

  const categoryOptionsForForm = useMemo(
    () => [
      { label: "Uncategorized", value: "" },
      ...categoryOptions.filter((option) => option.value !== "all"),
    ],
    [categoryOptions],
  );

  const visibleMinistries = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) {
      return ministries;
    }
    return ministries.filter((ministry) => {
      const coordinator = ministry.primary_coordinator
        ? formatPersonName(ministry.primary_coordinator).toLowerCase()
        : "";
      const haystack = [
        ministry.name,
        ministry.code,
        ministry.description,
        coordinator,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [ministries, searchQuery]);

  const stats = useMemo(() => {
    const total = visibleMinistries.length;
    const active = visibleMinistries.filter(
      (ministry) => ministry.is_active,
    ).length;
    const byCadence = visibleMinistries.reduce<Record<string, number>>(
      (acc, ministry) => {
        acc[ministry.activity_cadence] =
          (acc[ministry.activity_cadence] || 0) + 1;
        return acc;
      },
      {},
    );
    return { total, active, byCadence };
  }, [visibleMinistries]);

  const handleResetFilters = () => {
    setSearchQuery("");
    setFilter("activity_cadence", "all");
    setFilter("category", "all");
    setFilter("scope", "all");
    setFilter("branch", defaultBranchFilter);
    setFilter("is_active", true);
    setFilter("visibility", "directory");
  };

  const cadenceLabels: Record<string, string> = {
    weekly: "Weekly",
    monthly: "Monthly",
    seasonal: "Seasonal",
    event_driven: "Event Driven",
    holiday: "Holiday",
    ad_hoc: "Ad Hoc",
  };

  const categoryLabels: Record<string, string> = {
    worship: "Worship",
    outreach: "Outreach",
    care: "Care",
    logistics: "Logistics",
    other: "Other",
  };

  const handleView = async (ministry: Ministry) => {
    setIsViewOpen(true);
    setViewMinistry(null);
    setDetailLoading(true);
    try {
      const response = await ministriesApi.retrieve(ministry.id);
      setViewMinistry(response.data);
    } catch (error) {
      console.error("Failed to load ministry detail", error);
      toast.error("Failed to load ministry details. Please try again.");
      setIsViewOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleEdit = async (ministry: Ministry) => {
    setNeedPeopleCatalog(true);
    setIsEditOpen(true);
    setEditMinistry(null);
    setFormError(null);
    setDetailLoading(true);
    try {
      const response = await ministriesApi.retrieve(ministry.id);
      setEditMinistry(response.data);
    } catch (error) {
      console.error("Failed to load ministry detail", error);
      toast.error("Failed to load ministry details. Please try again.");
      setIsEditOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleMarkInactive = (ministry: Ministry) => {
    setMarkInactiveConfirmation({
      isOpen: true,
      ministry,
      loading: false,
    });
  };

  const handleHardDelete = (ministry: Ministry) => {
    setDeleteConfirmation({
      isOpen: true,
      ministry,
      loading: false,
    });
  };

  const closeMarkInactiveConfirmation = () => {
    setMarkInactiveConfirmation({
      isOpen: false,
      ministry: null,
      loading: false,
    });
  };

  const handleMarkInactiveConfirm = async () => {
    if (!markInactiveConfirmation.ministry) return;

    try {
      setMarkInactiveConfirmation((prev) => ({ ...prev, loading: true }));
      await updateMinistry(markInactiveConfirmation.ministry.id, {
        is_active: false,
      });
      await fetchMinistries();
      setMarkInactiveConfirmation({
        isOpen: false,
        ministry: null,
        loading: false,
      });
      setIsViewOpen(false);
      setViewMinistry(null);
      toast.success(
        `Ministry "${markInactiveConfirmation.ministry.name}" has been marked inactive.`,
      );
    } catch (error) {
      console.error("Error marking ministry inactive:", error);
      setMarkInactiveConfirmation((prev) => ({ ...prev, loading: false }));
      toast.error("Failed to mark ministry as inactive. Please try again.");
    }
  };

  const closeDeleteConfirmation = () => {
    setDeleteConfirmation({
      isOpen: false,
      ministry: null,
      loading: false,
    });
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirmation.ministry) return;

    try {
      setDeleteConfirmation((prev) => ({ ...prev, loading: true }));
      await deleteMinistry(deleteConfirmation.ministry.id);
      await fetchMinistries();
      setDeleteConfirmation({
        isOpen: false,
        ministry: null,
        loading: false,
      });
      toast.success(
        `Ministry "${deleteConfirmation.ministry.name}" has been deleted.`,
      );
    } catch (error) {
      console.error("Error deleting ministry:", error);
      setDeleteConfirmation((prev) => ({ ...prev, loading: false }));
      toast.error("Failed to delete ministry. Please try again.");
    }
  };

  return (
    <>
      <DashboardLayout>
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold text-foreground">
                Ministry Teams
              </h1>
              <p className="text-sm text-gray-500">
                Track coordinators, cadence, and active members of each
                ministry.
              </p>
            </div>
            {canWriteMinistriesAccess && (
              <div className="flex gap-2 w-full sm:w-auto">
                <Button
                  variant="primary"
                  onClick={() => {
                    setNeedPeopleCatalog(true);
                    setIsCreateOpen(true);
                  }}
                  className="w-full sm:w-auto min-h-[44px]"
                >
                  Add Ministry
                </Button>
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <p className="text-sm text-gray-500">Total ministries</p>
              <p className="text-3xl font-semibold text-foreground">
                {stats.total}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">Active ministries</p>
              <p className="text-3xl font-semibold text-green-600">
                {stats.active}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">Weekly cadence</p>
              <p className="text-3xl font-semibold text-primary">
                {stats.byCadence.weekly ?? 0}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">Ad hoc & seasonal</p>
              <p className="text-3xl font-semibold text-orange-500">
                {(stats.byCadence.ad_hoc ?? 0) +
                  (stats.byCadence.seasonal ?? 0)}
              </p>
            </Card>
          </div>

          <Card title="Filter ministries">
            <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 tablet:items-end lg:grid-cols-3 xl:flex xl:flex-row xl:items-end">
              <div className="min-w-0 tablet:col-span-2 xl:flex-1">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Search
                </label>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Name, description, coordinator"
                  className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Cadence
                </label>
                <select
                  value={filters.activity_cadence ?? "all"}
                  onChange={(event) =>
                    setFilter(
                      "activity_cadence",
                      event.target.value as typeof filters.activity_cadence,
                    )
                  }
                  className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  {cadenceOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Category
                </label>
                <select
                  value={filters.category ?? "all"}
                  onChange={(event) =>
                    setFilter(
                      "category",
                      event.target.value as typeof filters.category,
                    )
                  }
                  className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  {categoryOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Scope
                </label>
                <select
                  value={filters.scope ?? "all"}
                  onChange={(event) =>
                    setFilter(
                      "scope",
                      event.target.value as typeof filters.scope,
                    )
                  }
                  className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  <option value="all">All</option>
                  <option value="BRANCH">Branch</option>
                  <option value="NATIONAL">National</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Branch
                </label>
                <select
                  value={
                    filters.branch === undefined ||
                    filters.branch === null ||
                    filters.branch === "all"
                      ? "all"
                      : String(filters.branch)
                  }
                  onChange={(event) => {
                    const value = event.target.value;
                    setFilter(
                      "branch",
                      value === "all" ? "all" : Number(value),
                    );
                  }}
                  disabled={filters.branch === null}
                  className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring disabled:bg-gray-50 disabled:text-gray-500"
                >
                  <option value="all">All branches</option>
                  {branchFilterOptions.map((branch) => (
                    <option key={branch.id} value={String(branch.id)}>
                      {branch.name}
                      {branch.is_headquarters ? " (HQ)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Status
                </label>
                <select
                  value={
                    filters.is_active === "all"
                      ? "all"
                      : filters.is_active
                        ? "active"
                        : "inactive"
                  }
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "all") {
                      setFilter("is_active", "all");
                    } else {
                      setFilter("is_active", value === "active");
                    }
                  }}
                  className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  <option value="all">All</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              {canViewInternalMinistries && (
                <div className="min-w-0">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Visibility
                  </label>
                  <select
                    value={filters.visibility ?? "directory"}
                    onChange={(event) =>
                      setFilter(
                        "visibility",
                        event.target.value as
                          | "directory"
                          | "internal"
                          | "all",
                      )
                    }
                    className="w-full rounded-md border border-gray-200 px-3 py-2 min-h-[44px] text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="directory">Directory</option>
                    <option value="internal">Internal</option>
                    <option value="all">All</option>
                  </select>
                </div>
              )}

              <div className="flex w-full items-end tablet:w-auto">
                <Button
                  variant="tertiary"
                  onClick={handleResetFilters}
                  className="w-full tablet:w-auto min-h-[44px]"
                >
                  Reset
                </Button>
              </div>
            </div>
          </Card>

          <Card className="!p-0">
            {loading || filters.branch === null ? (
              <div className="py-12 flex justify-center">
                <LoadingSpinner />
              </div>
            ) : error ? (
              <ErrorMessage message={error} />
            ) : ministries.length === 0 ? (
              <div className="py-12 text-center">
                <h3 className="text-lg font-semibold text-gray-600">
                  No ministries yet
                </h3>
                <p className="text-sm text-gray-500 mt-2">
                  Once you add your first ministry team, you&rsquo;ll see it
                  listed here.
                </p>
              </div>
            ) : visibleMinistries.length === 0 ? (
              <div className="py-12 text-center">
                <h3 className="text-lg font-semibold text-gray-600">
                  No matching ministries
                </h3>
                <p className="text-sm text-gray-500 mt-2">
                  Try a different search, or reset filters to see all
                  ministries.
                </p>
              </div>
            ) : (
              <Table
                cardBreakpoint="tablet"
                data={visibleMinistries.map((ministry) => ({
                  ...ministry,
                  membersCount:
                    ministry.member_count ?? ministry.memberships?.length ?? 0,
                }))}
                columns={[
                  {
                    header: "Ministry",
                    accessor: "name" as const,
                    render: (_value, row: any) => {
                      const code = (row.code || "").trim();
                      const name = row.name || "Untitled Ministry";
                      return (
                        <div>
                          <button
                            type="button"
                            onClick={() => handleView(row as Ministry)}
                            className={TABLE_ENTITY_LINK_CLASS}
                          >
                            {name}
                          </button>
                          <div className="mt-1 text-xs text-gray-500">
                            {code}
                          </div>
                        </div>
                      );
                    },
                  },
                  {
                    header: "Branch",
                    accessor: "branch" as const,
                    render: (_value, row: any) => {
                      if (row.scope === "NATIONAL") {
                        return (
                          <span className="chip-primary text-xs">National</span>
                        );
                      }
                      const ministryBranch =
                        row.branch != null
                          ? (branchById.get(Number(row.branch)) ?? null)
                          : null;
                      if (!ministryBranch) {
                        return <span className="text-gray-700">—</span>;
                      }
                      const branchName = ministryBranch.name?.trim() || "—";
                      return (
                        <span
                          className={`${CLUSTER_BRANCH_CHIP_CLASSNAME} text-xs`}
                          style={getBranchOutlineBadgeStyle(
                            ministryBranch.id,
                            ministryBranch.is_headquarters,
                          )}
                        >
                          {ministryBranch.is_headquarters
                            ? `${branchName} (HQ)`
                            : branchName}
                        </span>
                      );
                    },
                  },
                  {
                    header: "Coordinator",
                    accessor: "primary_coordinator" as const,
                    render: (_value, row: any) => (
                      <span className="text-sm text-gray-700">
                        {row.primary_coordinator
                          ? formatPersonName(row.primary_coordinator)
                          : "—"}
                      </span>
                    ),
                  },
                  {
                    header: "Members",
                    accessor: "membersCount" as const,
                    render: (value: number) => (
                      <span className="text-gray-700">{value}</span>
                    ),
                  },
                  {
                    header: "Location / Schedule",
                    accessor: "meeting_location" as const,
                    render: (_value, row: any) => {
                      const schedule = row.meeting_schedule as Record<
                        string,
                        string
                      > | null;
                      const scheduleParts = [
                        schedule?.day,
                        schedule?.time,
                        schedule?.window,
                      ].filter(Boolean);
                      return (
                        <div className="space-y-1 text-gray-700">
                          <div>{row.meeting_location || "—"}</div>
                          <div className="text-xs text-gray-500">
                            {scheduleParts.length > 0
                              ? scheduleParts.join(" ")
                              : "No schedule"}
                          </div>
                        </div>
                      );
                    },
                  },
                  {
                    header: "Actions",
                    accessor: "id" as const,
                    render: (_value, row: any) => (
                      <div className="flex items-center gap-2 flex-nowrap justify-end">
                        <button
                          type="button"
                          onClick={() => handleView(row as Ministry)}
                          className="flex items-center justify-center p-2 min-h-[44px] min-w-[44px] text-green-600 hover:bg-green-50 rounded-md transition-colors"
                          title="View Ministry"
                          aria-label="View Ministry"
                        >
                          <svg
                            className="w-4 h-4"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                            />
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                            />
                          </svg>
                        </button>
                        {userCanEditMinistry(row as Ministry) && (
                          <button
                            type="button"
                            onClick={() => handleEdit(row as Ministry)}
                            className="flex items-center justify-center p-2 min-h-[44px] min-w-[44px] text-primary hover:bg-primary/10 rounded-md transition-colors"
                            title="Edit Ministry"
                            aria-label="Edit Ministry"
                          >
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                              />
                            </svg>
                          </button>
                        )}
                        {canWriteMinistriesAccess && (
                          <button
                            type="button"
                            onClick={() => handleMarkInactive(row as Ministry)}
                            className="flex items-center justify-center p-2 min-h-[44px] min-w-[44px] text-gray-600 hover:bg-gray-50 rounded-md transition-colors"
                            title="Mark Inactive"
                            aria-label="Mark Inactive"
                          >
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z"
                              />
                            </svg>
                          </button>
                        )}
                        {userCanHardDelete && (
                            <button
                              type="button"
                              onClick={() => handleHardDelete(row as Ministry)}
                              className="flex items-center justify-center p-2 min-h-[44px] min-w-[44px] text-red-600 hover:bg-red-50 rounded-md transition-colors"
                              title={
                                isSystemMinistry(row as Ministry)
                                  ? "Delete system ministry (admin only)"
                                  : "Delete Ministry"
                              }
                              aria-label="Delete Ministry"
                            >
                              <svg
                                className="w-4 h-4"
                                fill="none"
                                stroke="currentColor"
                                viewBox="0 0 24 24"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2}
                                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                                />
                              </svg>
                            </button>
                          )}
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </Card>
        </div>
      </DashboardLayout>

      <Modal
        isOpen={isViewOpen}
        onClose={() => {
          setIsViewOpen(false);
          setViewMinistry(null);
        }}
        title=""
        hideHeader={true}
      >
        {detailLoading && !viewMinistry ? (
          <div className="py-12 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : viewMinistry ? (
          <MinistryView
            ministry={viewMinistry}
            onEdit={
              viewMinistry && userCanEditMinistry(viewMinistry)
                ? () => {
                    setNeedPeopleCatalog(true);
                    setIsViewOpen(false);
                    setEditMinistry(viewMinistry);
                    setIsEditOpen(true);
                    setViewMinistry(null);
                  }
                : undefined
            }
            onDelete={
              canWriteMinistriesAccess
                ? () => {
                    setIsViewOpen(false);
                    handleMarkInactive(viewMinistry);
                    setViewMinistry(null);
                  }
                : undefined
            }
            onHardDelete={
              userCanHardDelete && viewMinistry
                ? () => {
                    setIsViewOpen(false);
                    handleHardDelete(viewMinistry);
                    setViewMinistry(null);
                  }
                : undefined
            }
            onClose={() => {
              setIsViewOpen(false);
              setViewMinistry(null);
            }}
            onRefresh={
              viewMinistry
                ? async () => {
                    try {
                      const response = await ministriesApi.retrieve(
                        viewMinistry.id,
                      );
                      setViewMinistry(response.data);
                    } catch (error) {
                      console.error("Failed to refresh ministry", error);
                    }
                  }
                : undefined
            }
          />
        ) : null}
      </Modal>

      <Modal
        isOpen={isCreateOpen}
        onClose={() => {
          if (!isSubmitting) {
            setIsCreateOpen(false);
            setFormError(null);
          }
        }}
        title="Add Ministry"
        closeOnOutsideClick={false}
      >
        {peopleError && <ErrorMessage message={peopleError} />}
        {peopleLoading ? (
          <div className="py-12 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : (
          <MinistryForm
            people={people}
            cadenceOptions={cadenceOptionsForForm}
            categoryOptions={categoryOptionsForForm}
            canChangeVisibility={canWriteMinistriesAccess}
            onSubmit={async (values: MinistryFormValues) => {
              try {
                setIsSubmitting(true);
                setFormError(null);

                const meetingSchedule: Record<string, string> = {};
                if (values.meeting_schedule_day) {
                  meetingSchedule.day = values.meeting_schedule_day;
                }
                if (values.meeting_schedule_time) {
                  meetingSchedule.time = values.meeting_schedule_time;
                }
                if (values.meeting_schedule_window) {
                  meetingSchedule.window = values.meeting_schedule_window;
                }
                if (values.meeting_schedule_notes) {
                  meetingSchedule.notes = values.meeting_schedule_notes;
                }

                const supportIds = Array.from(
                  new Set(
                    values.support_coordinator_ids
                      .filter(Boolean)
                      .map((id) => Number(id))
                      .filter((id) => !Number.isNaN(id)),
                  ),
                );

                const payload = {
                  name: values.name.trim(),
                  code: values.code.trim().toUpperCase(),
                  description: values.description,
                  category: values.category,
                  activity_cadence: values.activity_cadence,
                  primary_coordinator_id: values.primary_coordinator_id
                    ? Number(values.primary_coordinator_id)
                    : null,
                  support_coordinator_ids: supportIds,
                  scope: values.scope,
                  branch:
                    values.scope === "NATIONAL"
                      ? null
                      : values.branch_id
                        ? Number(values.branch_id)
                        : null,
                  meeting_location: values.meeting_location,
                  meeting_schedule:
                    Object.keys(meetingSchedule).length > 0
                      ? meetingSchedule
                      : null,
                  default_call_offset_minutes: toOffsetMinutes(
                    values.default_call_offset_minutes,
                  ),
                  default_release_offset_minutes: toOffsetMinutes(
                    values.default_release_offset_minutes,
                  ),
                  communication_channel:
                    values.communication_channel || undefined,
                  is_active: values.is_active,
                  visibility: values.show_in_directory
                    ? ("DIRECTORY" as const)
                    : ("INTERNAL" as const),
                };

                const created = await createMinistry(payload);

                // Add members to the newly created ministry
                if (values.members && values.members.length > 0) {
                  try {
                    await Promise.all(
                      values.members.map((member) =>
                        addMember({
                          ministry: created.id,
                          member_id: Number(member.member_id),
                          role: member.role,
                          skills: member.skills || "",
                          notes: member.notes || "",
                          is_active: member.is_active !== false,
                          ...(isNccRoster(created)
                            ? {
                                grant_lessons_teacher_access:
                                  member.grant_lessons_teacher_access !== false,
                              }
                            : {}),
                          ...(isBibleSharersRoster(created)
                            ? {
                                grant_evangelism_bible_sharer_access:
                                  member.grant_evangelism_bible_sharer_access !==
                                  false,
                              }
                            : {}),
                        } as Partial<MinistryMember>),
                      ),
                    );
                  } catch (memberError) {
                    console.error("Error adding members:", memberError);
                    toast.error(
                      "Ministry created but some members could not be added.",
                    );
                  }
                }

                await fetchMinistries();

                toast.success(`Ministry "${created.name}" has been created.`);
                setIsCreateOpen(false);
                setFormError(null);
              } catch (submitError) {
                if (submitError instanceof AxiosError) {
                  const data = submitError.response?.data;
                  if (data && typeof data === "object") {
                    let message =
                      (Array.isArray((data as any).non_field_errors) &&
                        (data as any).non_field_errors[0]) ||
                      (typeof (data as any).detail === "string" &&
                        (data as any).detail);

                    if (!message) {
                      const firstFieldError = Object.values(
                        data as Record<string, unknown>,
                      ).find(
                        (value) =>
                          Array.isArray(value) && typeof value[0] === "string",
                      ) as string[] | undefined;
                      message = firstFieldError ? firstFieldError[0] : null;
                    }

                    setFormError(
                      message ??
                        "Unable to create ministry. Please fix the highlighted fields.",
                    );
                  } else {
                    setFormError(
                      "Unable to create ministry. Please fix the highlighted fields.",
                    );
                  }
                } else if (submitError instanceof Error) {
                  setFormError(submitError.message);
                } else {
                  setFormError("Unable to create ministry. Please try again.");
                }
              } finally {
                setIsSubmitting(false);
              }
            }}
            onCancel={() => {
              if (!isSubmitting) {
                setIsCreateOpen(false);
                setFormError(null);
              }
            }}
            isSubmitting={isSubmitting}
            error={formError}
            submitLabel="Create Ministry"
          />
        )}
      </Modal>

      <ConfirmationModal
        isOpen={markInactiveConfirmation.isOpen}
        onClose={closeMarkInactiveConfirmation}
        onConfirm={handleMarkInactiveConfirm}
        title="Mark Ministry Inactive"
        message={`Mark the "${markInactiveConfirmation.ministry?.name}" ministry as inactive? It will be hidden from the default active list.`}
        confirmText="Mark Inactive"
        cancelText="Cancel"
        variant="warning"
        loading={markInactiveConfirmation.loading}
      />

      <ConfirmationModal
        isOpen={deleteConfirmation.isOpen}
        onClose={closeDeleteConfirmation}
        onConfirm={handleDeleteConfirm}
        title="Delete Ministry Permanently"
        message={
          deleteConfirmation.ministry &&
          isSystemMinistry(deleteConfirmation.ministry)
            ? `Delete the system ministry "${deleteConfirmation.ministry.name}"? This cannot be undone. Related roster memberships will be removed, and features that rely on this roster may stop working until it is recreated.`
            : `Are you sure you want to delete the "${deleteConfirmation.ministry?.name}" ministry? This action cannot be undone and will permanently remove this ministry from the system.`
        }
        confirmText="Delete Ministry"
        cancelText="Cancel"
        variant="danger"
        loading={deleteConfirmation.loading}
      />

      <Modal
        isOpen={isEditOpen}
        onClose={() => {
          if (!isSubmitting) {
            setIsEditOpen(false);
            setEditMinistry(null);
            setFormError(null);
          }
        }}
        title="Edit Ministry"
        closeOnOutsideClick={false}
      >
        {peopleError && <ErrorMessage message={peopleError} />}
        {peopleLoading || detailLoading || !editMinistry ? (
          <div className="py-12 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : (
          <MinistryForm
            people={people}
            cadenceOptions={cadenceOptionsForForm}
            categoryOptions={categoryOptionsForForm}
            initialData={editMinistry}
            coordinatorOnlyEdit={!canWriteMinistriesAccess}
            canChangeVisibility={canWriteMinistriesAccess}
            onSubmit={async (values: MinistryFormValues) => {
              try {
                setIsSubmitting(true);
                setFormError(null);

                const meetingSchedule: Record<string, string> = {};
                if (values.meeting_schedule_day) {
                  meetingSchedule.day = values.meeting_schedule_day;
                }
                if (values.meeting_schedule_time) {
                  meetingSchedule.time = values.meeting_schedule_time;
                }
                if (values.meeting_schedule_window) {
                  meetingSchedule.window = values.meeting_schedule_window;
                }
                if (values.meeting_schedule_notes) {
                  meetingSchedule.notes = values.meeting_schedule_notes;
                }

                const supportIds = Array.from(
                  new Set(
                    values.support_coordinator_ids
                      .filter(Boolean)
                      .map((id) => Number(id))
                      .filter((id) => !Number.isNaN(id)),
                  ),
                );

                const isCommittee = isClusterCommitteeRoster(editMinistry);
                const hqClusterSenior = Boolean(
                  user?.branch_is_headquarters &&
                    user.module_coordinator_assignments?.some(
                      (assignment) =>
                        assignment.module === "CLUSTER" &&
                        assignment.level === "SENIOR_COORDINATOR",
                    ),
                );
                const canEditLeadership =
                  canWriteMinistriesAccess ||
                  (isCommittee &&
                    (user?.cluster_committee_role === "PRIMARY" ||
                      hqClusterSenior));
                const coordinatorOnlyEdit = !canWriteMinistriesAccess;
                const lockLeadership = !canEditLeadership;
                const payload = {
                  name: values.name.trim(),
                  description: values.description,
                  category: values.category,
                  activity_cadence: values.activity_cadence,
                  meeting_location: values.meeting_location,
                  meeting_schedule:
                    Object.keys(meetingSchedule).length > 0
                      ? meetingSchedule
                      : null,
                  default_call_offset_minutes: toOffsetMinutes(
                    values.default_call_offset_minutes,
                  ),
                  default_release_offset_minutes: toOffsetMinutes(
                    values.default_release_offset_minutes,
                  ),
                  communication_channel:
                    values.communication_channel || undefined,
                  ...(coordinatorOnlyEdit
                    ? {}
                    : {
                        code: values.code.trim().toUpperCase(),
                        scope: values.scope,
                        branch:
                          values.scope === "NATIONAL"
                            ? null
                            : values.branch_id
                              ? Number(values.branch_id)
                              : null,
                        is_active: values.is_active,
                        visibility: values.show_in_directory
                          ? ("DIRECTORY" as const)
                          : ("INTERNAL" as const),
                      }),
                  ...(lockLeadership
                    ? {}
                    : {
                        primary_coordinator_id: values.primary_coordinator_id
                          ? Number(values.primary_coordinator_id)
                          : null,
                        support_coordinator_ids: supportIds,
                      }),
                };

                const updated = await updateMinistry(editMinistry.id, payload);

                // Sync memberships: add new, remove deleted, update roles
                try {
                  const existingMemberships = editMinistry.memberships || [];

                  // Remove deleted members
                  if (
                    values.removed_member_ids &&
                    values.removed_member_ids.length > 0
                  ) {
                    await Promise.all(
                      values.removed_member_ids.map((id) => removeMember(id)),
                    );
                  }

                  // Add new members or update existing ones
                  await Promise.all(
                    values.members.map(async (member) => {
                      const existingMembership = existingMemberships.find(
                        (m: any) => String(m.member.id) === member.member_id,
                      );

                      if (!existingMembership) {
                        // New member - add it
                        await addMember({
                          ministry: updated.id,
                          member_id: Number(member.member_id),
                          role: member.role,
                          skills: member.skills || "",
                          notes: member.notes || "",
                          is_active: member.is_active !== false,
                          ...(isNccRoster(updated)
                            ? {
                                grant_lessons_teacher_access:
                                  member.grant_lessons_teacher_access !== false,
                              }
                            : {}),
                          ...(isBibleSharersRoster(updated)
                            ? {
                                grant_evangelism_bible_sharer_access:
                                  member.grant_evangelism_bible_sharer_access !==
                                  false,
                              }
                            : {}),
                        } as Partial<MinistryMember>);
                      } else {
                        // Existing member - check if any fields changed
                        const needsUpdate =
                          existingMembership.role !== member.role ||
                          (existingMembership.skills || "") !==
                            (member.skills || "") ||
                          (existingMembership.notes || "") !==
                            (member.notes || "") ||
                          existingMembership.is_active !==
                            (member.is_active !== false) ||
                          (isNccRoster(updated) &&
                            Boolean(
                              existingMembership.has_lessons_teacher_access,
                            ) !==
                              (member.grant_lessons_teacher_access !==
                                false)) ||
                          (isBibleSharersRoster(updated) &&
                            Boolean(
                              existingMembership.has_evangelism_bible_sharer_access,
                            ) !==
                              (member.grant_evangelism_bible_sharer_access !==
                                false));

                        if (needsUpdate) {
                          await updateMember(existingMembership.id, {
                            role: member.role,
                            skills: member.skills || "",
                            notes: member.notes || "",
                            is_active: member.is_active !== false,
                            ...(isNccRoster(updated)
                              ? {
                                  grant_lessons_teacher_access:
                                    member.grant_lessons_teacher_access !==
                                    false,
                                }
                              : {}),
                            ...(isBibleSharersRoster(updated)
                              ? {
                                  grant_evangelism_bible_sharer_access:
                                    member.grant_evangelism_bible_sharer_access !==
                                    false,
                                }
                              : {}),
                          });
                        }
                      }
                    }),
                  );
                } catch (memberError) {
                  console.error("Error syncing members:", memberError);
                  toast.error(
                    "Ministry updated but some member changes could not be applied.",
                  );
                }

                await fetchMinistries();

                toast.success(`Ministry “${updated.name}” has been updated.`);
                setIsEditOpen(false);
                setEditMinistry(null);
                setFormError(null);
              } catch (submitError) {
                if (submitError instanceof AxiosError) {
                  const data = submitError.response?.data;
                  if (data && typeof data === "object") {
                    let message =
                      (Array.isArray((data as any).non_field_errors) &&
                        (data as any).non_field_errors[0]) ||
                      (typeof (data as any).detail === "string" &&
                        (data as any).detail);

                    if (!message) {
                      const firstFieldError = Object.values(
                        data as Record<string, unknown>,
                      ).find(
                        (value) =>
                          Array.isArray(value) && typeof value[0] === "string",
                      ) as string[] | undefined;
                      message = firstFieldError ? firstFieldError[0] : null;
                    }

                    setFormError(
                      message ??
                        "Unable to update ministry. Please fix the highlighted fields.",
                    );
                  } else {
                    setFormError(
                      "Unable to update ministry. Please fix the highlighted fields.",
                    );
                  }
                } else if (submitError instanceof Error) {
                  setFormError(submitError.message);
                } else {
                  setFormError("Unable to update ministry. Please try again.");
                }
              } finally {
                setIsSubmitting(false);
              }
            }}
            onCancel={() => {
              if (!isSubmitting) {
                setIsEditOpen(false);
                setEditMinistry(null);
                setFormError(null);
              }
            }}
            isSubmitting={isSubmitting}
            error={formError}
            submitLabel="Update Ministry"
          />
        )}
      </Modal>
    </>
  );
}
