from django.db import models
from django.conf import settings
from django.utils import timezone

from core.datetime_utils import church_today


class EvangelismGroup(models.Model):
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    coordinator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="coordinated_evangelism_groups",
    )
    cluster = models.ForeignKey(
        "clusters.Cluster",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="evangelism_groups",
    )
    branch = models.ForeignKey(
        "people.Branch",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="evangelism_groups",
        help_text="Church branch this group belongs to. Required for directory "
        "filtering; copied from the cluster when one is linked.",
    )
    location = models.CharField(max_length=200, blank=True)
    meeting_time = models.TimeField(null=True, blank=True)
    meeting_day = models.CharField(
        max_length=20,
        blank=True,
        choices=[
            ("MONDAY", "Monday"),
            ("TUESDAY", "Tuesday"),
            ("WEDNESDAY", "Wednesday"),
            ("THURSDAY", "Thursday"),
            ("FRIDAY", "Friday"),
            ("SATURDAY", "Saturday"),
            ("SUNDAY", "Sunday"),
        ],
    )

    class MeetingFrequency(models.TextChoices):
        WEEKLY = "WEEKLY", "Weekly"
        BIWEEKLY = "BIWEEKLY", "Biweekly"
        MONTHLY = "MONTHLY", "Monthly"
        IRREGULAR = "IRREGULAR", "Irregular"

    meeting_frequency = models.CharField(
        max_length=20,
        choices=MeetingFrequency.choices,
        default=MeetingFrequency.WEEKLY,
        help_text="How often this group meets. Drives report due reminders.",
    )

    class ApprovalStatus(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    approval_status = models.CharField(
        max_length=20,
        choices=ApprovalStatus.choices,
        default=ApprovalStatus.APPROVED,
        db_index=True,
        help_text="Coordinator-created groups start pending until a senior "
        "coordinator, pastor, or admin approves them.",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_evangelism_groups",
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="reviewed_evangelism_groups",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    is_bible_sharers_group = models.BooleanField(
        default=False,
        help_text="Mark this group as a Bible Sharers group. Bible Sharers are capable of facilitating bible studies and can step in when a cluster doesn't have someone to facilitate.",
    )
    members = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name="evangelism_groups",
        blank=True,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("name",)
        verbose_name = "Evangelism Group"
        verbose_name_plural = "Evangelism Groups"

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.cluster_id:
            self.meeting_frequency = self.MeetingFrequency.WEEKLY
            cluster_branch_id = getattr(self.cluster, "branch_id", None)
            if cluster_branch_id:
                self.branch_id = cluster_branch_id
        super().save(*args, **kwargs)


class EvangelismSession(models.Model):
    evangelism_group = models.ForeignKey(
        EvangelismGroup,
        on_delete=models.CASCADE,
        related_name="sessions",
    )
    event = models.OneToOneField(
        "events.Event",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="evangelism_session",
    )
    session_date = models.DateField()
    session_time = models.TimeField(null=True, blank=True)
    topic = models.CharField(max_length=200, blank=True)
    notes = models.TextField(blank=True)
    is_recurring_instance = models.BooleanField(default=False)
    recurring_group_id = models.CharField(max_length=100, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-session_date", "-session_time")
        verbose_name = "Evangelism Session"
        verbose_name_plural = "Evangelism Sessions"

    def __str__(self):
        return f"{self.evangelism_group.name} - {self.session_date}"


class EvangelismWeeklyReport(models.Model):
    evangelism_group = models.ForeignKey(
        EvangelismGroup,
        on_delete=models.CASCADE,
        related_name="weekly_reports",
    )
    year = models.IntegerField(help_text="Year of the report (e.g., 2025)")
    week_number = models.IntegerField(help_text="ISO week number (1-53)")
    meeting_date = models.DateField(
        help_text="Date the meeting was held"
    )
    members_attended = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="evangelism_reports_as_member",
        limit_choices_to={"role": "MEMBER"},
    )
    visitors_attended = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="evangelism_reports_as_visitor",
        limit_choices_to={"role": "VISITOR"},
    )
    prospects_invited = models.ManyToManyField(
        "Prospect",
        blank=True,
        related_name="evangelism_reports_invited_to",
    )
    gathering_type = models.CharField(
        max_length=20,
        blank=True,
        null=True,
        choices=[
            ("PHYSICAL", "Physical"),
            ("ONLINE", "Online"),
            ("HYBRID", "Hybrid"),
        ],
        help_text="How the gathering was held. Empty when the week was cancelled.",
    )
    cancelled = models.BooleanField(
        default=False,
        help_text="The group excused this week; no gathering was held.",
    )
    cancellation_reason = models.TextField(
        blank=True,
        help_text="Why the gathering was cancelled.",
    )
    topic = models.CharField(max_length=200, blank=True)
    activities_held = models.TextField(blank=True)
    prayer_requests = models.TextField(blank=True)
    testimonies = models.TextField(blank=True)
    new_prospects = models.IntegerField(default=0)
    conversions_this_week = models.IntegerField(default=0)
    notes = models.TextField(blank=True)
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="submitted_evangelism_reports",
    )
    submitted_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-year", "-week_number"]
        verbose_name = "Evangelism Weekly Report"
        verbose_name_plural = "Evangelism Weekly Reports"
        indexes = [
            models.Index(fields=["year", "week_number"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["evangelism_group", "meeting_date"],
                name="evangelism_report_group_meeting_date_uniq",
            ),
        ]

    def __str__(self):
        return f"{self.evangelism_group.name} - {self.year} Week {self.week_number}"


class SundayBibleStudyReport(models.Model):
    """One submitted Sunday Bible study for a branch Bible Sharers circle."""

    class SessionType(models.TextChoices):
        BEFORE_SERVICE = "BEFORE_SERVICE", "Before Service"
        AFTER_SERVICE = "AFTER_SERVICE", "After Service"

    class GatheringType(models.TextChoices):
        PHYSICAL = "PHYSICAL", "Physical"
        ONLINE = "ONLINE", "Online"
        HYBRID = "HYBRID", "Hybrid"

    branch = models.ForeignKey(
        "people.Branch",
        on_delete=models.PROTECT,
        related_name="sunday_bible_study_reports",
    )
    session_date = models.DateField()
    year = models.IntegerField()
    week_number = models.IntegerField()
    session_type = models.CharField(max_length=20, choices=SessionType.choices)
    gathering_type = models.CharField(
        max_length=20,
        blank=True,
        null=True,
        choices=GatheringType.choices,
    )
    cancelled = models.BooleanField(default=False)
    cancellation_reason = models.TextField(blank=True)
    topic = models.CharField(max_length=200, blank=True)
    scripture_reference = models.CharField(max_length=200, blank=True)
    study_summary = models.TextField(blank=True)
    observation = models.TextField(blank=True)
    testimonies = models.TextField(blank=True)
    prayer_requests = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    members_attended = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="sunday_bible_study_reports_as_member",
        limit_choices_to={"role__in": ["MEMBER", "PASTOR"]},
    )
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="submitted_sunday_bible_study_reports",
    )
    submitted_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-session_date", "-id")
        verbose_name = "Sunday Bible Study Report"
        verbose_name_plural = "Sunday Bible Study Reports"
        indexes = [
            models.Index(
                fields=["session_date", "session_type"],
                name="sunday_bs_date_type_idx",
            ),
        ]

    def __str__(self):
        branch_name = self.branch.name if self.branch_id else "No branch"
        return (
            f"{branch_name} - {self.session_date} "
            f"{self.get_session_type_display()}"
        )


