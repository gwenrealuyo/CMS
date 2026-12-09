"""Duty scheduling endpoints: duties, assignments, exceptions, positions, swaps."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta

from django.db import transaction
from django.db.models import Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.authentication.permissions import IsAuthenticatedAndNotVisitor
from apps.events.models import Event
from core.datetime_utils import get_church_timezone

from .access import (
    apply_ministry_visibility_for_retrieve,
    user_can_manage_ministry_members,
    user_has_ministries_write,
)
from .models import (
    ACTIVE_ASSIGNMENT_STATUSES,
    DutyAssignment,
    DutyAssignmentStatus,
    DutyException,
    DutySwapRequest,
    MemberBlackout,
    Ministry,
    MinistryDuty,
    MinistryMember,
    MinistryPosition,
    SwapRequestStatus,
)
from .schedule_serializers import (
    DutyAssignmentSerializer,
    DutyExceptionSerializer,
    DutySwapRequestSerializer,
    GenerateDutiesSerializer,
    MemberBlackoutSerializer,
    MinistryDutySerializer,
    MinistryPositionSerializer,
    RandomAssignSerializer,
    RandomFillSerializer,
    RespondSerializer,
    validate_replacement,
)
from .services.scheduling import (
    availability_for_duty,
    commit_random_proposals,
    generate_duties_from_event,
    propose_random_assign_duties,
    propose_random_fill_duty,
    random_assign_duties,
    random_fill_duty,
    warnings_for_assignment,
)
from .views import branch_scoped_ministries


def _parse_date(value):
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError({"date": f"Invalid date: {value}"})


def _day_start(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=get_church_timezone())


def schedulable_ministries(user):
    """Ministries whose duty schedule the user may view."""
    scoped = apply_ministry_visibility_for_retrieve(branch_scoped_ministries(user), user)
    if user.role in ("ADMIN", "PASTOR") or user_has_ministries_write(user):
        return scoped
    return scoped.filter(
        Q(primary_coordinator=user)
        | Q(support_coordinators=user)
        | Q(memberships__member=user, memberships__is_active=True)
    ).distinct()


def managed_ministry_ids(user):
    return [
        m.pk
        for m in schedulable_ministries(user).prefetch_related("support_coordinators")
        if user_can_manage_ministry_members(user, m)
    ]


def _assert_can_schedule(user, ministry: Ministry) -> None:
    if not user_can_manage_ministry_members(user, ministry):
        raise PermissionDenied("You do not have permission to schedule this ministry.")


def _resolve_exception_member(request, data_member):
    """Self by default; coordinators may target a roster member."""
    user = request.user
    if data_member is None or data_member.pk == user.pk:
        return user
    memberships = MinistryMember.objects.filter(
        member=data_member, is_active=True, ministry_id__in=managed_ministry_ids(user)
    )
    if not memberships.exists():
        raise PermissionDenied(
            "You can only set exceptions for members on ministries you schedule."
        )
    return data_member


_ASSIGNMENT_SELECT = (
    "duty",
    "duty__ministry",
    "duty__event",
    "duty__position",
    "member",
)


class MinistryDutyViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticatedAndNotVisitor]
    serializer_class = MinistryDutySerializer

    def get_queryset(self):
        user = self.request.user
        ministry_ids = schedulable_ministries(user).values_list("pk", flat=True)
        qs = (
            MinistryDuty.objects.filter(ministry_id__in=ministry_ids)
            .select_related("ministry", "event", "position")
            .prefetch_related(
                Prefetch(
                    "assignments",
                    queryset=DutyAssignment.objects.select_related(*_ASSIGNMENT_SELECT),
                )
            )
        )
        params = self.request.query_params
        if params.get("ministry"):
            qs = qs.filter(ministry_id=params["ministry"])
        if params.get("event"):
            qs = qs.filter(event_id=params["event"])
        date_from = _parse_date(params.get("date_from"))
        date_to = _parse_date(params.get("date_to"))
        if date_from:
            qs = qs.filter(release_time__gte=_day_start(date_from))
        if date_to:
            qs = qs.filter(call_time__lt=_day_start(date_to + timedelta(days=1)))
        return qs.order_by("call_time")

    def perform_create(self, serializer):
        _assert_can_schedule(self.request.user, serializer.validated_data["ministry"])
        serializer.save(created_by=self.request.user)

    def perform_update(self, serializer):
        _assert_can_schedule(self.request.user, serializer.instance.ministry)
        serializer.save()

    def perform_destroy(self, instance):
        _assert_can_schedule(self.request.user, instance.ministry)
        instance.delete()

    @action(detail=False, methods=["post"])
    def generate(self, request):
        payload = GenerateDutiesSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        ministry = get_object_or_404(
            schedulable_ministries(request.user), pk=data["ministry"]
        )
        _assert_can_schedule(request.user, ministry)
        event = get_object_or_404(Event, pk=data["event"])
        position = None
        if data.get("position_id"):
            position = get_object_or_404(
                MinistryPosition, pk=data["position_id"], ministry=ministry
            )
        created = generate_duties_from_event(
            ministry,
            event,
            start=_day_start(data["start_date"]),
            end=_day_start(data["end_date"] + timedelta(days=1)),
            created_by=request.user,
            slots_needed=data["slots_needed"],
            position=position,
            call_clock=data.get("call_time"),
            release_clock=data.get("release_time"),
        )
        out = MinistryDutySerializer(
            created, many=True, context=self.get_serializer_context()
        ).data
        return Response(
            {"created": len(created), "duties": out}, status=status.HTTP_201_CREATED
        )

    def _random_result_response(self, result):
        return Response(
            {
                "assigned": result["assigned"],
                "duties_touched": result["duties_touched"],
                "unfilled_slots": result["unfilled_slots"],
                "skipped_duties": result["skipped_duties"],
                "preview": bool(result.get("preview")),
                "proposals": result.get("proposals") or [],
                "skipped_proposals": result.get("skipped_proposals", 0),
                "assignments": DutyAssignmentSerializer(
                    result.get("assignments") or [],
                    many=True,
                    context=self.get_serializer_context(),
                ).data,
            }
        )

    @action(detail=False, methods=["post"], url_path="random-assign")
    def random_assign(self, request):
        payload = RandomAssignSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        ministry = get_object_or_404(
            schedulable_ministries(request.user), pk=data["ministry"]
        )
        _assert_can_schedule(request.user, ministry)
        start = _day_start(data["start_date"])
        end = _day_start(data["end_date"] + timedelta(days=1))
        if data.get("preview"):
            result = propose_random_assign_duties(ministry, start, end)
        elif data.get("proposals") is not None:
            result = commit_random_proposals(
                ministry, data["proposals"], assigned_by=request.user
            )
        else:
            result = random_assign_duties(
                ministry, start, end, assigned_by=request.user
            )
        return self._random_result_response(result)

    @action(detail=True, methods=["post"], url_path="random-fill")
    def random_fill(self, request, pk=None):
        duty = self.get_object()
        _assert_can_schedule(request.user, duty.ministry)
        payload = RandomFillSerializer(data=request.data or {})
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        if data.get("preview"):
            result = propose_random_fill_duty(duty)
        elif data.get("proposals") is not None:
            result = commit_random_proposals(
                duty.ministry, data["proposals"], assigned_by=request.user
            )
        else:
            result = random_fill_duty(duty, assigned_by=request.user)
        return self._random_result_response(result)

    @action(detail=True, methods=["get"])
    def availability(self, request, pk=None):
        duty = self.get_object()
        _assert_can_schedule(request.user, duty.ministry)
        return Response(availability_for_duty(duty))


class DutyAssignmentViewSet(
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    mixins.ListModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = [IsAuthenticatedAndNotVisitor]
    serializer_class = DutyAssignmentSerializer

    def get_queryset(self):
        user = self.request.user
        ministry_ids = schedulable_ministries(user).values_list("pk", flat=True)
        qs = DutyAssignment.objects.filter(
            Q(duty__ministry_id__in=ministry_ids) | Q(member=user)
        ).select_related(*_ASSIGNMENT_SELECT)
        params = self.request.query_params
        if params.get("duty"):
            qs = qs.filter(duty_id=params["duty"])
        if params.get("member"):
            qs = qs.filter(member_id=params["member"])
        return qs.distinct().order_by("call_time")

    def perform_create(self, serializer):
        duty = serializer.validated_data["duty"]
        if not schedulable_ministries(self.request.user).filter(
            pk=duty.ministry_id
        ).exists():
            raise PermissionDenied("You do not have access to this ministry.")
        _assert_can_schedule(self.request.user, duty.ministry)
        serializer.save(assigned_by=self.request.user)

    def perform_update(self, serializer):
        _assert_can_schedule(self.request.user, serializer.instance.duty.ministry)
        serializer.save()

    def perform_destroy(self, instance):
        _assert_can_schedule(self.request.user, instance.duty.ministry)
        instance.delete()

    @action(detail=True, methods=["post"])
    def respond(self, request, pk=None):
        assignment = self.get_object()
        if assignment.member_id != request.user.pk:
            raise PermissionDenied("Only the assigned member can respond.")
        if assignment.status not in ACTIVE_ASSIGNMENT_STATUSES + (
            DutyAssignmentStatus.DECLINED,
        ):
            raise ValidationError(
                {"status": "This assignment can no longer be changed."}
            )
        payload = RespondSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        action = payload.validated_data["status"]
        if action == "acknowledged":
            if assignment.status not in ACTIVE_ASSIGNMENT_STATUSES:
                raise ValidationError(
                    {"status": "Only an active assignment can be acknowledged."}
                )
            # Keep the member on the duty; acknowledge = seen/confirmed.
            if assignment.status == DutyAssignmentStatus.PENDING:
                assignment.status = DutyAssignmentStatus.ACCEPTED
        elif action == "accepted":
            assignment.status = DutyAssignmentStatus.ACCEPTED
        else:
            assignment.status = DutyAssignmentStatus.DECLINED
        assignment.responded_at = timezone.now()
        note = payload.validated_data.get("note")
        if note is not None:
            assignment.override_note = note
        assignment.save(
            update_fields=["status", "responded_at", "override_note", "updated_at"]
        )
        return Response(self.get_serializer(assignment).data)


class MyScheduleView(APIView):
    permission_classes = [IsAuthenticatedAndNotVisitor]

    def get(self, request):
        params = request.query_params
        qs = DutyAssignment.objects.filter(member=request.user).select_related(
            *_ASSIGNMENT_SELECT
        )
        if params.get("include_past") not in ("1", "true", "True"):
            qs = qs.filter(release_time__gte=timezone.now())
        statuses = params.get("status")
        if statuses:
            qs = qs.filter(status__in=statuses.split(","))
        else:
            qs = qs.exclude(
                status__in=(
                    DutyAssignmentStatus.CANCELLED,
                    DutyAssignmentStatus.SWAPPED,
                )
            )
        assignments = list(qs.order_by("call_time"))
        open_swaps = set(
            DutySwapRequest.objects.filter(
                assignment__in=assignments, status=SwapRequestStatus.OPEN
            ).values_list("assignment_id", flat=True)
        )
        data = DutyAssignmentSerializer(
            assignments, many=True, context={"request": request}
        ).data
        for row in data:
            row["has_open_swap_request"] = row["id"] in open_swaps
        return Response(data)


class MemberBlackoutViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticatedAndNotVisitor]
    serializer_class = MemberBlackoutSerializer

    def get_queryset(self):
        user = self.request.user
        member_id = self.request.query_params.get("member")
        ministry_id = self.request.query_params.get("ministry")
        managed = managed_ministry_ids(user)
        if member_id and str(member_id) != str(user.pk):
            roster_member_ids = MinistryMember.objects.filter(
                ministry_id__in=managed, is_active=True
            ).values_list("member_id", flat=True)
            qs = MemberBlackout.objects.filter(
                member_id=member_id, member_id__in=roster_member_ids
            )
        elif self.action == "list" and self.request.query_params.get("scope") == "managed":
            roster_member_ids = MinistryMember.objects.filter(
                ministry_id__in=managed, is_active=True
            ).values_list("member_id", flat=True)
            qs = MemberBlackout.objects.filter(member_id__in=roster_member_ids)
        else:
            qs = MemberBlackout.objects.filter(member=user)
        if ministry_id:
            qs = qs.filter(Q(ministry_id=ministry_id) | Q(ministry_id__isnull=True))
        upcoming = self.request.query_params.get("upcoming")
        if upcoming in ("1", "true", "True"):
            qs = qs.filter(
                end_date__gte=timezone.localdate(timezone=get_church_timezone())
            )
        return qs.select_related("member", "ministry", "created_by").order_by(
            "start_date"
        )

    def perform_create(self, serializer):
        member = _resolve_exception_member(
            self.request, serializer.validated_data.get("member")
        )
        ministry = serializer.validated_data.get("ministry")
        if ministry is not None:
            if member.pk == self.request.user.pk:
                # Self-serve ministry-scoped blackout must be a ministry they belong to
                if not MinistryMember.objects.filter(
                    ministry=ministry, member=member, is_active=True
                ).exists() and not user_can_manage_ministry_members(
                    self.request.user, ministry
                ):
                    raise PermissionDenied(
                        "You can only scope blackouts to ministries you belong to."
                    )
            else:
                _assert_can_schedule(self.request.user, ministry)
        serializer.save(member=member, created_by=self.request.user)

    def perform_update(self, serializer):
        obj = serializer.instance
        if obj.member_id != self.request.user.pk:
            if obj.member_id not in MinistryMember.objects.filter(
                ministry_id__in=managed_ministry_ids(self.request.user), is_active=True
            ).values_list("member_id", flat=True):
                raise PermissionDenied()
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if instance.member_id != user.pk:
            if instance.member_id not in MinistryMember.objects.filter(
                ministry_id__in=managed_ministry_ids(user), is_active=True
            ).values_list("member_id", flat=True):
                raise PermissionDenied()
        instance.delete()


class DutyExceptionViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticatedAndNotVisitor]
    serializer_class = DutyExceptionSerializer

    def get_queryset(self):
        user = self.request.user
        member_id = self.request.query_params.get("member")
        ministry_id = self.request.query_params.get("ministry")
        managed = managed_ministry_ids(user)
        if member_id and str(member_id) != str(user.pk):
            roster_member_ids = MinistryMember.objects.filter(
                ministry_id__in=managed, is_active=True
            ).values_list("member_id", flat=True)
            qs = DutyException.objects.filter(
                member_id=member_id, member_id__in=roster_member_ids
            )
        elif self.action == "list" and self.request.query_params.get("scope") == "managed":
            roster_member_ids = MinistryMember.objects.filter(
                ministry_id__in=managed, is_active=True
            ).values_list("member_id", flat=True)
            qs = DutyException.objects.filter(member_id__in=roster_member_ids)
        else:
            qs = DutyException.objects.filter(member=user)
        if ministry_id:
            qs = qs.filter(Q(ministry_id=ministry_id) | Q(ministry_id__isnull=True))
        return qs.select_related("member", "ministry", "created_by").order_by(
            "weekday", "week_of_month", "id"
        )

    def perform_create(self, serializer):
        member = _resolve_exception_member(
            self.request, serializer.validated_data.get("member")
        )
        ministry = serializer.validated_data.get("ministry")
        if ministry is not None and member.pk != self.request.user.pk:
            _assert_can_schedule(self.request.user, ministry)
        serializer.save(member=member, created_by=self.request.user)

    def perform_update(self, serializer):
        obj = serializer.instance
        if obj.member_id != self.request.user.pk:
            if obj.member_id not in MinistryMember.objects.filter(
                ministry_id__in=managed_ministry_ids(self.request.user), is_active=True
            ).values_list("member_id", flat=True):
                raise PermissionDenied()
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if instance.member_id != user.pk:
            if instance.member_id not in MinistryMember.objects.filter(
                ministry_id__in=managed_ministry_ids(user), is_active=True
            ).values_list("member_id", flat=True):
                raise PermissionDenied()
        instance.delete()


class MinistryPositionViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticatedAndNotVisitor]
    serializer_class = MinistryPositionSerializer

    def get_queryset(self):
        ministry_ids = schedulable_ministries(self.request.user).values_list(
            "pk", flat=True
        )
        qs = MinistryPosition.objects.filter(ministry_id__in=ministry_ids)
        ministry = self.request.query_params.get("ministry")
        if ministry:
            qs = qs.filter(ministry_id=ministry)
        return qs.select_related("ministry").order_by("sort_order", "name")

    def perform_create(self, serializer):
        ministry = serializer.validated_data["ministry"]
        _assert_can_schedule(self.request.user, ministry)
        serializer.save()

    def perform_update(self, serializer):
        _assert_can_schedule(self.request.user, serializer.instance.ministry)
        serializer.save()

    def perform_destroy(self, instance):
        _assert_can_schedule(self.request.user, instance.ministry)
        instance.delete()


class DutySwapRequestViewSet(
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = [IsAuthenticatedAndNotVisitor]
    serializer_class = DutySwapRequestSerializer

    def get_queryset(self):
        user = self.request.user
        qs = DutySwapRequest.objects.filter(
            Q(requested_by=user)
            | Q(assignment__duty__ministry_id__in=managed_ministry_ids(user))
        ).select_related(
            "assignment",
            "assignment__duty",
            "assignment__duty__ministry",
            "assignment__duty__event",
            "assignment__duty__position",
            "assignment__member",
            "requested_by",
            "proposed_replacement",
            "reviewed_by",
        )
        params = self.request.query_params
        if params.get("status"):
            qs = qs.filter(status=params["status"])
        if params.get("ministry"):
            qs = qs.filter(assignment__duty__ministry_id=params["ministry"])
        return qs.distinct().order_by("-created_at")

    def perform_create(self, serializer):
        serializer.save(requested_by=self.request.user)

    def _open_request(self):
        swap = self.get_object()
        if swap.status != SwapRequestStatus.OPEN:
            raise ValidationError({"status": "This request is no longer open."})
        return swap

    def _review(self, swap, new_status, request):
        swap.status = new_status
        swap.reviewed_by = request.user
        swap.reviewed_at = timezone.now()
        swap.review_note = request.data.get("review_note", "") or ""
        swap.save(
            update_fields=["status", "reviewed_by", "reviewed_at", "review_note"]
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approve(self, request, pk=None):
        swap = self._open_request()
        old = swap.assignment
        _assert_can_schedule(request.user, old.duty.ministry)

        replacement = swap.proposed_replacement
        replacement_id = request.data.get("replacement_id")
        if replacement_id:
            from django.contrib.auth import get_user_model

            replacement = get_object_or_404(
                get_user_model().objects.exclude(role="VISITOR"), pk=replacement_id
            )
        new_assignment = None
        if replacement is not None:
            validate_replacement(old, replacement)
            new_assignment, _ = DutyAssignment.objects.update_or_create(
                duty=old.duty,
                member=replacement,
                defaults={
                    "status": DutyAssignmentStatus.ACCEPTED,
                    "position": old.position,
                    "responded_at": None,
                    "assigned_by": request.user,
                },
            )
            swap.proposed_replacement = replacement
            swap.save(update_fields=["proposed_replacement"])

        old.status = DutyAssignmentStatus.SWAPPED
        old.save(update_fields=["status", "updated_at"])
        self._review(swap, SwapRequestStatus.APPROVED, request)

        data = self.get_serializer(swap).data
        data["new_assignment"] = (
            DutyAssignmentSerializer(
                new_assignment, context={"request": request}
            ).data
            if new_assignment
            else None
        )
        data["warnings"] = (
            warnings_for_assignment(new_assignment) if new_assignment else []
        )
        return Response(data)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        swap = self._open_request()
        _assert_can_schedule(request.user, swap.assignment.duty.ministry)
        self._review(swap, SwapRequestStatus.REJECTED, request)
        return Response(self.get_serializer(swap).data)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        swap = self._open_request()
        if swap.requested_by_id != request.user.pk:
            raise PermissionDenied("Only the requester can cancel this request.")
        swap.status = SwapRequestStatus.CANCELLED
        swap.save(update_fields=["status"])
        return Response(self.get_serializer(swap).data)
