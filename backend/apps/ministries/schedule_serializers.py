from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import (
    ACTIVE_ASSIGNMENT_STATUSES,
    DutyAssignment,
    DutySwapRequest,
    MemberBlackout,
    MinistryDuty,
    MinistryMember,
    SwapRequestStatus,
)
from .serializers import UserSummarySerializer
from .services.scheduling import warnings_for_assignment

User = get_user_model()


def _on_active_roster(ministry_id: int, member_id: int) -> bool:
    return MinistryMember.objects.filter(
        ministry_id=ministry_id, member_id=member_id, is_active=True
    ).exists()


class DutySummarySerializer(serializers.ModelSerializer):
    ministry_name = serializers.CharField(source="ministry.name", read_only=True)
    event_title = serializers.SerializerMethodField()

    class Meta:
        model = MinistryDuty
        fields = (
            "id",
            "ministry",
            "ministry_name",
            "event",
            "event_title",
            "occurrence_date",
            "title",
            "call_time",
            "release_time",
        )
        read_only_fields = fields

    def get_event_title(self, obj):
        return obj.event.title if obj.event_id else None


class DutyAssignmentSerializer(serializers.ModelSerializer):
    member = UserSummarySerializer(read_only=True)
    member_id = serializers.PrimaryKeyRelatedField(
        source="member",
        queryset=User.objects.exclude(role="VISITOR"),
        write_only=True,
        required=False,
    )
    duty_detail = DutySummarySerializer(source="duty", read_only=True)
    warnings = serializers.SerializerMethodField()

    class Meta:
        model = DutyAssignment
        fields = (
            "id",
            "duty",
            "duty_detail",
            "member",
            "member_id",
            "position",
            "status",
            "call_time",
            "release_time",
            "responded_at",
            "conflict_acknowledged",
            "override_note",
            "assigned_by",
            "created_at",
            "warnings",
        )
        read_only_fields = (
            "call_time",
            "release_time",
            "responded_at",
            "assigned_by",
            "created_at",
        )
        validators = []

    def get_warnings(self, obj):
        if not self.context.get("include_warnings", True):
            return []
        if obj.status not in ACTIVE_ASSIGNMENT_STATUSES:
            return []
        return warnings_for_assignment(obj)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        duty = attrs.get("duty", getattr(self.instance, "duty", None))
        member = attrs.get("member", getattr(self.instance, "member", None))
        if self.instance is None:
            if duty is None:
                raise serializers.ValidationError({"duty": "This field is required."})
            if member is None:
                raise serializers.ValidationError(
                    {"member_id": "This field is required."}
                )
        if self.instance is not None and "duty" in attrs and attrs["duty"] != self.instance.duty:
            raise serializers.ValidationError(
                {"duty": "An assignment cannot be moved to another duty."}
            )
        if duty is not None and member is not None:
            if not _on_active_roster(duty.ministry_id, member.pk):
                raise serializers.ValidationError(
                    {"member_id": "This person is not an active member of this ministry."}
                )
            qs = DutyAssignment.objects.filter(duty=duty, member=member)
            if self.instance is not None:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError(
                    {"member_id": "This person is already assigned to this duty."}
                )
        return attrs