class SundayBibleStudyFacilitator(models.Model):
    report = models.ForeignKey(
        SundayBibleStudyReport,
        on_delete=models.CASCADE,
        related_name="facilitators",
    )
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sunday_bible_study_facilitations",
    )
    is_lead = models.BooleanField(default=False)
    groups_at_assignment = models.ManyToManyField(
        EvangelismGroup,
        blank=True,
        related_name="sunday_bible_study_facilitator_snapshots",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["report", "person"],
                name="sunday_bs_facilitator_uniq",
            ),
            models.UniqueConstraint(
                fields=["report"],
                condition=models.Q(is_lead=True),
                name="sunday_bs_one_lead",
            ),
        ]

    def __str__(self):
        return f"{self.person} @ {self.report_id}"


class SundayBibleStudyVisitor(models.Model):
    class AttendanceKind(models.TextChoices):
        FIRST_TIME = "FIRST_TIME", "First time"
        RETURNING = "RETURNING", "Returning"

    class Progress(models.TextChoices):
        FOR_FOLLOW_UP = "FOR_FOLLOW_UP", "For follow-up"
        ENDORSED_BIBLE_STUDY = (
            "ENDORSED_BIBLE_STUDY",
            "Endorsed to existing Bible Study",
        )
        ENDORSED_NCC = "ENDORSED_NCC", "Interested in NCC"
        ATTENDS_CLUSTERING = "ATTENDS_CLUSTERING", "Attends clustering"
        NO_FURTHER_ACTION = "NO_FURTHER_ACTION", "No further action"

    report = models.ForeignKey(
        SundayBibleStudyReport,
        on_delete=models.CASCADE,
        related_name="visitors",
    )
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sunday_bible_study_visits",
    )
    attendance_kind = models.CharField(
        max_length=20,
        choices=AttendanceKind.choices,
    )
    progress = models.CharField(
        max_length=32,
        blank=True,
        choices=Progress.choices,
    )
    note = models.TextField(blank=True)
    journey = models.ForeignKey(
        "people.Journey",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sunday_bible_study_visits",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["report", "person"],
                name="sunday_bs_visitor_uniq",
            ),
        ]

    def __str__(self):
        return f"{self.person} @ {self.report_id}"


