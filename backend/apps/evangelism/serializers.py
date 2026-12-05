from __future__ import annotations

from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import serializers

from apps.people.models import Branch, ModuleCoordinator, Person
from apps.people.baptism_verifiers import (
    BAPTISM_JOURNEY_TYPE,
    SPIRIT_JOURNEY_TYPE,
    UNSET as BAPTISM_VERIFIER_UNSET,
    baptism_verifier_queryset,
    historical_verifier_names,
    journey_verified_by,
    person_verifier_display_name,
    validate_historical_name_pair,
)
from apps.people.name_formatting import (
    PERSON_NAME_FIELDS,
    PROSPECT_NAME_FIELDS,
    apply_title_case_name_fields,
    format_person_display_name,
)
from apps.people.serializers import PersonSerializer
from apps.events.models import EventType
from apps.clusters.models import Cluster

from core.datetime_utils import church_today

from .exceptions import DuplicateMeetingReport

from .coordinator_assignments import (
    prune_evangelism_role_assignments_to_members,
    sync_evangelism_bible_sharer_assignments,
    sync_evangelism_coordinator_module_assignment,
    sync_evangelism_reporter_assignments,
)
from .permissions import is_group_approved
from .models import (
    EvangelismGroup,
    EvangelismSession,
    EvangelismWeeklyReport,
    Prospect,
    VisitorFollowUpCase,
    FollowUpTask,
    DropOff,
    Conversion,
    MonthlyConversionTracking,
    Each1Reach1Goal,
)
from .services import (
    claim_unassigned_prospect_for_group,
    create_invited_prospect_for_evangelism_group,
    encoded_visitor_prospect_defaults,
    ensure_earliest_invite_date,
    find_duplicate_invited_prospects_for_group,
    get_default_each1reach1_target,
    group_report_prospect_block_reason,
)

User = get_user_model()


class PersonSummarySerializer(serializers.ModelSerializer):
    full_name = serializers.SerializerMethodField()

    class Meta:
        model = Person
        fields = (
            "id",
            "username",
            "first_name",
            "middle_name",
            "last_name",
            "suffix",
            "nickname",
            "full_name",
            "date_of_birth",
            "status",
            "role",
        )

    def get_full_name(self, obj):
        return format_person_display_name(obj) or obj.username


class PersonConversionNestedSerializer(PersonSummarySerializer):
    """Person fields needed on Conversion/Prospect progress without widening all PersonSummary uses."""

    lesson_teacher_display_name = serializers.SerializerMethodField()

    class Meta(PersonSummarySerializer.Meta):
        fields = tuple(PersonSummarySerializer.Meta.fields) + (
            "photo",
            "phone",
            "email",
            "facebook_name",
            "inviter",
            "date_first_invited",
            "date_first_attended",
            "lessons_started_at",
            "water_baptism_date",
            "spirit_baptism_date",
            "lesson_teacher_display_name",
        )

    def get_lesson_teacher_display_name(self, obj):
        enrollment = getattr(obj, "lesson_enrollment", None)
        if not enrollment:
            return None
        return enrollment.teacher_display_name()


class ClusterSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = Cluster
        fields = ("id", "name", "code", "branch")


class EvangelismGroupListSerializer(serializers.ModelSerializer):
    """Slim read-only serializer for the paginated groups directory."""

    coordinator = serializers.SerializerMethodField()
    cluster = ClusterSummarySerializer(read_only=True)
    cluster_id = serializers.IntegerField(read_only=True)
    branch = serializers.IntegerField(source="branch_id", read_only=True, allow_null=True)
    created_by = serializers.IntegerField(
        source="created_by_id", read_only=True, allow_null=True
    )
    reviewed_by = serializers.IntegerField(
        source="reviewed_by_id", read_only=True, allow_null=True
    )
    members_count = serializers.IntegerField(read_only=True, default=0)
    visitors_count = serializers.IntegerField(read_only=True, default=0)
    conversions_count = serializers.IntegerField(read_only=True, default=0)
    bible_sharer_ids = serializers.SerializerMethodField()
    has_bible_sharers = serializers.BooleanField(read_only=True, default=False)

    class Meta:
        model = EvangelismGroup
        fields = (
            "id",
            "name",
            "description",
            "coordinator",
            "cluster",
            "cluster_id",
            "branch",
            "location",
            "meeting_time",
            "meeting_day",
            "meeting_frequency",
            "is_active",
            "approval_status",
            "created_by",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "is_bible_sharers_group",
            "created_at",
            "updated_at",
            "members_count",
            "visitors_count",
            "conversions_count",
            "bible_sharer_ids",
            "has_bible_sharers",
        )
        read_only_fields = (
            "approval_status",
            "created_by",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "created_at",
            "updated_at",
        )

    def get_coordinator(self, obj):
        coordinator = obj.coordinator
        if not coordinator:
            return None
        full_name = (coordinator.get_full_name() or "").strip() or coordinator.username
        return {
            "id": coordinator.id,
            "first_name": coordinator.first_name,
            "last_name": coordinator.last_name,
            "username": coordinator.username,
            "full_name": full_name,
        }

    def get_bible_sharer_ids(self, obj):
        assignment_map = self.context.get("evangelism_bible_sharer_ids_map")
        if assignment_map is not None:
            return assignment_map.get(obj.id, [])
        return list(
            ModuleCoordinator.objects.filter(
                module=ModuleCoordinator.ModuleType.EVANGELISM,
                level=ModuleCoordinator.CoordinatorLevel.BIBLE_SHARER,
                resource_id=obj.id,
            ).values_list("person_id", flat=True)
        )


