from decimal import Decimal, InvalidOperation

from rest_framework import serializers
from django.db import transaction
from django.utils import timezone

from core.datetime_utils import church_today
import logging

from apps.people.models import Person, Family, Journey, ModuleCoordinator
from apps.people.family_counts import FAMILY_MEMBER_ROLES
from apps.people.name_formatting import (
    PERSON_NAME_FIELDS,
    PROSPECT_NAME_FIELDS,
    apply_title_case_name_fields,
)
from apps.people.serializers import PersonSerializer
from apps.events.models import EventType
from apps.evangelism.models import Prospect
from apps.evangelism.services import (
    claim_unassigned_prospect_for_cluster,
    cluster_report_prospect_block_reason,
    create_invited_prospect_for_cluster,
    ensure_earliest_invite_date,
    find_duplicate_invited_prospects,
    mark_prospect_attended,
    prospect_belongs_to_cluster,
)
from apps.clusters.branch_membership import (
    clear_coordinator_if_invalid,
    ensure_coordinator_in_members,
    merge_cluster_member_ids,
    prune_members_not_matching_cluster_branch,
    remove_person_from_other_active_clusters,
    sync_member_branches_to_cluster,
)
from apps.clusters.coordinator_assignments import (
    prune_cluster_assistant_assignments_to_members,
    prune_cluster_reporter_assignments_to_members,
    sync_cluster_assistant_assignments,
    sync_cluster_reporter_assignments,
)
from apps.clusters.cords import (
    cords_summary_for_cluster,
    prune_cord_memberships_for_removed_cluster_members,
)
from apps.clusters.primary_membership import sync_primary_for_people
from .exceptions import DuplicateWeekReport
from .models import Cluster, ClusterWeeklyReport, ClusterComplianceNote

logger = logging.getLogger(__name__)


def _person_roster_name_fields(person):
    """Display-name fields used by the UI formatter (includes nickname)."""
    return {
        "first_name": person.first_name,
        "last_name": person.last_name,
        "middle_name": person.middle_name,
        "suffix": person.suffix,
        "nickname": person.nickname,
    }


class ClusterListSerializer(serializers.ModelSerializer):
    """Slim read-only serializer for paginated clusters directory."""

    coordinator = serializers.SerializerMethodField()
    member_count = serializers.IntegerField(read_only=True, default=0)
    visitor_count = serializers.IntegerField(read_only=True, default=0)
    family_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Cluster
        fields = [
            "id",
            "code",
            "name",
            "coordinator",
            "branch",
            "location",
            "meeting_schedule",
            "description",
            "is_active",
            "created_at",
            "member_count",
            "visitor_count",
            "family_count",
        ]

    def get_coordinator(self, obj):
        if obj.coordinator:
            return {
                "id": obj.coordinator.id,
                "first_name": obj.coordinator.first_name,
                "last_name": obj.coordinator.last_name,
                "username": obj.coordinator.username,
            }
        return None


class ClusterReportNewProspectSerializer(serializers.Serializer):
    """Write-only payload for creating an INVITED prospect on a cluster weekly report."""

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


class ClusterReportNewVisitorSerializer(serializers.Serializer):
    """Write-only payload for creating a VISITOR person on a cluster weekly report."""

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