class MinistryDutySerializer(serializers.ModelSerializer):
    ministry_name = serializers.CharField(source="ministry.name", read_only=True)
    event_title = serializers.SerializerMethodField()
    assignments = serializers.SerializerMethodField()
    filled_count = serializers.SerializerMethodField()

    class Meta:
        model = MinistryDuty
        fields = (
            "id",
            "ministry",
            "ministry_name",
            "event",
            "event_title",
            "occurrence_date",
            "title",
            "call_time",
            "release_time",
            "slots_needed",
            "notes",
            "assignments",
            "filled_count",
            "created_by",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_by", "created_at", "updated_at")
        validators = []

    def get_event_title(self, obj):
        return obj.event.title if obj.event_id else None

    def _assignments(self, obj):
        return [
            a
            for a in obj.assignments.all()
            if a.status not in ("cancelled", "swapped")
        ]

    def get_assignments(self, obj):
        return DutyAssignmentSerializer(
            self._assignments(obj), many=True, context=self.context
        ).data

    def get_filled_count(self, obj):
        return sum(1 for a in self._assignments(obj) if a.status in ACTIVE_ASSIGNMENT_STATUSES)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        call_time = attrs.get("call_time", getattr(self.instance, "call_time", None))
        release_time = attrs.get(
            "release_time", getattr(self.instance, "release_time", None)
        )
        if call_time and release_time and release_time <= call_time:
            raise serializers.ValidationError(
                {"release_time": "Release time must be after call time."}
            )
        if (
            self.instance is not None
            and "ministry" in attrs
            and attrs["ministry"] != self.instance.ministry
        ):
            raise serializers.ValidationError(
                {"ministry": "A duty cannot be moved to another ministry."}
            )
        return attrs


class GenerateDutiesSerializer(serializers.Serializer):
    ministry = serializers.IntegerField()
    event = serializers.IntegerField()
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    slots_needed = serializers.IntegerField(min_value=1, default=1)

    def validate(self, attrs):
        if attrs["end_date"] < attrs["start_date"]:
            raise serializers.ValidationError(
                {"end_date": "End date must be on or after start date."}
            )
        if (attrs["end_date"] - attrs["start_date"]).days > 366:
            raise serializers.ValidationError(
                {"end_date": "Range cannot exceed one year."}
            )
        return attrs


class RespondSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=("accepted", "declined"))
    note = serializers.CharField(required=False, allow_blank=True)


class MemberBlackoutSerializer(serializers.ModelSerializer):
    member = UserSummarySerializer(read_only=True)

    class Meta:
        model = MemberBlackout
        fields = ("id", "member", "start_date", "end_date", "reason", "created_at")
        read_only_fields = ("created_at",)

    def validate(self, attrs):
        start = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start and end and end < start:
            raise serializers.ValidationError(
                {"end_date": "End date must be on or after start date."}
            )
        return attrs


class DutySwapRequestSerializer(serializers.ModelSerializer):
    assignment_detail = DutyAssignmentSerializer(source="assignment", read_only=True)
    requested_by = UserSummarySerializer(read_only=True)
    proposed_replacement = UserSummarySerializer(read_only=True)
    proposed_replacement_id = serializers.PrimaryKeyRelatedField(
        source="proposed_replacement",
        queryset=User.objects.exclude(role="VISITOR"),
        write_only=True,
        required=False,
        allow_null=True,
    )
    reviewed_by = UserSummarySerializer(read_only=True)

    class Meta:
        model = DutySwapRequest
        fields = (
            "id",
            "assignment",
            "assignment_detail",
            "requested_by",
            "proposed_replacement",
            "proposed_replacement_id",
            "reason",
            "status",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "created_at",
        )
        read_only_fields = (
            "status",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "created_at",
        )

    def validate(self, attrs):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        assignment = attrs.get("assignment")
        if assignment is None:
            raise serializers.ValidationError({"assignment": "This field is required."})
        if user is None or assignment.member_id != user.pk:
            raise serializers.ValidationError(
                {"assignment": "You can only request a swap for your own assignment."}
            )
        if assignment.status not in ACTIVE_ASSIGNMENT_STATUSES:
            raise serializers.ValidationError(
                {"assignment": "Only pending or accepted assignments can be swapped."}
            )
        if DutySwapRequest.objects.filter(
            assignment=assignment, status=SwapRequestStatus.OPEN
        ).exists():
            raise serializers.ValidationError(
                {"assignment": "A swap request is already open for this assignment."}
            )
        replacement = attrs.get("proposed_replacement")
        if replacement is not None:
            validate_replacement(assignment, replacement)
        return attrs


def validate_replacement(assignment: DutyAssignment, replacement) -> None:
    if replacement.pk == assignment.member_id:
        raise serializers.ValidationError(
            {"proposed_replacement_id": "Choose someone other than the current assignee."}
        )
    if not _on_active_roster(assignment.duty.ministry_id, replacement.pk):
        raise serializers.ValidationError(
            {"proposed_replacement_id": "Replacement must be an active member of this ministry."}
        )
    if DutyAssignment.objects.filter(
        duty_id=assignment.duty_id,
        member=replacement,
        status__in=ACTIVE_ASSIGNMENT_STATUSES,
    ).exists():
        raise serializers.ValidationError(
            {"proposed_replacement_id": "Replacement is already assigned to this duty."}
        )
