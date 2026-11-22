"""Ministry duty scheduling: cross-ministry conflict and blackout checks.

Two active assignments conflict when their duty windows (call → release)
overlap. Back-to-back windows (one releases exactly when the next is called)
do not conflict. Conflicts are warnings only; callers still save.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Dict, Iterable, List, Optional

from django.db import transaction
from django.utils import timezone

from core.datetime_utils import church_calendar_date, get_church_timezone

from apps.ministries.models import (
    ACTIVE_ASSIGNMENT_STATUSES,
    DutyAssignment,
    MemberBlackout,
    Ministry,
    MinistryDuty,
    MinistryMember,
)


def _fmt(dt: datetime) -> str:
    return timezone.localtime(dt, get_church_timezone()).strftime("%a %b %d, %I:%M %p")


def _fmt_time(dt: datetime) -> str:
    return timezone.localtime(dt, get_church_timezone()).strftime("%I:%M %p")


def find_conflicts(
    member_id: int,
    call_time: datetime,
    release_time: datetime,
    exclude_assignment_id: Optional[int] = None,
    exclude_duty_id: Optional[int] = None,
):
    qs = DutyAssignment.objects.filter(
        member_id=member_id,
        status__in=ACTIVE_ASSIGNMENT_STATUSES,
        call_time__lt=release_time,
        release_time__gt=call_time,
    ).select_related("duty", "duty__ministry", "duty__event")
    if exclude_assignment_id:
        qs = qs.exclude(pk=exclude_assignment_id)
    if exclude_duty_id:
        qs = qs.exclude(duty_id=exclude_duty_id)
    return list(qs.order_by("call_time"))


def find_blackouts(member_id: int, call_time: datetime, release_time: datetime):
    start_day = church_calendar_date(call_time)
    end_day = church_calendar_date(release_time)
    return list(
        MemberBlackout.objects.filter(
            member_id=member_id,
            start_date__lte=end_day,
            end_date__gte=start_day,
        ).order_by("start_date")
    )


def _conflict_warning(assignment: DutyAssignment) -> Dict:
    duty = assignment.duty
    label = duty.title or (duty.event.title if duty.event_id else "")
    ministry_name = duty.ministry.name
    message = (
        f"Already serving with {ministry_name}"
        f"{f' ({label})' if label else ''} from {_fmt(assignment.call_time)} "
        f"to {_fmt_time(assignment.release_time)}."
    )
    return {
        "type": "conflict",
        "message": message,
        "assignment_id": assignment.pk,
        "duty_id": duty.pk,
        "ministry_id": duty.ministry_id,
        "ministry": ministry_name,
        "call_time": assignment.call_time.isoformat(),
        "release_time": assignment.release_time.isoformat(),
        "status": assignment.status,
    }


def _blackout_warning(blackout: MemberBlackout) -> Dict:
    if blackout.start_date == blackout.end_date:
        span = blackout.start_date.strftime("%b %d, %Y")
    else:
        span = (
            f"{blackout.start_date.strftime('%b %d')} – "
            f"{blackout.end_date.strftime('%b %d, %Y')}"
        )
    reason = f": {blackout.reason}" if blackout.reason else ""
    return {
        "type": "blackout",
        "message": f"Marked unavailable {span}{reason}.",
        "blackout_id": blackout.pk,
        "start_date": blackout.start_date.isoformat(),
        "end_date": blackout.end_date.isoformat(),
        "reason": blackout.reason,
    }


def build_warnings(
    member_id: int,
    call_time: datetime,
    release_time: datetime,
    exclude_assignment_id: Optional[int] = None,
    exclude_duty_id: Optional[int] = None,
) -> List[Dict]:
    conflicts = find_conflicts(
        member_id,
        call_time,
        release_time,
        exclude_assignment_id=exclude_assignment_id,
        exclude_duty_id=exclude_duty_id,
    )
    blackouts = find_blackouts(member_id, call_time, release_time)
    return [_conflict_warning(a) for a in conflicts] + [
        _blackout_warning(b) for b in blackouts
    ]


def warnings_for_assignment(assignment: DutyAssignment) -> List[Dict]:
    return build_warnings(
        assignment.member_id,
        assignment.call_time,
        assignment.release_time,
        exclude_assignment_id=assignment.pk,
        exclude_duty_id=assignment.duty_id,
    )


def availability_for_duty(duty: MinistryDuty) -> List[Dict]:
    """Active roster for the duty's ministry, tagged free / conflict / blackout."""
    memberships = (
        MinistryMember.objects.filter(ministry_id=duty.ministry_id, is_active=True)
        .select_related("member")
        .order_by("member__first_name", "member__last_name")
    )
    member_ids = [m.member_id for m in memberships]

    conflicts_by_member: Dict[int, List[DutyAssignment]] = {}
    for a in (
        DutyAssignment.objects.filter(
            member_id__in=member_ids,
            status__in=ACTIVE_ASSIGNMENT_STATUSES,
            call_time__lt=duty.release_time,
            release_time__gt=duty.call_time,
        )
        .exclude(duty_id=duty.pk)
        .select_related("duty", "duty__ministry", "duty__event")
    ):
        conflicts_by_member.setdefault(a.member_id, []).append(a)

    start_day = church_calendar_date(duty.call_time)
    end_day = church_calendar_date(duty.release_time)
    blackouts_by_member: Dict[int, List[MemberBlackout]] = {}
    for b in MemberBlackout.objects.filter(
        member_id__in=member_ids, start_date__lte=end_day, end_date__gte=start_day
    ):
        blackouts_by_member.setdefault(b.member_id, []).append(b)

    assigned = {
        a.member_id: a
        for a in duty.assignments.exclude(
            status__in=("cancelled", "swapped")
        )
    }

    rows: List[Dict] = []
    for m in memberships:
        user = m.member
        warnings = [
            _conflict_warning(a) for a in conflicts_by_member.get(user.pk, [])
        ] + [_blackout_warning(b) for b in blackouts_by_member.get(user.pk, [])]
        if any(w["type"] == "blackout" for w in warnings):
            state = "blackout"
        elif warnings:
            state = "conflict"
        else:
            state = "free"
        existing = assigned.get(user.pk)
        rows.append(
            {
                "member_id": user.pk,
                "member_name": user.get_full_name() or user.username,
                "role": m.role,
                "skills": m.skills,
                "state": state,
                "warnings": warnings,
                "assignment_id": existing.pk if existing else None,
                "assignment_status": existing.status if existing else None,
            }
        )
    order = {"free": 0, "conflict": 1, "blackout": 2}
    rows.sort(key=lambda r: (r["assignment_id"] is not None, order[r["state"]]))
    return rows