class ClusterSerializer(serializers.ModelSerializer):
    coordinator = serializers.SerializerMethodField()
    coordinator_id = serializers.PrimaryKeyRelatedField(
        queryset=Person.objects.exclude(role="ADMIN"),
        source="coordinator",
        write_only=True,
        allow_null=True,
        required=False,
    )
    families = serializers.PrimaryKeyRelatedField(
        many=True, queryset=Family.objects.all()
    )
    members = serializers.PrimaryKeyRelatedField(
        many=True, queryset=Person.objects.exclude(role="ADMIN")
    )
    transfer_member_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        write_only=True,
        default=list,
        help_text=(
            "Deprecated. Immediate transfers are rejected — use "
            "POST /api/clusters/transfer-requests/ instead. Dual Add "
            "(omit this field) remains supported."
        ),
    )
    members_details = serializers.SerializerMethodField()
    families_details = serializers.SerializerMethodField()
    reporter_ids = serializers.SerializerMethodField()
    assistant_ids = serializers.SerializerMethodField()
    cords_summary = serializers.SerializerMethodField()

    class Meta:
        model = Cluster
        fields = [
            "id",
            "code",
            "name",
            "coordinator",
            "coordinator_id",
            "families",
            "members",
            "transfer_member_ids",
            "members_details",
            "families_details",
            "reporter_ids",
            "assistant_ids",
            "cords_summary",
            "branch",
            "location",
            "meeting_schedule",
            "description",
            "is_active",
            "created_at",
        ]
        read_only_fields = [
            "created_at",
            "members_details",
            "families_details",
            "reporter_ids",
            "assistant_ids",
            "cords_summary",
        ]

    def _person_photo_url(self, person):
        if not getattr(person, "photo", None):
            return None
        try:
            url = person.photo.url
        except ValueError:
            return None
        request = self.context.get("request")
        if request:
            return request.build_absolute_uri(url)
        return url

    def get_coordinator(self, obj):
        if obj.coordinator:
            return {
                "id": obj.coordinator.id,
                "first_name": obj.coordinator.first_name,
                "last_name": obj.coordinator.last_name,
                "username": obj.coordinator.username,
            }
        return None

    def get_reporter_ids(self, obj):
        reporter_map = self.context.get("cluster_reporter_ids_map")
        if reporter_map is not None:
            return reporter_map.get(obj.id, [])
        return list(
            ModuleCoordinator.objects.filter(
                module=ModuleCoordinator.ModuleType.CLUSTER,
                level=ModuleCoordinator.CoordinatorLevel.REPORTER,
                resource_id=obj.id,
            ).values_list("person_id", flat=True)
        )

    def get_assistant_ids(self, obj):
        assistant_map = self.context.get("cluster_assistant_ids_map")
        if assistant_map is not None:
            return assistant_map.get(obj.id, [])
        return list(
            ModuleCoordinator.objects.filter(
                module=ModuleCoordinator.ModuleType.CLUSTER,
                level=ModuleCoordinator.CoordinatorLevel.ASSISTANT_COORDINATOR,
                resource_id=obj.id,
            ).values_list("person_id", flat=True)
        )

    def get_cords_summary(self, obj):
        return cords_summary_for_cluster(obj)

    def _parse_person_id_list(self, field_name: str):
        """Parse a writable ID list from initial_data. None if field omitted."""
        if field_name not in self.initial_data:
            return None
        raw = self.initial_data.get(field_name)
        if raw is None:
            raw = []
        if not isinstance(raw, list):
            raise serializers.ValidationError(
                {field_name: "Expected a list of person IDs."}
            )
        ids: list[int] = []
        for item in raw:
            try:
                ids.append(int(item))
            except (TypeError, ValueError):
                raise serializers.ValidationError(
                    {field_name: f"Each {field_name} ID must be an integer."}
                )
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError(
                {field_name: f"Duplicate {field_name} are not allowed."}
            )
        return ids

    def _request_user(self):
        request = self.context.get("request")
        return getattr(request, "user", None) if request else None

    def _user_may_edit_cluster_leadership(self) -> bool:
        from apps.clusters.permissions import user_can_edit_cluster_leadership

        user = self._request_user()
        if not user or not getattr(user, "is_authenticated", False):
            return False
        # Create is already gated to admin/pastor/senior; allow leadership fields.
        if self.instance is None:
            return True
        return user_can_edit_cluster_leadership(user, self.instance)

    def validate(self, attrs):
        attrs = super().validate(attrs)

        request = self.context.get("request")
        user = getattr(request, "user", None) if request else None
        if user and getattr(user, "is_authenticated", False):
            from apps.clusters.permissions import can_pick_cluster_branch

            if not can_pick_cluster_branch(user):
                branch = attrs.get("branch", getattr(self.instance, "branch", None))
                branch_id = getattr(branch, "pk", branch)
                if branch_id and user.branch_id and int(branch_id) != int(user.branch_id):
                    raise serializers.ValidationError(
                        {"branch": "You can only manage clusters in your branch."}
                    )
                if self.instance is None and not branch_id and user.branch_id:
                    attrs["branch"] = user.branch

        transfer_raw = attrs.pop("transfer_member_ids", serializers.empty)
        if transfer_raw is serializers.empty:
            transfer_raw = self.initial_data.get("transfer_member_ids", serializers.empty)
        if transfer_raw is not serializers.empty:
            if transfer_raw is None:
                transfer_raw = []
            if not isinstance(transfer_raw, list):
                raise serializers.ValidationError(
                    {"transfer_member_ids": "Expected a list of person IDs."}
                )
            if len(transfer_raw) > 0:
                raise serializers.ValidationError(
                    {
                        "transfer_member_ids": (
                            "Immediate cluster transfers are no longer allowed. "
                            "Create a transfer request "
                            "(POST /api/clusters/transfer-requests/) for approval. "
                            "To keep dual membership, omit transfer_member_ids."
                        )
                    }
                )
        attrs["_transfer_member_ids"] = set()

        may_edit_leadership = self._user_may_edit_cluster_leadership()
        leadership_errors = {}

        # Assistants (and other non-leadership actors) cannot change leadership fields.
        if self.instance is not None and not may_edit_leadership:
            if "coordinator" in attrs:
                new_coord = attrs.get("coordinator")
                new_id = new_coord.id if new_coord else None
                if new_id != self.instance.coordinator_id:
                    leadership_errors["coordinator_id"] = (
                        "Only the cluster coordinator (or higher) can change "
                        "the named coordinator."
                    )
            if "assistant_ids" in self.initial_data:
                leadership_errors["assistant_ids"] = (
                    "Only the cluster coordinator (or higher) can change assistants."
                )
            if "reporter_ids" in self.initial_data:
                leadership_errors["reporter_ids"] = (
                    "Only the cluster coordinator (or higher) can change reporters."
                )
            if leadership_errors:
                raise serializers.ValidationError(leadership_errors)

        # Deactivate requires senior oversight (not named cluster coordinator).
        if (
            self.instance is not None
            and "is_active" in attrs
            and attrs["is_active"] is False
            and self.instance.is_active
        ):
            from apps.clusters.permissions import user_can_deactivate_cluster

            if not user_can_deactivate_cluster(user, self.instance):
                raise serializers.ValidationError(
                    {
                        "is_active": (
                            "Only a senior coordinator (or higher) can mark a "
                            "cluster inactive."
                        )
                    }
                )

        reporter_ids = self._parse_person_id_list("reporter_ids")
        assistant_ids = self._parse_person_id_list("assistant_ids")

        coordinator = attrs.get("coordinator", serializers.empty)
        if coordinator is serializers.empty:
            coordinator_id = (
                self.instance.coordinator_id if self.instance else None
            )
        else:
            coordinator_id = coordinator.id if coordinator else None

        members = attrs.get("members", serializers.empty)
        if members is serializers.empty:
            member_ids = (
                set(self.instance.members.values_list("id", flat=True))
                if self.instance
                else set()
            )
        else:
            member_ids = {m.id for m in members}

        # Coordinator is always treated as a member after save.
        if coordinator_id is not None:
            member_ids.add(coordinator_id)

        if reporter_ids is not None:
            if coordinator_id is not None and coordinator_id in reporter_ids:
                raise serializers.ValidationError(
                    {
                        "reporter_ids": (
                            "The cluster coordinator cannot also be a reporter."
                        )
                    }
                )
            invalid = [rid for rid in reporter_ids if rid not in member_ids]
            if invalid:
                raise serializers.ValidationError(
                    {
                        "reporter_ids": (
                            "Reporters must be cluster members. "
                            f"Invalid IDs: {invalid}"
                        )
                    }
                )
            existing_ids = set(
                Person.objects.filter(id__in=reporter_ids)
                .exclude(role="ADMIN")
                .values_list("id", flat=True)
            )
            missing = [rid for rid in reporter_ids if rid not in existing_ids]
            if missing:
                raise serializers.ValidationError(
                    {"reporter_ids": f"Unknown person IDs: {missing}"}
                )
            attrs["_reporter_ids"] = reporter_ids

        if assistant_ids is not None:
            if coordinator_id is not None and coordinator_id in assistant_ids:
                raise serializers.ValidationError(
                    {
                        "assistant_ids": (
                            "The cluster coordinator cannot also be an assistant."
                        )
                    }
                )
            invalid = [aid for aid in assistant_ids if aid not in member_ids]
            if invalid:
                raise serializers.ValidationError(
                    {
                        "assistant_ids": (
                            "Assistants must be cluster members. "
                            f"Invalid IDs: {invalid}"
                        )
                    }
                )
            existing_ids = set(
                Person.objects.filter(id__in=assistant_ids)
                .exclude(role="ADMIN")
                .values_list("id", flat=True)
            )
            missing = [aid for aid in assistant_ids if aid not in existing_ids]
            if missing:
                raise serializers.ValidationError(
                    {"assistant_ids": f"Unknown person IDs: {missing}"}
                )
            attrs["_assistant_ids"] = assistant_ids

        # Mutual exclusion between assistants and reporters when either is sent.
        effective_reporters = (
            set(reporter_ids)
            if reporter_ids is not None
            else set(self.get_reporter_ids(self.instance) if self.instance else [])
        )
        effective_assistants = (
            set(assistant_ids)
            if assistant_ids is not None
            else set(self.get_assistant_ids(self.instance) if self.instance else [])
        )
        overlap = effective_reporters & effective_assistants
        if overlap:
            raise serializers.ValidationError(
                {
                    "assistant_ids": (
                        "A person cannot be both an assistant and a reporter "
                        f"on the same cluster. Overlapping IDs: {sorted(overlap)}"
                    )
                }
            )

        return attrs

    def get_members_details(self, obj):
        """Roster for cluster browse (no email/phone/address)."""
        from apps.clusters.cords import active_cord_map_for_people

        people = list(obj.members.exclude(role="ADMIN"))
        cord_map = active_cord_map_for_people(
            [person.id for person in people], cluster_id=obj.id
        )

        rows = []
        for person in people:
            membership = cord_map.get(person.id)
            rows.append(
                {
                    "id": person.id,
                    **_person_roster_name_fields(person),
                    "role": person.role,
                    "status": person.status,
                    "photo": self._person_photo_url(person),
                    "cord_id": membership.cord_id if membership else None,
                    "cord_name": (
                        membership.cord.name if membership else None
                    ),
                }
            )
        return rows

    def get_families_details(self, obj):
        """Privacy-safe family roster (name + count only; no address/member PII)."""
        return [
            {
                "id": family.id,
                "name": family.name,
                "member_count": sum(
                    1
                    for member in family.members.all()
                    if member.role in FAMILY_MEMBER_ROLES
                ),
            }
            for family in obj.families.all()
        ]

    def _get_cluster_display_name(self, cluster):
        """Get cluster code, name, or fallback identifier"""
        if cluster.code:
            return cluster.code
        if cluster.name:
            return cluster.name
        return f"Cluster {cluster.id}"

    def _remove_added_members_from_inactive_clusters(self, active_cluster, added_member_ids):
        """When joining an active cluster, drop inactive cluster memberships (journeys preserved)."""
        if not active_cluster.is_active or not added_member_ids:
            return
        inactive_clusters = Cluster.objects.filter(
            is_active=False, members__id__in=added_member_ids
        ).distinct()
        for inactive in inactive_clusters:
            inactive.members.remove(*added_member_ids)

    def _create_membership_journeys(
        self,
        cluster,
        new_member_ids,
        old_member_ids=None,
        verified_by=None,
        previous_cluster_map=None,
        transfer_member_ids=None,
        transfer_from_map=None,
    ):
        """
        Create journey entries for cluster membership changes.

        Args:
            cluster: The Cluster instance
            new_member_ids: Set of member IDs that should be in the cluster
            old_member_ids: Set of previous member IDs (for transfer detection)
            verified_by: Person who made the change (from request context)
            previous_cluster_map: Dict mapping person_id to their previous cluster IDs
            transfer_member_ids: Person IDs explicitly transferred (left other clusters)
            transfer_from_map: person_id -> list of Cluster instances left on transfer
        """
        if old_member_ids is None:
            old_member_ids = set()
        if previous_cluster_map is None:
            previous_cluster_map = {}
        if transfer_member_ids is None:
            transfer_member_ids = set()
        if transfer_from_map is None:
            transfer_from_map = {}

        cluster_display = self._get_cluster_display_name(cluster)
        today = church_today()
        journeys_to_create = []

        # Find new members (added)
        added_member_ids = new_member_ids - old_member_ids

        if added_member_ids and cluster.is_active:
            self._remove_added_members_from_inactive_clusters(
                cluster, list(added_member_ids)
            )

        # Create journeys for new members (do not delete past "Added to cluster" rows when someone leaves)
        if added_member_ids:
            new_members = Person.objects.filter(id__in=added_member_ids)

            for person in new_members:
                title = f"Added to cluster: {cluster_display}"
                if person.id in transfer_member_ids:
                    left_clusters = transfer_from_map.get(person.id) or []
                    if not left_clusters:
                        prev_ids = previous_cluster_map.get(person.id, set()) - {
                            cluster.id
                        }
                        if prev_ids:
                            left_clusters = list(
                                Cluster.objects.filter(id__in=prev_ids)
                            )
                    if left_clusters:
                        labels = ", ".join(
                            self._get_cluster_display_name(c) for c in left_clusters
                        )
                        description = f"Transferred from {labels}."
                    else:
                        description = "Transferred from another cluster."
                else:
                    description = "Added to this cluster."

                # Do not de-dupe by same title+date: past rows are kept when someone leaves, so
                # re-joining the same cluster the same day must still create a new journey.
                journeys_to_create.append(
                    Journey(
                        user=person,
                        title=title,
                        date=today,
                        type="CLUSTER",
                        description=description,
                        verified_by=verified_by,
                    )
                )

        if journeys_to_create:
            try:
                with transaction.atomic():
                    Journey.objects.bulk_create(journeys_to_create)
                logger.info(
                    f"Created {len(journeys_to_create)} membership journeys for cluster {cluster.id}"
                )
            except Exception as e:
                logger.error(
                    f"Error creating membership journeys for cluster {cluster.id}: {str(e)}",
                    exc_info=True,
                )
                # Don't raise - allow cluster update to succeed even if journey creation fails

    def _collect_family_member_ids(self, families) -> set[int]:
        family_member_ids: set[int] = set()
        for family in families:
            family_member_ids.update(family.members.values_list("id", flat=True))
        return family_member_ids

    def _apply_transfers_and_journeys(
        self,
        instance,
        final_member_ids,
        old_member_ids,
        verified_by,
        transfer_member_ids,
        previous_cluster_map=None,
    ):
        """Remove transfer targets from other active clusters, then write journeys."""
        transfer_ids = set(transfer_member_ids or ()) & set(final_member_ids)
        transfer_from_map = {}
        if transfer_ids:
            # Capture other memberships before removal for people not in previous_cluster_map.
            if previous_cluster_map is None:
                previous_cluster_map = {}
            missing = transfer_ids - set(previous_cluster_map.keys())
            if missing:
                for person in Person.objects.filter(id__in=missing).prefetch_related(
                    "clusters"
                ):
                    previous_cluster_map[person.id] = set(
                        person.clusters.values_list("id", flat=True)
                    )
            transfer_from_map = remove_person_from_other_active_clusters(
                instance, transfer_ids
            )

        if final_member_ids != old_member_ids:
            self._create_membership_journeys(
                instance,
                final_member_ids,
                old_member_ids,
                verified_by,
                previous_cluster_map or {},
                transfer_ids,
                transfer_from_map,
            )

    def create(self, validated_data):
        families = validated_data.pop("families", [])
        members = validated_data.pop("members", [])
        reporter_ids = validated_data.pop("_reporter_ids", None)
        assistant_ids = validated_data.pop("_assistant_ids", None)
        transfer_member_ids = validated_data.pop("_transfer_member_ids", set())

        # Get request user for verified_by
        request = self.context.get("request")
        verified_by = request.user if request and hasattr(request, "user") else None

        # Create the cluster instance
        instance = super().create(validated_data)

        # Set families first
        instance.families.set(families)

        # Track old memberships (empty for create)
        old_member_ids = set()

        family_member_ids = self._collect_family_member_ids(families)
        user_member_ids = {member.id for member in members}
        all_member_ids = merge_cluster_member_ids(
            instance, user_member_ids, family_member_ids
        )
        instance.members.set(all_member_ids)

        instance.refresh_from_db()
        sync_member_branches_to_cluster(instance, all_member_ids)
        prune_members_not_matching_cluster_branch(instance)
        clear_coordinator_if_invalid(instance)
        instance.refresh_from_db()
        ensure_coordinator_in_members(instance)
        instance.refresh_from_db()

        # Create journeys for initial members
        final_member_ids = set(instance.members.values_list("id", flat=True))
        if final_member_ids:
            previous_cluster_map = {}
            for person in Person.objects.filter(
                id__in=final_member_ids
            ).prefetch_related("clusters"):
                # After set, includes this cluster; capture all for transfer labeling.
                previous_cluster_map[person.id] = set(
                    person.clusters.exclude(id=instance.id).values_list("id", flat=True)
                )
            self._apply_transfers_and_journeys(
                instance,
                final_member_ids,
                old_member_ids,
                verified_by,
                transfer_member_ids,
                previous_cluster_map,
            )

        if assistant_ids is not None:
            sync_cluster_assistant_assignments(instance, assistant_ids)
        if reporter_ids is not None:
            sync_cluster_reporter_assignments(instance, reporter_ids)
        prune_cluster_assistant_assignments_to_members(instance, final_member_ids)
        prune_cluster_reporter_assignments_to_members(instance, final_member_ids)
        prune_cord_memberships_for_removed_cluster_members(instance)
        sync_primary_for_people(final_member_ids)

        return instance

    def update(self, instance, validated_data):
        families = validated_data.pop("families", None)
        members = validated_data.pop("members", None)
        reporter_ids = validated_data.pop("_reporter_ids", serializers.empty)
        assistant_ids = validated_data.pop("_assistant_ids", serializers.empty)
        transfer_member_ids = validated_data.pop("_transfer_member_ids", set())

        # Get request user for verified_by
        request = self.context.get("request")
        verified_by = request.user if request and hasattr(request, "user") else None

        # Capture previous memberships before any changes
        old_member_ids = set(instance.members.values_list("id", flat=True))

        # Capture previous cluster memberships for current + incoming members
        previous_cluster_map = {}
        capture_ids = set(old_member_ids)
        if members is not None:
            capture_ids |= {member.id for member in members}
        if capture_ids:
            for person in Person.objects.filter(id__in=capture_ids).prefetch_related(
                "clusters"
            ):
                previous_cluster_map[person.id] = set(
                    person.clusters.values_list("id", flat=True)
                )

        # Update other fields first
        instance = super().update(instance, validated_data)

        # Update families if provided
        if families is not None:
            instance.families.set(families)

        current_families = list(instance.families.all())
        family_member_ids = self._collect_family_member_ids(current_families)

        # Update members if provided
        all_member_ids: set[int] = set()
        if members is not None:
            user_member_ids = {member.id for member in members}
            all_member_ids = merge_cluster_member_ids(
                instance, user_member_ids, family_member_ids
            )
            instance.members.set(all_member_ids)
        else:
            # If members not provided, ensure eligible family members are included
            if family_member_ids:
                existing_member_ids = set(instance.members.values_list("id", flat=True))
                all_member_ids = merge_cluster_member_ids(
                    instance, existing_member_ids, family_member_ids
                )
                instance.members.set(all_member_ids)
            else:
                all_member_ids = set(instance.members.values_list("id", flat=True))

        # Refresh to get final member list
        instance.refresh_from_db()
        if members is not None:
            sync_member_branches_to_cluster(instance, all_member_ids)
        prune_members_not_matching_cluster_branch(instance)
        clear_coordinator_if_invalid(instance)
        instance.refresh_from_db()
        ensure_coordinator_in_members(instance)
        instance.refresh_from_db()
        new_member_ids = set(instance.members.values_list("id", flat=True))

        self._apply_transfers_and_journeys(
            instance,
            new_member_ids,
            old_member_ids,
            verified_by,
            transfer_member_ids,
            previous_cluster_map,
        )

        if assistant_ids is not serializers.empty:
            sync_cluster_assistant_assignments(instance, assistant_ids)
        if reporter_ids is not serializers.empty:
            sync_cluster_reporter_assignments(instance, reporter_ids)
        prune_cluster_assistant_assignments_to_members(instance, new_member_ids)
        prune_cluster_reporter_assignments_to_members(instance, new_member_ids)
        prune_cord_memberships_for_removed_cluster_members(instance)
        # Sync primary for current roster and anyone who left this cluster.
        sync_primary_for_people(new_member_ids | old_member_ids)

        return instance


