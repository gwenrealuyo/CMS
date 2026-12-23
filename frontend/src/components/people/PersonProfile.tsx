import Link from "next/link";
import {
  Person,
  Journey,
  Family,
  JourneyType,
  ClusterMembership,
} from "@/src/types/person";
import { Cluster } from "@/src/types/cluster";
import { Branch } from "@/src/types/branch";
import Button from "@/src/components/ui/Button";
import { useEffect, useState, useMemo } from "react";
import { branchesApi } from "@/src/lib/api";
import { compareJourneysNewestFirst } from "@/src/lib/journeySort";
import { useAuth } from "@/src/contexts/AuthContext";
import { useEventTypeOptions } from "@/src/hooks/useEventTypeOptions";
import AdminResetPasswordModal from "@/src/components/people/AdminResetPasswordModal";
import PersonAvatar from "@/src/components/people/PersonAvatar";
import DetailFieldRow from "@/src/components/ui/DetailFieldRow";
import ExpandableText from "@/src/components/ui/ExpandableText";
import { getPersonRoleColor } from "@/src/lib/personRole";
import { formatPersonStatusLabel } from "@/src/lib/personStatus";
import { formatDisplayDate as formatApiDate } from "@/src/lib/date";
import {
  BAPTIZED_BY_LABEL,
  HG_WITNESSED_BY_LABEL,
  NOT_SURE_OPTION_LABEL,
  journeyVerifierLabel,
  personIdString,
} from "@/src/lib/baptismVerifiers";
import { memberCareActionLabel } from "@/src/lib/memberCare";
import { formatPersonName, formatPersonLegalName } from "@/src/lib/name";
function TrashIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
      />
    </svg>
  );
}

function clusterStubFromMembership(membership: ClusterMembership): Cluster {
  return {
    id: membership.id,
    name: membership.name,
    code: membership.code,
    coordinator: null,
    location: "",
    meeting_schedule: "",
    description: "",
    created_at: "",
  };
}