def duty_window_for_occurrence(
    ministry: Ministry, start: datetime, end: datetime
) -> tuple[datetime, datetime]:
    return (
        start - timedelta(minutes=ministry.default_call_offset_minutes or 0),
        end + timedelta(minutes=ministry.default_release_offset_minutes or 0),
    )


@transaction.atomic
def generate_duties_from_event(
    ministry: Ministry,
    event,
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
    *,
    created_by=None,
    slots_needed: int = 1,
) -> List[MinistryDuty]:
    """Create one duty per event occurrence in range; skip existing ones."""
    from apps.events.services.recurrence import generate_occurrences

    occurrences = generate_occurrences(
        event, event.recurrence_pattern or {}, start=start, end=end
    )
    existing_dates = set(
        MinistryDuty.objects.filter(ministry=ministry, event=event).values_list(
            "occurrence_date", flat=True
        )
    )
    created: List[MinistryDuty] = []
    for occ in occurrences:
        occ_date = church_calendar_date(occ.start)
        if occ_date in existing_dates:
            continue
        call_time, release_time = duty_window_for_occurrence(
            ministry, occ.start, occ.end
        )
        created.append(
            MinistryDuty.objects.create(
                ministry=ministry,
                event=event,
                occurrence_date=occ_date,
                title=event.title,
                call_time=call_time,
                release_time=release_time,
                slots_needed=max(1, slots_needed),
                created_by=created_by,
            )
        )
        existing_dates.add(occ_date)
    return created


def member_conflict_map(assignments: Iterable[DutyAssignment]) -> Dict[int, List[Dict]]:
    """Warnings keyed by assignment id, for a member's own schedule view."""
    return {a.pk: warnings_for_assignment(a) for a in assignments}
