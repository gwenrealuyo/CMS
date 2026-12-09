import json
from typing import Optional

from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone

from core.datetime_utils import church_today
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from apps.people.models import Branch

from .access import (
    COORDINATOR_LOCKED_MINISTRY_FIELDS,
    coordinator_only_edit,
    user_can_edit_ministry,
    user_can_manage_ministry_members,
    user_can_view_ministry_roster,
    user_has_ministries_write,
)
from .models import (
    BIBLE_SHARERS_MINISTRY_CODE,
    CLUSTER_COMMITTEE_MINISTRY_CODE,
    Ministry,
    MinistryMember,
    MinistryPosition,
    MinistryRole,
    MinistryScope,
)
from .bible_sharers import (
    is_bible_sharers_ministry,
    person_has_evangelism_bible_sharer_access,
    sync_bible_sharers_member_access,
)
from .ncc import (
    is_ncc_ministry,
    person_has_lessons_teacher_access,
    sync_ncc_member_access,
)
from .utils import sync_coordinators_to_members, user_can_set_national_ministry_scope

User = get_user_model()


def _clear_module_coordinator_prefetch(person) -> None:
    cache = getattr(person, "_prefetched_objects_cache", None)
    if cache is not None:
        cache.pop("module_coordinator_assignments", None)


class UserSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = (
            "id",
            "username",
            "first_name",
            "nickname",
            "middle_name",
            "last_name",
            "suffix",
            "email",
        )


_MINISTRY_PERSON_QS = User.objects.exclude(role__in=("ADMIN", "VISITOR"))