class Prospect(models.Model):
    class PipelineStage(models.TextChoices):
        INVITED = "INVITED", "Invited"
        ATTENDED = "ATTENDED", "Attended"
        TAKEN_NCC = "TAKEN_NCC", "Taken NCC"
        BAPTIZED = "BAPTIZED", "Baptized"
        RECEIVED_HG = "RECEIVED_HG", "Received Holy Ghost"
        REACHED = "REACHED", "Reached"

    first_name = models.CharField(max_length=150)
    middle_name = models.CharField(max_length=150, blank=True)
    last_name = models.CharField(max_length=150)
    suffix = models.CharField(max_length=150, blank=True)
    gender = models.CharField(
        max_length=20,
        blank=True,
        choices=[
            ("MALE", "Male"),
            ("FEMALE", "Female"),
        ],
    )
    contact_info = models.CharField(max_length=200, blank=True)
    facebook_name = models.CharField(max_length=200, blank=True)
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="invited_prospects",
        help_text=(
            "Member who invited them. Optional for a returning visitor "
            "who has no inviter on their person record."
        ),
    )
    inviter_cluster = models.ForeignKey(
        "clusters.Cluster",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="prospects_by_inviter",
        help_text=(
            "Cluster this visitor was recorded against (cluster weekly report). "
            "Not copied from the inviter's cluster membership."
        ),
    )
    evangelism_group = models.ForeignKey(
        EvangelismGroup,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="prospects",
    )
    endorsed_cluster = models.ForeignKey(
        "clusters.Cluster",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="endorsed_prospects",
    )
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="prospect_record",
    )
    pipeline_stage = models.CharField(
        max_length=20, choices=PipelineStage.choices, default=PipelineStage.INVITED
    )
    date_first_invited = models.DateField(null=True, blank=True)
    last_activity_date = models.DateField(null=True, blank=True)
    is_attending_cluster = models.BooleanField(default=False)
    is_dropped_off = models.BooleanField(default=False)
    drop_off_date = models.DateField(null=True, blank=True)
    drop_off_stage = models.CharField(
        max_length=20, choices=PipelineStage.choices, null=True, blank=True
    )
    drop_off_reason = models.TextField(blank=True)
    has_finished_lessons = models.BooleanField(default=False)
    commitment_form_signed = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-last_activity_date", "last_name", "first_name")
        verbose_name = "Prospect"
        verbose_name_plural = "Prospects"

    @property
    def display_name(self) -> str:
        parts = [self.first_name, self.middle_name, self.last_name]
        base = " ".join(p.strip() for p in parts if p and p.strip())
        if self.suffix and self.suffix.strip():
            return f"{base}, {self.suffix.strip()}" if base else self.suffix.strip()
        return base or self.first_name or self.last_name or ""

    @property
    def days_since_last_activity(self):
        if not self.last_activity_date:
            return None
        return (church_today() - self.last_activity_date).days

    def __str__(self):
        return self.display_name