class EvangelismGroupSerializer(serializers.ModelSerializer):
    coordinator = PersonSummarySerializer(read_only=True)
    coordinator_id = serializers.PrimaryKeyRelatedField(
        source="coordinator",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    cluster = ClusterSummarySerializer(read_only=True)
    cluster_id = serializers.PrimaryKeyRelatedField(
        source="cluster",
        queryset=Cluster.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    branch = serializers.PrimaryKeyRelatedField(read_only=True)
    branch_id = serializers.PrimaryKeyRelatedField(
        source="branch",
        queryset=Branch.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    members = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Person.objects.exclude(role__in=["ADMIN", "VISITOR"]),
        required=False,
        allow_empty=True,
    )
    members_count = serializers.SerializerMethodField()
    visitors_count = serializers.SerializerMethodField()
    conversions_count = serializers.SerializerMethodField()
    reporter_ids = serializers.SerializerMethodField()
    bible_sharer_ids = serializers.SerializerMethodField()
    created_by = serializers.IntegerField(
        source="created_by_id", read_only=True, allow_null=True
    )
    reviewed_by = serializers.IntegerField(
        source="reviewed_by_id", read_only=True, allow_null=True
    )

    class Meta:
        model = EvangelismGroup
        fields = (
            "id",
            "name",
            "description",
            "coordinator",
            "coordinator_id",
            "cluster",
            "cluster_id",
            "branch",
            "branch_id",
            "location",
            "meeting_time",
            "meeting_day",
            "meeting_frequency",
            "is_active",
            "approval_status",
            "created_by",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "is_bible_sharers_group",
            "created_at",
            "updated_at",
            "members",
            "members_count",
            "visitors_count",
            "conversions_count",
            "reporter_ids",
            "bible_sharer_ids",
        )
        read_only_fields = (
            "approval_status",
            "created_by",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "created_at",
            "updated_at",
            "reporter_ids",
            "bible_sharer_ids",
        )

    def validate_meeting_time(self, value):
        if value in ("", None):
            return None
        return value

    def _assignment_ids_from_map(self, context_key, level, obj):
        assignment_map = self.context.get(context_key)
        if assignment_map is not None:
            return assignment_map.get(obj.id, [])
        return list(
            ModuleCoordinator.objects.filter(
                module=ModuleCoordinator.ModuleType.EVANGELISM,
                level=level,
                resource_id=obj.id,
            ).values_list("person_id", flat=True)
        )

    def get_reporter_ids(self, obj):
        return self._assignment_ids_from_map(
            "evangelism_reporter_ids_map",
            ModuleCoordinator.CoordinatorLevel.REPORTER,
            obj,
        )

    def get_bible_sharer_ids(self, obj):
        return self._assignment_ids_from_map(
            "evangelism_bible_sharer_ids_map",
            ModuleCoordinator.CoordinatorLevel.BIBLE_SHARER,
            obj,
        )

    def _parse_person_id_list(self, field_name: str):
        if field_name not in self.initial_data:
            return None
        raw = self.initial_data.get(field_name)
        if raw is None:
            raw = []
        if not isinstance(raw, list):
            raise serializers.ValidationError(
                {field_name: "Expected a list of person IDs."}
            )
        parsed: list[int] = []
        for item in raw:
            try:
                parsed.append(int(item))
            except (TypeError, ValueError):
                raise serializers.ValidationError(
                    {field_name: "Each ID must be an integer."}
                )
        if len(parsed) != len(set(parsed)):
            raise serializers.ValidationError(
                {field_name: "Duplicate IDs are not allowed."}
            )
        return parsed

    def _resolved_coordinator_id(self, attrs):
        coordinator = attrs.get("coordinator", serializers.empty)
        if coordinator is serializers.empty:
            return self.instance.coordinator_id if self.instance else None
        return coordinator.id if coordinator else None

    def _resolved_member_ids(self, attrs, coordinator_id):
        members = attrs.get("members", serializers.empty)
        if members is serializers.empty:
            member_ids = (
                set(self.instance.members.values_list("id", flat=True))
                if self.instance
                else set()
            )
        else:
            member_ids = {m.id for m in members}
        if coordinator_id is not None:
            member_ids.add(coordinator_id)
        return member_ids

    def _validate_role_ids(self, field_name, role_ids, coordinator_id, member_ids, role_label):
        if coordinator_id is not None and coordinator_id in role_ids:
            raise serializers.ValidationError(
                {
                    field_name: (
                        f"The group coordinator cannot also be a {role_label}."
                    )
                }
            )
        invalid = [rid for rid in role_ids if rid not in member_ids]
        if invalid:
            raise serializers.ValidationError(
                {
                    field_name: (
                        f"{role_label.title()}s must be group members. "
                        f"Invalid IDs: {invalid}"
                    )
                }
            )
        existing_ids = set(
            Person.objects.filter(id__in=role_ids)
            .exclude(role__in=["ADMIN", "VISITOR"])
            .values_list("id", flat=True)
        )
        missing = [rid for rid in role_ids if rid not in existing_ids]
        if missing:
            raise serializers.ValidationError(
                {field_name: f"Unknown person IDs: {missing}"}
            )

    def _resolved_cluster(self, attrs):
        cluster = attrs.get("cluster", serializers.empty)
        if cluster is serializers.empty:
            return self.instance.cluster if self.instance else None
        return cluster

    def _resolved_branch(self, attrs):
        branch = attrs.get("branch", serializers.empty)
        if branch is serializers.empty:
            return self.instance.branch if self.instance else None
        return branch

    def _group_cluster_is_headquarters(self, attrs) -> bool:
        cluster = self._resolved_cluster(attrs)
        if cluster is not None:
            branch = getattr(cluster, "branch", None)
            if branch is not None:
                return bool(getattr(branch, "is_headquarters", False))
        branch = self._resolved_branch(attrs)
        if branch is None:
            return False
        return bool(getattr(branch, "is_headquarters", False))

    def _apply_branch_from_cluster(self, attrs):
        cluster = self._resolved_cluster(attrs)
        cluster_branch = (
            getattr(cluster, "branch", None) if cluster is not None else None
        )
        provided = attrs.get("branch", serializers.empty)

        if cluster_branch is not None:
            if provided is not serializers.empty and provided is not None:
                provided_id = provided.id if hasattr(provided, "id") else provided
                if provided_id != cluster_branch.id:
                    raise serializers.ValidationError(
                        {
                            "branch_id": (
                                "Branch must match the selected cluster's branch."
                            )
                        }
                    )
            attrs["branch"] = cluster_branch
            return attrs

        resolved = (
            provided
            if provided is not serializers.empty
            else (self.instance.branch if self.instance else None)
        )
        if provided is None:
            raise serializers.ValidationError(
                {"branch_id": "This field is required."}
            )
        if resolved is None and self.instance is None:
            raise serializers.ValidationError(
                {"branch_id": "This field is required."}
            )
        return attrs

    def validate(self, attrs):
        attrs = super().validate(attrs)
        attrs = self._apply_branch_from_cluster(attrs)
        coordinator_id = self._resolved_coordinator_id(attrs)
        member_ids = self._resolved_member_ids(attrs, coordinator_id)

        reporter_ids = self._parse_person_id_list("reporter_ids")
        if reporter_ids is not None:
            self._validate_role_ids(
                "reporter_ids",
                reporter_ids,
                coordinator_id,
                member_ids,
                "reporter",
            )
            attrs["_reporter_ids"] = reporter_ids

        bible_sharer_ids = self._parse_person_id_list("bible_sharer_ids")
        if bible_sharer_ids is not None:
            self._validate_role_ids(
                "bible_sharer_ids",
                bible_sharer_ids,
                coordinator_id,
                member_ids,
                "Bible Sharer",
            )
            if self._group_cluster_is_headquarters(attrs) and bible_sharer_ids:
                from apps.ministries.bible_sharers import (
                    bible_sharers_roster_person_ids,
                    ensure_bible_sharers_ministry,
                )

                ensure_bible_sharers_ministry()
                roster_ids = bible_sharers_roster_person_ids()
                not_on_roster = [
                    rid for rid in bible_sharer_ids if rid not in roster_ids
                ]
                if not_on_roster:
                    raise serializers.ValidationError(
                        {
                            "bible_sharer_ids": (
                                "Select a Bible Sharer from the headquarters "
                                "Bible Sharers roster (Ministries). Inactive "
                                "roster members remain selectable."
                            )
                        }
                    )
            attrs["_bible_sharer_ids"] = bible_sharer_ids

        return attrs

    def _sync_group_assignments(
        self,
        instance,
        previous_coordinator_id,
        members,
        reporter_ids,
        bible_sharer_ids,
    ):
        if members is not None:
            instance.members.set(members)
        if instance.coordinator_id:
            instance.members.add(instance.coordinator_id)
        sync_evangelism_coordinator_module_assignment(
            instance, previous_coordinator_id
        )
        if bible_sharer_ids is not serializers.empty:
            sync_evangelism_bible_sharer_assignments(instance, bible_sharer_ids)
        if reporter_ids is not serializers.empty:
            sync_evangelism_reporter_assignments(instance, reporter_ids)
        final_member_ids = instance.members.values_list("id", flat=True)
        prune_evangelism_role_assignments_to_members(instance, final_member_ids)
        return instance

    def to_representation(self, instance):
        data = super().to_representation(instance)
        members_qs = instance.members.exclude(role__in=["ADMIN", "VISITOR"])
        data["members"] = PersonSummarySerializer(members_qs, many=True).data
        return data

    def create(self, validated_data):
        members = validated_data.pop("members", None)
        reporter_ids = validated_data.pop("_reporter_ids", serializers.empty)
        bible_sharer_ids = validated_data.pop("_bible_sharer_ids", serializers.empty)
        instance = EvangelismGroup.objects.create(**validated_data)
        return self._sync_group_assignments(
            instance, None, members, reporter_ids, bible_sharer_ids
        )

    def update(self, instance, validated_data):
        previous_coordinator_id = instance.coordinator_id
        members = validated_data.pop("members", None)
        reporter_ids = validated_data.pop("_reporter_ids", serializers.empty)
        bible_sharer_ids = validated_data.pop("_bible_sharer_ids", serializers.empty)
        instance = super().update(instance, validated_data)
        return self._sync_group_assignments(
            instance,
            previous_coordinator_id,
            members,
            reporter_ids,
            bible_sharer_ids,
        )

    def get_members_count(self, obj):
        annotated = getattr(obj, "members_count", None)
        if annotated is not None and not callable(annotated):
            return annotated
        return obj.members.exclude(role__in=["ADMIN", "VISITOR"]).count()

    def get_visitors_count(self, obj):
        annotated = getattr(obj, "visitors_count", None)
        if annotated is not None and not callable(annotated):
            return annotated
        return (
            obj.prospects.filter(is_dropped_off=False).count()
            + obj.members.filter(role="VISITOR").count()
        )

    def get_conversions_count(self, obj):
        annotated = getattr(obj, "conversions_count", None)
        if annotated is not None and not callable(annotated):
            return annotated
        return obj.conversions.count()


class EvangelismBulkEnrollSerializer(serializers.Serializer):
    person_ids = serializers.ListField(
        child=serializers.IntegerField(),
        min_length=1,
    )

    def validate_person_ids(self, person_ids):
        if Person.objects.filter(id__in=person_ids, role="VISITOR").exists():
            raise serializers.ValidationError(
                "Visitors cannot be added as evangelism group members."
            )
        return person_ids


class EvangelismSessionSerializer(serializers.ModelSerializer):
    evangelism_group = EvangelismGroupSerializer(read_only=True)
    evangelism_group_id = serializers.PrimaryKeyRelatedField(
        source="evangelism_group",
        queryset=EvangelismGroup.objects.all(),
        write_only=True,
    )
    event_id = serializers.IntegerField(source="event.id", read_only=True, allow_null=True)
    create_event = serializers.BooleanField(write_only=True, required=False, default=False)

    class Meta:
        model = EvangelismSession
        fields = (
            "id",
            "evangelism_group",
            "evangelism_group_id",
            "event",
            "event_id",
            "session_date",
            "session_time",
            "topic",
            "notes",
            "is_recurring_instance",
            "recurring_group_id",
            "create_event",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("event", "created_at", "updated_at")

    def validate(self, attrs):
        attrs = super().validate(attrs)
        group = attrs.get("evangelism_group")
        if group is None and self.instance is not None:
            group = self.instance.evangelism_group
        if group is not None and not is_group_approved(group):
            raise serializers.ValidationError(
                {
                    "evangelism_group_id": (
                        "Sessions cannot be scheduled until this group is approved."
                    )
                }
            )
        return attrs


class EvangelismRecurringSessionSerializer(serializers.Serializer):
    evangelism_group_id = serializers.IntegerField()
    start_date = serializers.DateField()
    end_date = serializers.DateField(required=False, allow_null=True)
    num_occurrences = serializers.IntegerField(required=False, min_value=1, max_value=52)
    recurrence_pattern = serializers.ChoiceField(
        choices=[
            ("weekly", "Weekly"),
            ("bi_weekly", "Bi-weekly"),
            ("monthly", "Monthly"),
        ]
    )
    day_of_week = serializers.IntegerField(
        required=False, min_value=0, max_value=6, help_text="0=Monday, 6=Sunday"
    )
    default_topic = serializers.CharField(required=False, allow_blank=True, max_length=200)

    def validate(self, attrs):
        if not attrs.get("end_date") and not attrs.get("num_occurrences"):
            raise serializers.ValidationError(
                "Either end_date or num_occurrences must be provided."
            )
        if attrs.get("recurrence_pattern") == "weekly" and attrs.get("day_of_week") is None:
            raise serializers.ValidationError("day_of_week is required for weekly recurrence.")
        return attrs


class EvangelismReportNewInvitedProspectSerializer(serializers.Serializer):
    """Write-only payload for creating an INVITED prospect on an evangelism weekly report."""

    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150)
    invited_by_id = serializers.PrimaryKeyRelatedField(
        source="invited_by",
        queryset=Person.objects.exclude(role="ADMIN"),
    )
    middle_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    suffix = serializers.CharField(max_length=150, required=False, allow_blank=True)
    gender = serializers.ChoiceField(
        choices=[("MALE", "Male"), ("FEMALE", "Female"), ("", "")],
        required=False,
        allow_blank=True,
    )
    contact_info = serializers.CharField(max_length=200, required=False, allow_blank=True)
    facebook_name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    notes = serializers.CharField(required=False, allow_blank=True)
    date_first_invited = serializers.DateField(required=False, allow_null=True)

    def validate(self, attrs):
        apply_title_case_name_fields(attrs, PROSPECT_NAME_FIELDS)
        return attrs


class EvangelismReportNewVisitorSerializer(serializers.Serializer):
    """Write-only payload for creating a VISITOR person on an evangelism weekly report."""

    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150)
    inviter_id = serializers.PrimaryKeyRelatedField(
        source="inviter",
        queryset=Person.objects.exclude(role="ADMIN"),
        required=False,
        allow_null=True,
    )
    middle_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    suffix = serializers.CharField(max_length=150, required=False, allow_blank=True)
    gender = serializers.ChoiceField(
        choices=[("MALE", "Male"), ("FEMALE", "Female"), ("", "")],
        required=False,
        allow_blank=True,
    )
    facebook_name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    note = serializers.CharField(required=False, allow_blank=True)
    date_first_attended = serializers.DateField(required=False, allow_null=True)
    first_activity_attended = serializers.SlugRelatedField(
        slug_field="code",
        queryset=EventType.activity_queryset(),
        required=False,
        allow_null=True,
    )

    def validate(self, attrs):
        apply_title_case_name_fields(attrs, PERSON_NAME_FIELDS)
        return attrs


def _iso_year_week_from_meeting_date(meeting_date):
    iso = meeting_date.isocalendar()
    return iso[0], iso[1]


def _invalid_member_attendee_ids(group, members, already_attended_ids):
    """People who cannot be recorded on members_attended.

    Roster members, the coordinator, and people already on this report stay
    allowed. Anyone else may sit in when they are a church member in the
    group's branch. Sitting in does not enroll them on the group or cluster.
    """
    allowed_ids = set(group.members.values_list("id", flat=True))
    if group.coordinator_id:
        allowed_ids.add(group.coordinator_id)
    allowed_ids.update(already_attended_ids)

    group_branch_id = group.branch_id
    invalid = []
    for person in members:
        if person.pk in allowed_ids:
            continue
        if getattr(person, "role", None) != "MEMBER":
            invalid.append(person.pk)
            continue
        if group_branch_id and person.branch_id != group_branch_id:
            invalid.append(person.pk)
    return invalid


class EvangelismWeeklyReportSerializer(serializers.ModelSerializer):
    evangelism_group = EvangelismGroupSerializer(read_only=True)
    evangelism_group_id = serializers.PrimaryKeyRelatedField(
        source="evangelism_group",
        queryset=EvangelismGroup.objects.all(),
        write_only=True,
    )
    members_attended_details = serializers.SerializerMethodField()
    visitors_attended_details = serializers.SerializerMethodField()
    prospects_invited = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Prospect.objects.all(),
        required=False,
    )
    new_invited_prospects = EvangelismReportNewInvitedProspectSerializer(
        many=True, required=False, write_only=True
    )
    new_visitors = EvangelismReportNewVisitorSerializer(
        many=True, required=False, write_only=True
    )
    prospects_invited_details = serializers.SerializerMethodField()
    submitted_by_details = PersonSummarySerializer(source="submitted_by", read_only=True)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        instance = getattr(self, "instance", None)
        if instance is None or getattr(instance, "pk", None) is None:
            return
        # Visitors who later became members are no longer in the role-limited
        # queryset, but they must stay selectable on the report they attended.
        self._include_existing_people(
            "visitors_attended", instance.visitors_attended
        )

    def _include_existing_people(self, field_name, relation):
        field = self.fields.get(field_name)
        child = getattr(field, "child_relation", None)
        queryset = getattr(child, "queryset", None)
        if queryset is None:
            return
        existing_ids = list(relation.values_list("pk", flat=True))
        if not existing_ids:
            return
        child.queryset = (
            queryset | Person.objects.filter(pk__in=existing_ids)
        ).distinct()

    class Meta:
        model = EvangelismWeeklyReport
        fields = (
            "id",
            "evangelism_group",
            "evangelism_group_id",
            "year",
            "week_number",
            "meeting_date",
            "members_attended",
            "visitors_attended",
            "prospects_invited",
            "new_invited_prospects",
            "new_visitors",
            "members_attended_details",
            "visitors_attended_details",
            "prospects_invited_details",
            "gathering_type",
            "cancelled",
            "cancellation_reason",
            "topic",
            "activities_held",
            "prayer_requests",
            "testimonies",
            "new_prospects",
            "conversions_this_week",
            "notes",
            "submitted_by",
            "submitted_by_details",
            "submitted_at",
            "updated_at",
        )
        read_only_fields = ("submitted_at", "updated_at", "new_prospects")
        extra_kwargs = {
            "year": {"required": False},
            "week_number": {"required": False},
        }

    def get_unique_together_validators(self):
        return []

    def validate(self, attrs):
        group = attrs.get("evangelism_group")
        if group is None and self.instance:
            group = self.instance.evangelism_group
        if group is not None and not is_group_approved(group):
            raise serializers.ValidationError(
                {
                    "evangelism_group_id": (
                        "Reports cannot be submitted until this group is approved."
                    )
                }
            )
        meeting_date = attrs.get("meeting_date") or getattr(
            self.instance, "meeting_date", None
        )
        if meeting_date is not None:
            year, week_number = _iso_year_week_from_meeting_date(meeting_date)
            attrs["year"] = year
            attrs["week_number"] = week_number

        if group is not None and meeting_date is not None:
            existing = EvangelismWeeklyReport.objects.filter(
                evangelism_group=group, meeting_date=meeting_date
            )
            if self.instance is not None:
                existing = existing.exclude(pk=self.instance.pk)
            if existing.exists():
                group_label = (getattr(group, "name", None) or "").strip() or (
                    "this evangelism group"
                )
                raise DuplicateMeetingReport(
                    detail=(
                        f"A report for {group_label} on {meeting_date.isoformat()} "
                        "already exists. Choose a different date."
                    )
                )

        if self._is_cancelled(attrs):
            return self._apply_cancelled_rules(attrs)

        gathering_type = attrs.get("gathering_type", serializers.empty)
        if gathering_type is serializers.empty:
            gathering_type = (
                getattr(self.instance, "gathering_type", None)
                if self.instance is not None
                else None
            )
        if not gathering_type:
            raise serializers.ValidationError(
                {"gathering_type": "This field is required."}
            )
        if "cancelled" in attrs and not attrs.get("cancelled"):
            attrs["cancellation_reason"] = ""

        members = attrs.get("members_attended")
        if group is not None and members is not None:
            # Keep people already recorded on this report. Editing must not
            # drop them just because they later left the group roster.
            already_attended_ids = []
            if self.instance is not None:
                already_attended_ids = list(
                    self.instance.members_attended.values_list("id", flat=True)
                )
            invalid = _invalid_member_attendee_ids(
                group, members, already_attended_ids
            )
            if invalid:
                raise serializers.ValidationError(
                    {
                        "members_attended": (
                            "Members attended must be people on this group's roster, "
                            "the coordinator, or other members from this group's branch. "
                            "Sitting in does not add them to the group. "
                            f"Invalid IDs: {invalid}"
                        )
                    }
                )

        new_invited = attrs.get("new_invited_prospects") or []
        prospects_invited = attrs.get("prospects_invited", serializers.empty)
        visitors_attended = attrs.get("visitors_attended", serializers.empty)

        if prospects_invited is serializers.empty and self.instance is not None:
            invited_ids = set(
                self.instance.prospects_invited.values_list("id", flat=True)
            )
        elif prospects_invited is serializers.empty:
            invited_ids = set()
        else:
            invited_ids = {p.pk for p in prospects_invited}

        if visitors_attended is serializers.empty and self.instance is not None:
            visitor_person_ids = set(
                self.instance.visitors_attended.values_list("id", flat=True)
            )
        elif visitors_attended is serializers.empty:
            visitor_person_ids = set()
        else:
            visitor_person_ids = {p.pk for p in visitors_attended}

        if invited_ids:
            overlap_qs = Prospect.objects.filter(
                pk__in=invited_ids, person_id__in=visitor_person_ids
            ).values_list("id", flat=True)
            overlap = list(overlap_qs)
            if overlap:
                raise serializers.ValidationError(
                    {
                        "prospects_invited": (
                            "A prospect cannot be both invited and attended on the same report. "
                            f"Conflicting prospect ids: {sorted(overlap)}"
                        )
                    }
                )

        if group and prospects_invited is not serializers.empty:
            for prospect in prospects_invited:
                reason = group_report_prospect_block_reason(prospect, group)
                if reason:
                    raise serializers.ValidationError({"prospects_invited": reason})
                if prospect.is_dropped_off:
                    raise serializers.ValidationError(
                        {
                            "prospects_invited": (
                                f"Prospect {prospect.pk} is dropped off and cannot be invited."
                            )
                        }
                    )
                person = prospect.person
                is_invited = prospect.pipeline_stage == Prospect.PipelineStage.INVITED
                is_linked_visitor = bool(person and person.role == "VISITOR")
                if not is_invited and not is_linked_visitor:
                    raise serializers.ValidationError(
                        {
                            "prospects_invited": (
                                f"Prospect {prospect.pk} cannot be recorded as invited "
                                "(must be INVITED or a linked visitor)."
                            )
                        }
                    )

        if group and new_invited:
            for idx, payload in enumerate(new_invited):
                duplicates = find_duplicate_invited_prospects_for_group(
                    group,
                    payload.get("first_name", ""),
                    payload.get("last_name", ""),
                    contact_info=payload.get("contact_info", ""),
                    facebook_name=payload.get("facebook_name", ""),
                )
                if duplicates:
                    raise serializers.ValidationError(
                        {
                            "new_invited_prospects": {
                                idx: {
                                    "non_field_errors": [
                                        "A similar invited prospect already exists for this group. "
                                        "Select the existing prospect instead of creating a duplicate."
                                    ],
                                    "matches": [
                                        {
                                            "id": d.id,
                                            "display_name": d.display_name,
                                            "first_name": d.first_name,
                                            "last_name": d.last_name,
                                        }
                                        for d in duplicates
                                    ],
                                }
                            }
                        }
                    )

        return attrs

    _CANCELLED_ATTENDANCE_FIELDS = (
        "members_attended",
        "visitors_attended",
        "prospects_invited",
        "new_invited_prospects",
        "new_visitors",
    )

    def _is_cancelled(self, attrs):
        if "cancelled" in attrs:
            return bool(attrs.get("cancelled"))
        if self.instance is not None:
            return bool(self.instance.cancelled)
        return False

    def _apply_cancelled_rules(self, attrs):
        reason = attrs.get("cancellation_reason")
        if reason is None and self.instance is not None:
            reason = self.instance.cancellation_reason
        reason = (reason or "").strip()
        if not reason:
            raise serializers.ValidationError(
                {
                    "cancellation_reason": (
                        "A reason is required when the gathering is cancelled."
                    )
                }
            )

        errors = {}
        for field in self._CANCELLED_ATTENDANCE_FIELDS:
            value = attrs.get(field, serializers.empty)
            if value is not serializers.empty and value:
                errors[field] = (
                    "Cannot record attendance when the gathering is cancelled."
                )
        conversions = attrs.get("conversions_this_week", serializers.empty)
        if conversions not in (serializers.empty, None) and int(conversions) > 0:
            errors["conversions_this_week"] = (
                "Conversions must be 0 when the gathering is cancelled."
            )
        if errors:
            raise serializers.ValidationError(errors)

        attrs["cancelled"] = True
        attrs["cancellation_reason"] = reason
        attrs["gathering_type"] = None
        attrs["conversions_this_week"] = 0
        attrs["new_prospects"] = 0
        return attrs

    def _clear_cancelled_attendance(self, report):
        if not report.cancelled:
            return
        report.members_attended.clear()
        report.visitors_attended.clear()
        report.prospects_invited.clear()
        if report.new_prospects != 0 or report.conversions_this_week != 0:
            report.new_prospects = 0
            report.conversions_this_week = 0
            report.save(update_fields=["new_prospects", "conversions_this_week"])

    def get_members_attended_details(self, obj):
        return PersonSummarySerializer(obj.members_attended.all(), many=True).data

    def get_visitors_attended_details(self, obj):
        return PersonSummarySerializer(obj.visitors_attended.all(), many=True).data

    def get_prospects_invited_details(self, obj):
        details = []
        for prospect in obj.prospects_invited.select_related("invited_by").all():
            inviter = prospect.invited_by
            details.append(
                {
                    "id": prospect.id,
                    "first_name": prospect.first_name,
                    "last_name": prospect.last_name,
                    "middle_name": prospect.middle_name,
                    "suffix": prospect.suffix,
                    "display_name": prospect.display_name,
                    "pipeline_stage": prospect.pipeline_stage,
                    "pipeline_stage_display": prospect.get_pipeline_stage_display(),
                    "invited_by": (
                        {
                            "id": inviter.id,
                            "first_name": inviter.first_name,
                            "last_name": inviter.last_name,
                            "username": inviter.username,
                        }
                        if inviter
                        else None
                    ),
                    "person_id": prospect.person_id,
                }
            )
        return details

    def _create_new_invited_prospects(self, group, meeting_date, payloads):
        created = []
        for payload in payloads:
            invite_date = payload.get("date_first_invited") or meeting_date or church_today()
            created.append(
                create_invited_prospect_for_evangelism_group(
                    group,
                    first_name=payload["first_name"],
                    last_name=payload["last_name"],
                    invited_by=payload["invited_by"],
                    middle_name=payload.get("middle_name", ""),
                    suffix=payload.get("suffix", ""),
                    gender=payload.get("gender", "") or "",
                    contact_info=payload.get("contact_info", ""),
                    facebook_name=payload.get("facebook_name", ""),
                    notes=payload.get("notes", ""),
                    date_first_invited=invite_date,
                )
            )
        return created

    def _create_new_visitors(self, group, meeting_date, new_visitors_data):
        created = []
        branch_id = getattr(group, "branch_id", None) or getattr(
            getattr(group, "cluster", None), "branch_id", None
        )
        for payload in new_visitors_data:
            person_data = {
                "first_name": payload["first_name"],
                "last_name": payload["last_name"],
                "middle_name": payload.get("middle_name", ""),
                "suffix": payload.get("suffix", ""),
                "gender": payload.get("gender", "") or "",
                "facebook_name": payload.get("facebook_name", ""),
                "role": "VISITOR",
                "status": "ONGOING",
                "date_first_attended": payload.get("date_first_attended")
                or meeting_date,
                "note": (payload.get("note") or "").strip(),
                "generate_temporary_password": False,
            }
            if branch_id:
                person_data["branch"] = branch_id
            inviter = payload.get("inviter")
            if inviter is not None:
                person_data["inviter"] = inviter.pk
            activity = payload.get("first_activity_attended")
            if activity is not None:
                person_data["first_activity_attended"] = activity.code

            ser = PersonSerializer(data=person_data, context=self.context)
            ser.is_valid(raise_exception=True)
            created.append(ser.save())
        return created

    def _sync_derived_new_prospects(self, report):
        count = report.prospects_invited.count()
        if report.new_prospects != count:
            report.new_prospects = count
            report.save(update_fields=["new_prospects"])

    @transaction.atomic
    def create(self, validated_data):
        new_invited_data = validated_data.pop("new_invited_prospects", [])
        new_visitors_data = validated_data.pop("new_visitors", [])
        prospects_invited = validated_data.pop("prospects_invited", [])
        members_attended = validated_data.pop("members_attended", [])
        visitors_attended = validated_data.pop("visitors_attended", [])
        if validated_data.get("cancelled"):
            new_invited_data = []
            new_visitors_data = []
            prospects_invited = []
            members_attended = []
            visitors_attended = []
        group = validated_data["evangelism_group"]
        meeting_date = validated_data.get("meeting_date")

        created_prospects = self._create_new_invited_prospects(
            group, meeting_date, new_invited_data
        )
        created_visitors = self._create_new_visitors(
            group, meeting_date, new_visitors_data
        )

        report = EvangelismWeeklyReport.objects.create(**validated_data)
        if members_attended:
            report.members_attended.set(members_attended)

        visitor_set = list(visitors_attended) + created_visitors
        seen = set()
        deduped_visitors = []
        for person in visitor_set:
            if person.pk in seen:
                continue
            seen.add(person.pk)
            deduped_visitors.append(person)
        if deduped_visitors:
            report.visitors_attended.set(deduped_visitors)

        invited_set = list(prospects_invited) + created_prospects
        for prospect in prospects_invited:
            claim_unassigned_prospect_for_group(prospect, group)
        for prospect in invited_set:
            ensure_earliest_invite_date(prospect, meeting_date)
        if invited_set:
            report.prospects_invited.set(invited_set)
        self._clear_cancelled_attendance(report)
        if not report.cancelled:
            self._sync_derived_new_prospects(report)
            if meeting_date:
                from .visitor_follow_up import bump_activity_from_report_links

                bump_activity_from_report_links(
                    invited_prospects=invited_set,
                    attended_people=deduped_visitors,
                    activity_date=meeting_date,
                )
        return report

    @transaction.atomic
    def update(self, instance, validated_data):
        new_invited_data = validated_data.pop("new_invited_prospects", None)
        new_visitors_data = validated_data.pop("new_visitors", None)
        prospects_invited = validated_data.pop("prospects_invited", serializers.empty)
        members_attended = validated_data.pop("members_attended", serializers.empty)
        visitors_attended = validated_data.pop("visitors_attended", serializers.empty)
        cancelled = bool(validated_data.get("cancelled", instance.cancelled))
        if cancelled:
            new_invited_data = None
            new_visitors_data = None
            prospects_invited = serializers.empty
            members_attended = serializers.empty
            visitors_attended = serializers.empty
        group = validated_data.get("evangelism_group", instance.evangelism_group)
        meeting_date = validated_data.get("meeting_date", instance.meeting_date)

        created_prospects = []
        if new_invited_data:
            created_prospects = self._create_new_invited_prospects(
                group, meeting_date, new_invited_data
            )

        created_visitors = []
        if new_visitors_data:
            created_visitors = self._create_new_visitors(
                group, meeting_date, new_visitors_data
            )

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()

        if members_attended is not serializers.empty:
            instance.members_attended.set(members_attended)

        if visitors_attended is not serializers.empty or created_visitors:
            if visitors_attended is serializers.empty:
                current_visitors = list(instance.visitors_attended.all())
            else:
                current_visitors = list(visitors_attended)
            visitor_set = current_visitors + created_visitors
            seen = set()
            deduped_visitors = []
            for person in visitor_set:
                if person.pk in seen:
                    continue
                seen.add(person.pk)
                deduped_visitors.append(person)
            instance.visitors_attended.set(deduped_visitors)

        if prospects_invited is not serializers.empty or created_prospects:
            if prospects_invited is serializers.empty:
                current_invited = list(instance.prospects_invited.all())
            else:
                current_invited = list(prospects_invited)
            invited_set = current_invited + created_prospects
            if prospects_invited is not serializers.empty:
                for prospect in prospects_invited:
                    claim_unassigned_prospect_for_group(prospect, group)
            for prospect in invited_set:
                ensure_earliest_invite_date(prospect, meeting_date)
            instance.prospects_invited.set(invited_set)

        self._clear_cancelled_attendance(instance)
        if not instance.cancelled:
            self._sync_derived_new_prospects(instance)
            if meeting_date:
                from .visitor_follow_up import bump_activity_from_report_links

                bump_activity_from_report_links(
                    invited_prospects=list(instance.prospects_invited.all()),
                    attended_people=list(instance.visitors_attended.all()),
                    activity_date=meeting_date,
                )
        return instance


