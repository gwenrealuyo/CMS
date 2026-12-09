from datetime import timedelta

from django.db import models
from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from core.datetime_utils import church_today

# Reserved codes for system-managed roster ministries.
NCC_MINISTRY_CODE = "NCC"
NCC_MINISTRY_NAME = "NCC / Lessons"
BIBLE_SHARERS_MINISTRY_CODE = "BIBLE_SHARERS"
BIBLE_SHARERS_MINISTRY_NAME = "Bible Sharers"
CLUSTER_COMMITTEE_MINISTRY_CODE = "CLUSTER_COMMITTEE"
CLUSTER_COMMITTEE_MINISTRY_NAME = "Cluster Committee"


def today():
    """Return today's date (not datetime) for DateField defaults."""
    return church_today()


class MinistryCategory(models.TextChoices):
    WORSHIP = "worship", "Worship"
    OUTREACH = "outreach", "Outreach"
    CARE = "care", "Care"
    LOGISTICS = "logistics", "Logistics"
    OTHER = "other", "Other"


class MinistryCadence(models.TextChoices):
    WEEKLY = "weekly", "Weekly"
    MONTHLY = "monthly", "Monthly"
    SEASONAL = "seasonal", "Seasonal"
    EVENT_DRIVEN = "event_driven", "Event Driven"
    HOLIDAY = "holiday", "Holiday"
    AD_HOC = "ad_hoc", "Ad Hoc"


class MinistryScope(models.TextChoices):
    BRANCH = "BRANCH", "Branch"
    NATIONAL = "NATIONAL", "National"


class MinistryVisibility(models.TextChoices):
    DIRECTORY = "DIRECTORY", "Directory"
    INTERNAL = "INTERNAL", "Internal"


class Ministry(models.Model):
    name = models.CharField(max_length=100)
    code = models.CharField(
        max_length=50,
        null=True,
        blank=True,
        help_text="Short shortcut name for the ministry (e.g. WORSHIP). "
        "NCC is reserved for the per-branch Lessons teacher roster. "
        "BIBLE_SHARERS is reserved for the headquarters Bible Sharers roster. "
        "CLUSTER_COMMITTEE is reserved for the per-branch Cluster Committee roster.",
    )
    description = models.TextField(blank=True)
    category = models.CharField(
        max_length=30,
        choices=MinistryCategory.choices,
        blank=True,
    )
    activity_cadence = models.CharField(
        max_length=30,
        choices=MinistryCadence.choices,
        default=MinistryCadence.WEEKLY,
    )
    primary_coordinator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="ministries_primary",
    )
    support_coordinators = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="ministries_supporting",
    )
    scope = models.CharField(
        max_length=20,
        choices=MinistryScope.choices,
        default=MinistryScope.BRANCH,
        help_text="BRANCH = one local branch; NATIONAL = visible across all branches.",
    )
    branch = models.ForeignKey(
        "people.Branch",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ministries",
    )
    meeting_location = models.CharField(max_length=255, blank=True)
    meeting_schedule = models.JSONField(blank=True, null=True)
    default_call_offset_minutes = models.PositiveIntegerField(
        default=60,
        help_text="Minutes before the service start that members are called.",
    )
    default_release_offset_minutes = models.PositiveIntegerField(
        default=0,
        help_text="Minutes after the service end that members are released.",
    )
    communication_channel = models.URLField(blank=True)
    is_active = models.BooleanField(default=True)
    visibility = models.CharField(
        max_length=20,
        choices=MinistryVisibility.choices,
        default=MinistryVisibility.DIRECTORY,
        help_text=(
            "DIRECTORY = shown in the ministries directory and search by default. "
            "INTERNAL = hidden from the directory unless the viewer is authorized "
            "and requests internal ministries."
        ),
    )
    # System rosters (NCC, Bible Sharers, Cluster Committee): code/scope/branch
    # stay locked for normal edits; only admins may permanently delete them.
    is_system = models.BooleanField(
        default=False,
        help_text=(
            "System ministries (e.g. NCC, Bible Sharers, and Cluster "
            "Committee rosters) are protected from normal delete/code edits."
        ),
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Ministries"
        ordering = ("name",)
        constraints = [
            models.CheckConstraint(
                check=(
                    models.Q(scope="NATIONAL", branch__isnull=True)
                    | models.Q(scope="BRANCH", branch__isnull=False)
                ),
                name="ministries_scope_branch_consistency",
            ),
            # Same code allowed once per branch (e.g. NCC per branch).
            models.UniqueConstraint(
                fields=["code", "branch"],
                condition=Q(code__isnull=False, branch__isnull=False),
                name="ministries_code_branch_uniq",
            ),
            # National ministries: code unique when branch is null.
            models.UniqueConstraint(
                fields=["code"],
                condition=Q(code__isnull=False, branch__isnull=True),
                name="ministries_code_national_uniq",
            ),
        ]

    def __str__(self) -> str:
        return self.name

    @property
    def is_ncc_roster(self) -> bool:
        return (self.code or "").upper() == NCC_MINISTRY_CODE

    @property
    def is_bible_sharers_roster(self) -> bool:
        return (self.code or "").upper() == BIBLE_SHARERS_MINISTRY_CODE

    @property
    def is_cluster_committee_roster(self) -> bool:
        return (self.code or "").upper() == CLUSTER_COMMITTEE_MINISTRY_CODE


class MinistryRole(models.TextChoices):
    PRIMARY_COORDINATOR = "primary_coordinator", "Primary Coordinator"
    COORDINATOR = "coordinator", "Coordinator"
    TEAM_MEMBER = "team_member", "Team Member"
    GUEST_HELPER = "guest_helper", "Guest Helper"


class MinistryMember(models.Model):
    ministry = models.ForeignKey(
        Ministry,
        on_delete=models.CASCADE,
        related_name="memberships",
    )
    member = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="ministry_memberships",
    )
    role = models.CharField(
        max_length=30,
        choices=MinistryRole.choices,
        default=MinistryRole.TEAM_MEMBER,
    )
    join_date = models.DateField(default=today)
    is_active = models.BooleanField(default=True)
    availability = models.JSONField(default=dict, blank=True)
    skills = models.TextField(blank=True)
    notes = models.TextField(blank=True)

    class Meta:
        unique_together = ("ministry", "member")
        ordering = ("ministry", "member")

    allowed_positions = models.ManyToManyField(
        "MinistryPosition",
        blank=True,
        related_name="locked_memberships",
        help_text="Empty = any position. Non-empty = hard lock to these positions.",
    )

    def __str__(self) -> str:
        return f"{self.member} – {self.ministry}"