function formatAuditDateTime(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function clusterQuickFactLabel(c: Pick<Cluster, "name" | "code">) {
  const name = (c.name || "").trim() || "Unnamed cluster";
  const code = (c.code || "").trim();
  return code ? `${name} (${code})` : name;
}

function DeletePersonButton({
  onClick,
  buttonClassName,
}: {
  onClick: () => void;
  buttonClassName?: string;
}) {
  const sizeClass =
    buttonClassName ?? "h-10 min-h-[44px] px-4 text-sm font-medium shrink-0";

  return (
    <Button
      onClick={onClick}
      variant="secondary"
      aria-label="Delete permanently"
      title="Delete permanently"
      className={`!text-red-600 bg-white border border-red-200 hover:bg-red-50 hover:border-red-300 flex items-center justify-center !min-h-0 shrink-0 ${sizeClass}`}
    >
      <TrashIcon />
    </Button>
  );
}

interface PersonProfileProps {
  person: Person;
  clusters?: Cluster[];
  families?: Family[];
  onViewCluster?: (cluster: Cluster) => void;
  onViewFamily?: (family: Family) => void;
  onNoFamilyClick?: (person: Person) => void;
  onNoClusterClick?: (person: Person) => void;
  onViewPerson?: (personId: string) => void;
  onEdit: () => void;
  onDelete: () => void;
  onAddTimeline: () => void;
  onClose: () => void;
  hideEditButton?: boolean;
  hideDeleteButton?: boolean;
  showTopHeader?: boolean;
  initialTab?: "overview" | "timeline";
}

function journeysFromPerson(person: Person): Journey[] {
  return Array.isArray(person.journeys) ? person.journeys.slice() : [];
}

export default function PersonProfile({
  person,
  clusters,
  families,
  onViewCluster,
  onViewFamily,
  onNoFamilyClick,
  onNoClusterClick,
  onViewPerson,
  onEdit,
  onDelete,
  onAddTimeline,
  onClose,
  hideEditButton = false,
  hideDeleteButton = false,
  showTopHeader = true,
  initialTab = "overview",
}: PersonProfileProps) {
  const { user } = useAuth();
  const { getLabel: getEventTypeLabel } = useEventTypeOptions();
  const [resetPasswordOpen, setResetPasswordOpen] = useState(false);
  const canResetPassword = user?.role === "ADMIN" && person.role !== "VISITOR";
  const isAdmin = user?.role === "ADMIN";
  const lastUpdatedByLabel = [
    person.updated_by_name?.trim(),
    formatAuditDateTime(person.updated_at),
  ]
    .filter(Boolean)
    .join(" · ");
  const [activeTab, setActiveTab] = useState<"overview" | "timeline">(() =>
    initialTab === "timeline" && person.can_view_journey_timeline !== false
      ? "timeline"
      : "overview",
  );

  const [journeys, setJourneys] = useState<Journey[]>(() =>
    journeysFromPerson(person),
  );
  const [journeySearch, setJourneySearch] = useState("");
  const [journeyFilter, setJourneyFilter] = useState<JourneyType | "ALL">(
    "ALL",
  );
  const [branch, setBranch] = useState<Branch | null>(null);

  useEffect(() => {
    setJourneys(journeysFromPerson(person));
  }, [person.id, person.journeys]);

  // Fetch branch information if branch ID exists
  useEffect(() => {
    if (person.branch) {
      branchesApi
        .getById(person.branch)
        .then((response) => setBranch(response.data))
        .catch((err) => {
          console.error("Failed to fetch branch:", err);
          setBranch(null);
        });
    } else {
      setBranch(null);
    }
  }, [person.branch]);

  // Redirect to overview if user doesn't have permission to view timeline tab
  useEffect(() => {
    if (
      activeTab === "timeline" &&
      person.can_view_journey_timeline === false
    ) {
      setActiveTab("overview");
    }
  }, [activeTab, person.can_view_journey_timeline]);

  const formatJourneyType = (type: string) => {
    if (!type) return "";
    return type
      .split("_")
      .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
      .join(" ");
  };

  const getJourneyBadgeClasses = (type: string) => {
    switch (type) {
      case "BAPTISM":
        return "bg-blue-100 text-blue-800";
      case "SPIRIT":
        return "bg-orange-100 text-orange-800";
      case "CLUSTER":
        return "bg-purple-100 text-purple-800";
      case "LESSON":
        return "bg-green-100 text-green-800";
      case "EVENT_ATTENDANCE":
        return "bg-sky-100 text-sky-800";
      case "MINISTRY":
        return "bg-pink-100 text-pink-800";
      case "BRANCH_TRANSFER":
        return "bg-indigo-100 text-indigo-800";
      case "NOTE":
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const ProfileFieldRow = DetailFieldRow;

  const renderLinkedPersonName = (
    personId?: string | number | null,
    displayName?: string | null,
  ) => {
    const name = (displayName || "").trim();
    const id = personIdString(personId);
    if (!name) return null;
    if (!onViewPerson || !id) {
      return <span className="text-sm text-gray-800">{name}</span>;
    }
    return (
      <button
        type="button"
        onClick={() => onViewPerson(id)}
        className="text-sm font-medium text-primary hover:underline text-left"
      >
        {name}
      </button>
    );
  };

  const prettifyFirstActivity = (rawValue?: string) => {
    if (!rawValue) return "Not specified";
    return getEventTypeLabel(rawValue) || rawValue;
  };

  // Date-only values use shared calendar-day formatting (no UTC shift).
  const formatDisplayDate = (rawValue?: string | null) => {
    if (!rawValue) return rawValue;
    const value = rawValue.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return formatApiDate(value) || rawValue;
    }
    return rawValue;
  };

  // Filter and sort journeys for virtualization
  const filteredAndSortedJourneys = useMemo(() => {
    let filtered = journeys || [];

    // Filter by search
    if (journeySearch.trim()) {
      const searchLower = journeySearch.toLowerCase();
      filtered = filtered.filter(
        (j) =>
          j.title?.toLowerCase().includes(searchLower) ||
          j.description?.toLowerCase().includes(searchLower) ||
          j.type?.toLowerCase().includes(searchLower),
      );
    }

    // Filter by type
    if (journeyFilter !== "ALL") {
      filtered = filtered.filter((j) => j.type === journeyFilter);
    }

    // Newest first: date, then created_at, then id (same-day tie-break)
    return [...filtered].sort(compareJourneysNewestFirst);
  }, [journeys, journeySearch, journeyFilter]);

  const personClusters = useMemo(() => {
    if (!clusters?.length) return [];
    const clusterIdSet = new Set(
      (person.cluster_ids ?? []).map((id) => String(id)),
    );
    const seen = new Set<string>();
    const out: Cluster[] = [];
    for (const cc of clusters) {
      const inMembers = cc.members?.some(
        (memberId) => String(memberId) === String(person.id),
      );
      const coordId = cc.coordinator_id ?? cc.coordinator?.id ?? null;
      const isCoordinator =
        coordId != null && String(coordId) === String(person.id);
      const inClusterIds = clusterIdSet.has(String(cc.id));
      if (!inMembers && !isCoordinator && !inClusterIds) continue;
      const key = String(cc.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cc);
    }
    return out;
  }, [clusters, person.id, person.cluster_ids]);

  const linkedClusters = useMemo(() => {
    const raw =
      person.cluster_memberships != null
        ? person.cluster_memberships.map(clusterStubFromMembership)
        : personClusters;
    const primaryId =
      person.primary_cluster_id != null
        ? String(person.primary_cluster_id)
        : person.primary_cluster?.id != null
          ? String(person.primary_cluster.id)
          : null;
    if (!primaryId) return raw;
    return [...raw].sort((a, b) => {
      const aPrimary = String(a.id) === primaryId ? 0 : 1;
      const bPrimary = String(b.id) === primaryId ? 0 : 1;
      return aPrimary - bPrimary;
    });
  }, [
    person.cluster_memberships,
    person.primary_cluster,
    person.primary_cluster_id,
    personClusters,
  ]);

  const personFamilies = useMemo(() => {
    if (!families?.length) return [];
    return families.filter((f) =>
      f.members?.some((memberId) => String(memberId) === String(person.id)),
    );
  }, [families, person.id]);

  const hasFamilyNames = (person.family_names?.length ?? 0) > 0;
  const canViewFamily = Boolean(onViewFamily) && personFamilies.length > 0;
  const canAssignFamily =
    Boolean(onNoFamilyClick) && personFamilies.length === 0 && !hasFamilyNames;
  const hasClusterCodes = (person.cluster_codes?.length ?? 0) > 0;
  const canViewCluster = Boolean(onViewCluster) && linkedClusters.length > 0;
  const canAssignCluster =
    Boolean(onNoClusterClick) &&
    linkedClusters.length === 0 &&
    !hasClusterCodes;
  const showFamilyRelationship = canViewFamily || canAssignFamily;
  const showClusterRelationship = canViewCluster || canAssignCluster;

  const handleQuickFactsViewFamily = () => {
    const primary = personFamilies[0];
    if (primary && onViewFamily) {
      onViewFamily(primary);
    } else if (onNoFamilyClick) {
      onNoFamilyClick(person);
    }
  };

  const handleQuickFactsViewCluster = () => {
    const primary = linkedClusters[0];
    if (primary && onViewCluster) {
      onViewCluster(primary);
      return;
    }
    // Codes without catalog: display-only; don't open assign flow.
    if (person.cluster_codes?.length) {
      return;
    }
    if (onNoClusterClick) onNoClusterClick(person);
  };

  const renderTypeIcon = (type: string) => {
    // Small icons inspired by the header style, per event type
    switch (type) {
      case "BAPTISM":
        return (
          <div className="w-7 h-7 rounded-lg bg-blue-100 border border-blue-200 flex items-center justify-center">
            <svg
              className="w-4 h-4 text-blue-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 3.75s5.25 5.148 5.25 9.072A5.25 5.25 0 0112 18.75a5.25 5.25 0 01-5.25-5.928C6.75 8.898 12 3.75 12 3.75z"
              />
            </svg>
          </div>
        );
      case "SPIRIT":
        return (
          <div className="w-7 h-7 rounded-lg bg-orange-100 border border-orange-200 flex items-center justify-center">
            <svg
              className="w-5 h-5 text-orange-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 3c2.4 2.1 4.2 4.4 4.2 6.9 0 3-2.2 5.4-4.2 7.2-2-1.8-4.2-4.2-4.2-7.2C7.8 7.4 9.6 5.1 12 3z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 7.5c1.3 1.2 2.3 2.5 2.3 4.1 0 1.9-1.29 3.3-2.3 4.2-1.01-.9-2.3-2.3-2.3-4.2 0-1.6 1-2.9 2.3-4.1z"
              />
            </svg>
          </div>
        );
      case "CLUSTER":
        return (
          <div className="w-7 h-7 rounded-lg bg-purple-100 border border-purple-200 flex items-center justify-center">
            <svg
              className="w-5 h-5 text-purple-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <circle cx="12" cy="8" r="2.3" strokeWidth={1.5} />
              <circle cx="9.1" cy="11.4" r="2.3" strokeWidth={1.5} />
              <circle cx="14.9" cy="11.4" r="2.3" strokeWidth={1.5} />
              <circle cx="12" cy="15" r="2.3" strokeWidth={1.5} />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M12 6.2V4.2m0 0c1.4-.6 2.6-.1 3.5 1"
              />
            </svg>
          </div>
        );
      case "LESSON":
        return (
          <div className="w-6 h-6 rounded-lg bg-green-100 border border-green-200 flex items-center justify-center">
            <svg
              className="w-4 h-4 text-green-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 6.75c-2.5-1.5-4.238-2.25-6-2.25v12c1.762 0 3.5.75 6 2.25m0-12c2.5-1.5 4.238-2.25 6-2.25v12c-1.762 0-3.5.75-6 2.25m0-12v12"
              />
            </svg>
          </div>
        );
      case "EVENT_ATTENDANCE":
        return (
          <div className="w-6 h-6 rounded-lg bg-sky-100 border border-sky-200 flex items-center justify-center">
            <svg
              className="w-4 h-4 text-sky-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10 14h.01M14 14h.01M10 18h.01M14 18h.01"
              />
            </svg>
          </div>
        );
      case "MINISTRY":
        return (
          <div className="w-6 h-6 rounded-lg bg-pink-100 border border-pink-200 flex items-center justify-center">
            <svg
              className="w-4 h-4 text-pink-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
              />
            </svg>
          </div>
        );
      case "BRANCH_TRANSFER":
        return (
          <div className="w-6 h-6 rounded-lg bg-indigo-100 border border-indigo-200 flex items-center justify-center">
            <svg
              className="w-4 h-4 text-indigo-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
              />
            </svg>
          </div>
        );
      case "NOTE":
      default:
        return (
          <div className="w-7 h-7 rounded-lg bg-gray-100 border border-gray-200 flex items-center justify-center">
            <svg
              className="w-5 h-5 text-gray-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 4h8a2 2 0 012 2v12a2 2 0 01-2 2H8a2 2 0 01-2-2V6a2 2 0 012-2z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 4.5h8M8 6.5h8"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9.5 10h5M9.5 13h5M9.5 16h5"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 6l-1 1.2v9.6L7 18"
              />
            </svg>
          </div>
        );
    }
  };

  // removed duplicate renderTypeIcon

  const getStatusColor = (status: string) => {
    switch (status) {
      case "ACTIVE":
        return "bg-green-100 text-green-800";
      case "SEMIACTIVE":
        return "bg-yellow-100 text-yellow-800";
      case "INACTIVE":
        return "bg-gray-100 text-gray-800";
      case "DORMANT":
        return "bg-orange-100 text-orange-800";
      case "FALLAWAY":
        return "bg-violet-100 text-violet-800";
      case "DECEASED":
        return "bg-gray-100 text-gray-800";
      case "ONGOING":
        return "bg-green-100 text-green-800";
      case "NO_RESPONSE":
        return "bg-yellow-100 text-yellow-800";
      case "VISITOR":
        return "bg-red-100 text-red-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const isPanelMode = !showTopHeader;
  const footerActionBtnClass =
    "h-10 min-h-[44px] px-4 text-sm font-medium shrink-0";
  const resetPasswordBtnClass =
    "!text-lighthouse-rust bg-white border border-lighthouse-rust/25 hover:bg-lighthouse-rust/10 hover:border-lighthouse-rust/40";

  return (
    <div className="flex h-full min-h-0 flex-col space-y-0">
      {/* Header */}
      {showTopHeader && (
        <div className="flex items-center justify-between p-3 sm:p-4 border-b border-gray-200 flex-shrink-0 bg-white">
          <div className="flex-1 min-w-0 pr-2">
            <h2 className="text-sm sm:text-base font-medium text-gray-900 truncate">
              Person Details
            </h2>
            <p className="text-xs text-gray-600 mt-0.5 truncate">
              {formatPersonName(person)}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-red-600 hover:text-red-700 text-xl font-bold p-2 min-h-[44px] min-w-[44px] rounded-md hover:bg-red-50 transition-colors flex items-center justify-center flex-shrink-0"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      )}

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 md:p-4 lg:p-6">
        <div className="space-y-4">
          {/* Profile Header Card */}
          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
            <div className="flex flex-col sm:flex-row items-center sm:items-start space-y-2 sm:space-y-0 sm:space-x-3">
              <PersonAvatar person={person} size="lg" />
              <div className="flex-1 w-full sm:w-auto text-center sm:text-left">
                <h2 className="text-lg font-semibold text-gray-900 break-words">
                  {formatPersonName(person)}
                </h2>
                <p className="text-gray-500 text-sm">@{person.username}</p>
                {person.member_id?.trim() ? (
                  <p className="text-gray-500 text-sm">
                    {person.member_id.trim()}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5 mt-2">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${getPersonRoleColor(
                      person.role,
                    )}`}
                  >
                    {person.role}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${getStatusColor(
                      person.status,
                    )}`}
                  >
                    {person.status}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Tab Navigation */}
          <div className="border-b border-gray-200">
            <nav className="flex space-x-4 sm:space-x-6 overflow-x-auto">
              <button
                onClick={() => setActiveTab("overview")}
                className={`py-2.5 px-1.5 border-b-2 font-medium text-sm min-h-[40px] whitespace-nowrap ${
                  activeTab === "overview"
                    ? "border-primary text-primary"
                    : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                }`}
              >
                Overview
              </button>
              {person.can_view_journey_timeline !== false && (
                <button
                  onClick={() => setActiveTab("timeline")}
                  className={`py-2.5 px-1.5 border-b-2 font-medium text-sm min-h-[40px] whitespace-nowrap ${
                    activeTab === "timeline"
                      ? "border-primary text-primary"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Timeline
                </button>
              )}
            </nav>
          </div>

          {/* Tab Content */}
          <div>
            {activeTab === "overview" && (
              <div className="space-y-4 md:space-y-6">
                <div className="space-y-4">
                  <section className="bg-white rounded-xl border border-gray-200 p-3 md:p-4 shadow-sm">
                    <h3 className="text-sm font-semibold text-gray-900 mb-2">
                      Quick Facts
                    </h3>
                    <dl className="divide-y divide-gray-100">
                      <ProfileFieldRow
                        label="Status"
                        value={formatPersonStatusLabel(person.status)}
                        renderAsBadge
                        badgeClassName={getStatusColor(person.status)}
                      />
                      {person.latest_status_change?.reason?.trim() ? (
                        <ProfileFieldRow
                          label="Status reason"
                          value={person.latest_status_change.reason}
                        />
                      ) : null}
                      {person.open_care_case ? (
                        <>
                          <ProfileFieldRow
                            label="Care details"
                            value={person.open_care_case.details || null}
                            fallback="Not specified"
                          />
                          <ProfileFieldRow
                            label="Recommended action"
                            value={memberCareActionLabel(
                              person.open_care_case.recommended_action,
                              person.open_care_case.recommended_action_other,
                            )}
                            valueNode={
                              <span className="inline-flex flex-col items-start gap-1 text-sm text-gray-900 md:items-end">
                                <span>
                                  {memberCareActionLabel(
                                    person.open_care_case.recommended_action,
                                    person.open_care_case
                                      .recommended_action_other,
                                  )}
                                </span>
                                <Link
                                  href="/clusters?tab=care"
                                  className="text-primary hover:underline"
                                >
                                  Edit in Cluster Care
                                </Link>
                              </span>
                            }
                          />
                        </>
                      ) : null}
                      <ProfileFieldRow
                        label="Role"
                        value={person.role}
                        renderAsBadge
                        badgeClassName={getPersonRoleColor(person.role)}
                      />
                      <ProfileFieldRow
                        label="LAMP ID"
                        value={person.member_id?.trim() || null}
                        fallback="No LAMP ID"
                      />
                      <ProfileFieldRow
                        label="Branch"
                        value={
                          branch
                            ? `${branch.name}${
                                branch.is_headquarters ? " (HQ)" : ""
                              }`
                            : null
                        }
                        renderAsBadge
                        badgeClassName="bg-indigo-100 text-indigo-800"
                      />
                      <ProfileFieldRow
                        label="Family"
                        value={
                          personFamilies.length > 0
                            ? personFamilies.map((f) => f.name).join(", ")
                            : person.family_names?.length
                              ? person.family_names.join(", ")
                              : null
                        }
                        valueNode={
                          personFamilies.length > 0 ? (
                            <span className="inline-flex flex-wrap items-center justify-start md:justify-end gap-x-0 text-sm text-left md:text-right">
                              {personFamilies.map((fam, idx) => (
                                <span
                                  key={fam.id}
                                  className="inline-flex items-center max-w-full"
                                >
                                  {idx > 0 && (
                                    <span
                                      className="text-gray-500 mx-1 shrink-0"
                                      aria-hidden
                                    >
                                      ,
                                    </span>
                                  )}
                                  {onViewFamily ? (
                                    <button
                                      type="button"
                                      onClick={() => onViewFamily(fam)}
                                      className="font-medium text-primary hover:text-primary underline underline-offset-2 text-left md:text-right break-words"
                                    >
                                      {fam.name}
                                    </button>
                                  ) : (
                                    <span className="text-sm text-gray-800 break-words text-left md:text-right">
                                      {fam.name}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </span>
                          ) : person.family_names?.length ? (
                            <span className="text-sm text-gray-800">
                              {person.family_names.join(", ")}
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-2 text-sm flex-wrap justify-start md:justify-end">
                              {onNoFamilyClick ? (
                                <button
                                  type="button"
                                  onClick={handleQuickFactsViewFamily}
                                  className="text-red-600 font-medium hover:underline text-left md:text-right"
                                >
                                  None
                                </button>
                              ) : (
                                <span className="text-red-600 font-medium text-left md:text-right">
                                  None
                                </span>
                              )}
                              {onNoFamilyClick && (
                                <button
                                  type="button"
                                  onClick={handleQuickFactsViewFamily}
                                  className="text-xs font-medium text-primary hover:text-primary underline underline-offset-2"
                                >
                                  Assign family
                                </button>
                              )}
                            </div>
                          )
                        }
                      />
                      <ProfileFieldRow
                        label="Cluster"
                        value={
                          linkedClusters.length > 0
                            ? linkedClusters
                                .map((c) => clusterQuickFactLabel(c))
                                .join(", ")
                            : person.cluster_codes?.length
                              ? person.cluster_codes.join(", ")
                              : null
                        }
                        valueNode={
                          linkedClusters.length > 0 ? (
                            <span className="inline-flex flex-wrap items-center justify-start md:justify-end gap-x-0 text-sm text-left md:text-right">
                              {linkedClusters.map((cl, idx) => (
                                <span
                                  key={cl.id}
                                  className="inline-flex items-center max-w-full"
                                >
                                  {idx > 0 && (
                                    <span
                                      className="text-gray-500 mx-1 shrink-0"
                                      aria-hidden
                                    >
                                      ,
                                    </span>
                                  )}
                                  {onViewCluster ? (
                                    <button
                                      type="button"
                                      onClick={() => onViewCluster(cl)}
                                      className="font-medium text-primary hover:text-primary underline underline-offset-2 text-left md:text-right break-words"
                                    >
                                      {clusterQuickFactLabel(cl)}
                                    </button>
                                  ) : (
                                    <span className="text-sm text-gray-800 break-words text-left md:text-right">
                                      {clusterQuickFactLabel(cl)}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </span>
                          ) : person.cluster_codes?.length ? (
                            <span className="text-sm text-gray-800">
                              {person.cluster_codes.join(", ")}
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-2 text-sm flex-wrap justify-start md:justify-end">
                              {onNoClusterClick ? (
                                <button
                                  type="button"
                                  onClick={handleQuickFactsViewCluster}
                                  className="text-red-600 font-medium hover:underline text-left md:text-right"
                                >
                                  None
                                </button>
                              ) : (
                                <span className="text-red-600 font-medium text-left md:text-right">
                                  None
                                </span>
                              )}
                              {onNoClusterClick && (
                                <button
                                  type="button"
                                  onClick={handleQuickFactsViewCluster}
                                  className="text-xs font-medium text-primary hover:text-primary underline underline-offset-2"
                                >
                                  Assign cluster
                                </button>
                              )}
                            </div>
                          )
                        }
                      />
                      <ProfileFieldRow
                        label="5x5 Cord"
                        value={person.cord_name?.trim() || null}
                        fallback="None"
                      />
                      {isAdmin ? (
                        <ProfileFieldRow
                          label="Last updated by"
                          value={lastUpdatedByLabel || "Not recorded"}
                        />
                      ) : null}
                    </dl>
                  </section>

                  <section className="bg-white rounded-xl border border-gray-200 p-3 md:p-4 shadow-sm">
                    <h3 className="text-sm font-semibold text-gray-900 mb-2">
                      Contact
                    </h3>
                    <dl className="divide-y divide-gray-100">
                      <ProfileFieldRow
                        label="Email"
                        value={person.email}
                        fallback="No email provided"
                      />
                      <ProfileFieldRow
                        label="Phone"
                        value={person.phone}
                        fallback="No phone number provided"
                      />
                      <ProfileFieldRow
                        label="Address"
                        value={person.address}
                        fallback="No address provided"
                      />
                      <ProfileFieldRow
                        label="Country"
                        value={person.country}
                        fallback="No country specified"
                      />
                      <ProfileFieldRow
                        label="Facebook"
                        value={person.facebook_name}
                        fallback="No Facebook name provided"
                      />
                    </dl>
                  </section>

                  <section className="bg-white rounded-xl border border-gray-200 p-3 md:p-4 shadow-sm">
                    <h3 className="text-sm font-semibold text-gray-900 mb-2">
                      Personal
                    </h3>
                    <dl className="divide-y divide-gray-100">
                      <ProfileFieldRow
                        label="Full name"
                        value={formatPersonLegalName(person)}
                      />
                      <ProfileFieldRow
                        label="Nickname"
                        value={(person as any).nickname}
                      />
                      <ProfileFieldRow
                        label="Maiden name"
                        value={person.maiden_name}
                      />
                      <ProfileFieldRow label="Gender" value={person.gender} />
                      <ProfileFieldRow
                        label="Birthday"
                        value={formatDisplayDate(person.date_of_birth)}
                      />
                      <ProfileFieldRow
                        label="Inviter"
                        value={person.inviter_display_name}
                        fallback="No inviter"
                      />
                      <ProfileFieldRow
                        label="First attended"
                        value={formatDisplayDate(person.date_first_attended)}
                      />
                      <ProfileFieldRow
                        label="First activity"
                        value={prettifyFirstActivity(
                          (person as any).first_activity_attended,
                        )}
                      />
                      <ProfileFieldRow
                        label="Water baptism"
                        value={formatDisplayDate(
                          (person as any).water_baptism_date,
                        )}
                      />
                      <ProfileFieldRow
                        label={BAPTIZED_BY_LABEL}
                        value={person.baptized_by_display_name}
                        fallback={
                          person.water_baptism_date
                            ? NOT_SURE_OPTION_LABEL
                            : "Not specified"
                        }
                        valueNode={
                          renderLinkedPersonName(
                            person.baptized_by,
                            person.baptized_by_display_name,
                          ) || undefined
                        }
                      />
                      <ProfileFieldRow
                        label="Spirit baptism"
                        value={formatDisplayDate(
                          (person as any).spirit_baptism_date,
                        )}
                      />
                      <ProfileFieldRow
                        label={HG_WITNESSED_BY_LABEL}
                        value={person.hg_witnessed_by_display_name}
                        fallback={
                          person.spirit_baptism_date
                            ? NOT_SURE_OPTION_LABEL
                            : "Not specified"
                        }
                        valueNode={
                          renderLinkedPersonName(
                            person.hg_witnessed_by,
                            person.hg_witnessed_by_display_name,
                          ) || undefined
                        }
                      />
                      <ProfileFieldRow
                        label="NCC teacher"
                        value={person.lesson_teacher_display_name}
                        fallback="No teacher"
                      />
                      <ProfileFieldRow
                        label="Lessons started"
                        value={formatDisplayDate(person.lessons_started_at)}
                      />
                      <ProfileFieldRow
                        label="Lessons finished"
                        value={
                          person.has_finished_lessons
                            ? formatDisplayDate(person.lessons_finished_at) ||
                              "Yes (date unknown)"
                            : "Not yet"
                        }
                      />
                      <ProfileFieldRow
                        label="Commitment form"
                        value={
                          person.commitment_form_signed
                            ? formatApiDate(person.commitment_signed_at) ||
                              "Yes"
                            : "Not yet"
                        }
                      />
                    </dl>
                  </section>

                  {(showFamilyRelationship || showClusterRelationship) && (
                    <section className="bg-white rounded-xl border border-gray-200 p-3 md:p-4 shadow-sm">
                      <h3 className="text-sm font-semibold text-gray-900 mb-3">
                        Relationships
                      </h3>
                      <div
                        className={
                          showFamilyRelationship && showClusterRelationship
                            ? "grid grid-cols-1 md:grid-cols-2 gap-2"
                            : "grid grid-cols-1 gap-2"
                        }
                      >
                        {canViewFamily && (
                          <Button
                            type="button"
                            onClick={handleQuickFactsViewFamily}
                            className="w-full text-sm"
                          >
                            View Family
                          </Button>
                        )}
                        {canAssignFamily && (
                          <Button
                            type="button"
                            onClick={handleQuickFactsViewFamily}
                            className="w-full text-sm"
                          >
                            Assign Family
                          </Button>
                        )}
                        {canViewCluster && (
                          <Button
                            type="button"
                            onClick={handleQuickFactsViewCluster}
                            className="w-full text-sm"
                          >
                            View Cluster
                          </Button>
                        )}
                        {canAssignCluster && (
                          <Button
                            type="button"
                            onClick={handleQuickFactsViewCluster}
                            className="w-full text-sm"
                          >
                            Assign Cluster
                          </Button>
                        )}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}

            {activeTab === "timeline" && (
              <div className="space-y-4">
                {/* Timeline Events Card */}
                <div className="bg-white rounded-xl border border-gray-200 p-3 sm:p-4 shadow-sm">
                  <div className="flex items-center space-x-2 mb-3">
                    <div className="w-7 h-7 bg-purple-100 rounded-md flex items-center justify-center flex-shrink-0">
                      <svg
                        className="w-3.5 h-3.5 text-purple-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-gray-900">
                      Journey Timeline
                    </h3>
                  </div>

                  {/* Search and Filter Controls */}
                  {journeys && journeys.length > 0 && (
                    <div className="space-y-2 mb-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {/* Search */}
                        <div>
                          <label className="block text-xs font-medium text-gray-700 mb-1">
                            Search Events
                          </label>
                          <input
                            type="text"
                            value={journeySearch}
                            onChange={(e) => setJourneySearch(e.target.value)}
                            placeholder="Search by title, description, or type..."
                            className="w-full px-3 py-2 min-h-[38px] text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-ring focus:border-transparent"
                          />
                        </div>
                        {/* Filter by Type */}
                        <div>
                          <label className="block text-xs font-medium text-gray-700 mb-1">
                            Filter by Type
                          </label>
                          <select
                            value={journeyFilter}
                            onChange={(e) =>
                              setJourneyFilter(
                                e.target.value as JourneyType | "ALL",
                              )
                            }
                            className="w-full px-3 py-2 min-h-[38px] text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-ring focus:border-transparent"
                          >
                            <option value="ALL">All Types</option>
                            {[
                              "BAPTISM",
                              "SPIRIT",
                              "CLUSTER",
                              "LESSON",
                              "NOTE",
                              "EVENT_ATTENDANCE",
                            ].map((type) => (
                              <option key={type} value={type}>
                                {type.charAt(0) + type.slice(1).toLowerCase()}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      {/* Results count */}
                      {filteredAndSortedJourneys.length !== journeys.length && (
                        <div className="text-xs text-gray-500">
                          Showing {filteredAndSortedJourneys.length} of{" "}
                          {journeys.length} events
                        </div>
                      )}
                    </div>
                  )}

                  {filteredAndSortedJourneys.length > 0 ? (
                    <div
                      className={`relative ${
                        isPanelMode || filteredAndSortedJourneys.length <= 3
                          ? "overflow-visible"
                          : "h-[300px] overflow-auto"
                      }`}
                    >
                      <div className="relative pl-3 pt-2 pb-2">
                        <div className="absolute left-4 top-0 bottom-0 w-px bg-gray-200" />
                        {filteredAndSortedJourneys.map((journey, index) => (
                          <div
                            key={
                              journey.id ||
                              `${journey.date}-${journey.title}-${index}`
                            }
                            className="relative group py-2"
                          >
                            <div className="absolute left-1.5 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10">
                              {renderTypeIcon(journey.type)}
                            </div>
                            <div className="ml-8 p-3 bg-gray-50 rounded-md border border-gray-100 hover:border-gray-200 transition-colors">
                              <div className="flex items-center justify-between">
                                <div className="font-medium text-sm text-gray-900">
                                  {journey.title}
                                </div>
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${getJourneyBadgeClasses(
                                    journey.type,
                                  )}`}
                                >
                                  {journey.type_display ||
                                    formatJourneyType(journey.type)}
                                </span>
                              </div>
                              <div className="text-xs text-gray-500 mt-1">
                                {formatDisplayDate(journey.date) ||
                                  journey.date}
                              </div>
                              {(journey.type === "BAPTISM" ||
                                journey.type === "SPIRIT") && (
                                <div className="text-xs text-gray-600 mt-1">
                                  {journeyVerifierLabel(journey.type)}:{" "}
                                  {renderLinkedPersonName(
                                    journey.verified_by,
                                    journey.verified_by_display_name,
                                  ) ||
                                    journey.verified_by_display_name ||
                                    NOT_SURE_OPTION_LABEL}
                                </div>
                              )}
                              {journey.verified_by_display_name &&
                                journey.type !== "BAPTISM" &&
                                journey.type !== "SPIRIT" && (
                                  <div className="text-xs text-gray-600 mt-1">
                                    Verified by:{" "}
                                    {renderLinkedPersonName(
                                      journey.verified_by,
                                      journey.verified_by_display_name,
                                    ) || journey.verified_by_display_name}
                                  </div>
                                )}
                              {journey.description && (
                                <ExpandableText
                                  text={journey.description}
                                  className="text-sm text-gray-700 mt-1.5"
                                />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : journeys &&
                    journeys.length > 0 &&
                    filteredAndSortedJourneys.length === 0 ? (
                    <div className="text-center py-6 text-gray-500">
                      <p className="text-sm">
                        No journey events match your search or filter criteria.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setJourneySearch("");
                          setJourneyFilter("ALL");
                        }}
                        className="mt-2 text-sm text-primary hover:text-primary underline"
                      >
                        Clear filters
                      </button>
                    </div>
                  ) : (
                    <div className="text-center py-6 text-gray-500">
                      <svg
                        className="w-10 h-10 mx-auto mb-3 text-gray-300"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                      <p>No journey timeline yet</p>
                      {!hideEditButton && (
                        <p className="text-sm">
                          Add journeys in the Journey Timeline tab when editing
                          this person
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer */}
      {!(activeTab === "timeline" && hideEditButton) && (
        <div
          className={`border-t border-gray-200 ${
            isPanelMode
              ? "bg-white p-3"
              : `bg-gray-50 ${activeTab === "timeline" ? "p-3 md:p-4" : "p-3 md:p-4 lg:p-6"}`
          }`}
        >
          {activeTab === "overview" ? (
            <div className="flex flex-nowrap items-center gap-2 w-full overflow-x-auto">
              <div className="flex flex-nowrap items-center gap-2 shrink-0">
                {!hideDeleteButton && (
                  <DeletePersonButton
                    onClick={onDelete}
                    buttonClassName={footerActionBtnClass}
                  />
                )}
              </div>
              <div className="flex flex-nowrap items-center gap-2 shrink-0 ml-auto">
                {canResetPassword && (
                  <Button
                    onClick={() => setResetPasswordOpen(true)}
                    variant="secondary"
                    className={`${resetPasswordBtnClass} ${footerActionBtnClass}`}
                  >
                    Reset password
                  </Button>
                )}
                {!hideEditButton && (
                  <Button
                    onClick={onEdit}
                    variant="secondary"
                    className={`!text-primary bg-white border border-primary/20 hover:bg-primary/10 hover:border-primary/30 flex items-center justify-center space-x-2 ${footerActionBtnClass}`}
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
                    <span>Edit</span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <Button
              onClick={onAddTimeline}
              variant="primary"
              className={`w-full flex items-center justify-center space-x-2 ${
                isPanelMode
                  ? "h-10 px-4 text-sm font-medium"
                  : "py-3 px-4 text-sm font-medium min-h-[44px]"
              }`}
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
                  d="M12 6v6m0 0v6m0-6h6m-6 0H6"
                />
              </svg>
              <span>Add/Edit Timeline</span>
            </Button>
          )}
        </div>
      )}

      {canResetPassword && (
        <AdminResetPasswordModal
          isOpen={resetPasswordOpen}
          onClose={() => setResetPasswordOpen(false)}
          person={person}
        />
      )}
    </div>
  );
}
