"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import DashboardLayout from "@/src/components/layout/DashboardLayout";
import Button from "@/src/components/ui/Button";
import Card from "@/src/components/ui/Card";
import { LockedControlTooltip } from "@/src/components/ui/LockedControlTooltip";
import ErrorMessage from "@/src/components/ui/ErrorMessage";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import Pagination from "@/src/components/ui/Pagination";
import Modal from "@/src/components/ui/Modal";
import ConfirmationModal from "@/src/components/ui/ConfirmationModal";
import { usePageTitle } from "@/src/hooks/usePageTitle";
import {
  useEvangelismGroup,
  useEvangelismWeeklyReports,
  useProspects,
  useEvangelismSummary,
} from "@/src/hooks/useEvangelism";
import { useEvangelismGroupsDirectory } from "@/src/hooks/useEvangelismGroupsDirectory";
import {
  branchesApi,
  clustersApi,
  evangelismApi,
  peopleApi,
} from "@/src/lib/api";
import {
  isSelectablePerson,
  personDropdownChips,
} from "@/src/lib/peopleSelectors";
import { formatApiErrorMessage, isDuplicateMeetingReportError } from "@/src/lib/apiErrors";
import { formatPersonName } from "@/src/lib/name";
import ScalableSelect from "@/src/components/ui/ScalableSelect";
import {
  EvangelismGroup,
  EvangelismWeeklyReport,
  Prospect,
  EvangelismGroupFormValues,
} from "@/src/types/evangelism";
import { Person } from "@/src/types/person";
import { Cluster } from "@/src/types/cluster";
import { Branch } from "@/src/types/branch";
import EvangelismGroupForm from "@/src/components/evangelism/EvangelismGroupForm";
import EvangelismGroupView from "@/src/components/evangelism/EvangelismGroupView";
import ProspectForm, {
  ProspectFormValues,
} from "@/src/components/evangelism/ProspectForm";
import AddEncodedVisitorForm, {
  EncodedVisitorFormValues,
} from "@/src/components/evangelism/AddEncodedVisitorForm";
import ProspectProgressForm from "@/src/components/evangelism/ProspectProgressForm";
import EvangelismPersonProgressForm from "@/src/components/evangelism/EvangelismPersonProgressForm";
import EvangelismWeeklyReportForm, {
  EvangelismWeeklyReportFormValues,
} from "@/src/components/evangelism/EvangelismWeeklyReportForm";
import ViewEvangelismWeeklyReportModal from "@/src/components/evangelism/ViewEvangelismWeeklyReportModal";
import EvangelismSummary from "@/src/components/evangelism/EvangelismSummary";
import Each1Reach1Dashboard from "@/src/components/evangelism/Each1Reach1Dashboard";
import PeopleTallyReport from "@/src/components/evangelism/PeopleTallyReport";
import TallyReport from "@/src/components/evangelism/TallyReport";
import BibleSharersSection from "@/src/components/evangelism/BibleSharersSection";
import EvangelismComplianceTab from "@/src/components/evangelism/EvangelismComplianceTab";
import EvangelismReportsDashboard from "@/src/components/evangelism/EvangelismReportsDashboard";
import EvangelismGroupCard from "@/src/components/evangelism/EvangelismGroupCard";
import EvangelismGroupTable from "@/src/components/evangelism/EvangelismGroupTable";
import EvangelismGroupFilterDropdown, {
  EvangelismGroupFilterField,
} from "@/src/components/evangelism/EvangelismGroupFilterDropdown";
import EvangelismGroupSortDropdown from "@/src/components/evangelism/EvangelismGroupSortDropdown";
import ClusterFilterCard from "@/src/components/clusters/ClusterFilterCard";
import BulkActionsMenu from "@/src/components/people/BulkActionsMenu";
import PersonDetailPanel from "@/src/components/people/PersonDetailPanel";
import { FilterCondition } from "@/src/components/people/FilterBar";
import ToolbarSearch from "@/src/components/ui/ToolbarSearch";
import ViewModeToggle from "@/src/components/ui/ViewModeToggle";
import {
  TOOLBAR_BRANCH_HEADER_LOCKED_WRAPPER_CLASS,
  TOOLBAR_BRANCH_HEADER_SELECT_CLASS,
  TOOLBAR_BRANCH_HEADER_SELECT_LOCKED_CLASS,
  TOOLBAR_BRANCH_HEADER_SLOT_CLASS,
  TOOLBAR_CARD_CLASS,
  TOOLBAR_DESKTOP_ACTION_BUTTON_CLASS,
  TOOLBAR_STACKED_ACTION_BUTTON_CLASS,
  TOOLBAR_STACKED_ACTIONS_ROW_CLASS,
  TOOLBAR_STACKED_CONTROLS_CLASS,
} from "@/src/lib/toolbarStyles";
import {
  effectiveListViewMode,
  useIsTabletUp,
} from "@/src/lib/listViewMode";
import { DESKTOP_MIN } from "@/src/lib/breakpoints";
import BranchFilterFrame from "@/src/components/ui/BranchFilterFrame";
import {
  evangelismGroupOrdering,
  filtersToEvangelismGroupsListParams,
} from "@/src/lib/evangelismGroupDirectoryParams";
import {
  formatEvangelismGroupSchedule,
  getEvangelismGroupCoordinatorName,
  getEvangelismGroupMemberCount,
  resolveEvangelismGroupClusterMeta,
} from "@/src/lib/evangelismGroupDisplay";
import { buildEvangelismWeeklyReportPayloadFromFormValues } from "@/src/lib/evangelismWeeklyReportSubmit";
import { requestNotificationsRefetch } from "@/src/lib/notificationsEvents";
import { useAuth } from "@/src/contexts/AuthContext";
import { useModuleSettings } from "@/src/hooks/useModuleSettings";
import { canHardDelete } from "@/src/lib/canHardDelete";
import { canBrowseProspects, canBrowseBibleSharers, canAccessEvangelismCompliance, canWriteEvangelism, canSubmitEvangelismReport, assignedEvangelismGroupIds, canApproveEvangelismGroup, canManageEvangelismGroup, canSubmitEvangelismReportForGroup, isEvangelismGroupApproved, canManageBibleSharersRoster } from "@/src/lib/evangelism/evangelismPermissions";
import ProspectsBrowse from "@/src/components/evangelism/ProspectsBrowse";
import MyVisitorsRoster from "@/src/components/evangelism/MyVisitorsRoster";
import {
  canChangeEvangelismBranchFilter,
  defaultEvangelismListBranch,
  EVANGELISM_BRANCH_LOCKED_HINT,
} from "@/src/lib/evangelismBranchFilter";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const EVANGELISM_PAGE_TABS = [
  "groups",
  "my-visitors",
  "prospects",
  "each1reach1",
  "tally",
  "reports",
  "compliance",
  "bible_sharers",
] as const;

type EvangelismPageTab = (typeof EVANGELISM_PAGE_TABS)[number];

function isEvangelismPageTab(v: string | null): v is EvangelismPageTab {
  return (
    v != null &&
    (EVANGELISM_PAGE_TABS as readonly string[]).includes(v)
  );
}