class MinistryMemberSerializer(serializers.ModelSerializer):
    member = UserSummarySerializer(read_only=True)
    member_id = serializers.PrimaryKeyRelatedField(
        source="member",
        queryset=_MINISTRY_PERSON_QS,
        write_only=True,
        required=False,
    )
    grant_lessons_teacher_access = serializers.BooleanField(
        required=False,
        write_only=True,
        default=True,
    )
    has_lessons_teacher_access = serializers.SerializerMethodField()
    grant_evangelism_bible_sharer_access = serializers.BooleanField(
        required=False,
        write_only=True,
        default=True,
    )
    has_evangelism_bible_sharer_access = serializers.SerializerMethodField()
    evangelism_group_names = serializers.SerializerMethodField()
    allowed_position_ids = serializers.PrimaryKeyRelatedField(
        source="allowed_positions",
        queryset=MinistryPosition.objects.all(),
        many=True,
        required=False,
        write_only=True,
    )
    allowed_positions = serializers.SerializerMethodField()

    class Meta:
        model = MinistryMember
        fields = (
            "id",
            "ministry",
            "member",
            "member_id",
            "role",
            "join_date",
            "is_active",
            "availability",
            "skills",
            "notes",
            "allowed_position_ids",
            "allowed_positions",
            "grant_lessons_teacher_access",
            "has_lessons_teacher_access",
            "grant_evangelism_bible_sharer_access",
            "has_evangelism_bible_sharer_access",
            "evangelism_group_names",
        )
        read_only_fields = ("join_date",)
        # UniqueTogetherValidator requires ministry+member on every write;
        # enforce uniqueness in validate() so PATCH (e.g. is_active) works.
        validators = []

    def get_has_lessons_teacher_access(self, obj: MinistryMember) -> bool:
        if not is_ncc_ministry(obj.ministry):
            return False
        return person_has_lessons_teacher_access(obj.member)

    def get_has_evangelism_bible_sharer_access(self, obj: MinistryMember) -> bool:
        if not is_bible_sharers_ministry(obj.ministry):
            return False
        return person_has_evangelism_bible_sharer_access(obj.member)

    def get_evangelism_group_names(self, obj: MinistryMember) -> list[str]:
        if not is_bible_sharers_ministry(obj.ministry):
            return []
        cache = getattr(obj.member, "_prefetched_objects_cache", None) or {}
        groups = cache.get("evangelism_groups")
        if groups is None:
            groups = obj.member.evangelism_groups.all()
        return sorted(group.name for group in groups)

    def get_allowed_positions(self, obj: MinistryMember) -> list[dict]:
        positions = obj.allowed_positions.all()
        return [
            {"id": p.pk, "name": p.name, "sort_order": p.sort_order}
            for p in positions
        ]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance is None and "member" not in attrs:
            raise serializers.ValidationError(
                {"member_id": "This field is required."}
            )
        if self.instance is None and "ministry" not in attrs:
            raise serializers.ValidationError(
                {"ministry": "This field is required."}
            )

        ministry = attrs.get(
            "ministry", getattr(self.instance, "ministry", None)
        )
        member = attrs.get("member", getattr(self.instance, "member", None))
        if member is not None and getattr(member, "role", None) == "VISITOR":
            raise serializers.ValidationError(
                {"member_id": "Visitors cannot be added to a ministry."}
            )
        if ministry is not None and member is not None:
            qs = MinistryMember.objects.filter(ministry=ministry, member=member)
            if self.instance is not None:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError(
                    {
                        "member_id": (
                            "This person is already a member of this ministry."
                        )
                    }
                )
        if "allowed_positions" in attrs and ministry is not None:
            bad = [
                p.pk
                for p in attrs["allowed_positions"]
                if p.ministry_id != ministry.pk
            ]
            if bad:
                raise serializers.ValidationError(
                    {
                        "allowed_position_ids": (
                            "Positions must belong to this ministry."
                        )
                    }
                )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        grant_lessons_flag = validated_data.pop("grant_lessons_teacher_access", True)
        grant_bible_sharer_flag = validated_data.pop(
            "grant_evangelism_bible_sharer_access", True
        )
        allowed_positions = validated_data.pop("allowed_positions", None)
        if "join_date" not in validated_data:
            validated_data["join_date"] = church_today()
        membership = super().create(validated_data)
        if allowed_positions is not None:
            membership.allowed_positions.set(allowed_positions)
        if is_ncc_ministry(membership.ministry):
            sync_ncc_member_access(
                membership,
                grant_lessons_teacher_access_flag=bool(grant_lessons_flag),
            )
            _clear_module_coordinator_prefetch(membership.member)
        if is_bible_sharers_ministry(membership.ministry):
            sync_bible_sharers_member_access(
                membership,
                grant_evangelism_bible_sharer_access_flag=bool(
                    grant_bible_sharer_flag
                ),
            )
            _clear_module_coordinator_prefetch(membership.member)
        return membership

    @transaction.atomic
    def update(self, instance, validated_data):
        grant_lessons_flag = validated_data.pop(
            "grant_lessons_teacher_access", serializers.empty
        )
        grant_bible_sharer_flag = validated_data.pop(
            "grant_evangelism_bible_sharer_access", serializers.empty
        )
        allowed_positions = validated_data.pop("allowed_positions", None)
        previous_active = instance.is_active
        membership = super().update(instance, validated_data)
        if allowed_positions is not None:
            membership.allowed_positions.set(allowed_positions)

        if is_ncc_ministry(membership.ministry):
            if not membership.is_active:
                sync_ncc_member_access(
                    membership,
                    grant_lessons_teacher_access_flag=False,
                )
            elif grant_lessons_flag is not serializers.empty:
                sync_ncc_member_access(
                    membership,
                    grant_lessons_teacher_access_flag=bool(grant_lessons_flag),
                )
            elif not previous_active and membership.is_active:
                # Reactivated without explicit flag → default grant access
                sync_ncc_member_access(
                    membership,
                    grant_lessons_teacher_access_flag=True,
                )
            _clear_module_coordinator_prefetch(membership.member)

        if is_bible_sharers_ministry(membership.ministry):
            if not membership.is_active:
                sync_bible_sharers_member_access(
                    membership,
                    grant_evangelism_bible_sharer_access_flag=False,
                )
            elif grant_bible_sharer_flag is not serializers.empty:
                sync_bible_sharers_member_access(
                    membership,
                    grant_evangelism_bible_sharer_access_flag=bool(
                        grant_bible_sharer_flag
                    ),
                )
            elif not previous_active and membership.is_active:
                sync_bible_sharers_member_access(
                    membership,
                    grant_evangelism_bible_sharer_access_flag=True,
                )
            _clear_module_coordinator_prefetch(membership.member)
        return membership