class VisitorFollowUpCase(models.Model):
    """Inviter-owned caseload for a prospect until active Lessons enrollment."""

    class RecommendedAction(models.TextChoices):
        FOLLOW_UP_MONITOR = "FOLLOW_UP_MONITOR", "Follow up and monitor progress"
        VISITATION = "VISITATION", "Visitation and follow up"
        NO_ACTION = "NO_ACTION", "No action for now"
        OTHER = "OTHER", "Other"

    class CaseStatus(models.TextChoices):
        OPEN = "OPEN", "Open"
        IN_PROGRESS = "IN_PROGRESS", "Ongoing"
        NO_ACTION = "NO_ACTION", "Low priority"
        CLOSED = "CLOSED", "Closed"

    class ClosedReason(models.TextChoices):
        ENROLLED = "ENROLLED", "Enrolled in Lessons"
        DROPPED_OFF = "DROPPED_OFF", "Dropped off"
        DECEASED = "DECEASED", "Deceased"
        REACHED = "REACHED", "Reached"
        MANUAL = "MANUAL", "Manual"

    prospect = models.OneToOneField(
        Prospect,
        on_delete=models.CASCADE,
        related_name="visitor_follow_up_case",
    )
    details = models.TextField(blank=True)
    recommended_action = models.CharField(
        max_length=30,
        choices=RecommendedAction.choices,
        blank=True,
    )
    recommended_action_other = models.CharField(max_length=255, blank=True)
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="assigned_visitor_follow_up_cases",
    )
    due_date = models.DateField(null=True, blank=True)
    case_status = models.CharField(
        max_length=20,
        choices=CaseStatus.choices,
        default=CaseStatus.OPEN,
    )
    closed_reason = models.CharField(
        max_length=20,
        choices=ClosedReason.choices,
        blank=True,
    )
    remarks = models.TextField(blank=True)
    opened_at = models.DateTimeField(auto_now_add=True)
    closed_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="updated_visitor_follow_up_cases",
    )

    class Meta:
        ordering = ("-updated_at", "-id")
        verbose_name = "Visitor Follow-up Case"
        verbose_name_plural = "Visitor Follow-up Cases"
        indexes = [
            models.Index(fields=["case_status"], name="evang_vfu_case_status_idx"),
            models.Index(
                fields=["recommended_action"],
                name="evang_vfu_case_action_idx",
            ),
        ]

    @property
    def is_open_caseload(self) -> bool:
        return self.case_status in {
            self.CaseStatus.OPEN,
            self.CaseStatus.IN_PROGRESS,
            self.CaseStatus.NO_ACTION,
        }

    def __str__(self):
        return f"{self.prospect_id} ({self.case_status})"


class FollowUpTask(models.Model):
    class TaskType(models.TextChoices):
        PHONE_CALL = "PHONE_CALL", "Phone Call"
        TEXT_MESSAGE = "TEXT_MESSAGE", "Text Message"
        VISIT = "VISIT", "Visit"
        INVITE_SUNDAY_SERVICE = "INVITE_SUNDAY_SERVICE", "Invite to next Sunday service"
        INVITE_BIBLE_STUDY = "INVITE_BIBLE_STUDY", "Invite to Bible study"
        INVITE_FELLOWSHIP = "INVITE_FELLOWSHIP", "Invite to fellowship activity"
        INVITE_NCC = "INVITE_NCC", "Invite to take NCC"
        INVITE_OTHER_CHURCH = (
            "INVITE_OTHER_CHURCH",
            "Invite to other church activities",
        )
        PRAYER = "PRAYER", "Prayer"
        OTHER = "OTHER", "Other"
        # Deprecated — kept for legacy seed/API rows; new UI does not offer it.
        EMAIL = "EMAIL", "Email"

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    class Priority(models.TextChoices):
        LOW = "LOW", "Low"
        MEDIUM = "MEDIUM", "Medium"
        HIGH = "HIGH", "High"
        URGENT = "URGENT", "Urgent"

    prospect = models.ForeignKey(
        Prospect, on_delete=models.CASCADE, related_name="follow_up_tasks"
    )
    case = models.ForeignKey(
        VisitorFollowUpCase,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="tasks",
    )
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="assigned_follow_up_tasks",
    )
    task_type = models.CharField(max_length=30, choices=TaskType.choices)
    custom_label = models.CharField(max_length=150, blank=True)
    due_date = models.DateField()
    completed_date = models.DateField(null=True, blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    notes = models.TextField(blank=True)
    priority = models.CharField(
        max_length=20, choices=Priority.choices, default=Priority.MEDIUM
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_follow_up_tasks",
    )
    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="completed_follow_up_tasks",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("due_date", "priority")
        verbose_name = "Follow-up Task"
        verbose_name_plural = "Follow-up Tasks"

    def __str__(self):
        label = self.custom_label.strip() if self.task_type == self.TaskType.OTHER else ""
        type_label = label or self.get_task_type_display()
        return f"{self.prospect.display_name} - {type_label} ({self.get_status_display()})"


class DropOff(models.Model):
    class DropOffReason(models.TextChoices):
        NO_CONTACT = "NO_CONTACT", "No Contact"
        NO_SHOW = "NO_SHOW", "No Show"
        LOST_INTEREST = "LOST_INTEREST", "Lost Interest"
        MOVED = "MOVED", "Moved"
        OTHER = "OTHER", "Other"

    prospect = models.OneToOneField(
        Prospect, on_delete=models.CASCADE, related_name="drop_off_record"
    )
    drop_off_date = models.DateField()
    drop_off_stage = models.CharField(
        max_length=20,
        choices=Prospect.PipelineStage.choices,
    )
    days_inactive = models.IntegerField()
    reason = models.CharField(max_length=20, choices=DropOffReason.choices, blank=True)
    reason_details = models.TextField(blank=True)
    recovery_attempted = models.BooleanField(default=False)
    recovery_date = models.DateField(null=True, blank=True)
    recovered = models.BooleanField(default=False)
    recovered_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-drop_off_date",)
        verbose_name = "Drop-off"
        verbose_name_plural = "Drop-offs"

    def __str__(self):
        return (
            f"{self.prospect.display_name} - {self.drop_off_date} ({self.get_reason_display()})"
        )


class Conversion(models.Model):
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="conversions",
    )
    prospect = models.ForeignKey(
        Prospect,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="conversions",
    )
    converted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="conversions_led",
    )
    evangelism_group = models.ForeignKey(
        EvangelismGroup,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="conversions",
    )
    cluster = models.ForeignKey(
        "clusters.Cluster",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="conversions",
    )
    conversion_date = models.DateField()
    water_baptism_date = models.DateField(null=True, blank=True)
    spirit_baptism_date = models.DateField(null=True, blank=True)
    lesson_start_date = models.DateField(null=True, blank=True)
    is_complete = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    verified_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="verified_conversions",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-conversion_date",)
        verbose_name = "Conversion"
        verbose_name_plural = "Conversions"

    def __str__(self):
        return f"{self.person.get_full_name() or self.person.username} - {self.conversion_date}"