export default function EvangelismPage() {
  usePageTitle("Evangelism");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, isSeniorCoordinator, isModuleCoordinator, isPlainMember } =
    useAuth();
  const { moduleEnabled } = useModuleSettings();
  const userCanHardDelete = canHardDelete(user);
  const canWriteEvangelismAccess = useMemo(
    () => canWriteEvangelism({ user, moduleEnabled }),
    [user, moduleEnabled],
  );
  const canSubmitEvangelismReportAccess = useMemo(
    () => canSubmitEvangelismReport({ user, moduleEnabled }),
    [user, moduleEnabled],
  );
  const evangelismPrivileged = Boolean(
    user &&
      (user.role === "ADMIN" ||
        user.role === "PASTOR" ||
        isSeniorCoordinator("EVANGELISM")),
  );
  const canUseMyVisitorsOversight = Boolean(
    evangelismPrivileged ||
      isSeniorCoordinator("CLUSTER") ||
      isModuleCoordinator("EVANGELISM", "COORDINATOR") ||
      isModuleCoordinator("CLUSTER", "COORDINATOR") ||
      isModuleCoordinator("CLUSTER", "ASSISTANT_COORDINATOR"),
  );
  const canBrowseProspectsTab = useMemo(
    () => canBrowseProspects({ user, isSeniorCoordinator }),
    [user, isSeniorCoordinator],
  );
  const canBrowseBibleSharersTab = useMemo(
    () => canBrowseBibleSharers({ user, isSeniorCoordinator }),
    [user, isSeniorCoordinator],
  );
  const canManageBibleSharersRosterAccess = useMemo(
    () => canManageBibleSharersRoster({ user, isSeniorCoordinator }),
    [user, isSeniorCoordinator],
  );
  const canWriteSundayBibleStudy = useMemo(
    () =>
      canManageBibleSharersRosterAccess ||
      canSubmitEvangelismReport({ user }),
    [canManageBibleSharersRosterAccess, user],
  );
  const canAccessEvangelismComplianceTab = useMemo(
    () => canAccessEvangelismCompliance({ user, isSeniorCoordinator }),
    [user, isSeniorCoordinator],
  );
  const canChangeEvangelismBranch = useMemo(
    () => canChangeEvangelismBranchFilter(user, isSeniorCoordinator),
    [user, isSeniorCoordinator],
  );
  const canApproveEvangelismGroups = useMemo(
    () => canApproveEvangelismGroup({ user, isSeniorCoordinator }),
    [user, isSeniorCoordinator],
  );
  const evangelismTallyUserIdRef = useRef<number | undefined>(undefined);

  const [groupSearchQuery, setGroupSearchQuery] = useState("");
  const [groupListBranch, setGroupListBranch] = useState<
    number | string | "all"
  >("all");
  const [groupCurrentPage, setGroupCurrentPage] = useState(1);
  const [groupItemsPerPage, setGroupItemsPerPage] = useState(25);
  const [pickerGroups, setPickerGroups] = useState<EvangelismGroup[]>([]);
  const [searchValue, setSearchValue] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [viewEditGroup, setViewEditGroup] = useState<EvangelismGroup | null>(
    null
  );
  const [viewMode, setViewMode] = useState<"view" | "edit">("view");
  const [isGroupDetailExpanded, setIsGroupDetailExpanded] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [groupListViewMode, setGroupListViewMode] = useState<"cards" | "table">(
    "cards"
  );
  const isTabletUp = useIsTabletUp();
  const effectiveGroupListViewMode = effectiveListViewMode(
    groupListViewMode,
    isTabletUp,
  );
  const [groupActiveFilters, setGroupActiveFilters] = useState<
    FilterCondition[]
  >([]);
  const [groupSortBy, setGroupSortBy] = useState("name");
  const [groupSortOrder, setGroupSortOrder] = useState<"asc" | "desc">("asc");
  const [showInactiveGroups, setShowInactiveGroups] = useState(false);
  const [groupReviewLoading, setGroupReviewLoading] = useState(false);

  const currentYear = new Date().getFullYear();
  const {
    summary,
    loading: summaryLoading,
    error: summaryError,
  } = useEvangelismSummary(currentYear);

  const directoryFilterParams = useMemo(() => {
    const fromBar = filtersToEvangelismGroupsListParams(groupActiveFilters);
    const params = { ...fromBar };
    if (groupListBranch !== "all" && groupListBranch !== "") {
      params.branch = groupListBranch;
    }
    if (params.is_active === undefined && !showInactiveGroups) {
      params.is_active = true;
    }
    return params;
  }, [groupActiveFilters, groupListBranch, showInactiveGroups]);

  const directoryOrdering = useMemo(
    () => evangelismGroupOrdering(groupSortBy, groupSortOrder),
    [groupSortBy, groupSortOrder],
  );

  const {
    groups,
    totalCount: groupTotalCount,
    loading: groupsLoading,
    error: groupsError,
    refetch: fetchGroups,
  } = useEvangelismGroupsDirectory({
    search: groupSearchQuery,
    filters: directoryFilterParams,
    page: groupCurrentPage,
    pageSize: groupItemsPerPage,
    ordering: directoryOrdering,
  });

  const groupTotalPages = Math.max(
    1,
    Math.ceil(groupTotalCount / groupItemsPerPage) || 1,
  );
  const [showGroupFilterDropdown, setShowGroupFilterDropdown] = useState(false);
  const [showGroupFilterCard, setShowGroupFilterCard] = useState(false);
  const [showGroupSortDropdown, setShowGroupSortDropdown] = useState(false);
  const [selectedGroupField, setSelectedGroupField] =
    useState<EvangelismGroupFilterField | null>(null);
  const [groupFilterMenuAnchor, setGroupFilterMenuAnchor] = useState<
    "mobile" | "desktop"
  >("mobile");
  const [groupSortMenuAnchor, setGroupSortMenuAnchor] = useState<
    "mobile" | "desktop"
  >("mobile");
  const [isGroupSelectionMode, setIsGroupSelectionMode] = useState(false);
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(new Set());
  const [bulkDeleteConfirmation, setBulkDeleteConfirmation] = useState<{
    isOpen: boolean;
    loading: boolean;
  }>({
    isOpen: false,
    loading: false,
  });
  const [markInactiveConfirmation, setMarkInactiveConfirmation] = useState<{
    isOpen: boolean;
    loading: boolean;
  }>({
    isOpen: false,
    loading: false,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    isOpen: boolean;
    group: EvangelismGroup | null;
    loading: boolean;
  }>({
    isOpen: false,
    group: null,
    loading: false,
  });
  const [hardDeleteConfirmation, setHardDeleteConfirmation] = useState<{
    isOpen: boolean;
    group: EvangelismGroup | null;
    loading: boolean;
  }>({
    isOpen: false,
    group: null,
    loading: false,
  });
  const [removeMemberConfirmation, setRemoveMemberConfirmation] = useState<{
    isOpen: boolean;
    personId: string | null;
    memberName: string | null;
    loading: boolean;
  }>({
    isOpen: false,
    personId: null,
    memberName: null,
    loading: false,
  });

  const {
    groupData,
    loading: groupLoading,
    fetchGroup,
  } = useEvangelismGroup(viewEditGroup?.id || null);
  const {
    reports,
    loading: reportsLoading,
    fetchReports,
    createReport,
    updateReport,
    deleteReport,
  } = useEvangelismWeeklyReports(viewEditGroup?.id || null);

  // Memoize filters to prevent unnecessary re-renders
  const prospectsFilters = useMemo(
    () => (viewEditGroup ? { evangelism_group: viewEditGroup.id } : undefined),
    [viewEditGroup?.id]
  );

  const {
    prospects,
    loading: prospectsLoading,
    error: prospectsError,
    fetchProspects,
    createProspect,
    updateProspect,
    deleteProspect,
  } = useProspects(prospectsFilters, {
    fetchAll: true,
    enabled: Boolean(viewEditGroup),
  });

  const progressPeople = useMemo(() => {
    const visitors = prospects
      .map((prospect) => prospect.person)
      .filter((person): person is Person => Boolean(person));
    const seen = new Set<string>();
    return visitors.filter((person) => {
      const id = String(person.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }, [prospects]);

  const each1Reach1Totals = useMemo(() => {
    const target = summary?.each1reach1_target ?? 0;
    const achieved = summary?.each1reach1_achieved ?? 0;
    const percentage = target > 0 ? (achieved / target) * 100 : 0;
    return { target, achieved, percentage };
  }, [summary]);

  const [coordinators, setCoordinators] = useState<Person[]>([]);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const progressFormPeople = useMemo(() => {
    const byId = new Map(people.map((person) => [String(person.id), person]));
    return progressPeople.map(
      (visitor) => byId.get(String(visitor.id)) ?? visitor,
    );
  }, [progressPeople, people]);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isProspectModalOpen, setIsProspectModalOpen] = useState(false);
  const [isEncodedVisitorModalOpen, setIsEncodedVisitorModalOpen] =
    useState(false);
  const [encodedVisitors, setEncodedVisitors] = useState<Person[]>([]);
  const [isPersonProgressModalOpen, setIsPersonProgressModalOpen] =
    useState(false);
  const [editingProgressPerson, setEditingProgressPerson] =
    useState<Person | null>(null);
  const [isAddMemberModalOpen, setIsAddMemberModalOpen] = useState(false);
  const [isBulkEnrollModalOpen, setIsBulkEnrollModalOpen] = useState(false);
  const [isUpdateProgressModalOpen, setIsUpdateProgressModalOpen] =
    useState(false);
  const [selectedProspect, setSelectedProspect] = useState<Prospect | null>(
    null
  );
  const [editingReport, setEditingReport] =
    useState<EvangelismWeeklyReport | null>(null);
  const [viewingGroupReport, setViewingGroupReport] =
    useState<EvangelismWeeklyReport | null>(null);
  const [pendingDeleteGroupReport, setPendingDeleteGroupReport] =
    useState<EvangelismWeeklyReport | null>(null);
  const plainMember = isPlainMember();
  const [activeTab, setActiveTab] = useState<EvangelismPageTab>(
    plainMember ? "my-visitors" : "groups",
  );
  const [reportsSubmitNonce, setReportsSubmitNonce] = useState(0);
  const [bibleStudyFormRequest, setBibleStudyFormRequest] = useState(0);
  const [bibleStudyFormRequestSeen, setBibleStudyFormRequestSeen] = useState(0);
  const [reportsListRefresh, setReportsListRefresh] = useState(0);
  const [reportsPresetGroupId, setReportsPresetGroupId] = useState<
    string | null
  >(null);
  const [reportsViewReportId, setReportsViewReportId] = useState<string | null>(
    null,
  );
  const [reportsFormOpen, setReportsFormOpen] = useState(false);
  const [tallyYear, setTallyYear] = useState(currentYear);
  const [tallyBranch, setTallyBranch] = useState<number | "">("");
  const [tallyScope, setTallyScope] = useState("");

  const selectTab = useCallback(
    (tab: EvangelismPageTab) => {
      if (tab !== "groups") {
        setViewEditGroup(null);
        setViewMode("view");
        setFormError(null);
        setIsGroupDetailExpanded(false);
      }
      setActiveTab(tab);
      const params = new URLSearchParams(searchParams.toString());
      params.set("tab", tab);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const closeGroupDetail = useCallback(() => {
    setViewEditGroup(null);
    setViewMode("view");
    setFormError(null);
    setIsGroupDetailExpanded(false);
  }, []);

  const expandGroupFromPanel = useCallback(() => {
    if (!viewEditGroup) return;
    setIsGroupDetailExpanded(true);
  }, [viewEditGroup]);

  const collapseGroupModalToPanel = useCallback(() => {
    setIsGroupDetailExpanded(false);
  }, []);

  useEffect(() => {
    const syncViewport = () => {
      setIsDesktop(window.innerWidth >= DESKTOP_MIN);
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  useEffect(() => {
    if (activeTab !== "groups") {
      setViewEditGroup(null);
      setViewMode("view");
      setFormError(null);
      setIsGroupDetailExpanded(false);
    }
  }, [activeTab]);

  const handleReportsFormOpenChange = useCallback((open: boolean) => {
    setReportsFormOpen(open);
    if (!open) {
      setReportsPresetGroupId(null);
    }
  }, []);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "prospects" && !canBrowseProspectsTab) {
      setActiveTab(plainMember ? "my-visitors" : "groups");
      return;
    }
    if (tabParam === "bible_sharers" && !canBrowseBibleSharersTab) {
      setActiveTab(plainMember ? "my-visitors" : "groups");
      return;
    }
    if (tabParam === "compliance" && !canAccessEvangelismComplianceTab) {
      setActiveTab(plainMember ? "my-visitors" : "groups");
      return;
    }
    if (isEvangelismPageTab(tabParam)) {
      setActiveTab(tabParam);
      return;
    }
    if (!tabParam && plainMember) {
      setActiveTab("my-visitors");
    }
  }, [
    searchParams,
    canBrowseProspectsTab,
    canBrowseBibleSharersTab,
    canAccessEvangelismComplianceTab,
    plainMember,
  ]);

  useEffect(() => {
    const approval = searchParams.get("approval");
    if (
      approval !== "pending" &&
      approval !== "approved" &&
      approval !== "rejected"
    ) {
      return;
    }
    setActiveTab("groups");
    setGroupActiveFilters((prev) => {
      const without = prev.filter((filter) => filter.field !== "approval_status");
      return [
        ...without,
        {
          id: "approval-url",
          field: "approval_status",
          operator: "is",
          value: approval,
          label: "Approval",
        },
      ];
    });
  }, [searchParams]);

  const action = searchParams.get("action");

  useEffect(() => {
    if (action !== "submit-report") {
      return;
    }
    setActiveTab("reports");
    setReportsFormOpen(true);
    setReportsPresetGroupId(null);
    setEditingReport(null);
    setReportsSubmitNonce((n) => n + 1);
    router.replace(pathname);
  }, [action, pathname, router]);

  useEffect(() => {
    if (action !== "submit-bible-study") {
      return;
    }
    if (!user) {
      return;
    }
    if (canBrowseBibleSharersTab && canWriteSundayBibleStudy) {
      setActiveTab("bible_sharers");
      setBibleStudyFormRequest((n) => n + 1);
    }
    router.replace(pathname);
  }, [
    action,
    user,
    canBrowseBibleSharersTab,
    canWriteSundayBibleStudy,
    pathname,
    router,
  ]);

  useEffect(() => {
    const groupId = searchParams.get("group");
    const reportId = searchParams.get("report");

    if (!groupId && !reportId) {
      return;
    }

    setActiveTab("reports");

    if (groupId) {
      setReportsFormOpen(true);
      setReportsPresetGroupId(groupId);
      setReportsSubmitNonce((n) => n + 1);
    }

    if (reportId) {
      setReportsViewReportId(reportId);
    }

    router.replace(pathname);
  }, [searchParams, pathname, router]);

  const openGroupId = searchParams.get("openGroup");

  useEffect(() => {
    if (!openGroupId) {
      return;
    }

    let cancelled = false;

    const openFromGlobalSearch = async () => {
      try {
        const response = await evangelismApi.getGroup(openGroupId);
        if (!cancelled && response.data) {
          setActiveTab("groups");
          setViewEditGroup(response.data);
          setViewMode("view");
          setIsGroupDetailExpanded(false);
        }
      } catch {
        // Group may be inaccessible; still clear the query param.
      } finally {
        if (!cancelled) {
          router.replace(pathname);
        }
      }
    };

    openFromGlobalSearch();

    return () => {
      cancelled = true;
    };
  }, [openGroupId, pathname, router]);

  useEffect(() => {
    if (!viewEditGroup) {
      setViewingGroupReport(null);
      setPendingDeleteGroupReport(null);
    }
  }, [viewEditGroup]);

  // Debounced search
  const handleSearchChange = useCallback(
    (query: string) => {
      setSearchValue(query);
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
      searchTimeoutRef.current = setTimeout(() => {
        setDebouncedSearchQuery(query);
        setGroupSearchQuery(query);
      }, 300);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, []);

  // Load clusters and branches for chips/forms. People catalogs load when a form opens.
  useEffect(() => {
    const loadData = async () => {
      try {
        const [clustersRes, branchesRes] = await Promise.all([
          clustersApi.getAll(),
          branchesApi.getAll(),
        ]);
        setClusters(clustersRes.data);
        setBranches(branchesRes.data);
      } catch (err) {
        console.error("Error loading form data:", err);
      }
    };
    loadData();
  }, []);

  const needsPeopleCatalog =
    isCreateOpen ||
    viewMode === "edit" ||
    isAddMemberModalOpen ||
    isBulkEnrollModalOpen ||
    isProspectModalOpen ||
    isPersonProgressModalOpen;

  useEffect(() => {
    if (!needsPeopleCatalog || people.length > 0) return;
    let cancelled = false;
    const loadPeople = async () => {
      try {
        const peopleRes = await peopleApi.getAll();
        if (cancelled) return;
        const selectablePeople = peopleRes.data.filter(isSelectablePerson);
        setPeople(selectablePeople);
        setCoordinators(
          selectablePeople.filter((person) =>
            (person.module_coordinator_assignments ?? []).some(
              (assignment) => assignment.module === "EVANGELISM",
            ),
          ),
        );
      } catch (err) {
        console.error("Error loading people catalog:", err);
      }
    };
    void loadPeople();
    return () => {
      cancelled = true;
    };
  }, [needsPeopleCatalog, people.length]);

  useEffect(() => {
    if (!isProspectModalOpen && !isEncodedVisitorModalOpen) return;
    let cancelled = false;
    const loadEncodedVisitors = async () => {
      try {
        const res = await peopleApi.getAll({ role: "VISITOR" });
        if (cancelled) return;
        setEncodedVisitors(res.data.filter(isSelectablePerson));
      } catch (err) {
        console.error("Error loading encoded visitors", err);
      }
    };
    void loadEncodedVisitors();
    return () => {
      cancelled = true;
    };
  }, [isProspectModalOpen, isEncodedVisitorModalOpen]);

  useEffect(() => {
    if (!user) return;
    setGroupListBranch(defaultEvangelismListBranch(user));
  }, [user?.id]);

  useEffect(() => {
    if (!user || canChangeEvangelismBranch) return;
    const expected = user.branch;
    if (expected == null) return;
    if (String(groupListBranch) !== String(expected)) {
      setGroupListBranch(expected);
    }
  }, [user, canChangeEvangelismBranch, groupListBranch]);

  useEffect(() => {
    setGroupCurrentPage(1);
  }, [
    groupSearchQuery,
    groupActiveFilters,
    groupSortBy,
    groupSortOrder,
    groupListBranch,
    groupItemsPerPage,
    showInactiveGroups,
  ]);

  useEffect(() => {
    if (
      activeTab !== "reports" &&
      !reportsFormOpen &&
      !isProspectModalOpen &&
      !isEncodedVisitorModalOpen
    ) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const params: {
          branch?: number | string;
          is_active?: boolean;
        } = { is_active: true };
        if (groupListBranch !== "all" && groupListBranch !== "") {
          params.branch = groupListBranch;
        }
        const res = await evangelismApi.getAllGroups(params);
        if (!cancelled) setPickerGroups(res.data);
      } catch (e) {
        console.error("Failed to load evangelism group pickers", e);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeTab, reportsFormOpen, isProspectModalOpen, groupListBranch]);

  const approvedPickerGroups = useMemo(
    () =>
      pickerGroups.filter((group) => isEvangelismGroupApproved(group)),
    [pickerGroups],
  );

  const reportablePickerGroups = useMemo(() => {
    if (evangelismPrivileged) return approvedPickerGroups;
    const assignedIds = new Set(assignedEvangelismGroupIds(user));
    return approvedPickerGroups.filter(
      (group) =>
        assignedIds.has(Number(group.id)) ||
        Number(group.coordinator?.id) === Number(user?.id),
    );
  }, [approvedPickerGroups, evangelismPrivileged, user]);

  const reportableClusterIds = useMemo(() => {
    const ids = new Set<number>();
    for (const group of reportablePickerGroups) {
      const clusterId = group.cluster?.id ?? group.cluster_id;
      if (clusterId != null && clusterId !== "") {
        ids.add(Number(clusterId));
      }
    }
    return Array.from(ids);
  }, [reportablePickerGroups]);

  const isNonSeniorEvangelismCoordinator =
    canWriteEvangelismAccess && !evangelismPrivileged;

  const handleApproveGroup = async () => {
    if (!viewEditGroup) return;
    try {
      setGroupReviewLoading(true);
      const response = await evangelismApi.approveGroup(viewEditGroup.id);
      setViewEditGroup(response.data);
      await fetchGroups();
      setSuccessMessage(`Group "${response.data.name}" has been approved.`);
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      setFormError(
        err.response?.data?.detail || "Failed to approve group",
      );
    } finally {
      setGroupReviewLoading(false);
    }
  };

  const handleRejectGroup = async () => {
    if (!viewEditGroup) return;
    try {
      setGroupReviewLoading(true);
      const response = await evangelismApi.rejectGroup(viewEditGroup.id);
      setViewEditGroup(response.data);
      await fetchGroups();
      setSuccessMessage(`Group "${response.data.name}" has been rejected.`);
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      setFormError(
        err.response?.data?.detail || "Failed to reject group",
      );
    } finally {
      setGroupReviewLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      evangelismTallyUserIdRef.current = undefined;
      return;
    }
    if (evangelismTallyUserIdRef.current !== user.id) {
      evangelismTallyUserIdRef.current = user.id;
      setTallyBranch(
        user.branch != null && user.branch !== undefined ? user.branch : "",
      );
    }
  }, [user]);

  useEffect(() => {
    if (!user || canChangeEvangelismBranch) return;
    const expected = user.branch;
    if (expected == null) return;
    if (tallyBranch !== "" && Number(tallyBranch) !== expected) {
      setTallyBranch(expected);
    }
  }, [user, canChangeEvangelismBranch, tallyBranch]);

  // Load group data when viewing
  // Note: fetchProspects is not needed here because
  // useProspects automatically fetches when its filters change
  useEffect(() => {
    if (viewEditGroup) {
      fetchGroup();
      fetchReports();
    }
  }, [viewEditGroup?.id, fetchGroup, fetchReports]);

  const handleCreateGroup = async (values: EvangelismGroupFormValues) => {
    try {
      setIsSubmitting(true);
      setFormError(null);
      const memberIds =
        values.initial_member_ids?.map((id) => Number(id)).filter(Number.isFinite) ??
        [];
      const created = await evangelismApi.createGroup({
        name: values.name,
        description: values.description,
        ...(values.coordinator_id
          ? { coordinator_id: values.coordinator_id }
          : {}),
        ...(values.cluster_id ? { cluster_id: values.cluster_id } : {}),
        ...(values.branch_id ? { branch_id: Number(values.branch_id) } : {}),
        location: values.location,
        ...(values.meeting_time
          ? { meeting_time: values.meeting_time }
          : { meeting_time: null }),
        ...(values.meeting_day ? { meeting_day: values.meeting_day } : {}),
        meeting_frequency: values.meeting_frequency || "WEEKLY",
        is_active: values.is_active,
        ...(memberIds.length > 0 ? { members: memberIds } : {}),
        reporter_ids: (values.reporter_ids || []).map(Number),
        bible_sharer_ids: (values.bible_sharer_ids || []).map(Number),
      });
      await fetchGroups();
      const pending =
        (created.data?.approval_status ?? "approved") === "pending";
      setSuccessMessage(
        pending
          ? `Group "${values.name}" submitted for senior coordinator approval.`
          : `Group "${values.name}" has been created.`,
      );
      setIsCreateOpen(false);
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      const errorData = err.response?.data || {};
      const firstError = Object.values(errorData)[0] as string[] | undefined;
      setFormError(
        err.response?.data?.detail ||
          firstError?.[0] ||
          "Failed to create group"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateGroup = async (values: EvangelismGroupFormValues) => {
    if (!viewEditGroup) return;
    try {
      setIsSubmitting(true);
      setFormError(null);
      await evangelismApi.updateGroup(viewEditGroup.id, {
        name: values.name,
        description: values.description,
        ...(values.coordinator_id
          ? { coordinator_id: values.coordinator_id }
          : {}),
        cluster_id: values.cluster_id ? values.cluster_id : null,
        branch_id: values.branch_id ? Number(values.branch_id) : null,
        location: values.location,
        ...(values.meeting_time
          ? { meeting_time: values.meeting_time }
          : { meeting_time: null }),
        ...(values.meeting_day ? { meeting_day: values.meeting_day } : {}),
        meeting_frequency: values.meeting_frequency || "WEEKLY",
        is_active: values.is_active,
        members: (values.initial_member_ids || [])
          .map((id) => Number(id))
          .filter(Number.isFinite),
        reporter_ids: (values.reporter_ids || []).map(Number),
        bible_sharer_ids: (values.bible_sharer_ids || []).map(Number),
      });
      await fetchGroups();
      setSuccessMessage(`Group "${values.name}" has been updated.`);
      setViewEditGroup(null);
      setViewMode("view");
      setIsGroupDetailExpanded(false);
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      const errorData = err.response?.data || {};
      const firstError = Object.values(errorData)[0] as string[] | undefined;
      setFormError(
        err.response?.data?.detail ||
          firstError?.[0] ||
          "Failed to update group"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitReport = async (
    values: EvangelismWeeklyReportFormValues
  ) => {
    if (!viewEditGroup) return;
    try {
      setIsSubmitting(true);
      setFormError(null);
      const payload = await buildEvangelismWeeklyReportPayloadFromFormValues(values);
      if (editingReport) {
        await updateReport(editingReport.id, payload);
        setSuccessMessage("Report updated successfully.");
      } else {
        await createReport(payload);
        setSuccessMessage("Report submitted successfully.");
      }
      setIsReportModalOpen(false);
      setEditingReport(null);
      fetchReports();
      setReportsListRefresh((n) => n + 1);
      requestNotificationsRefetch();
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      if (isDuplicateMeetingReportError(err)) {
        throw err;
      }
      const errorData = err.response?.data || {};
      const firstError = Object.values(errorData)[0] as string[] | undefined;
      setFormError(
        err.response?.data?.detail ||
          firstError?.[0] ||
          "Failed to submit report"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const openGroupReportView = async (report: EvangelismWeeklyReport) => {
    try {
      const res = await evangelismApi.getWeeklyReport(report.id);
      setViewingGroupReport(res.data);
    } catch {
      setViewingGroupReport(report);
    }
  };

  const confirmDeleteGroupReport = async () => {
    const rpt = pendingDeleteGroupReport;
    if (!rpt) return;
    try {
      await deleteReport(rpt.id);
      setPendingDeleteGroupReport(null);
      setViewingGroupReport(null);
      fetchReports();
      setReportsListRefresh((n) => n + 1);
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateProspect = async (values: ProspectFormValues) => {
    try {
      setIsSubmitting(true);
      setFormError(null);
      const prospectData = {
        ...values,
        evangelism_group_id: viewEditGroup?.id
          ? String(viewEditGroup.id)
          : values.evangelism_group_id,
      };
      await createProspect(prospectData);
      setSuccessMessage("Invitation recorded.");
      setIsProspectModalOpen(false);
      if (viewEditGroup) {
        fetchProspects();
      }
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      const errorData = err.response?.data || {};
      const firstError = Object.values(errorData)[0] as string[] | undefined;
      setFormError(
        err.response?.data?.detail ||
          firstError?.[0] ||
          "Failed to create visitor"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateEncodedVisitor = async (
    values: EncodedVisitorFormValues,
  ) => {
    try {
      setIsSubmitting(true);
      setFormError(null);
      if (!viewEditGroup?.id) {
        setFormError("A group is required to add returning visitors.");
        return;
      }
      const failures: string[] = [];
      let added = 0;
      for (const personId of values.person_ids) {
        try {
          await createProspect({
            person_id: personId,
            evangelism_group_id: String(viewEditGroup.id),
          });
          added += 1;
        } catch (err) {
          const visitor = encodedVisitors.find(
            (person) => String(person.id) === String(personId),
          );
          const name = visitor
            ? formatPersonName(visitor)
            : `Visitor ${personId}`;
          failures.push(
            `${name}: ${formatApiErrorMessage(err, "Could not add.")}`,
          );
        }
      }
      if (added > 0) {
        fetchProspects();
        fetchGroup();
        setSuccessMessage(
          added === 1
            ? "Returning visitor added."
            : `${added} returning visitors added.`,
        );
        setTimeout(() => setSuccessMessage(null), 5000);
      }
      if (failures.length > 0) {
        setFormError(failures.join(" "));
        return;
      }
      setIsEncodedVisitorModalOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePersonProgressSaved = async (_person: Person) => {
    setSuccessMessage("Visitor progress saved.");
    setIsPersonProgressModalOpen(false);
    setEditingProgressPerson(null);
    setFormError(null);
    if (viewEditGroup) {
      await fetchProspects();
    }
    setTimeout(() => setSuccessMessage(null), 5000);
  };

  const filteredGroups = groups;

  const hasGroupListFilters =
    Boolean(searchValue.trim()) || groupActiveFilters.length > 0;

  const handleToggleGroupSelectionMode = useCallback(() => {
    setIsGroupSelectionMode((prev) => {
      if (prev) {
        setSelectedGroups(new Set());
      }
      return !prev;
    });
  }, []);

  const handleSelectGroup = useCallback((groupId: string) => {
    setSelectedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }, []);

  const handleSelectAllGroups = useCallback(() => {
    if (selectedGroups.size === filteredGroups.length) {
      setSelectedGroups(new Set());
    } else {
      setSelectedGroups(new Set(filteredGroups.map((g) => g.id)));
    }
  }, [filteredGroups, selectedGroups.size]);

  const handleGroupAddFilter = useCallback(
    (anchor: "mobile" | "desktop") => {
      setShowGroupSortDropdown(false);
      if (
        (showGroupFilterDropdown || showGroupFilterCard) &&
        groupFilterMenuAnchor === anchor
      ) {
        setShowGroupFilterDropdown(false);
        setShowGroupFilterCard(false);
        setSelectedGroupField(null);
        return;
      }
      setShowGroupFilterCard(false);
      setSelectedGroupField(null);
      setGroupFilterMenuAnchor(anchor);
      setShowGroupFilterDropdown(true);
    },
    [showGroupFilterDropdown, showGroupFilterCard, groupFilterMenuAnchor],
  );

  const handleGroupSelectField = useCallback(
    (field: EvangelismGroupFilterField) => {
      setSelectedGroupField(field);
      setShowGroupFilterDropdown(false);
      setShowGroupFilterCard(true);
    },
    [],
  );

  const handleGroupApplyFilter = useCallback((filter: FilterCondition) => {
    setGroupActiveFilters((prev) => [...prev, filter]);
    setShowGroupFilterCard(false);
    setSelectedGroupField(null);
  }, []);

  const handleGroupSortDropdown = useCallback(
    (anchor: "mobile" | "desktop") => {
      setShowGroupFilterDropdown(false);
      setShowGroupFilterCard(false);
      setSelectedGroupField(null);
      if (showGroupSortDropdown && groupSortMenuAnchor === anchor) {
        setShowGroupSortDropdown(false);
      } else {
        setGroupSortMenuAnchor(anchor);
        setShowGroupSortDropdown(true);
      }
    },
    [showGroupSortDropdown, groupSortMenuAnchor],
  );

  const handleGroupSelectSort = useCallback(
    (sortBy: string, sortOrder: "asc" | "desc") => {
      setGroupSortBy(sortBy);
      setGroupSortOrder(sortOrder);
      setShowGroupSortDropdown(false);
    },
    [],
  );

  const buildGroupExportRows = useCallback(
    (groupsToExport: EvangelismGroup[]) =>
      groupsToExport.map((group) => {
        const { clusterDisplayCode } = resolveEvangelismGroupClusterMeta(
          group,
          clusters,
          branches
        );
        return {
          Name: group.name || "",
          "Cluster Code": clusterDisplayCode || "",
          Coordinator: getEvangelismGroupCoordinatorName(group),
          Members: getEvangelismGroupMemberCount(group),
          Visitors: group.visitors_count ?? 0,
          Status: group.is_active ? "Active" : "Inactive",
          "Bible Sharers":
            (group.bible_sharer_ids?.length ?? 0) > 0 ? "Yes" : "No",
          Location: group.location || "",
          Schedule: formatEvangelismGroupSchedule(group),
          Description: group.description || "",
        };
      }),
    [clusters, branches]
  );

  const handleBulkDeleteGroups = useCallback(() => {
    if (selectedGroups.size === 0) return;
    setBulkDeleteConfirmation({ isOpen: true, loading: false });
  }, [selectedGroups.size]);

  const confirmBulkDeleteGroups = useCallback(async () => {
    if (selectedGroups.size === 0) return;

    try {
      setBulkDeleteConfirmation((prev) => ({ ...prev, loading: true }));
      await Promise.all(
        Array.from(selectedGroups).map((groupId) =>
          evangelismApi.deleteGroup(groupId),
        )
      );
      await fetchGroups();
      setSelectedGroups(new Set());
      setIsGroupSelectionMode(false);
      setBulkDeleteConfirmation({ isOpen: false, loading: false });
    } catch (error) {
      console.error("Error deleting groups:", error);
      alert("Failed to delete some groups. Please try again.");
      setBulkDeleteConfirmation((prev) => ({ ...prev, loading: false }));
    }
  }, [selectedGroups, fetchGroups]);

  const handleBulkMarkInactive = useCallback(() => {
    if (selectedGroups.size === 0) return;
    setMarkInactiveConfirmation({ isOpen: true, loading: false });
  }, [selectedGroups.size]);

  const confirmBulkMarkInactive = useCallback(async () => {
    if (selectedGroups.size === 0) return;

    try {
      setMarkInactiveConfirmation((prev) => ({ ...prev, loading: true }));
      await Promise.all(
        Array.from(selectedGroups).map((groupId) =>
          evangelismApi.updateGroup(groupId, { is_active: false }),
        )
      );
      await fetchGroups();
      setSelectedGroups(new Set());
      setIsGroupSelectionMode(false);
      setMarkInactiveConfirmation({ isOpen: false, loading: false });
    } catch (error) {
      console.error("Error marking groups inactive:", error);
      alert("Failed to mark some groups as inactive. Please try again.");
      setMarkInactiveConfirmation((prev) => ({ ...prev, loading: false }));
    }
  }, [selectedGroups, fetchGroups]);

  const handleBulkExportGroups = useCallback(
    async (format: "excel" | "pdf" | "csv") => {
      const groupsToExport = filteredGroups.filter((g) =>
        selectedGroups.has(g.id)
      );
      if (groupsToExport.length === 0) {
        alert("Please select at least one group to export.");
        return;
      }

      const exportData = buildGroupExportRows(groupsToExport);

      if (format === "excel") {
        const XLSX = await import("xlsx");
        const worksheet = XLSX.utils.json_to_sheet(exportData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Evangelism Groups");
        XLSX.writeFile(workbook, "evangelism_groups.xlsx");
        return;
      }

      if (format === "csv") {
        const XLSX = await import("xlsx");
        const worksheet = XLSX.utils.json_to_sheet(exportData);
        const csv = XLSX.utils.sheet_to_csv(worksheet);
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "evangelism_groups.csv";
        link.click();
        URL.revokeObjectURL(url);
        return;
      }

      const { jsPDF } = await import("jspdf");
      const autoTable = (await import("jspdf-autotable")).default;
      const doc = new jsPDF();
      const columns = Object.keys(exportData[0] || {});
      autoTable(doc, {
        head: [columns],
        body: exportData.map((row) => columns.map((col) => String(row[col as keyof typeof row] ?? ""))),
      });
      doc.save("evangelism_groups.pdf");
    },
    [filteredGroups, selectedGroups, buildGroupExportRows]
  );

  const renderEvangelismGroupsBranchSelect = () => {
    const evangelismBranchSelectInteractive = canChangeEvangelismBranch;
    const branchSelectEl = (
      <BranchFilterFrame>
        <select
          aria-label="Branch"
          aria-disabled={!evangelismBranchSelectInteractive}
          tabIndex={evangelismBranchSelectInteractive ? 0 : -1}
          value={
            groupListBranch === undefined ? "" : String(groupListBranch)
          }
          onChange={(e) => {
            if (!evangelismBranchSelectInteractive) return;
            const next = e.target.value || "all";
            setGroupListBranch(next);
            if (next === "all" || next === "") {
              setTallyBranch("");
            } else {
              const parsed = Number(next);
              setTallyBranch(Number.isNaN(parsed) ? "" : parsed);
            }
            setTallyScope("");
          }}
          className={
            evangelismBranchSelectInteractive
              ? TOOLBAR_BRANCH_HEADER_SELECT_CLASS
              : TOOLBAR_BRANCH_HEADER_SELECT_LOCKED_CLASS
          }
        >
          {canChangeEvangelismBranch ? (
            <>
              <option value="all">All branches</option>
              {branches.map((branch) => (
                <option key={branch.id} value={String(branch.id)}>
                  {branch.name}
                </option>
              ))}
            </>
          ) : user?.branch != null ? (
            <>
              {branches
                .filter((b) => Number(b.id) === Number(user.branch))
                .map((branch) => (
                  <option key={branch.id} value={String(branch.id)}>
                    {branch.name}
                  </option>
                ))}
              {!branches.some((b) => Number(b.id) === Number(user.branch)) && (
                <option value={String(user.branch)}>
                  {user.branch_name?.trim() || `Branch #${user.branch}`}
                </option>
              )}
            </>
          ) : (
            <option value="all">No branch assigned</option>
          )}
        </select>
      </BranchFilterFrame>
    );

    return evangelismBranchSelectInteractive ? (
      branchSelectEl
    ) : (
      <LockedControlTooltip
        label={EVANGELISM_BRANCH_LOCKED_HINT}
        wrapperClassName={TOOLBAR_BRANCH_HEADER_LOCKED_WRAPPER_CLASS}
      >
        {branchSelectEl}
      </LockedControlTooltip>
    );
  };

  const renderShowInactiveGroupsCheckbox = () => (
    <label className="flex shrink-0 items-center gap-2 text-sm text-gray-600 whitespace-nowrap">
      <input
        type="checkbox"
        checked={showInactiveGroups}
        onChange={(e) => setShowInactiveGroups(e.target.checked)}
        className="rounded border-gray-300 text-primary focus:ring-ring"
      />
      Show inactive
    </label>
  );

  const groupPanelOpen = Boolean(
    isDesktop && viewEditGroup && activeTab === "groups" && !isGroupDetailExpanded,
  );
  const showGroupDetailModal = Boolean(
    viewEditGroup && (!isDesktop || isGroupDetailExpanded),
  );
  const useStackedToolbar = groupPanelOpen;

  const renderGroupDetail = (isPanel: boolean) => {
    if (!viewEditGroup) return null;
    if (viewMode === "edit") {
      return (
        <EvangelismGroupForm
          coordinators={coordinators}
          people={people}
          clusters={clusters}
          onSubmit={handleUpdateGroup}
          onCancel={() => {
            setViewMode("view");
            setFormError(null);
          }}
          isSubmitting={isSubmitting}
          error={formError}
          submitLabel="Update Group"
          initialData={groupData || viewEditGroup}
          panelLayout={isPanel}
          defaultBranchId={
            groupListBranch !== "all" && groupListBranch !== ""
              ? String(groupListBranch)
              : user?.branch != null
                ? String(user.branch)
                : ""
          }
          canChangeBranch={canChangeEvangelismBranch}
        />
      );
    }
    return (
      <EvangelismGroupView
        group={viewEditGroup}
        groupData={groupData}
        clusters={clusters}
        branches={branches}
        groupLoading={groupLoading}
        reports={reports}
        reportsLoading={reportsLoading}
        prospects={prospects}
        prospectsLoading={prospectsLoading}
        prospectsError={prospectsError}
        progressPeople={progressPeople}
        progressPeopleLoading={prospectsLoading}
        onAddMember={() => setIsAddMemberModalOpen(true)}
        onBulkEnroll={() => setIsBulkEnrollModalOpen(true)}
        onRemoveMember={(person) => {
          const memberName =
            person.full_name || person.username || "this member";
          setRemoveMemberConfirmation({
            isOpen: true,
            personId: String(person.id),
            memberName,
            loading: false,
          });
        }}
        onAddReport={() => setIsReportModalOpen(true)}
        onViewReport={(r) => void openGroupReportView(r)}
        onEditReport={(report) => {
          setEditingReport(report);
          setIsReportModalOpen(true);
        }}
        onAddProspect={() => setIsProspectModalOpen(true)}
        onAddEncodedVisitor={() => {
          setFormError(null);
          setIsEncodedVisitorModalOpen(true);
        }}
        onUpdateProgress={(prospect) => {
          setSelectedProspect(prospect);
          setIsUpdateProgressModalOpen(true);
        }}
        onDeleteProspect={
          userCanHardDelete
            ? async (prospect) => {
                await deleteProspect(prospect.id);
                await fetchProspects();
              }
            : undefined
        }
        onAddPersonProgress={() => {
          setEditingProgressPerson(null);
          setIsPersonProgressModalOpen(true);
        }}
        onEditPersonProgress={(person) => {
          setEditingProgressPerson(person);
          setIsPersonProgressModalOpen(true);
        }}
        onEdit={() => {
          setViewMode("edit");
        }}
        canManageGroup={
          canWriteEvangelismAccess &&
          canManageEvangelismGroup({
            user,
            group: viewEditGroup,
            isSeniorCoordinator,
          })
        }
        canSubmitReport={
          canSubmitEvangelismReportAccess &&
          canSubmitEvangelismReportForGroup({
            user,
            group: viewEditGroup,
            isSeniorCoordinator,
          })
        }
        canOperateGroup={isEvangelismGroupApproved(viewEditGroup)}
        canApproveGroup={
          canApproveEvangelismGroups &&
          viewEditGroup.approval_status === "pending"
        }
        reviewLoading={groupReviewLoading}
        onApprove={handleApproveGroup}
        onReject={handleRejectGroup}
        onDelete={() =>
          setDeleteConfirmation({
            isOpen: true,
            group: viewEditGroup,
            loading: false,
          })
        }
        onHardDelete={
          userCanHardDelete
            ? () =>
                setHardDeleteConfirmation({
                  isOpen: true,
                  group: viewEditGroup,
                  loading: false,
                })
            : undefined
        }
        onClose={
          isPanel || !isGroupDetailExpanded
            ? closeGroupDetail
            : collapseGroupModalToPanel
        }
        showTopHeader={!isPanel}
      />
    );
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-foreground">Evangelism</h1>
            <p className="text-sm text-gray-600">
              Manage Bible Study groups, track visitors, and monitor nurture
              progress.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            {activeTab === "groups" && canWriteEvangelismAccess ? (
              <Button
                variant="primary"
                onClick={() => setIsCreateOpen(true)}
                className="w-full sm:w-auto min-h-[44px]"
              >
                Create Group
              </Button>
            ) : activeTab === "reports" && canSubmitEvangelismReportAccess ? (
              <Button
                variant="primary"
                onClick={() => {
                  setReportsPresetGroupId(null);
                  setReportsFormOpen(true);
                  setReportsSubmitNonce((n) => n + 1);
                }}
                className="w-full sm:w-auto min-h-[44px]"
              >
                Submit Report
              </Button>
            ) : null}
          </div>
        </div>

        {successMessage && (
          <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded">
            {successMessage}
          </div>
        )}

        {groupsError && <ErrorMessage message={groupsError} />}

        {/* Summary Cards */}
        <EvangelismSummary
          summary={summary}
          loading={summaryLoading}
          error={summaryError}
          each1Reach1Progress={{
            year: currentYear,
            achieved: each1Reach1Totals.achieved,
            target: each1Reach1Totals.target,
            percentage: each1Reach1Totals.percentage,
            loading: summaryLoading,
            error: summaryError,
          }}
        />

        {/* Tabs + branch filter — stack until lg (branch slot is w-full below lg). */}
        <div className="mt-10 border-t border-gray-200 pt-7">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0 flex-1 border-b border-gray-200">
              <nav
                className="-mb-px flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth sm:gap-8"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "groups"}
                  onClick={() => selectTab("groups")}
                  className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[60px] ${
                    activeTab === "groups"
                      ? "border-primary text-primary"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Groups
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "my-visitors"}
                  onClick={() => selectTab("my-visitors")}
                  className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[90px] ${
                    activeTab === "my-visitors"
                      ? "border-primary text-primary"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  My Visitors
                </button>
                {canBrowseProspectsTab && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "prospects"}
                    onClick={() => selectTab("prospects")}
                    className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[80px] ${
                      activeTab === "prospects"
                        ? "border-primary text-primary"
                        : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                    }`}
                  >
                    Prospects
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "each1reach1"}
                  onClick={() => selectTab("each1reach1")}
                  className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[100px] ${
                    activeTab === "each1reach1"
                      ? "border-primary text-primary"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Each 1 Reach 1
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "tally"}
                  onClick={() => selectTab("tally")}
                  className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[70px] ${
                    activeTab === "tally"
                      ? "border-primary text-primary"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Tally
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "reports"}
                  onClick={() => selectTab("reports")}
                  className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[70px] ${
                    activeTab === "reports"
                      ? "border-primary text-primary"
                      : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                  }`}
                >
                  Reports
                </button>
                {canAccessEvangelismComplianceTab && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "compliance"}
                    onClick={() => selectTab("compliance")}
                    className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[90px] ${
                      activeTab === "compliance"
                        ? "border-primary text-primary"
                        : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                    }`}
                  >
                    Compliance
                  </button>
                )}
                {canBrowseBibleSharersTab && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "bible_sharers"}
                    onClick={() => selectTab("bible_sharers")}
                    className={`shrink-0 snap-start py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap min-w-[110px] ${
                      activeTab === "bible_sharers"
                        ? "border-primary text-primary"
                        : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                    }`}
                  >
                    Bible Sharers
                  </button>
                )}
              </nav>
            </div>
            <div className={`${TOOLBAR_BRANCH_HEADER_SLOT_CLASS} lg:pb-1`}>
              {renderEvangelismGroupsBranchSelect()}
            </div>
          </div>
        </div>

        {/* Groups Tab */}
        {activeTab === "groups" && (
          <div
            className={
              groupPanelOpen
                ? "grid gap-6 lg:grid-cols-[minmax(0,1fr)_500px]"
                : ""
            }
          >
          <div className="min-w-0 space-y-6">
            {/* Filters */}
            <div className={TOOLBAR_CARD_CLASS}>
              <div
                className={
                  useStackedToolbar
                    ? "flex flex-col gap-3"
                    : "flex flex-col gap-3 xl:hidden"
                }
              >
                <ToolbarSearch
                  fullWidth
                  value={searchValue}
                  onChange={handleSearchChange}
                  placeholder="Search groups…"
                  ariaLabel="Search groups"
                />

                <div className={TOOLBAR_STACKED_CONTROLS_CLASS}>
                  {renderShowInactiveGroupsCheckbox()}
                  <ViewModeToggle
                    fullWidth
                    viewMode={groupListViewMode}
                    onViewModeChange={setGroupListViewMode}
                  />
                </div>

                <div className="relative">
                  <div className={TOOLBAR_STACKED_ACTIONS_ROW_CLASS}>
                    <button
                      type="button"
                      onClick={handleToggleGroupSelectionMode}
                      className={`${TOOLBAR_STACKED_ACTION_BUTTON_CLASS} ${
                        isGroupSelectionMode
                          ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
                          : ""
                      }`}
                    >
                      <svg
                        className={`mr-1 h-4 w-4 shrink-0 ${
                          isGroupSelectionMode ? "text-primary" : "text-gray-500"
                        }`}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                      <span className="truncate">
                        {isGroupSelectionMode ? "Cancel" : "Select"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGroupSortDropdown("mobile")}
                      className={TOOLBAR_STACKED_ACTION_BUTTON_CLASS}
                    >
                      <svg
                        className="mr-1 h-4 w-4 shrink-0"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12"
                        />
                      </svg>
                      <span className="truncate">
                        Sort {groupSortOrder === "asc" ? "↑" : "↓"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGroupAddFilter("mobile")}
                      className={TOOLBAR_STACKED_ACTION_BUTTON_CLASS}
                    >
                      <svg
                        className="mr-1 h-4 w-4 shrink-0"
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
                      Filter
                    </button>
                  </div>

                  {groupSortMenuAnchor === "mobile" && (
                    <EvangelismGroupSortDropdown
                      isOpen={showGroupSortDropdown}
                      onClose={() => setShowGroupSortDropdown(false)}
                      onSelectSort={handleGroupSelectSort}
                      currentSortBy={groupSortBy}
                      currentSortOrder={groupSortOrder}
                      anchored
                    />
                  )}

                  {groupFilterMenuAnchor === "mobile" && (
                    <>
                      <EvangelismGroupFilterDropdown
                        isOpen={showGroupFilterDropdown}
                        onClose={() => setShowGroupFilterDropdown(false)}
                        onSelectField={handleGroupSelectField}
                        anchored
                      />
                      {selectedGroupField && (
                        <ClusterFilterCard
                          field={selectedGroupField}
                          isOpen={showGroupFilterCard}
                          onClose={() => {
                            setShowGroupFilterCard(false);
                            setSelectedGroupField(null);
                          }}
                          onApplyFilter={handleGroupApplyFilter}
                          anchored
                        />
                      )}
                    </>
                  )}
                </div>

                {isGroupSelectionMode && selectedGroups.size > 0 && (
                  <div
                    className={useStackedToolbar ? "col-span-full" : undefined}
                  >
                    <BulkActionsMenu
                      onBulkMarkInactive={handleBulkMarkInactive}
                      onBulkDelete={
                        userCanHardDelete ? handleBulkDeleteGroups : undefined
                      }
                      onBulkExport={(format) =>
                        void handleBulkExportGroups(format)
                      }
                      selectedCount={selectedGroups.size}
                    />
                  </div>
                )}

                {groupActiveFilters.length > 0 && (
                  <div
                    className={
                      useStackedToolbar
                        ? "col-span-full flex w-full flex-wrap items-center gap-2"
                        : "flex w-full flex-wrap items-center gap-2"
                    }
                  >
                    {groupActiveFilters.map((filter) => (
                      <span
                        key={filter.id}
                        className="chip-primary inline-flex min-h-[32px] items-center rounded-full px-2 py-1.5 text-xs font-medium"
                      >
                        <span className="max-w-[150px] truncate">
                          {filter.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setGroupActiveFilters((prev) =>
                              prev.filter((f) => f.id !== filter.id)
                            )
                          }
                          className="ml-1 flex min-h-[20px] min-w-[20px] flex-shrink-0 items-center justify-center text-primary hover:text-primary"
                          aria-label="Remove filter"
                        >
                          <svg
                            className="h-3 w-3"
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
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => setGroupActiveFilters([])}
                      className="min-h-[32px] px-2 py-1 text-xs text-gray-500 hover:text-gray-700"
                    >
                      Clear All
                    </button>
                  </div>
                )}
              </div>

              {/* Desktop — single-row toolbar */}
              <div
                className={
                  useStackedToolbar
                    ? "hidden"
                    : "hidden xl:flex xl:flex-wrap xl:items-center xl:justify-between xl:gap-2"
                }
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <ToolbarSearch
                    value={searchValue}
                    onChange={handleSearchChange}
                    placeholder="Search groups…"
                    ariaLabel="Search groups"
                  />
                  {renderShowInactiveGroupsCheckbox()}
                  <ViewModeToggle
                    compact
                    viewMode={groupListViewMode}
                    onViewModeChange={setGroupListViewMode}
                  />
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleGroupSelectionMode}
                    className={`inline-flex shrink-0 items-center border px-3 py-2 text-sm font-medium leading-4 shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring ${
                      isGroupSelectionMode
                        ? "rounded-lg border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
                        : "rounded-lg border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <svg
                      className={`mr-1 h-4 w-4 shrink-0 ${
                        isGroupSelectionMode ? "text-primary" : "text-gray-500"
                      }`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                    {isGroupSelectionMode ? "Cancel Selection" : "Select"}
                  </button>
                  {isGroupSelectionMode && selectedGroups.size > 0 && (
                    <BulkActionsMenu
                      onBulkMarkInactive={handleBulkMarkInactive}
                      onBulkDelete={
                        userCanHardDelete ? handleBulkDeleteGroups : undefined
                      }
                      onBulkExport={(format) => void handleBulkExportGroups(format)}
                      selectedCount={selectedGroups.size}
                    />
                  )}
                  {groupActiveFilters.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {groupActiveFilters.map((filter) => (
                        <span
                          key={filter.id}
                          className="chip-primary inline-flex min-h-[32px] items-center rounded-full px-2 py-1.5 text-xs font-medium"
                        >
                          <span className="max-w-none truncate">{filter.label}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setGroupActiveFilters((prev) =>
                                prev.filter((f) => f.id !== filter.id)
                              )
                            }
                            className="ml-1 flex min-h-[20px] min-w-[20px] flex-shrink-0 items-center justify-center text-primary hover:text-primary"
                            aria-label="Remove filter"
                          >
                            <svg
                              className="h-3 w-3"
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
                        </span>
                      ))}
                      <button
                        type="button"
                        onClick={() => setGroupActiveFilters([])}
                        className="px-2 py-1 text-xs text-gray-500 hover:text-gray-700"
                      >
                        Clear All
                      </button>
                    </div>
                  )}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => handleGroupSortDropdown("desktop")}
                      className={TOOLBAR_DESKTOP_ACTION_BUTTON_CLASS}
                    >
                      <svg
                        className="mr-1 h-4 w-4"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12"
                        />
                      </svg>
                      Sort {groupSortOrder === "asc" ? "↑" : "↓"}
                    </button>
                    {groupSortMenuAnchor === "desktop" && (
                      <EvangelismGroupSortDropdown
                        isOpen={showGroupSortDropdown}
                        onClose={() => setShowGroupSortDropdown(false)}
                        onSelectSort={handleGroupSelectSort}
                        currentSortBy={groupSortBy}
                        currentSortOrder={groupSortOrder}
                        anchored
                      />
                    )}
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => handleGroupAddFilter("desktop")}
                      className={TOOLBAR_DESKTOP_ACTION_BUTTON_CLASS}
                    >
                      <svg
                        className="mr-1 h-4 w-4"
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
                      Filter
                    </button>
                    {groupFilterMenuAnchor === "desktop" && (
                      <>
                        <EvangelismGroupFilterDropdown
                          isOpen={showGroupFilterDropdown}
                          onClose={() => setShowGroupFilterDropdown(false)}
                          onSelectField={handleGroupSelectField}
                          anchored
                        />
                        {selectedGroupField && (
                          <ClusterFilterCard
                            field={selectedGroupField}
                            isOpen={showGroupFilterCard}
                            onClose={() => {
                              setShowGroupFilterCard(false);
                              setSelectedGroupField(null);
                            }}
                            onApplyFilter={handleGroupApplyFilter}
                            anchored
                          />
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Groups List */}
            {groupsLoading ? (
              <Card title="Evangelism Groups">
                <div className="flex justify-center py-8">
                  <LoadingSpinner />
                </div>
              </Card>
            ) : (
              <Card title="Evangelism Groups">
                {filteredGroups.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-gray-200 py-16 text-center text-gray-500">
                    {hasGroupListFilters ? (
                      <p>No groups found matching your search or filters.</p>
                    ) : (
                      <div className="flex flex-col items-center gap-4">
                        <p>No groups available yet. Create the first one to get started.</p>
                        {canWriteEvangelismAccess && (
                          <Button
                            variant="primary"
                            onClick={() => setIsCreateOpen(true)}
                            className="min-h-[44px]"
                          >
                            Create Group
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {isGroupSelectionMode && effectiveGroupListViewMode === "cards" && (
                      <div className="mb-4 flex items-center gap-2">
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-gray-700">
                          <input
                            type="checkbox"
                            checked={
                              selectedGroups.size === filteredGroups.length &&
                              filteredGroups.length > 0
                            }
                            onChange={handleSelectAllGroups}
                            className="h-5 w-5 rounded border-gray-300 text-primary focus:ring-ring"
                          />
                          Select All ({selectedGroups.size} selected)
                        </label>
                      </div>
                    )}
                    {effectiveGroupListViewMode === "table" ? (
                      <EvangelismGroupTable
                        groups={filteredGroups}
                        clusters={clusters}
                        branches={branches}
                        viewHighlightedGroupId={
                          viewEditGroup?.id && viewMode === "view"
                            ? viewEditGroup.id
                            : undefined
                        }
                        isSelectionMode={isGroupSelectionMode}
                        selectedGroupIds={selectedGroups}
                        onSelectGroup={handleSelectGroup}
                        onSelectAll={handleSelectAllGroups}
                        onView={(group) => {
                          setViewEditGroup(group);
                          setViewMode("view");
                          setIsGroupDetailExpanded(false);
                        }}
                        onEdit={(group) => {
                          setViewEditGroup(group);
                          setViewMode("edit");
                          setIsGroupDetailExpanded(false);
                        }}
                        onDelete={(group) => {
                          setDeleteConfirmation({
                            isOpen: true,
                            group,
                            loading: false,
                          });
                        }}
                        onHardDelete={
                          userCanHardDelete
                            ? (group) => {
                                setHardDeleteConfirmation({
                                  isOpen: true,
                                  group,
                                  loading: false,
                                });
                              }
                            : undefined
                        }
                      />
                    ) : (
                      <div
                        className={
                          groupPanelOpen
                            ? "grid grid-cols-1 gap-4"
                            : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
                        }
                      >
                        {filteredGroups.map((group) => (
                          <EvangelismGroupCard
                            key={group.id}
                            group={group}
                            clusters={clusters}
                            branches={branches}
                            isViewHighlighted={
                              viewEditGroup?.id === group.id && viewMode === "view"
                            }
                            isSelectionMode={isGroupSelectionMode}
                            isBulkSelected={selectedGroups.has(group.id)}
                            onBulkSelect={() => handleSelectGroup(group.id)}
                            onClick={() => {
                              if (isGroupSelectionMode) {
                                handleSelectGroup(group.id);
                                return;
                              }
                              setViewEditGroup(group);
                              setViewMode("view");
                              setIsGroupDetailExpanded(false);
                            }}
                          />
                        ))}
                      </div>
                    )}
                    {groupTotalCount > 0 && (
                      <div className="mt-4">
                        <Pagination
                          currentPage={groupCurrentPage}
                          totalPages={groupTotalPages}
                          onPageChange={setGroupCurrentPage}
                          itemsPerPage={groupItemsPerPage}
                          totalItems={groupTotalCount}
                          onItemsPerPageChange={setGroupItemsPerPage}
                          showItemsPerPage
                        />
                      </div>
                    )}
                  </>
                )}
              </Card>
            )}
          </div>
          {groupPanelOpen && (
            <PersonDetailPanel
              isOpen
              title={
                viewMode === "edit"
                  ? "Edit Group"
                  : viewEditGroup?.name || "Group Details"
              }
              onClose={closeGroupDetail}
              onExpand={expandGroupFromPanel}
            >
              {renderGroupDetail(true)}
            </PersonDetailPanel>
          )}
          </div>
        )}

        {activeTab === "my-visitors" && (
          <MyVisitorsRoster
            canUseOversightScope={canUseMyVisitorsOversight}
            defaultScope="mine"
            branch={tallyBranch}
          />
        )}

        {activeTab === "prospects" && canBrowseProspectsTab && (
          <ProspectsBrowse
            clusters={clusters}
            branch={tallyBranch}
            highlightProspectId={searchParams.get("open")}
            initialClusterId={searchParams.get("cluster")}
          />
        )}

        {/* Each 1 Reach 1 Tab */}
        {activeTab === "each1reach1" && (
          <div className="space-y-6">
            <Each1Reach1Dashboard
              year={new Date().getFullYear()}
              branch={tallyBranch}
              canManageGoals={
                evangelismPrivileged || canWriteEvangelismAccess
              }
              manageableClusterIds={
                evangelismPrivileged ? undefined : reportableClusterIds
              }
            />
          </div>
        )}

        {/* Tally Tab */}
        {activeTab === "tally" && (
          <div className="space-y-6">
            <PeopleTallyReport
              year={tallyYear}
              onYearChange={setTallyYear}
              branch={tallyBranch}
              onBranchChange={(next) => {
                setTallyBranch(next);
                setTallyScope("");
              }}
              branches={branches}
              tallyScope={tallyScope}
              onTallyScopeChange={setTallyScope}
              branchSelectionLocked={!canChangeEvangelismBranch}
              branchLockedHint={EVANGELISM_BRANCH_LOCKED_HINT}
              defaultLockedBranch={
                user?.branch != null && user.branch !== undefined
                  ? user.branch
                  : ""
              }
              hideBranchFilter
              allowedGroupIds={
                isNonSeniorEvangelismCoordinator
                  ? reportablePickerGroups.map((group) => Number(group.id))
                  : undefined
              }
            />
            <Card>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">
                Weekly cluster tally
              </h3>
              <p className="text-sm text-gray-600 mb-4">
                Unified weekly tally by cluster and ISO week (evangelism plus
                cluster reports). Click a cell for attendance drill-down.
              </p>
              <TallyReport
                year={tallyYear}
                onYearChange={setTallyYear}
                allowedClusterIds={
                  isNonSeniorEvangelismCoordinator
                    ? reportableClusterIds
                    : undefined
                }
              />
            </Card>
          </div>
        )}

        {/* Reports Tab */}
        {(activeTab === "reports" || reportsFormOpen) && (
          <div
            className={activeTab !== "reports" ? "hidden" : undefined}
            aria-hidden={activeTab !== "reports"}
          >
            <EvangelismReportsDashboard
              groups={reportablePickerGroups}
              clusters={clusters}
              branches={branches}
              hideBranchFilter
              branchId={tallyBranch === "" ? "" : String(tallyBranch)}
              openSubmitNonce={reportsSubmitNonce}
              refreshTrigger={reportsListRefresh}
              presetGroupId={reportsPresetGroupId}
              initialViewReportId={reportsViewReportId}
              externalShowForm={reportsFormOpen}
              onFormOpenChange={handleReportsFormOpenChange}
            />
          </div>
        )}

        {activeTab === "compliance" && canAccessEvangelismComplianceTab && (
          <EvangelismComplianceTab
            branchId={tallyBranch === "" ? "" : String(tallyBranch)}
            groups={reportablePickerGroups}
          />
        )}

        {/* Bible Sharers Tab */}
        {activeTab === "bible_sharers" && canBrowseBibleSharersTab && (
          <BibleSharersSection
            canWriteReports={canWriteSundayBibleStudy}
            canDeleteReports={user?.role === "ADMIN"}
            openFormRequest={bibleStudyFormRequest > bibleStudyFormRequestSeen}
            onReportRequestHandled={() =>
              setBibleStudyFormRequestSeen(bibleStudyFormRequest)
            }
            branchId={tallyBranch === "" ? "" : String(tallyBranch)}
            branches={branches}
          />
        )}

        {/* Create Group Modal */}
        {canWriteEvangelismAccess && isCreateOpen && (
          <Modal
            isOpen={isCreateOpen}
            onClose={() => {
              setIsCreateOpen(false);
              setFormError(null);
            }}
            title="Create Evangelism Group"
            closeOnOutsideClick={false}
          >
            <EvangelismGroupForm
              coordinators={coordinators}
              people={people}
              clusters={clusters}
              onSubmit={handleCreateGroup}
              onCancel={() => {
                setIsCreateOpen(false);
                setFormError(null);
              }}
              isSubmitting={isSubmitting}
              error={formError}
              defaultBranchId={
                groupListBranch !== "all" && groupListBranch !== ""
                  ? String(groupListBranch)
                  : user?.branch != null
                    ? String(user.branch)
                    : ""
              }
              canChangeBranch={canChangeEvangelismBranch}
            />
          </Modal>
        )}

        {/* View/Edit Group Modal */}
        {showGroupDetailModal && (
          <Modal
            isOpen={showGroupDetailModal}
            onClose={
              isDesktop && isGroupDetailExpanded
                ? collapseGroupModalToPanel
                : closeGroupDetail
            }
            hideHeader={viewMode === "view"}
            title={viewMode === "edit" ? "Edit Group" : ""}
            closeOnOutsideClick={viewMode === "view"}
            contentClassName={
              viewMode === "view"
                ? "overflow-hidden flex flex-col p-0"
                : undefined
            }
          >
            {renderGroupDetail(false)}
          </Modal>
        )}

        {/* Report Modal */}
        {isReportModalOpen && viewEditGroup && (
          <Modal
            isOpen={isReportModalOpen}
            onClose={() => {
              setIsReportModalOpen(false);
              setEditingReport(null);
              setFormError(null);
            }}
            title={editingReport ? "Edit Report" : "Submit Report"}
            closeOnOutsideClick={false}
          >
            <EvangelismWeeklyReportForm
              group={groupData || viewEditGroup}
              prospects={prospects}
              onSubmit={handleSubmitReport}
              onCancel={() => {
                setIsReportModalOpen(false);
                setEditingReport(null);
                setFormError(null);
              }}
              isSubmitting={isSubmitting}
              error={formError}
              initialData={editingReport || undefined}
            />
          </Modal>
        )}

        <ViewEvangelismWeeklyReportModal
          report={viewingGroupReport}
          isOpen={!!viewingGroupReport}
          onClose={() => setViewingGroupReport(null)}
          onEdit={() => {
            if (!viewingGroupReport) return;
            const rpt = viewingGroupReport;
            setViewingGroupReport(null);
            setEditingReport(rpt);
            setIsReportModalOpen(true);
          }}
          onDelete={() => {
            if (!viewingGroupReport) return;
            setPendingDeleteGroupReport(viewingGroupReport);
            setViewingGroupReport(null);
          }}
        />

        <ConfirmationModal
          isOpen={pendingDeleteGroupReport !== null}
          title="Delete report"
          message="Delete this evangelism report? This action cannot be undone."
          confirmText="Delete"
          cancelText="Cancel"
          variant="danger"
          onClose={() => setPendingDeleteGroupReport(null)}
          onConfirm={() => void confirmDeleteGroupReport()}
        />

        {/* Prospect Modal */}
        {isProspectModalOpen && (
          <Modal
            isOpen={isProspectModalOpen}
            onClose={() => {
              setIsProspectModalOpen(false);
              setFormError(null);
            }}
            title="Record invitation"
            closeOnOutsideClick={false}
          >
            <ProspectForm
              inviters={(people.length > 0 ? people : coordinators).filter(
                isSelectablePerson
              )}
              encodedVisitors={encodedVisitors}
              groups={
                reportablePickerGroups.length > 0
                  ? reportablePickerGroups
                  : approvedPickerGroups
              }
              prospectOptions={prospects}
              selectedBibleStudyGroup={
                groupData ?? viewEditGroup ?? undefined
              }
              onSubmit={handleCreateProspect}
              onCancel={() => {
                setIsProspectModalOpen(false);
                setFormError(null);
              }}
              isSubmitting={isSubmitting}
              error={formError}
              submitLabel="Record invitation"
            />
          </Modal>
        )}

        {isEncodedVisitorModalOpen && (
          <Modal
            isOpen={isEncodedVisitorModalOpen}
            onClose={() => {
              setIsEncodedVisitorModalOpen(false);
              setFormError(null);
            }}
            title="Bulk Add Returning Visitors"
            closeOnOutsideClick={false}
          >
            <AddEncodedVisitorForm
              visitors={encodedVisitors}
              groupProspects={prospects}
              excludedPersonIds={prospects
                .filter((prospect) => prospect.person?.id != null)
                .map((prospect) => prospect.person!.id)}
              onSubmit={handleCreateEncodedVisitor}
              onCancel={() => {
                setIsEncodedVisitorModalOpen(false);
                setFormError(null);
              }}
              isSubmitting={isSubmitting}
              error={formError}
            />
          </Modal>
        )}

        {/* Visitor progress Modal */}
        {isPersonProgressModalOpen && (
          <Modal
            isOpen={isPersonProgressModalOpen}
            onClose={() => {
              setIsPersonProgressModalOpen(false);
              setEditingProgressPerson(null);
              setFormError(null);
            }}
            title={
              editingProgressPerson
                ? "Update visitor progress"
                : "Update visitor progress"
            }
            closeOnOutsideClick={false}
          >
            <EvangelismPersonProgressForm
              key={editingProgressPerson?.id ?? "create-progress"}
              people={progressFormPeople}
              verifierPeople={people}
              initialPerson={editingProgressPerson}
              onSubmit={handlePersonProgressSaved}
              onCancel={() => {
                setIsPersonProgressModalOpen(false);
                setEditingProgressPerson(null);
                setFormError(null);
              }}
              isSubmitting={isSubmitting}
              error={formError}
              submitLabel="Save progress"
            />
          </Modal>
        )}

        {/* Update Progress Modal */}
        {isUpdateProgressModalOpen && selectedProspect && (
          <Modal
            isOpen={isUpdateProgressModalOpen}
            onClose={() => {
              setIsUpdateProgressModalOpen(false);
              setSelectedProspect(null);
              setFormError(null);
            }}
            title="Mark attended"
          >
            <ProspectProgressForm
              prospect={selectedProspect}
              onSuccess={async () => {
                setIsUpdateProgressModalOpen(false);
                setSelectedProspect(null);
                await fetchProspects();
              }}
              onCancel={() => {
                setIsUpdateProgressModalOpen(false);
                setSelectedProspect(null);
                setFormError(null);
              }}
            />
          </Modal>
        )}

        {/* Mark Inactive Confirmation */}
        <ConfirmationModal
          isOpen={deleteConfirmation.isOpen}
          onClose={() =>
            setDeleteConfirmation({
              isOpen: false,
              group: null,
              loading: false,
            })
          }
          onConfirm={() => {
            if (deleteConfirmation.group) {
              (async () => {
                try {
                  setDeleteConfirmation((prev) => ({ ...prev, loading: true }));
                  await evangelismApi.updateGroup(deleteConfirmation.group!.id, {
                    is_active: false,
                  });
                  await fetchGroups();
                  setDeleteConfirmation({
                    isOpen: false,
                    group: null,
                    loading: false,
                  });
                  setViewEditGroup(null);
                  setIsGroupDetailExpanded(false);
                } catch (error) {
                  console.error("Error marking group inactive:", error);
                  setDeleteConfirmation((prev) => ({
                    ...prev,
                    loading: false,
                  }));
                }
              })();
            }
          }}
          title="Mark Group Inactive"
          message={
            <>
              Mark{" "}
              <strong className="font-semibold text-gray-900">
                {deleteConfirmation.group?.name ?? ""}
              </strong>{" "}
              as inactive? It will be hidden from the default active groups list.
            </>
          }
          confirmText="Mark Inactive"
          cancelText="Cancel"
          variant="warning"
          loading={deleteConfirmation.loading}
        />

        {userCanHardDelete && (
        <ConfirmationModal
          isOpen={hardDeleteConfirmation.isOpen}
          onClose={() =>
            setHardDeleteConfirmation({
              isOpen: false,
              group: null,
              loading: false,
            })
          }
          onConfirm={() => {
            if (hardDeleteConfirmation.group) {
              (async () => {
                try {
                  setHardDeleteConfirmation((prev) => ({
                    ...prev,
                    loading: true,
                  }));
                  await evangelismApi.deleteGroup(hardDeleteConfirmation.group!.id);
                  await fetchGroups();
                  setHardDeleteConfirmation({
                    isOpen: false,
                    group: null,
                    loading: false,
                  });
                  setViewEditGroup(null);
                  setIsGroupDetailExpanded(false);
                } catch (error) {
                  console.error("Error deleting group:", error);
                  setHardDeleteConfirmation((prev) => ({
                    ...prev,
                    loading: false,
                  }));
                }
              })();
            }
          }}
          title="Delete Group Permanently"
          message={
            <>
              Are you sure you want to permanently delete{" "}
              <strong className="font-semibold text-gray-900">
                {hardDeleteConfirmation.group?.name ?? ""}
              </strong>
              ? This action cannot be undone.
            </>
          }
          confirmText="Delete"
          cancelText="Cancel"
          variant="danger"
          loading={hardDeleteConfirmation.loading}
        />
        )}

        {userCanHardDelete && (
        <ConfirmationModal
          isOpen={bulkDeleteConfirmation.isOpen}
          onClose={() =>
            setBulkDeleteConfirmation({ isOpen: false, loading: false })
          }
          onConfirm={() => void confirmBulkDeleteGroups()}
          title="Delete Selected Groups"
          message={`Are you sure you want to delete ${selectedGroups.size} selected group(s)? This action cannot be undone and will permanently remove all selected groups from the system.`}
          confirmText="Delete Groups"
          cancelText="Cancel"
          variant="danger"
          loading={bulkDeleteConfirmation.loading}
        />
        )}

        <ConfirmationModal
          isOpen={markInactiveConfirmation.isOpen}
          onClose={() =>
            setMarkInactiveConfirmation({ isOpen: false, loading: false })
          }
          onConfirm={() => void confirmBulkMarkInactive()}
          title="Mark Selected Groups as Inactive"
          message={`Are you sure you want to mark ${selectedGroups.size} selected group(s) as inactive? They will no longer appear in the default active groups list.`}
          confirmText="Mark as Inactive"
          cancelText="Cancel"
          variant="warning"
          loading={markInactiveConfirmation.loading}
        />

        {/* Remove Member Confirmation */}
        <ConfirmationModal
          isOpen={removeMemberConfirmation.isOpen}
          onClose={() =>
            setRemoveMemberConfirmation({
              isOpen: false,
              personId: null,
              memberName: null,
              loading: false,
            })
          }
          onConfirm={() => {
            if (
              removeMemberConfirmation.personId &&
              viewEditGroup &&
              groupData?.members
            ) {
              (async () => {
                try {
                  setRemoveMemberConfirmation((prev) => ({
                    ...prev,
                    loading: true,
                  }));
                  const members = groupData.members;
                  if (!members) return;
                  const remaining = members
                    .filter(
                      (p) =>
                        String(p.id) !== removeMemberConfirmation.personId
                    )
                    .map((p) => Number(p.id));
                  await evangelismApi.updateGroup(viewEditGroup.id, {
                    members: remaining,
                  });
                  setRemoveMemberConfirmation({
                    isOpen: false,
                    personId: null,
                    memberName: null,
                    loading: false,
                  });
                  fetchGroup();
                  fetchGroups();
                } catch (error) {
                  console.error("Error removing member:", error);
                  setRemoveMemberConfirmation((prev) => ({
                    ...prev,
                    loading: false,
                  }));
                }
              })();
            }
          }}
          title="Remove Member"
          message={
            <>
              Are you sure you want to remove{" "}
              <strong className="font-semibold text-gray-900">
                &quot;
                {removeMemberConfirmation.memberName ?? ""}&quot;
              </strong>{" "}
              from this group? This action cannot be undone.
            </>
          }
          confirmText="Remove"
          cancelText="Cancel"
          loading={removeMemberConfirmation.loading}
        />

        {/* Add Member Modal */}
        {isAddMemberModalOpen && viewEditGroup && (
          <Modal
            isOpen={isAddMemberModalOpen}
            onClose={() => setIsAddMemberModalOpen(false)}
            title="Add Member to Group"
          >
            <AddMemberModalContent
              groupId={String(viewEditGroup.id)}
              existingMemberIds={
                groupData?.members?.map((m) => String(m.id)) || []
              }
              people={people}
              onSuccess={() => {
                setIsAddMemberModalOpen(false);
                fetchGroup();
                setSuccessMessage("Member added successfully.");
                setTimeout(() => setSuccessMessage(null), 5000);
              }}
              onCancel={() => setIsAddMemberModalOpen(false)}
            />
          </Modal>
        )}

        {/* Bulk Enroll Modal */}
        {isBulkEnrollModalOpen && viewEditGroup && (
          <Modal
            isOpen={isBulkEnrollModalOpen}
            onClose={() => setIsBulkEnrollModalOpen(false)}
            title="Bulk Add Members"
          >
            <BulkEnrollModalContent
              groupId={String(viewEditGroup.id)}
              existingMemberIds={
                groupData?.members?.map((m) => String(m.id)) || []
              }
              people={people}
              onSuccess={() => {
                setIsBulkEnrollModalOpen(false);
                fetchGroup();
                setSuccessMessage("Members enrolled successfully.");
                setTimeout(() => setSuccessMessage(null), 5000);
              }}
              onCancel={() => setIsBulkEnrollModalOpen(false)}
            />
          </Modal>
        )}
      </div>
    </DashboardLayout>
  );
}

function getEvangelismMemberModalErrorMessage(
  err: unknown,
  fallback: string
): string {
  if (typeof err !== "object" || err === null || !("response" in err)) {
    return fallback;
  }
  const errorData = (
    err as { response?: { data?: Record<string, unknown> } }
  ).response?.data;
  if (!errorData) return fallback;
  if (typeof errorData.detail === "string") return errorData.detail;
  const firstError = Object.values(errorData)[0];
  if (Array.isArray(firstError) && firstError.length > 0) {
    return String(firstError[0]);
  }
  if (typeof firstError === "string") return firstError;
  return fallback;
}

function isEvangelismGroupMemberCandidate(person: Person): boolean {
  return isSelectablePerson(person) && person.role !== "VISITOR";
}

// Add Member Modal Content Component
function AddMemberModalContent({
  groupId,
  existingMemberIds,
  people,
  onSuccess,
  onCancel,
}: {
  groupId: string;
  existingMemberIds: string[];
  people: Person[];
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [selectedPersonId, setSelectedPersonId] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availablePeople = useMemo(
    () =>
      people.filter(
        (p) =>
          isEvangelismGroupMemberCandidate(p) &&
          !existingMemberIds.includes(p.id.toString())
      ),
    [people, existingMemberIds]
  );

  const personOptions = useMemo(
    () =>
      availablePeople
        .map((person) => ({
          label: formatPersonName(person),
          value: String(person.id),
          nickname: person.nickname?.trim() || null,
          firstName: person.first_name?.trim() || null,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [availablePeople]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPersonId) return;

    try {
      setLoading(true);
      setError(null);
      await evangelismApi.enroll(groupId, {
        person_ids: [Number(selectedPersonId)],
      });
      onSuccess();
    } catch (err: unknown) {
      setError(
        getEvangelismMemberModalErrorMessage(err, "Failed to add member")
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <ErrorMessage message={error} />}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Select Person <span className="text-red-500">*</span>
        </label>
        <ScalableSelect
          options={personOptions}
          value={selectedPersonId}
          onChange={setSelectedPersonId}
          placeholder="Select a person"
          className="w-full z-[60]"
          showSearch
        />
      </div>
      <div className="flex flex-col-reverse sm:flex-row gap-4 pt-4">
        <Button
          variant="tertiary"
          className="flex-1 min-h-[44px]"
          onClick={onCancel}
          disabled={loading}
        >
          Cancel
        </Button>
        <Button
          className="flex-1 min-h-[44px]"
          disabled={loading || !selectedPersonId}
          type="submit"
        >
          {loading ? "Adding..." : "Add Member"}
        </Button>
      </div>
    </form>
  );
}

// Bulk Enroll Modal Content Component
function BulkEnrollModalContent({
  groupId,
  existingMemberIds,
  people,
  onSuccess,
  onCancel,
}: {
  groupId: string;
  existingMemberIds: string[];
  people: Person[];
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availablePeople = useMemo(
    () =>
      people.filter(
        (p) =>
          isEvangelismGroupMemberCandidate(p) &&
          !existingMemberIds.includes(p.id.toString())
      ),
    [people, existingMemberIds]
  );

  const memberOptions = useMemo(
    () =>
      availablePeople
        .map((person) => ({
          label: formatPersonName(person),
          value: String(person.id),
          disabled: selectedPersonIds.includes(String(person.id)),
          ...personDropdownChips(person),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [availablePeople, selectedPersonIds]
  );

  const handleSelectMember = (value: string) => {
    if (!value) return;
    setSelectedPersonIds((prev) =>
      prev.includes(value) ? prev : [...prev, value],
    );
  };

  const handleRemoveMember = (id: string) => {
    setSelectedPersonIds(selectedPersonIds.filter((item) => item !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPersonIds.length === 0) return;

    try {
      setLoading(true);
      setError(null);
      await evangelismApi.enroll(groupId, {
        person_ids: selectedPersonIds.map(Number),
      });
      onSuccess();
    } catch (err: unknown) {
      setError(
        getEvangelismMemberModalErrorMessage(err, "Failed to enroll members")
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <ErrorMessage message={error} />}

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Select Members
        </label>
        <ScalableSelect
          options={memberOptions}
          value=""
          onChange={handleSelectMember}
          onConfirm={handleSelectMember}
          placeholder="Search and pick member to add"
          className="w-full z-[60]"
          showSearch
        />
        {selectedPersonIds.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {selectedPersonIds.map((id) => {
              const label =
                memberOptions.find((option) => option.value === id)?.label ??
                id;
              return (
                <li key={id}>
                  <span className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-sm text-primary border border-primary/20">
                    {label}
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(id)}
                      className="text-primary hover:text-primary focus:outline-none"
                      aria-label={`Remove ${label}`}
                    >
                      ×
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-gray-500">
            Add as many members as needed. They&rsquo;ll appear here once added.
          </p>
        )}
      </div>

      <div className="flex flex-col-reverse sm:flex-row gap-4 pt-4">
        <Button
          variant="tertiary"
          className="flex-1 min-h-[44px]"
          onClick={onCancel}
          disabled={loading}
        >
          Cancel
        </Button>
        <Button
          className="flex-1 min-h-[44px]"
          disabled={loading || selectedPersonIds.length === 0}
          type="submit"
        >
          {loading
            ? "Enrolling..."
            : `Enroll ${selectedPersonIds.length} Member${
                selectedPersonIds.length !== 1 ? "s" : ""
              }`}
        </Button>
      </div>
    </form>
  );
}