class EvangelismTallySerializer(serializers.Serializer):
    cluster_id = serializers.IntegerField(allow_null=True, required=False)
    cluster_name = serializers.CharField(allow_blank=True, required=False)
    cluster_code = serializers.CharField(allow_blank=True, required=False)
    year = serializers.IntegerField()
    week_number = serializers.IntegerField()
    meeting_date = serializers.DateField(required=False, allow_null=True)
    gathering_type = serializers.CharField()
    members_count = serializers.IntegerField()
    visitors_count = serializers.IntegerField()
    evangelism_reports_count = serializers.IntegerField()
    cluster_reports_count = serializers.IntegerField()
    new_prospects = serializers.IntegerField()
    conversions_this_week = serializers.IntegerField()


class EvangelismPeopleTallySerializer(serializers.Serializer):
    month = serializers.IntegerField(required=False, allow_null=True)
    year = serializers.IntegerField()
    invited_count = serializers.IntegerField()
    attended_count = serializers.IntegerField()
    followed_up_count = serializers.IntegerField()
    students_count = serializers.IntegerField()
    baptized_count = serializers.IntegerField()
    received_hg_count = serializers.IntegerField()
    reached_count = serializers.IntegerField()
    unique_hc_count = serializers.IntegerField()
    cluster_id = serializers.IntegerField(required=False, allow_null=True)
    cluster_name = serializers.CharField(
        required=False, allow_null=True, allow_blank=True
    )
    cluster_code = serializers.CharField(
        required=False, allow_null=True, allow_blank=True
    )
    cord_id = serializers.IntegerField(required=False, allow_null=True)
    cord_name = serializers.CharField(
        required=False, allow_null=True, allow_blank=True
    )
    row_kind = serializers.ChoiceField(
        choices=["cluster", "unassigned", "cord", "uncorded", "total"],
        required=False,
        allow_null=True,
    )