class MonthlyConversionTracking(models.Model):
    class Stage(models.TextChoices):
        INVITED = "INVITED", "Invited"
        ATTENDED = "ATTENDED", "Attended"
        TAKEN_NCC = "TAKEN_NCC", "Taken NCC"
        BAPTIZED = "BAPTIZED", "Baptized"
        RECEIVED_HG = "RECEIVED_HG", "Received Holy Ghost"
        REACHED = "REACHED", "Reached"

    cluster = models.ForeignKey(
        "clusters.Cluster",
        on_delete=models.CASCADE,
        related_name="monthly_conversion_tracking",
    )
    prospect = models.ForeignKey(
        Prospect,
        on_delete=models.CASCADE,
        related_name="monthly_tracking",
    )
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="monthly_conversion_tracking",
    )
    year = models.IntegerField()
    month = models.IntegerField()
    stage = models.CharField(max_length=20, choices=Stage.choices)
    count = models.IntegerField(default=1)
    first_date_in_stage = models.DateField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("cluster", "prospect", "year", "month", "stage")
        indexes = [
            models.Index(fields=["cluster", "year", "month", "stage"]),
        ]
        ordering = ("-year", "-month", "stage")
        verbose_name = "Monthly Conversion Tracking"
        verbose_name_plural = "Monthly Conversion Tracking"

    def __str__(self):
        return f"{self.cluster.name} - {self.prospect.display_name} - {self.year}/{self.month:02d} - {self.get_stage_display()}"


class Each1Reach1Goal(models.Model):
    class Status(models.TextChoices):
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        COMPLETED = "COMPLETED", "Completed"
        NOT_STARTED = "NOT_STARTED", "Not Started"

    cluster = models.ForeignKey(
        "clusters.Cluster",
        on_delete=models.CASCADE,
        related_name="each1reach1_goals",
    )
    year = models.IntegerField()
    target_conversions = models.IntegerField()
    achieved_conversions = models.IntegerField(default=0)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.NOT_STARTED
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("cluster", "year")
        ordering = ("-year", "cluster__name")
        verbose_name = "Each 1 Reach 1 Goal"
        verbose_name_plural = "Each 1 Reach 1 Goals"

    @property
    def progress_percentage(self):
        if self.target_conversions == 0:
            return 0.0
        return round((self.achieved_conversions / self.target_conversions) * 100, 2)

    def __str__(self):
        return f"{self.cluster.name} - {self.year} ({self.achieved_conversions}/{self.target_conversions})"