class ClusterWeeklyReportSerializer(serializers.ModelSerializer):
    submitted_by_details = serializers.SerializerMethodField()
    cluster_name = serializers.CharField(source="cluster.name", read_only=True)
    cluster_code = serializers.CharField(
        source="cluster.code", read_only=True, allow_null=True
    )
    members_attended = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Person.objects.filter(role__in=["MEMBER", "PASTOR"]),
        required=False,
    )
    offerings = serializers.DecimalField(
        max_digits=10,
        decimal_places=2,
        required=False,
        allow_null=True,
    )
    visitors_attended = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Person.objects.filter(role="VISITOR").exclude(role="ADMIN"),
        required=False,
    )
    prospects_invited = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Prospect.objects.all(),
        required=False,
    )
    new_prospects = ClusterReportNewProspectSerializer(
        many=True, required=False, write_only=True
    )
    new_visitors = ClusterReportNewVisitorSerializer(
        many=True, required=False, write_only=True
    )
    prospects_attended = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Prospect.objects.all(),
        required=False,
        write_only=True,
    )
    # Read-only fields with full person details
    members_attended_details = serializers.SerializerMethodField()
    visitors_attended_details = serializers.SerializerMethodField()
    prospects_invited_details = serializers.SerializerMethodField()
    # Computed properties for backward compatibility
    members_present = serializers.IntegerField(read_only=True)
    visitors_present = serializers.IntegerField(read_only=True)
    prospects_invited_count = serializers.IntegerField(read_only=True)
    member_attendance_rate = serializers.FloatField(read_only=True)

    class Meta:
        model = ClusterWeeklyReport
        fields = [
            "id",
            "cluster",
            "cluster_name",
            "cluster_code",
            "year",
            "week_number",
            "meeting_date",
            "members_attended",
            "visitors_attended",
            "prospects_invited",
            "new_prospects",
            "new_visitors",
            "prospects_attended",
            "members_attended_details",
            "visitors_attended_details",
            "prospects_invited_details",
            "members_present",
            "visitors_present",
            "prospects_invited_count",
            "member_attendance_rate",
            "gathering_type",
            "cancelled",
            "cancellation_reason",
            "activities_held",
            "prayer_requests",
            "testimonies",
            "offerings",
            "highlights",
            "lowlights",
            "submitted_by",
            "submitted_by_details",
            "submitted_at",
            "updated_at",
        ]
        read_only_fields = [
            "submitted_by",
            "submitted_at",
            "updated_at",
            "members_present",
            "visitors_present",
            "prospects_invited_count",
            "member_attendance_rate",
        ]

    def get_unique_together_validators(self):
        # Duplicate cluster/year/week is a 409 from validate(), not DRF's unique-set 400.
        return []

    def get_submitted_by_details(self, obj):
        if obj.submitted_by:
            return {
                "id": obj.submitted_by.id,
                "first_name": obj.submitted_by.first_name,
                "last_name": obj.submitted_by.last_name,
                "username": obj.submitted_by.username,
            }
        return None

    def get_members_attended_details(self, obj):
        return [
            {
                "id": person.id,
                **_person_roster_name_fields(person),
                "username": person.username,
                "role": person.role,
                "status": person.status,
            }
            for person in obj.members_attended.exclude(role="ADMIN")
        ]

    @staticmethod
    def _coerce_blank_offerings(data):
        """Treat missing/blank offerings as 0 so an empty form field is valid."""
        if not hasattr(data, "get") or "offerings" not in data:
            return data
        raw = data.get("offerings")
        if raw is None or (isinstance(raw, str) and raw.strip() == ""):
            if hasattr(data, "copy"):
                data = data.copy()
            else:
                data = dict(data)
            data["offerings"] = "0"
        return data

    def to_internal_value(self, data):
        return super().to_internal_value(self._coerce_blank_offerings(data))

    def validate_offerings(self, value):
        if value is None:
            return 0
        return value

    def get_visitors_attended_details(self, obj):
        return [
            {
                "id": person.id,
                **_person_roster_name_fields(person),
                "username": person.username,
                "role": person.role,
                "status": person.status,
            }
            for person in obj.visitors_attended.exclude(role="ADMIN")
        ]

    _CANCELLED_ATTENDANCE_FIELDS = (
        "members_attended",
        "visitors_attended",
        "prospects_invited",
        "new_prospects",
        "new_visitors",
        "prospects_attended",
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
        offerings = attrs.get("offerings", serializers.empty)
        if offerings is not serializers.empty and offerings is not None:
            try:
                amount = Decimal(offerings)
            except (InvalidOperation, TypeError, ValueError):
                amount = None
            if amount is not None and amount > 0:
                errors["offerings"] = (
                    "Offerings must be 0 when the gathering is cancelled."
                )
        if errors:
            raise serializers.ValidationError(errors)

        attrs["cancelled"] = True
        attrs["cancellation_reason"] = reason
        attrs["gathering_type"] = None
        attrs["offerings"] = Decimal("0")
        return attrs

    def _clear_cancelled_attendance(self, report):
        if not report.cancelled:
            return
        report.members_attended.clear()
        report.visitors_attended.clear()
        report.prospects_invited.clear()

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

    def validate(self, attrs):
        attrs = super().validate(attrs)
        cluster = attrs.get("cluster") or getattr(self.instance, "cluster", None)
        year = attrs.get("year")
        if year is None:
            year = getattr(self.instance, "year", None)
        week_number = attrs.get("week_number")
        if week_number is None:
            week_number = getattr(self.instance, "week_number", None)
        meeting_date = attrs.get("meeting_date") or getattr(
            self.instance, "meeting_date", None
        )

        if cluster is not None and year is not None and week_number is not None:
            existing = ClusterWeeklyReport.objects.filter(
                cluster=cluster, year=year, week_number=week_number
            )
            if self.instance is not None:
                existing = existing.exclude(pk=self.instance.pk)
            if existing.exists():
                code = (getattr(cluster, "code", None) or "").strip()
                name = (getattr(cluster, "name", None) or "").strip()
                if code and name:
                    cluster_label = f"{code} - {name}"
                else:
                    cluster_label = code or name or "this cluster"
                raise DuplicateWeekReport(
                    detail=(
                        f"A weekly report for {cluster_label}, week {week_number} "
                        f"({year}) already exists. Choose a different week."
                    )
                )

        if self._is_cancelled(attrs):
            attrs = self._apply_cancelled_rules(attrs)
            attrs["_meeting_date_for_prospects"] = meeting_date
            return attrs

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

        new_prospects = attrs.get("new_prospects") or []
        prospects_attended = attrs.get("prospects_attended") or []
        prospects_invited = attrs.get("prospects_invited", serializers.empty)

        if prospects_invited is serializers.empty and self.instance is not None:
            invited_ids = set(
                self.instance.prospects_invited.values_list("id", flat=True)
            )
        elif prospects_invited is serializers.empty:
            invited_ids = set()
        else:
            invited_ids = {p.pk for p in prospects_invited}

        attended_ids = {p.pk for p in prospects_attended}
        overlap = invited_ids & attended_ids
        if overlap:
            raise serializers.ValidationError(
                {
                    "prospects_attended": (
                        "A prospect cannot be both invited and attended on the same report. "
                        f"Conflicting prospect ids: {sorted(overlap)}"
                    )
                }
            )

        if cluster and new_prospects:
            for idx, payload in enumerate(new_prospects):
                duplicates = find_duplicate_invited_prospects(
                    cluster,
                    payload.get("first_name", ""),
                    payload.get("last_name", ""),
                    contact_info=payload.get("contact_info", ""),
                    facebook_name=payload.get("facebook_name", ""),
                )
                if duplicates:
                    raise serializers.ValidationError(
                        {
                            "new_prospects": {
                                idx: {
                                    "non_field_errors": [
                                        "A similar invited prospect already exists for this cluster. "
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

        if cluster and prospects_invited is not serializers.empty:
            for prospect in prospects_invited:
                reason = cluster_report_prospect_block_reason(prospect, cluster)
                if reason:
                    raise serializers.ValidationError({"prospects_invited": reason})

        if cluster and prospects_attended:
            for prospect in prospects_attended:
                reason = cluster_report_prospect_block_reason(prospect, cluster)
                if reason:
                    raise serializers.ValidationError({"prospects_attended": reason})
                if prospect.is_dropped_off:
                    raise serializers.ValidationError(
                        {
                            "prospects_attended": (
                                f"Prospect {prospect.pk} is dropped off and cannot be marked attended."
                            )
                        }
                    )
                person = prospect.person
                is_invited = prospect.pipeline_stage == Prospect.PipelineStage.INVITED
                is_linked_visitor = bool(
                    person and person.role == "VISITOR"
                )
                if not is_invited and not is_linked_visitor:
                    raise serializers.ValidationError(
                        {
                            "prospects_attended": (
                                f"Prospect {prospect.pk} cannot be marked attended "
                                "(must be INVITED or a linked visitor)."
                            )
                        }
                    )

        attrs["_meeting_date_for_prospects"] = meeting_date
        return attrs

    def _create_new_prospects(self, cluster, meeting_date, new_prospects_data):
        created = []
        for payload in new_prospects_data:
            invite_date = payload.get("date_first_invited") or meeting_date
            prospect = create_invited_prospect_for_cluster(
                cluster,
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
            created.append(prospect)
        return created

    def _create_new_visitors(self, cluster, meeting_date, new_visitors_data):
        created = []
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
            if cluster.branch_id:
                person_data["branch"] = cluster.branch_id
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

    def _claim_invited_prospects(self, cluster, prospects):
        for prospect in prospects:
            claim_unassigned_prospect_for_cluster(prospect, cluster)

    def _promote_prospects_attended(self, cluster, meeting_date, prospects_attended):
        promoted_people = []
        for prospect in prospects_attended:
            claim_unassigned_prospect_for_cluster(prospect, cluster)
            if not prospect_belongs_to_cluster(prospect, cluster):
                continue
            mark_prospect_attended(
                prospect,
                activity_date=meeting_date or church_today(),
            )
            prospect.refresh_from_db()
            if prospect.person_id:
                promoted_people.append(prospect.person)
        return promoted_people

    @transaction.atomic
    def create(self, validated_data):
        new_prospects_data = validated_data.pop("new_prospects", [])
        new_visitors_data = validated_data.pop("new_visitors", [])
        prospects_attended = validated_data.pop("prospects_attended", [])
        meeting_date = validated_data.pop(
            "_meeting_date_for_prospects", validated_data.get("meeting_date")
        )
        prospects_invited = validated_data.pop("prospects_invited", [])
        members_attended = validated_data.pop("members_attended", [])
        visitors_attended = validated_data.pop("visitors_attended", [])

        if validated_data.get("cancelled"):
            new_prospects_data = []
            new_visitors_data = []
            prospects_attended = []
            prospects_invited = []
            members_attended = []
            visitors_attended = []

        cluster = validated_data["cluster"]
        created_prospects = self._create_new_prospects(
            cluster, meeting_date, new_prospects_data
        )
        created_visitors = self._create_new_visitors(
            cluster, meeting_date, new_visitors_data
        )
        promoted_people = self._promote_prospects_attended(
            cluster, meeting_date, prospects_attended
        )

        report = ClusterWeeklyReport.objects.create(**validated_data)
        if members_attended:
            report.members_attended.set(members_attended)

        visitor_set = (
            list(visitors_attended) + created_visitors + promoted_people
        )
        # Deduplicate by pk while preserving order
        seen = set()
        unique_visitors = []
        for person in visitor_set:
            if person.pk not in seen:
                seen.add(person.pk)
                unique_visitors.append(person)
        if unique_visitors:
            report.visitors_attended.set(unique_visitors)

        invited_set = list(prospects_invited) + created_prospects
        # Remove any that were also promoted this submit
        promoted_prospect_ids = {p.pk for p in prospects_attended}
        invited_set = [p for p in invited_set if p.pk not in promoted_prospect_ids]
        self._claim_invited_prospects(cluster, prospects_invited)
        for prospect in invited_set:
            ensure_earliest_invite_date(prospect, meeting_date)
        if invited_set:
            report.prospects_invited.set(invited_set)

        if not validated_data.get("cancelled") and meeting_date:
            from apps.evangelism.visitor_follow_up import bump_activity_from_report_links

            bump_activity_from_report_links(
                invited_prospects=invited_set,
                attended_people=unique_visitors,
                activity_date=meeting_date,
            )

        self._clear_cancelled_attendance(report)
        return report

    @transaction.atomic
    def update(self, instance, validated_data):
        new_prospects_data = validated_data.pop("new_prospects", None)
        new_visitors_data = validated_data.pop("new_visitors", None)
        prospects_attended = validated_data.pop("prospects_attended", None)
        meeting_date = validated_data.pop(
            "_meeting_date_for_prospects",
            validated_data.get("meeting_date", instance.meeting_date),
        )
        prospects_invited = validated_data.pop("prospects_invited", serializers.empty)
        members_attended = validated_data.pop("members_attended", serializers.empty)
        visitors_attended = validated_data.pop("visitors_attended", serializers.empty)

        cancelled = bool(validated_data.get("cancelled", instance.cancelled))
        if cancelled:
            new_prospects_data = None
            new_visitors_data = None
            prospects_attended = None
            prospects_invited = serializers.empty
            members_attended = serializers.empty
            visitors_attended = serializers.empty

        cluster = validated_data.get("cluster", instance.cluster)

        created_prospects = []
        if new_prospects_data:
            created_prospects = self._create_new_prospects(
                cluster, meeting_date, new_prospects_data
            )

        created_visitors = []
        if new_visitors_data:
            created_visitors = self._create_new_visitors(
                cluster, meeting_date, new_visitors_data
            )

        promoted_people = []
        if prospects_attended:
            promoted_people = self._promote_prospects_attended(
                cluster, meeting_date, prospects_attended
            )

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()

        if members_attended is not serializers.empty:
            instance.members_attended.set(members_attended)

        if (
            visitors_attended is not serializers.empty
            or created_visitors
            or promoted_people
        ):
            if visitors_attended is serializers.empty:
                current = list(instance.visitors_attended.all())
            else:
                current = list(visitors_attended)
            visitor_set = current + created_visitors + promoted_people
            seen = set()
            unique_visitors = []
            for person in visitor_set:
                if person.pk not in seen:
                    seen.add(person.pk)
                    unique_visitors.append(person)
            instance.visitors_attended.set(unique_visitors)

        if prospects_invited is not serializers.empty or created_prospects:
            if prospects_invited is serializers.empty:
                current_invited = list(instance.prospects_invited.all())
            else:
                current_invited = list(prospects_invited)
            invited_set = current_invited + created_prospects
            promoted_prospect_ids = (
                {p.pk for p in prospects_attended} if prospects_attended else set()
            )
            invited_set = [p for p in invited_set if p.pk not in promoted_prospect_ids]
            if prospects_invited is not serializers.empty:
                self._claim_invited_prospects(cluster, prospects_invited)
            for prospect in invited_set:
                ensure_earliest_invite_date(prospect, meeting_date)
            # Unlink only — never delete Prospect rows
            instance.prospects_invited.set(invited_set)

        if not cancelled and meeting_date:
            from apps.evangelism.visitor_follow_up import bump_activity_from_report_links

            bump_activity_from_report_links(
                invited_prospects=list(instance.prospects_invited.all()),
                attended_people=list(instance.visitors_attended.all()),
                activity_date=meeting_date,
            )

        self._clear_cancelled_attendance(instance)
        return instance


class ClusterComplianceNoteSerializer(serializers.ModelSerializer):
    created_by = serializers.SerializerMethodField()

    class Meta:
        model = ClusterComplianceNote
        fields = [
            "id",
            "cluster",
            "note",
            "created_by",
            "created_at",
            "updated_at",
            "period_start",
            "period_end",
        ]
        read_only_fields = ["created_at", "updated_at"]

    def get_created_by(self, obj):
        if obj.created_by:
            return {
                "id": obj.created_by.id,
                "first_name": obj.created_by.first_name,
                "last_name": obj.created_by.last_name,
                "username": obj.created_by.username,
            }
        return None


class CancelledComplianceWeekSerializer(serializers.Serializer):
    week = serializers.IntegerField()
    reason = serializers.CharField(allow_blank=True)
    group = serializers.CharField(allow_null=True, allow_blank=True, required=False)


class ClusterComplianceSerializer(serializers.Serializer):
    cluster = ClusterSerializer(read_only=True)
    status = serializers.CharField()
    reports_submitted = serializers.IntegerField()
    reports_expected = serializers.IntegerField()
    compliance_rate = serializers.FloatField()
    missing_weeks = serializers.ListField(child=serializers.IntegerField())
    cancelled_weeks = CancelledComplianceWeekSerializer(many=True)
    last_report_date = serializers.DateField(allow_null=True)
    days_since_last_report = serializers.IntegerField(allow_null=True)
    consecutive_missing_weeks = serializers.IntegerField()
    trend = serializers.CharField(allow_null=True)
    compliance_notes = ClusterComplianceNoteSerializer(many=True, read_only=True)


class ComplianceSummarySerializer(serializers.Serializer):
    total_clusters = serializers.IntegerField()
    compliant_clusters = serializers.IntegerField()
    non_compliant_clusters = serializers.IntegerField()
    partial_compliant_clusters = serializers.IntegerField()
    compliance_rate = serializers.FloatField()
    period = serializers.DictField()


class ClusterStatusTallySerializer(serializers.Serializer):
    year = serializers.IntegerField()
    as_of = serializers.DateField()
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
        choices=["cluster", "unassigned", "cord", "uncorded", "total"]
    )
    active_count = serializers.IntegerField()
    semiactive_count = serializers.IntegerField()
    inactive_count = serializers.IntegerField()
    dormant_count = serializers.IntegerField()
    fallaway_count = serializers.IntegerField()
    deceased_count = serializers.IntegerField()
    members_count = serializers.IntegerField()


class ClusterStatusTallyDetailSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    display_name = serializers.CharField()
    first_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    middle_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    last_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    suffix = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    nickname = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    username = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    role = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    status = serializers.CharField()
    family_names = serializers.ListField(
        child=serializers.CharField(),
        required=False,
        allow_empty=True,
    )
    from_status = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    to_status = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    changed_at = serializers.DateTimeField(required=False, allow_null=True)
    source = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    in_window = serializers.BooleanField()