class EvangelismTallyDrilldownSerializer(serializers.Serializer):
    entity_type = serializers.ChoiceField(choices=["person", "prospect"])
    id = serializers.IntegerField()
    display_name = serializers.CharField()
    first_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    middle_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    last_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    suffix = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    nickname = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    username = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    member_id = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    role = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    status = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    pipeline_stage = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    person_id = serializers.IntegerField(required=False, allow_null=True)
    cluster_codes = serializers.ListField(
        child=serializers.CharField(),
        required=False,
        allow_empty=True,
    )
    family_names = serializers.ListField(
        child=serializers.CharField(),
        required=False,
        allow_empty=True,
    )
    cord_id = serializers.IntegerField(required=False, allow_null=True)
    cord_name = serializers.CharField(
        required=False, allow_blank=True, allow_null=True
    )
    event_date = serializers.DateField(required=False, allow_null=True)
    date_first_invited = serializers.DateField(required=False, allow_null=True)
    date_first_attended = serializers.DateField(required=False, allow_null=True)
    lessons_started_at = serializers.DateField(required=False, allow_null=True)
    has_finished_lessons = serializers.BooleanField(required=False, default=False)
    lessons_finished_at = serializers.DateField(required=False, allow_null=True)
    water_baptism_date = serializers.DateField(required=False, allow_null=True)
    spirit_baptism_date = serializers.DateField(required=False, allow_null=True)
    reached_date = serializers.DateField(required=False, allow_null=True)
    metric = serializers.CharField()