class MinistryListSerializer(serializers.ModelSerializer):
    """Slim read-only serializer for the ministries directory table."""

    primary_coordinator = UserSummarySerializer(read_only=True)
    member_count = serializers.IntegerField(read_only=True, default=0)
    branch = serializers.PrimaryKeyRelatedField(read_only=True)
    branch_name = serializers.SerializerMethodField()
    viewer_can_edit = serializers.SerializerMethodField()

    class Meta:
        model = Ministry
        fields = (
            "id",
            "name",
            "code",
            "description",
            "category",
            "activity_cadence",
            "scope",
            "branch",
            "branch_name",
            "primary_coordinator",
            "meeting_location",
            "meeting_schedule",
            "is_active",
            "visibility",
            "is_system",
            "member_count",
            "viewer_can_edit",
        )
        read_only_fields = fields

    def get_branch_name(self, obj: Ministry) -> Optional[str]:
        branch = getattr(obj, "branch", None)
        if branch and getattr(branch, "name", None):
            return branch.name
        return None

    def get_viewer_can_edit(self, obj: Ministry) -> bool:
        request = self.context.get("request")
        user = getattr(request, "user", None) if request is not None else None
        return user_can_edit_ministry(user, obj)


class MinistrySerializer(serializers.ModelSerializer):
    primary_coordinator = UserSummarySerializer(read_only=True)
    primary_coordinator_id = serializers.PrimaryKeyRelatedField(
        source="primary_coordinator",
        queryset=_MINISTRY_PERSON_QS,
        required=False,
        allow_null=True,
        write_only=True,
    )
    support_coordinators = UserSummarySerializer(many=True, read_only=True)
    support_coordinator_ids = serializers.PrimaryKeyRelatedField(
        source="support_coordinators",
        queryset=_MINISTRY_PERSON_QS,
        many=True,
        required=False,
        write_only=True,
    )
    memberships = serializers.SerializerMethodField()
    viewer_can_edit = serializers.SerializerMethodField()
    viewer_can_view_roster = serializers.SerializerMethodField()
    viewer_can_schedule = serializers.SerializerMethodField()
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all(),
        required=False,
        allow_null=True,
    )
    branch_name = serializers.SerializerMethodField()

    class Meta:
        model = Ministry
        fields = (
            "id",
            "name",
            "code",
            "description",
            "category",
            "activity_cadence",
            "scope",
            "branch",
            "branch_name",
            "primary_coordinator",
            "primary_coordinator_id",
            "support_coordinators",
            "support_coordinator_ids",
            "meeting_location",
            "meeting_schedule",
            "default_call_offset_minutes",
            "default_release_offset_minutes",
            "communication_channel",
            "is_active",
            "visibility",
            "is_system",
            "created_at",
            "updated_at",
            "memberships",
            "viewer_can_edit",
            "viewer_can_view_roster",
            "viewer_can_schedule",
        )
        read_only_fields = (
            "created_at",
            "updated_at",
            "is_system",
            "branch_name",
            "viewer_can_edit",
            "viewer_can_view_roster",
            "viewer_can_schedule",
        )
        # UniqueConstraint(code, branch) auto-adds UniqueTogetherValidator which
        # always requires branch on create; enforce uniqueness in validate().
        validators = []

    def _request_user(self):
        request = self.context.get("request")
        return getattr(request, "user", None) if request is not None else None

    def get_branch_name(self, obj: Ministry) -> Optional[str]:
        branch = getattr(obj, "branch", None)
        if branch and getattr(branch, "name", None):
            return branch.name
        return None

    def get_viewer_can_edit(self, obj: Ministry) -> bool:
        return user_can_edit_ministry(self._request_user(), obj)

    def get_viewer_can_view_roster(self, obj: Ministry) -> bool:
        return user_can_view_ministry_roster(self._request_user(), obj)

    def get_viewer_can_schedule(self, obj: Ministry) -> bool:
        return user_can_manage_ministry_members(self._request_user(), obj)

    def get_memberships(self, obj: Ministry):
        if not user_can_view_ministry_roster(self._request_user(), obj):
            return []
        memberships = obj.memberships.all()
        return MinistryMemberSerializer(
            memberships, many=True, context=self.context
        ).data

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not user_can_view_ministry_roster(self._request_user(), instance):
            data["support_coordinators"] = []
            data["memberships"] = []
        return data

    def validate_meeting_schedule(self, value):
        if value in (None, "", {}):
            return None

        if isinstance(value, str):
            try:
                parsed = json.loads(value)
            except json.JSONDecodeError as exc:
                raise ValidationError("Meeting schedule must be valid JSON.") from exc
            if not isinstance(parsed, dict):
                raise ValidationError("Meeting schedule must be a JSON object.")
            return parsed

        if isinstance(value, dict):
            return value

        raise ValidationError("Meeting schedule must be a JSON object.")

    def validate_code(self, value):
        if value is None or str(value).strip() == "":
            return None
        return str(value).strip().upper()

    def validate(self, attrs):
        attrs = super().validate(attrs)
        primary = attrs.get("primary_coordinator")
        request = self.context.get("request")
        user = (
            request.user
            if request is not None and getattr(request, "user", None)
            else None
        )
        authenticated = bool(
            user is not None and getattr(user, "is_authenticated", False)
        )
        initial = self.initial_data if isinstance(self.initial_data, dict) else {}

        if (
            self.instance is not None
            and authenticated
            and coordinator_only_edit(user, self.instance)
        ):
            locked_in_request = [
                key
                for key in COORDINATOR_LOCKED_MINISTRY_FIELDS
                if key in initial
            ]
            from apps.clusters.permissions import (
                can_manage_cluster_committee_leadership,
            )
            from .cluster_committee import is_cluster_committee_ministry

            if is_cluster_committee_ministry(
                self.instance
            ) and can_manage_cluster_committee_leadership(user, self.instance):
                locked_in_request = [
                    key
                    for key in locked_in_request
                    if key
                    not in (
                        "primary_coordinator",
                        "primary_coordinator_id",
                        "support_coordinators",
                        "support_coordinator_ids",
                    )
                ]
            if locked_in_request:
                raise ValidationError(
                    {
                        key: (
                            "Only Ministries administrators can change this field."
                        )
                        for key in locked_in_request
                    }
                )

        if (
            authenticated
            and not user_has_ministries_write(user)
            and "visibility" in attrs
        ):
            raise ValidationError(
                {
                    "visibility": (
                        "Only Ministries administrators can change visibility."
                    )
                }
            )

        if self.instance is None and not attrs.get("code"):
            name = attrs.get("name") or "MINISTRY"
            base = "".join(ch for ch in name.upper() if ch.isalnum())[:8] or "MIN"
            candidate = base
            suffix = 2
            while (
                Ministry.objects.filter(code=candidate).exists()
                or candidate == BIBLE_SHARERS_MINISTRY_CODE
            ):
                candidate = f"{base[: max(1, 45)]}-{suffix}"
                suffix += 1
            attrs["code"] = candidate

        if primary is not None and getattr(primary, "role", None) == "VISITOR":
            raise ValidationError(
                {"primary_coordinator_id": "Visitors cannot be ministry coordinators."}
            )

        if "support_coordinators" in attrs and attrs["support_coordinators"]:
            unique = []
            seen_ids = set()
            for coordinator in attrs["support_coordinators"]:
                if coordinator is None:
                    continue
                if getattr(coordinator, "role", None) == "VISITOR":
                    raise ValidationError(
                        {
                            "support_coordinator_ids": (
                                "Visitors cannot be ministry coordinators."
                            )
                        }
                    )
                if primary and coordinator.pk == primary.pk:
                    continue
                if coordinator.pk not in seen_ids:
                    unique.append(coordinator)
                    seen_ids.add(coordinator.pk)
            attrs["support_coordinators"] = unique

        instance = self.instance
        # Prefer request payload over model-field defaults injected into attrs
        # (scope defaults to BRANCH on the model, which would skip create defaults).
        scope_in_input = "scope" in initial
        branch_in_input = "branch" in initial

        scope = attrs["scope"] if scope_in_input else (
            instance.scope if instance is not None else None
        )
        branch = attrs["branch"] if branch_in_input else (
            instance.branch if instance is not None else None
        )

        # Create defaults when scope was omitted in the request
        if instance is None and not scope_in_input:
            if branch is not None:
                scope = MinistryScope.BRANCH
            elif authenticated and getattr(user, "branch_id", None):
                scope = MinistryScope.BRANCH
                branch = user.branch
            else:
                scope = MinistryScope.NATIONAL
            attrs["scope"] = scope
            if branch is not None:
                attrs["branch"] = branch

        if scope == MinistryScope.NATIONAL:
            creating = instance is None
            changing_to_national = (
                instance is not None and instance.scope != MinistryScope.NATIONAL
            )
            if authenticated and (creating or changing_to_national):
                if not user_can_set_national_ministry_scope(user):
                    raise ValidationError(
                        {
                            "scope": (
                                "Only admins, headquarters pastors, and senior "
                                "ministries coordinators can create or edit national ministries."
                            )
                        }
                    )
            attrs["scope"] = MinistryScope.NATIONAL
            attrs["branch"] = None
        elif scope == MinistryScope.BRANCH:
            if branch is None and authenticated and getattr(user, "branch_id", None):
                can_pick_any = user.role == "ADMIN" or user.can_see_all_branches()
                if not can_pick_any:
                    branch = user.branch
            if branch is None:
                raise ValidationError(
                    {"branch": "Branch is required for branch-scoped ministries."}
                )
            if (
                authenticated
                and getattr(user, "branch_id", None)
                and not (user.role == "ADMIN" or user.can_see_all_branches())
                and branch.pk != user.branch_id
            ):
                raise ValidationError(
                    {"branch": "You can only create ministries for your own branch."}
                )
            attrs["scope"] = MinistryScope.BRANCH
            attrs["branch"] = branch
        else:
            raise ValidationError({"scope": "Invalid ministry scope."})

        if instance is not None and instance.is_system:
            if "code" in attrs and attrs["code"] != instance.code:
                raise ValidationError(
                    {"code": "System ministry codes cannot be changed."}
                )
            if "scope" in attrs and attrs["scope"] != instance.scope:
                raise ValidationError(
                    {"scope": "System ministry scope cannot be changed."}
                )
            if "branch" in attrs and attrs["branch"] != instance.branch:
                raise ValidationError(
                    {"branch": "System ministry branch cannot be changed."}
                )

        code = attrs.get("code", instance.code if instance is not None else None)
        if (
            code == BIBLE_SHARERS_MINISTRY_CODE
            and (instance is None or not instance.is_system)
        ):
            raise ValidationError(
                {
                    "code": (
                        "BIBLE_SHARERS is reserved for the headquarters "
                        "Bible Sharers roster."
                    )
                }
            )
        if (
            code == CLUSTER_COMMITTEE_MINISTRY_CODE
            and (instance is None or not instance.is_system)
        ):
            raise ValidationError(
                {
                    "code": (
                        "CLUSTER_COMMITTEE is reserved for the per-branch "
                        "Cluster Committee roster."
                    )
                }
            )
        branch = attrs.get("branch", instance.branch if instance is not None else None)
        if code:
            qs = Ministry.objects.filter(code=code)
            if branch is not None:
                qs = qs.filter(branch=branch)
            else:
                qs = qs.filter(branch__isnull=True)
            if instance is not None:
                qs = qs.exclude(pk=instance.pk)
            if qs.exists():
                raise ValidationError(
                    {
                        "code": (
                            "A ministry with this code already exists for this "
                            "branch (or nationally if branch is empty)."
                        )
                    }
                )

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        # Extract ManyToMany field before saving
        support_coordinators = validated_data.pop("support_coordinators", [])

        # Create the ministry instance
        ministry = super().create(validated_data)

        # Set support_coordinators (ManyToMany must be set after save)
        if support_coordinators:
            ministry.support_coordinators.set(support_coordinators)

        # Sync coordinators to MinistryMember entries
        sync_coordinators_to_members(ministry)

        return ministry

    @transaction.atomic
    def update(self, instance, validated_data):
        # Extract ManyToMany field before saving
        support_coordinators = validated_data.pop("support_coordinators", None)

        # Update the ministry instance
        ministry = super().update(instance, validated_data)

        # Update support_coordinators if provided
        if support_coordinators is not None:
            ministry.support_coordinators.set(support_coordinators)

        # Sync coordinators to MinistryMember entries
        sync_coordinators_to_members(ministry)

        return ministry