class MinistryPosition(models.Model):
    """Named slot kind within a ministry (e.g. Pre-service, Post-service)."""

    ministry = models.ForeignKey(
        Ministry,
        on_delete=models.CASCADE,
        related_name="positions",
    )
    name = models.CharField(max_length=100)
    sort_order = models.PositiveIntegerField(default=0)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("sort_order", "name")
        constraints = [
            models.UniqueConstraint(
                fields=["ministry", "name"],
                name="ministry_position_ministry_name_uniq",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.ministry} – {self.name}"


class MinistryDuty(models.Model):
    """A dated duty window (call → release) a ministry needs people for."""

    ministry = models.ForeignKey(
        Ministry,
        on_delete=models.CASCADE,
        related_name="duties",
    )
    event = models.ForeignKey(
        "events.Event",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ministry_duties",
    )
    occurrence_date = models.DateField(null=True, blank=True)
    position = models.ForeignKey(
        "MinistryPosition",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="duties",
    )
    title = models.CharField(max_length=200, blank=True)
    call_time = models.DateTimeField()
    release_time = models.DateTimeField()
    slots_needed = models.PositiveIntegerField(default=1)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ministry_duties_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("call_time", "ministry")
        indexes = [models.Index(fields=["ministry", "call_time"])]
        constraints = [
            models.CheckConstraint(
                check=Q(release_time__gt=models.F("call_time")),
                name="ministry_duty_release_after_call",
            ),
            models.UniqueConstraint(
                fields=["ministry", "event", "occurrence_date", "position"],
                condition=Q(
                    event__isnull=False,
                    occurrence_date__isnull=False,
                    position__isnull=False,
                ),
                name="ministry_duty_event_occurrence_position_uniq",
            ),
            models.UniqueConstraint(
                fields=["ministry", "event", "occurrence_date"],
                condition=Q(
                    event__isnull=False,
                    occurrence_date__isnull=False,
                    position__isnull=True,
                ),
                name="ministry_duty_event_occurrence_nopos_uniq",
            ),
        ]

    def __str__(self) -> str:
        label = self.title or (self.event.title if self.event_id else "Duty")
        return f"{self.ministry} – {label} ({self.call_time:%Y-%m-%d %H:%M})"

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        self.assignments.exclude(
            call_time=self.call_time, release_time=self.release_time
        ).update(call_time=self.call_time, release_time=self.release_time)


class DutyAssignmentStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    ACCEPTED = "accepted", "Accepted"
    DECLINED = "declined", "Declined"
    SWAPPED = "swapped", "Swapped"
    CANCELLED = "cancelled", "Cancelled"


ACTIVE_ASSIGNMENT_STATUSES = (
    DutyAssignmentStatus.PENDING,
    DutyAssignmentStatus.ACCEPTED,
)


class DutyAssignment(models.Model):
    duty = models.ForeignKey(
        MinistryDuty,
        on_delete=models.CASCADE,
        related_name="assignments",
    )
    member = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="duty_assignments",
    )
    position = models.CharField(max_length=100, blank=True)
    status = models.CharField(
        max_length=20,
        choices=DutyAssignmentStatus.choices,
        default=DutyAssignmentStatus.ACCEPTED,
        db_index=True,
    )
    # Denormalized from the duty so cross-ministry overlap queries stay cheap.
    call_time = models.DateTimeField(db_index=True)
    release_time = models.DateTimeField(db_index=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    conflict_acknowledged = models.BooleanField(default=False)
    override_note = models.TextField(blank=True)
    assigned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="duty_assignments_made",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("call_time",)
        indexes = [models.Index(fields=["member", "call_time", "release_time"])]
        constraints = [
            models.UniqueConstraint(
                fields=["duty", "member"],
                name="duty_assignment_duty_member_uniq",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.member} – {self.duty}"

    def save(self, *args, **kwargs):
        if self.duty_id:
            self.call_time = self.duty.call_time
            self.release_time = self.duty.release_time
        super().save(*args, **kwargs)


class MemberBlackout(models.Model):
    member = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="duty_blackouts",
    )
    ministry = models.ForeignKey(
        Ministry,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="member_blackouts",
        help_text="Null = all ministries; set = this ministry only.",
    )
    start_date = models.DateField()
    end_date = models.DateField()
    reason = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="duty_blackouts_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("start_date",)
        constraints = [
            models.CheckConstraint(
                check=Q(end_date__gte=models.F("start_date")),
                name="member_blackout_end_after_start",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.member} unavailable {self.start_date}–{self.end_date}"


class DutyExceptionPattern(models.TextChoices):
    WEEKDAY = "weekday", "Weekday"
    NTH_WEEKDAY = "nth_weekday", "Nth weekday of month"


class DutyException(models.Model):
    """Recurring hard block: e.g. no first Sunday, or no Mondays."""

    member = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="duty_exceptions",
    )
    ministry = models.ForeignKey(
        Ministry,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="duty_exceptions",
        help_text="Null = all ministries; set = this ministry only.",
    )
    pattern = models.CharField(
        max_length=20,
        choices=DutyExceptionPattern.choices,
        default=DutyExceptionPattern.WEEKDAY,
    )
    weekday = models.PositiveSmallIntegerField(
        help_text="0=Monday … 6=Sunday (Python weekday).",
    )
    week_of_month = models.SmallIntegerField(
        null=True,
        blank=True,
        help_text="1–4 or -1 (last). Required for nth_weekday.",
    )
    reason = models.CharField(max_length=255, blank=True)
    active_from = models.DateField(null=True, blank=True)
    active_until = models.DateField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="duty_exceptions_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("weekday", "week_of_month", "id")
        constraints = [
            models.CheckConstraint(
                check=Q(weekday__gte=0, weekday__lte=6),
                name="duty_exception_weekday_range",
            ),
            models.CheckConstraint(
                check=(
                    Q(pattern="weekday")
                    | Q(
                        pattern="nth_weekday",
                        week_of_month__in=[1, 2, 3, 4, -1],
                    )
                ),
                name="duty_exception_pattern_week_of_month",
            ),
        ]

    def __str__(self) -> str:
        return f"Exception for {self.member} ({self.pattern})"

    def matches_date(self, day) -> bool:
        if self.active_from and day < self.active_from:
            return False
        if self.active_until and day > self.active_until:
            return False
        if day.weekday() != self.weekday:
            return False
        if self.pattern == DutyExceptionPattern.WEEKDAY:
            return True
        # nth weekday of month
        if self.week_of_month == -1:
            return (day + timedelta(days=7)).month != day.month
        return ((day.day - 1) // 7) + 1 == self.week_of_month


class SwapRequestStatus(models.TextChoices):
    OPEN = "open", "Open"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    CANCELLED = "cancelled", "Cancelled"


class DutySwapRequest(models.Model):
    assignment = models.ForeignKey(
        DutyAssignment,
        on_delete=models.CASCADE,
        related_name="swap_requests",
    )
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="duty_swap_requests",
    )
    proposed_replacement = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="duty_swap_proposals",
    )
    reason = models.TextField(blank=True)
    status = models.CharField(
        max_length=20,
        choices=SwapRequestStatus.choices,
        default=SwapRequestStatus.OPEN,
        db_index=True,
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="duty_swap_reviews",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self) -> str:
        return f"Swap request for {self.assignment} ({self.status})"