class ProspectSerializer(serializers.ModelSerializer):
    invited_by = PersonSummarySerializer(read_only=True)
    invited_by_id = serializers.PrimaryKeyRelatedField(
        source="invited_by",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    inviter_cluster = ClusterSummarySerializer(read_only=True)
    evangelism_group = EvangelismGroupSerializer(read_only=True)
    evangelism_group_id = serializers.PrimaryKeyRelatedField(
        source="evangelism_group",
        queryset=EvangelismGroup.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    endorsed_cluster = ClusterSummarySerializer(read_only=True)
    endorsed_cluster_id = serializers.PrimaryKeyRelatedField(
        source="endorsed_cluster",
        queryset=Cluster.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    person = PersonConversionNestedSerializer(read_only=True)
    person_id = serializers.PrimaryKeyRelatedField(
        source="person",
        queryset=Person.objects.filter(role="VISITOR"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    pipeline_stage_display = serializers.CharField(
        source="get_pipeline_stage_display", read_only=True
    )
    days_since_last_activity = serializers.IntegerField(read_only=True)
    display_name = serializers.ReadOnlyField()
    date_first_attended = serializers.SerializerMethodField()
    lessons_finished_at = serializers.SerializerMethodField()
    water_baptism_date = serializers.SerializerMethodField()
    spirit_baptism_date = serializers.SerializerMethodField()
    reached_date = serializers.SerializerMethodField()

    class Meta:
        model = Prospect
        fields = (
            "id",
            "first_name",
            "middle_name",
            "last_name",
            "suffix",
            "gender",
            "display_name",
            "contact_info",
            "facebook_name",
            "invited_by",
            "invited_by_id",
            "inviter_cluster",
            "evangelism_group",
            "evangelism_group_id",
            "endorsed_cluster",
            "endorsed_cluster_id",
            "person",
            "person_id",
            "pipeline_stage",
            "pipeline_stage_display",
            "date_first_invited",
            "date_first_attended",
            "lessons_finished_at",
            "water_baptism_date",
            "spirit_baptism_date",
            "reached_date",
            "last_activity_date",
            "is_attending_cluster",
            "is_dropped_off",
            "drop_off_date",
            "drop_off_stage",
            "drop_off_reason",
            "has_finished_lessons",
            "commitment_form_signed",
            "notes",
            "days_since_last_activity",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "created_at",
            "updated_at",
            "days_since_last_activity",
            "display_name",
            "date_first_attended",
            "lessons_finished_at",
            "water_baptism_date",
            "spirit_baptism_date",
            "reached_date",
        )
        extra_kwargs = {
            "first_name": {"required": False},
            "last_name": {"required": False},
        }

    def _person_date(self, obj, attr):
        person = obj.person
        if not person:
            return None
        return getattr(person, attr, None)

    def get_date_first_attended(self, obj):
        return self._person_date(obj, "date_first_attended")

    def get_lessons_finished_at(self, obj):
        return self._person_date(obj, "lessons_finished_at")

    def get_water_baptism_date(self, obj):
        return self._person_date(obj, "water_baptism_date")

    def get_spirit_baptism_date(self, obj):
        return self._person_date(obj, "spirit_baptism_date")

    def get_reached_date(self, obj):
        person = obj.person
        if not person:
            return None
        if person.water_baptism_date and person.spirit_baptism_date:
            return max(person.water_baptism_date, person.spirit_baptism_date)
        return None

    def validate(self, attrs):
        person = attrs.get("person")
        if person is None and self.instance is not None and "person" not in attrs:
            person = self.instance.person

        group = attrs.get("evangelism_group")
        if group is None and self.instance is not None:
            group = self.instance.evangelism_group

        if attrs.get("person") is not None:
            if person.role != "VISITOR":
                raise serializers.ValidationError(
                    {"person_id": "Only encoded visitors can be added this way."}
                )
            if group is None:
                raise serializers.ValidationError(
                    {
                        "evangelism_group_id": (
                            "A group is required to add an encoded visitor."
                        )
                    }
                )
            already = Prospect.objects.filter(
                person=person,
                evangelism_group=group,
                is_dropped_off=False,
            )
            if self.instance is not None:
                already = already.exclude(pk=self.instance.pk)
            existing = already.order_by("-updated_at", "-id").first()
            # Same person already tracked without a group (My visitors case):
            # claim that prospect instead of creating a duplicate.
            claimable = None
            if existing is None:
                unassigned = Prospect.objects.filter(
                    person=person,
                    evangelism_group__isnull=True,
                    is_dropped_off=False,
                )
                if self.instance is not None:
                    unassigned = unassigned.exclude(pk=self.instance.pk)
                claimable = unassigned.order_by("-updated_at", "-id").first()
            if existing is not None:
                # Already linked. Return that row so the group list can show
                # them instead of rejecting the add.
                attrs["_existing_encoded_prospect"] = existing
                return attrs
            if claimable is not None:
                attrs["_claim_encoded_prospect"] = claimable
                return attrs
            copied = encoded_visitor_prospect_defaults(person)
            for key, value in copied.items():
                if key == "date_first_invited" and attrs.get("date_first_invited"):
                    continue
                if key == "last_activity_date" and attrs.get("last_activity_date"):
                    continue
                if key == "invited_by" and attrs.get("invited_by"):
                    continue
                if value is not None:
                    attrs[key] = value

        first_name = (attrs.get("first_name") or "").strip()
        last_name = (attrs.get("last_name") or "").strip()
        if self.instance is None and (not first_name or not last_name):
            raise serializers.ValidationError(
                {
                    "first_name": "First name and last name are required.",
                    "last_name": "First name and last name are required.",
                }
            )

        # Name-only invites still need an inviter. Returning visitors do not:
        # a missing Person.inviter must not block adding them to the group.
        if (
            self.instance is None
            and attrs.get("person") is None
            and not attrs.get("invited_by")
        ):
            raise serializers.ValidationError(
                {"invited_by_id": "Inviter is required."}
            )

        apply_title_case_name_fields(attrs, PROSPECT_NAME_FIELDS)
        return attrs

    def create(self, validated_data):
        existing = validated_data.pop("_existing_encoded_prospect", None)
        claimable = validated_data.pop("_claim_encoded_prospect", None)
        if existing is not None:
            return existing
        if claimable is not None:
            group = validated_data.get("evangelism_group")
            updates = []
            if group is not None and claimable.evangelism_group_id != group.id:
                claimable.evangelism_group = group
                updates.append("evangelism_group")
            invited_by = validated_data.get("invited_by")
            if invited_by is not None and claimable.invited_by_id is None:
                claimable.invited_by = invited_by
                updates.append("invited_by")
            if updates:
                claimable.save(update_fields=updates + ["updated_at"])
            return claimable
        return super().create(validated_data)


class FollowUpTaskSerializer(serializers.ModelSerializer):
    prospect = ProspectSerializer(read_only=True)
    prospect_id = serializers.PrimaryKeyRelatedField(
        source="prospect",
        queryset=Prospect.objects.all(),
        write_only=True,
    )
    case_id = serializers.PrimaryKeyRelatedField(
        source="case",
        queryset=VisitorFollowUpCase.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    assigned_to = PersonSummarySerializer(read_only=True)
    assigned_to_id = serializers.PrimaryKeyRelatedField(
        source="assigned_to",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    created_by = PersonSummarySerializer(read_only=True)
    created_by_id = serializers.PrimaryKeyRelatedField(
        source="created_by",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    completed_by = PersonSummarySerializer(read_only=True)
    completed_by_id = serializers.PrimaryKeyRelatedField(
        source="completed_by",
        queryset=Person.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    task_type_display = serializers.CharField(source="get_task_type_display", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    priority_display = serializers.CharField(source="get_priority_display", read_only=True)

    class Meta:
        model = FollowUpTask
        fields = (
            "id",
            "prospect",
            "prospect_id",
            "case",
            "case_id",
            "assigned_to",
            "assigned_to_id",
            "task_type",
            "task_type_display",
            "custom_label",
            "due_date",
            "completed_date",
            "status",
            "status_display",
            "notes",
            "priority",
            "priority_display",
            "created_by",
            "created_by_id",
            "completed_by",
            "completed_by_id",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_at", "updated_at", "case")

    def validate(self, attrs):
        task_type = attrs.get("task_type")
        if task_type is None and self.instance is not None:
            task_type = self.instance.task_type
        custom_label = attrs.get("custom_label")
        if custom_label is None and self.instance is not None:
            custom_label = self.instance.custom_label
        if task_type == FollowUpTask.TaskType.OTHER and not (custom_label or "").strip():
            raise serializers.ValidationError(
                {"custom_label": "A short label is required for Other tasks."}
            )
        return attrs

    def create(self, validated_data):
        from .visitor_follow_up import (
            ensure_visitor_follow_up_case,
            sync_visitor_case_status_from_tasks,
        )

        prospect = validated_data["prospect"]
        if not validated_data.get("assigned_to"):
            validated_data["assigned_to"] = prospect.invited_by
        if validated_data.get("assigned_to") is None:
            raise serializers.ValidationError(
                {"assigned_to_id": "Assignee is required when the prospect has no inviter."}
            )
        if not validated_data.get("case"):
            case = ensure_visitor_follow_up_case(prospect)
            if case is None:
                case = getattr(prospect, "visitor_follow_up_case", None)
            if case is not None:
                validated_data["case"] = case
        task = super().create(validated_data)
        # Adding a task resumes low priority and marks Ongoing.
        sync_visitor_case_status_from_tasks(
            prospect,
            clear_low_priority=True,
        )
        return task

    def update(self, instance, validated_data):
        from .visitor_follow_up import sync_visitor_case_status_from_tasks

        task = super().update(instance, validated_data)
        sync_visitor_case_status_from_tasks(task.prospect)
        return task


class VisitorFollowUpCaseSerializer(serializers.ModelSerializer):
    prospect = ProspectSerializer(read_only=True)
    assigned_to = PersonSummarySerializer(read_only=True)
    assigned_to_id = serializers.PrimaryKeyRelatedField(
        source="assigned_to",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    updated_by = PersonSummarySerializer(read_only=True)
    case_status_display = serializers.CharField(
        source="get_case_status_display", read_only=True
    )
    closed_reason_display = serializers.CharField(
        source="get_closed_reason_display", read_only=True
    )
    recommended_action_display = serializers.CharField(
        source="get_recommended_action_display", read_only=True
    )
    needs_attention = serializers.SerializerMethodField()
    days_since_activity = serializers.SerializerMethodField()
    last_activity_date = serializers.SerializerMethodField()
    affiliations = serializers.SerializerMethodField()
    tasks = FollowUpTaskSerializer(many=True, read_only=True)

    class Meta:
        model = VisitorFollowUpCase
        fields = (
            "id",
            "prospect",
            "details",
            "recommended_action",
            "recommended_action_display",
            "recommended_action_other",
            "assigned_to",
            "assigned_to_id",
            "due_date",
            "case_status",
            "case_status_display",
            "closed_reason",
            "closed_reason_display",
            "remarks",
            "opened_at",
            "closed_at",
            "updated_at",
            "updated_by",
            "needs_attention",
            "days_since_activity",
            "last_activity_date",
            "affiliations",
            "tasks",
        )
        read_only_fields = (
            "opened_at",
            "closed_at",
            "updated_at",
            "updated_by",
            "closed_reason",
            "case_status",
            "details",
            "recommended_action",
            "recommended_action_other",
            "due_date",
            "remarks",
            "assigned_to",
            "assigned_to_id",
        )

    def get_last_activity_date(self, obj):
        from .visitor_follow_up import effective_last_activity_date

        value = effective_last_activity_date(obj.prospect)
        return value.isoformat() if value else None

    def get_days_since_activity(self, obj):
        from .visitor_follow_up import effective_last_activity_date

        anchor = effective_last_activity_date(obj.prospect)
        if anchor is None:
            return None
        return (church_today() - anchor).days

    def get_needs_attention(self, obj):
        from .visitor_follow_up import (
            case_is_low_priority,
            prospect_needs_attention,
        )

        if not obj.is_open_caseload:
            return False
        # Low priority is parked — not in the Needs attention queue.
        if case_is_low_priority(obj):
            return False
        return prospect_needs_attention(obj.prospect)

    def get_affiliations(self, obj):
        """
        Clusters / evangelism groups linked via prospect FKs or person membership.

        Encoded visitors often have cluster membership on Person without
        Prospect.inviter_cluster / evangelism_group set.
        """
        prospect = obj.prospect
        clusters_by_id = {}
        groups_by_id = {}

        def add_cluster(cluster):
            if cluster is None:
                return
            cid = getattr(cluster, "pk", None)
            if cid is None or cid in clusters_by_id:
                return
            clusters_by_id[cid] = {
                "id": cid,
                "code": (getattr(cluster, "code", None) or "") or None,
                "name": (getattr(cluster, "name", None) or "") or None,
            }

        def add_group(group):
            if group is None:
                return
            gid = getattr(group, "pk", None)
            if gid is None or gid in groups_by_id:
                return
            groups_by_id[gid] = {
                "id": gid,
                "name": (getattr(group, "name", None) or "") or None,
            }
            add_cluster(getattr(group, "cluster", None))

        add_cluster(getattr(prospect, "inviter_cluster", None))
        add_cluster(getattr(prospect, "endorsed_cluster", None))
        add_group(getattr(prospect, "evangelism_group", None))

        person = getattr(prospect, "person", None)
        if person is not None:
            for cluster in person.clusters.all():
                if getattr(cluster, "is_active", True):
                    add_cluster(cluster)
            for group in person.evangelism_groups.all():
                if getattr(group, "is_active", True):
                    add_group(group)
            # Other prospects for the same person (e.g. second evangelism group).
            for sibling in Prospect.objects.filter(
                person=person, is_dropped_off=False
            ).select_related(
                "evangelism_group",
                "evangelism_group__cluster",
                "inviter_cluster",
                "endorsed_cluster",
            ):
                add_group(sibling.evangelism_group)
                add_cluster(getattr(sibling, "inviter_cluster", None))
                add_cluster(getattr(sibling, "endorsed_cluster", None))

        return {
            "clusters": list(clusters_by_id.values()),
            "evangelism_groups": list(groups_by_id.values()),
        }


class DropOffSerializer(serializers.ModelSerializer):
    prospect = ProspectSerializer(read_only=True)
    drop_off_stage_display = serializers.CharField(source="get_drop_off_stage_display", read_only=True)
    reason_display = serializers.CharField(source="get_reason_display", read_only=True)

    class Meta:
        model = DropOff
        fields = (
            "id",
            "prospect",
            "drop_off_date",
            "drop_off_stage",
            "drop_off_stage_display",
            "days_inactive",
            "reason",
            "reason_display",
            "reason_details",
            "recovery_attempted",
            "recovery_date",
            "recovered",
            "recovered_date",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_at", "updated_at")


class ConversionSerializer(serializers.ModelSerializer):
    person = PersonConversionNestedSerializer(read_only=True)
    person_id = serializers.PrimaryKeyRelatedField(
        source="person",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
    )
    prospect = ProspectSerializer(read_only=True)
    prospect_id = serializers.PrimaryKeyRelatedField(
        source="prospect",
        queryset=Prospect.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    converted_by = PersonSummarySerializer(read_only=True)
    converted_by_id = serializers.PrimaryKeyRelatedField(
        source="converted_by",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    evangelism_group = EvangelismGroupSerializer(read_only=True)
    evangelism_group_id = serializers.PrimaryKeyRelatedField(
        source="evangelism_group",
        queryset=EvangelismGroup.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    cluster = ClusterSummarySerializer(read_only=True)
    cluster_id = serializers.PrimaryKeyRelatedField(
        source="cluster",
        queryset=Cluster.objects.all(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    verified_by = PersonSummarySerializer(read_only=True)
    verified_by_id = serializers.PrimaryKeyRelatedField(
        source="verified_by",
        queryset=Person.objects.exclude(role="ADMIN"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    date_first_invited = serializers.DateField(
        required=False, allow_null=True, write_only=True
    )
    date_first_attended = serializers.DateField(
        required=False, allow_null=True, write_only=True
    )
    baptized_by = serializers.SerializerMethodField()
    baptized_by_id = serializers.PrimaryKeyRelatedField(
        queryset=baptism_verifier_queryset(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    baptized_by_first_name = serializers.CharField(
        required=False, allow_blank=True, max_length=150, write_only=True
    )
    baptized_by_last_name = serializers.CharField(
        required=False, allow_blank=True, max_length=150, write_only=True
    )
    baptized_by_display_name = serializers.SerializerMethodField()
    hg_witnessed_by = serializers.SerializerMethodField()
    hg_witnessed_by_id = serializers.PrimaryKeyRelatedField(
        queryset=baptism_verifier_queryset(),
        write_only=True,
        required=False,
        allow_null=True,
    )
    hg_witnessed_by_first_name = serializers.CharField(
        required=False, allow_blank=True, max_length=150, write_only=True
    )
    hg_witnessed_by_last_name = serializers.CharField(
        required=False, allow_blank=True, max_length=150, write_only=True
    )
    hg_witnessed_by_display_name = serializers.SerializerMethodField()

    class Meta:
        model = Conversion
        fields = (
            "id",
            "person",
            "person_id",
            "prospect",
            "prospect_id",
            "converted_by",
            "converted_by_id",
            "evangelism_group",
            "evangelism_group_id",
            "cluster",
            "cluster_id",
            "conversion_date",
            "date_first_invited",
            "date_first_attended",
            "lesson_start_date",
            "water_baptism_date",
            "spirit_baptism_date",
            "is_complete",
            "notes",
            "verified_by",
            "verified_by_id",
            "baptized_by",
            "baptized_by_id",
            "baptized_by_first_name",
            "baptized_by_last_name",
            "baptized_by_display_name",
            "hg_witnessed_by",
            "hg_witnessed_by_id",
            "hg_witnessed_by_first_name",
            "hg_witnessed_by_last_name",
            "hg_witnessed_by_display_name",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_at", "updated_at", "is_complete")
        extra_kwargs = {
            "conversion_date": {"required": False, "allow_null": True}
        }

    def get_baptized_by(self, obj: Conversion):
        person = journey_verified_by(obj.person, BAPTISM_JOURNEY_TYPE)
        if not person:
            return None
        return PersonSummarySerializer(person).data

    def get_hg_witnessed_by(self, obj: Conversion):
        person = journey_verified_by(obj.person, SPIRIT_JOURNEY_TYPE)
        if not person:
            return None
        return PersonSummarySerializer(person).data

    def get_baptized_by_display_name(self, obj: Conversion):
        return person_verifier_display_name(obj.person, BAPTISM_JOURNEY_TYPE)

    def get_hg_witnessed_by_display_name(self, obj: Conversion):
        return person_verifier_display_name(obj.person, SPIRIT_JOURNEY_TYPE)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        b_first, b_last = historical_verifier_names(
            instance.person, BAPTISM_JOURNEY_TYPE
        )
        h_first, h_last = historical_verifier_names(
            instance.person, SPIRIT_JOURNEY_TYPE
        )
        data["baptized_by_first_name"] = b_first
        data["baptized_by_last_name"] = b_last
        data["hg_witnessed_by_first_name"] = h_first
        data["hg_witnessed_by_last_name"] = h_last
        return data

    def validate(self, attrs):
        apply_title_case_name_fields(
            attrs,
            (
                "baptized_by_first_name",
                "baptized_by_last_name",
                "hg_witnessed_by_first_name",
                "hg_witnessed_by_last_name",
            ),
        )
        if "baptized_by_first_name" in attrs or "baptized_by_last_name" in attrs:
            validate_historical_name_pair(
                attrs.get("baptized_by_first_name"),
                attrs.get("baptized_by_last_name"),
                first_field="baptized_by_first_name",
            )
        if "hg_witnessed_by_first_name" in attrs or "hg_witnessed_by_last_name" in attrs:
            validate_historical_name_pair(
                attrs.get("hg_witnessed_by_first_name"),
                attrs.get("hg_witnessed_by_last_name"),
                first_field="hg_witnessed_by_first_name",
            )
        return attrs

    def create(self, validated_data):
        validated_data = self._pop_verifier_write(validated_data)
        conversion = super().create(validated_data)
        self._apply_pending_verifier_write(conversion)
        return conversion

    def update(self, instance, validated_data):
        validated_data = self._pop_verifier_write(validated_data)
        conversion = super().update(instance, validated_data)
        self._apply_pending_verifier_write(conversion)
        return conversion

    def _pop_verifier_write(self, validated_data):
        self._pending_verifier_write = {
            "baptized_by": validated_data.pop("baptized_by_id", BAPTISM_VERIFIER_UNSET),
            "hg_witnessed_by": validated_data.pop(
                "hg_witnessed_by_id", BAPTISM_VERIFIER_UNSET
            ),
            "baptized_by_first_name": validated_data.pop(
                "baptized_by_first_name", BAPTISM_VERIFIER_UNSET
            ),
            "baptized_by_last_name": validated_data.pop(
                "baptized_by_last_name", BAPTISM_VERIFIER_UNSET
            ),
            "hg_witnessed_by_first_name": validated_data.pop(
                "hg_witnessed_by_first_name", BAPTISM_VERIFIER_UNSET
            ),
            "hg_witnessed_by_last_name": validated_data.pop(
                "hg_witnessed_by_last_name", BAPTISM_VERIFIER_UNSET
            ),
        }
        return validated_data

    def _apply_pending_verifier_write(self, conversion: Conversion):
        write = getattr(self, "_pending_verifier_write", None) or {}
        conversion._baptism_verified_by = write.get(
            "baptized_by", BAPTISM_VERIFIER_UNSET
        )
        conversion._spirit_verified_by = write.get(
            "hg_witnessed_by", BAPTISM_VERIFIER_UNSET
        )
        conversion._baptism_hist_first = write.get(
            "baptized_by_first_name", BAPTISM_VERIFIER_UNSET
        )
        conversion._baptism_hist_last = write.get(
            "baptized_by_last_name", BAPTISM_VERIFIER_UNSET
        )
        conversion._spirit_hist_first = write.get(
            "hg_witnessed_by_first_name", BAPTISM_VERIFIER_UNSET
        )
        conversion._spirit_hist_last = write.get(
            "hg_witnessed_by_last_name", BAPTISM_VERIFIER_UNSET
        )


class MonthlyConversionTrackingSerializer(serializers.ModelSerializer):
    cluster = ClusterSummarySerializer(read_only=True)
    prospect = ProspectSerializer(read_only=True)
    person = PersonSummarySerializer(read_only=True)
    stage_display = serializers.CharField(source="get_stage_display", read_only=True)

    class Meta:
        model = MonthlyConversionTracking
        fields = (
            "id",
            "cluster",
            "prospect",
            "person",
            "year",
            "month",
            "stage",
            "stage_display",
            "count",
            "first_date_in_stage",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_at", "updated_at")


class MonthlyStatisticsSerializer(serializers.Serializer):
    year = serializers.IntegerField()
    month = serializers.IntegerField()
    cluster_id = serializers.IntegerField()
    cluster_name = serializers.CharField()
    invited_count = serializers.IntegerField()
    attended_count = serializers.IntegerField()
    taken_ncc_count = serializers.IntegerField()
    baptized_count = serializers.IntegerField()
    received_hg_count = serializers.IntegerField()
    converted_count = serializers.IntegerField()


class Each1Reach1GoalSerializer(serializers.ModelSerializer):
    DUPLICATE_GOAL_ERROR = "A goal already exists for this cluster and year."

    cluster = ClusterSummarySerializer(read_only=True)
    cluster_id = serializers.PrimaryKeyRelatedField(
        source="cluster",
        queryset=Cluster.objects.all(),
        write_only=True,
    )
    progress_percentage = serializers.FloatField(read_only=True)

    class Meta:
        model = Each1Reach1Goal
        fields = (
            "id",
            "cluster",
            "cluster_id",
            "year",
            "target_conversions",
            "achieved_conversions",
            "status",
            "progress_percentage",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_at", "updated_at", "progress_percentage")
        validators = []
        extra_kwargs = {
            "target_conversions": {"required": False},
        }

    def validate(self, attrs):
        attrs = super().validate(attrs)
        cluster = attrs.get("cluster", getattr(self.instance, "cluster", None))
        year = attrs.get("year", getattr(self.instance, "year", None))

        if cluster is not None and year is not None:
            duplicate_qs = Each1Reach1Goal.objects.filter(cluster=cluster, year=year)
            if self.instance is not None:
                duplicate_qs = duplicate_qs.exclude(pk=self.instance.pk)
            if duplicate_qs.exists():
                raise serializers.ValidationError(self.DUPLICATE_GOAL_ERROR)

        if attrs.get("target_conversions") is None and attrs.get("cluster"):
            attrs["target_conversions"] = get_default_each1reach1_target(attrs["cluster"])
        return attrs


class EvangelismSummarySerializer(serializers.Serializer):
    total_groups = serializers.IntegerField()
    active_groups = serializers.IntegerField()
    total_prospects = serializers.IntegerField()
    total_conversions = serializers.IntegerField()
    monthly_statistics = MonthlyStatisticsSerializer(many=True, required=False)


class EvangelismDashboardStatsSerializer(serializers.Serializer):
    total_groups = serializers.IntegerField()
    active_groups = serializers.IntegerField()
    total_visitors = serializers.IntegerField()
    total_reached = serializers.IntegerField()
    completed_conversions = serializers.IntegerField()
    year = serializers.IntegerField()
    each1reach1_target = serializers.IntegerField()
    each1reach1_achieved = serializers.IntegerField()


class VisitorProgressSerializer(serializers.Serializer):
    prospect_id = serializers.IntegerField()
    prospect_name = serializers.CharField()
    current_stage = serializers.CharField()
    stage_history = serializers.ListField()
    days_in_current_stage = serializers.IntegerField()

