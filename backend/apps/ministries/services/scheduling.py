"""Ministry duty scheduling: conflicts, exceptions, positions, random assign.

Two active assignments conflict when their duty windows (call → release)
overlap. Back-to-back windows do not conflict. Conflicts / position mismatches
are warnings on manual assign; random assign only picks Free members.
"""

from __future__ import annotations

import calendar
import random
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Dict, Iterable, List, Optional, Set

from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.utils import timezone

from core.datetime_utils import church_calendar_date, get_church_timezone

from apps.ministries.models import (
    ACTIVE_ASSIGNMENT_STATUSES,
    DutyAssignment,
    DutyAssignmentStatus,
    DutyException,
    MemberBlackout,
    Ministry,
    MinistryDuty,
    MinistryMember,
    MinistryPosition,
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


def find_blackouts(
    member_id: int,
    call_time: datetime,
    release_time: datetime,
    ministry_id: Optional[int] = None,
):
    start_day = church_calendar_date(call_time)
    end_day = church_calendar_date(release_time)
    qs = MemberBlackout.objects.filter(
        member_id=member_id,
        start_date__lte=end_day,
        end_date__gte=start_day,
    )
    if ministry_id is not None:
        qs = qs.filter(Q(ministry_id__isnull=True) | Q(ministry_id=ministry_id))
    return list(qs.order_by("start_date"))


def find_exceptions(
    member_id: int,
    call_time: datetime,
    release_time: datetime,
    ministry_id: Optional[int] = None,
) -> List[DutyException]:
    start_day = church_calendar_date(call_time)
    end_day = church_calendar_date(release_time)
    if start_day is None or end_day is None:
        return []
    qs = DutyException.objects.filter(member_id=member_id)
    if ministry_id is not None:
        qs = qs.filter(Q(ministry_id__isnull=True) | Q(ministry_id=ministry_id))
    matched: List[DutyException] = []
    day = start_day
    while day <= end_day:
        for exc in qs:
            if exc.matches_date(day):
                matched.append(exc)
        day += timedelta(days=1)
    # Deduplicate while preserving order
    seen: Set[int] = set()
    out: List[DutyException] = []
    for exc in matched:
        if exc.pk not in seen:
            seen.add(exc.pk)
            out.append(exc)
    return out


def position_allowed_for_member(
    membership: MinistryMember,
    duty: MinistryDuty,
    allowed_ids: Optional[Set[int]] = None,
) -> bool:
    """Empty allowed_positions = any. Duty with no position = always OK."""
    if not duty.position_id:
        return True
    if allowed_ids is None:
        allowed_ids = set(membership.allowed_positions.values_list("pk", flat=True))
    if not allowed_ids:
        return True
    return duty.position_id in allowed_ids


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
    scope = (
        f" ({blackout.ministry.name})"
        if blackout.ministry_id and getattr(blackout, "ministry", None)
        else ""
    )
    return {
        "type": "blackout",
        "message": f"Marked unavailable{scope} {span}{reason}.",
        "blackout_id": blackout.pk,
        "start_date": blackout.start_date.isoformat(),
        "end_date": blackout.end_date.isoformat(),
        "reason": blackout.reason,
        "ministry_id": blackout.ministry_id,
    }


def _exception_warning(exc: DutyException) -> Dict:
    weekday_names = list(calendar.day_name)
    day_name = weekday_names[exc.weekday] if 0 <= exc.weekday <= 6 else str(exc.weekday)
    if exc.pattern == "nth_weekday":
        nth = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th", -1: "last"}.get(
            exc.week_of_month, str(exc.week_of_month)
        )
        label = f"{nth} {day_name} of the month"
    else:
        label = f"every {day_name}"
    reason = f": {exc.reason}" if exc.reason else ""
    return {
        "type": "exception",
        "message": f"Scheduling exception ({label}){reason}.",
        "exception_id": exc.pk,
        "pattern": exc.pattern,
        "weekday": exc.weekday,
        "week_of_month": exc.week_of_month,
        "reason": exc.reason,
        "ministry_id": exc.ministry_id,
    }


def _position_warning(duty: MinistryDuty) -> Dict:
    name = duty.position.name if duty.position_id else ""
    return {
        "type": "position",
        "message": (
            f"Locked out of position “{name}” for this ministry."
            if name
            else "Not allowed for this duty position."
        ),
        "position_id": duty.position_id,
        "position": name,
        "ministry_id": duty.ministry_id,
    }


def build_warnings(
    member_id: int,
    call_time: datetime,
    release_time: datetime,
    exclude_assignment_id: Optional[int] = None,
    exclude_duty_id: Optional[int] = None,
    ministry_id: Optional[int] = None,
    duty: Optional[MinistryDuty] = None,
    membership: Optional[MinistryMember] = None,
) -> List[Dict]:
    if duty is not None and ministry_id is None:
        ministry_id = duty.ministry_id
    conflicts = find_conflicts(
        member_id,
        call_time,
        release_time,
        exclude_assignment_id=exclude_assignment_id,
        exclude_duty_id=exclude_duty_id,
    )
    blackouts = find_blackouts(
        member_id, call_time, release_time, ministry_id=ministry_id
    )
    exceptions = find_exceptions(
        member_id, call_time, release_time, ministry_id=ministry_id
    )
    warnings = (
        [_conflict_warning(a) for a in conflicts]
        + [_blackout_warning(b) for b in blackouts]
        + [_exception_warning(e) for e in exceptions]
    )
    if duty is not None and membership is not None:
        if not position_allowed_for_member(membership, duty):
            warnings.append(_position_warning(duty))
    return warnings


def warnings_for_assignment(assignment: DutyAssignment) -> List[Dict]:
    membership = (
        MinistryMember.objects.filter(
            ministry_id=assignment.duty.ministry_id,
            member_id=assignment.member_id,
        )
        .prefetch_related("allowed_positions")
        .first()
    )
    return build_warnings(
        assignment.member_id,
        assignment.call_time,
        assignment.release_time,
        exclude_assignment_id=assignment.pk,
        exclude_duty_id=assignment.duty_id,
        ministry_id=assignment.duty.ministry_id,
        duty=assignment.duty,
        membership=membership,
    )


def _state_from_warnings(warnings: List[Dict]) -> str:
    types = {w["type"] for w in warnings}
    if "blackout" in types or "exception" in types:
        return "blackout"
    if "position" in types:
        return "position"
    if "conflict" in types:
        return "conflict"
    return "free"


def availability_for_duty(duty: MinistryDuty) -> List[Dict]:
    """Active roster for the duty's ministry, tagged free / conflict / blackout / position."""
    memberships = list(
        MinistryMember.objects.filter(ministry_id=duty.ministry_id, is_active=True)
        .select_related("member")
        .prefetch_related("allowed_positions")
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
        member_id__in=member_ids,
        start_date__lte=end_day,
        end_date__gte=start_day,
    ).filter(Q(ministry_id__isnull=True) | Q(ministry_id=duty.ministry_id)):
        blackouts_by_member.setdefault(b.member_id, []).append(b)

    exceptions = list(
        DutyException.objects.filter(member_id__in=member_ids).filter(
            Q(ministry_id__isnull=True) | Q(ministry_id=duty.ministry_id)
        )
    )
    exceptions_by_member: Dict[int, List[DutyException]] = defaultdict(list)
    if start_day and end_day:
        day = start_day
        while day <= end_day:
            for exc in exceptions:
                if exc.matches_date(day):
                    exceptions_by_member[exc.member_id].append(exc)
            day += timedelta(days=1)

    assigned = {
        a.member_id: a
        for a in duty.assignments.exclude(status__in=("cancelled", "swapped"))
    }

    rows: List[Dict] = []
    for m in memberships:
        user = m.member
        allowed_ids = {p.pk for p in m.allowed_positions.all()}
        warnings = (
            [_conflict_warning(a) for a in conflicts_by_member.get(user.pk, [])]
            + [_blackout_warning(b) for b in blackouts_by_member.get(user.pk, [])]
            + [_exception_warning(e) for e in exceptions_by_member.get(user.pk, [])]
        )
        # Deduplicate exception warnings
        seen_exc: Set[int] = set()
        deduped = []
        for w in warnings:
            if w["type"] == "exception":
                eid = w.get("exception_id")
                if eid in seen_exc:
                    continue
                seen_exc.add(eid)
            deduped.append(w)
        warnings = deduped
        if not position_allowed_for_member(m, duty, allowed_ids):
            warnings.append(_position_warning(duty))
        state = _state_from_warnings(warnings)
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
                "allowed_position_ids": sorted(allowed_ids),
            }
        )
    order = {"free": 0, "conflict": 1, "position": 2, "blackout": 3}
    rows.sort(key=lambda r: (r["assignment_id"] is not None, order.get(r["state"], 9)))
    return rows


def member_is_free_for_duty(
    member_id: int,
    duty: MinistryDuty,
    membership: MinistryMember,
    *,
    allowed_ids: Optional[Set[int]] = None,
) -> bool:
    if not position_allowed_for_member(membership, duty, allowed_ids):
        return False
    if find_conflicts(
        member_id, duty.call_time, duty.release_time, exclude_duty_id=duty.pk
    ):
        return False
    if find_blackouts(
        member_id, duty.call_time, duty.release_time, ministry_id=duty.ministry_id
    ):
        return False
    if find_exceptions(
        member_id, duty.call_time, duty.release_time, ministry_id=duty.ministry_id
    ):
        return False
    return True


def duty_window_for_occurrence(
    ministry: Ministry,
    start: datetime,
    end: datetime,
    *,
    call_clock=None,
    release_clock=None,
) -> tuple[datetime, datetime]:
    if call_clock is not None and release_clock is not None:
        local_start = timezone.localtime(start, get_church_timezone())
        call_time = local_start.replace(
            hour=call_clock.hour,
            minute=call_clock.minute,
            second=getattr(call_clock, "second", 0) or 0,
            microsecond=0,
        )
        release_time = local_start.replace(
            hour=release_clock.hour,
            minute=release_clock.minute,
            second=getattr(release_clock, "second", 0) or 0,
            microsecond=0,
        )
        if release_time <= call_time:
            release_time = release_time + timedelta(days=1)
        return call_time, release_time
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
    position: Optional[MinistryPosition] = None,
    call_clock=None,
    release_clock=None,
) -> List[MinistryDuty]:
    """Create one duty per event occurrence in range; skip existing ones."""
    from apps.events.services.recurrence import generate_occurrences

    occurrences = generate_occurrences(
        event, event.recurrence_pattern or {}, start=start, end=end
    )
    existing_qs = MinistryDuty.objects.filter(ministry=ministry, event=event)
    if position is not None:
        existing_qs = existing_qs.filter(position=position)
    else:
        existing_qs = existing_qs.filter(position__isnull=True)
    existing_dates = set(existing_qs.values_list("occurrence_date", flat=True))
    created: List[MinistryDuty] = []
    title = event.title
    if position is not None:
        title = f"{event.title} – {position.name}"
    for occ in occurrences:
        occ_date = church_calendar_date(occ.start)
        if occ_date in existing_dates:
            continue
        call_time, release_time = duty_window_for_occurrence(
            ministry,
            occ.start,
            occ.end,
            call_clock=call_clock,
            release_clock=release_clock,
        )
        created.append(
            MinistryDuty.objects.create(
                ministry=ministry,
                event=event,
                occurrence_date=occ_date,
                position=position,
                title=title,
                call_time=call_time,
                release_time=release_time,
                slots_needed=max(1, slots_needed),
                created_by=created_by,
            )
        )
        existing_dates.add(occ_date)
    return created


def _active_count_on_duty(duty: MinistryDuty) -> int:
    return duty.assignments.filter(status__in=ACTIVE_ASSIGNMENT_STATUSES).count()


def _assignment_text_position(duty: MinistryDuty) -> str:
    if duty.position_id and duty.position:
        return duty.position.name
    return ""


def _member_label(user) -> str:
    return (user.get_full_name() or user.username or f"person {user.pk}").strip()


def _calendar_month_window(dt: datetime) -> tuple[datetime, datetime]:
    """Inclusive-start / exclusive-end church-timezone bounds for dt's month."""
    day = church_calendar_date(dt) or timezone.localdate(timezone=get_church_timezone())
    tz = get_church_timezone()
    month_start = datetime(day.year, day.month, 1, tzinfo=tz)
    if day.month == 12:
        month_end = datetime(day.year + 1, 1, 1, tzinfo=tz)
    else:
        month_end = datetime(day.year, day.month + 1, 1, tzinfo=tz)
    return month_start, month_end


def _month_key(dt: datetime) -> str:
    day = church_calendar_date(dt)
    if day is None:
        local = timezone.localtime(dt, get_church_timezone())
        return f"{local.year:04d}-{local.month:02d}"
    return f"{day.year:04d}-{day.month:02d}"


def _proposal_row(
    duty: MinistryDuty,
    member,
    *,
    assignment_count: int,
) -> Dict:
    return {
        "duty_id": duty.pk,
        "member_id": member.pk,
        "duty_title": duty.title
        or (duty.event.title if getattr(duty, "event_id", None) else "")
        or "Duty",
        "position": _assignment_text_position(duty),
        "call_time": duty.call_time.isoformat(),
        "release_time": duty.release_time.isoformat(),
        "member_name": _member_label(member),
        "assignment_count": assignment_count,
        "month": _month_key(duty.call_time),
    }


def propose_random_assign_duties(
    ministry: Ministry,
    start: datetime,
    end: datetime,
) -> Dict:
    """Preview Free + least-assigned picks across duties in range (no writes)."""
    duties = list(
        MinistryDuty.objects.filter(
            ministry=ministry,
            release_time__gte=start,
            call_time__lt=end,
        )
        .select_related("position", "event")
        .prefetch_related(
            Prefetch(
                "assignments",
                queryset=DutyAssignment.objects.filter(
                    status__in=ACTIVE_ASSIGNMENT_STATUSES
                ),
            )
        )
        .order_by("call_time", "id")
    )
    memberships = list(
        MinistryMember.objects.filter(ministry=ministry, is_active=True)
        .select_related("member")
        .prefetch_related("allowed_positions")
    )
    allowed_by_member = {
        m.member_id: {p.pk for p in m.allowed_positions.all()} for m in memberships
    }
    member_by_id = {m.member_id: m.member for m in memberships}

    # Fairness is per calendar month of each duty, not the whole From–To span.
    counts_by_month: Dict[str, Dict[int, int]] = {}
    for duty in duties:
        key = _month_key(duty.call_time)
        if key in counts_by_month:
            continue
        month_start, month_end = _calendar_month_window(duty.call_time)
        month_counts: Dict[int, int] = defaultdict(int)
        for row in (
            DutyAssignment.objects.filter(
                duty__ministry=ministry,
                status__in=ACTIVE_ASSIGNMENT_STATUSES,
                release_time__gte=month_start,
                call_time__lt=month_end,
            )
            .values("member_id")
            .annotate(c=Count("id"))
        ):
            month_counts[row["member_id"]] = row["c"]
        counts_by_month[key] = month_counts

    proposals: List[Dict] = []
    duties_touched = 0
    unfilled_slots = 0
    skipped_duties = 0
    # Track in-preview picks so fairness and Free checks stay consistent.
    proposed_by_duty: Dict[int, Set[int]] = defaultdict(set)

    for duty in duties:
        filled = _active_count_on_duty(duty)
        open_slots = max(0, duty.slots_needed - filled)
        if open_slots == 0:
            skipped_duties += 1
            continue

        month = _month_key(duty.call_time)
        counts = counts_by_month[month]

        already = {a.member_id for a in duty.assignments.all()} | proposed_by_duty[
            duty.pk
        ]
        eligible = []
        for m in memberships:
            if m.member_id in already:
                continue
            if not member_is_free_for_duty(
                m.member_id,
                duty,
                m,
                allowed_ids=allowed_by_member.get(m.member_id),
            ):
                continue
            # member_is_free only sees DB rows; block overlap with earlier preview picks.
            overlaps_preview = False
            for prop in proposals:
                if prop["member_id"] != m.member_id:
                    continue
                p_call = datetime.fromisoformat(prop["call_time"])
                p_rel = datetime.fromisoformat(prop["release_time"])
                if duty.call_time < p_rel and p_call < duty.release_time:
                    overlaps_preview = True
                    break
            if not overlaps_preview:
                eligible.append(m.member_id)

        by_count: Dict[int, List[int]] = defaultdict(list)
        for mid in eligible:
            by_count[counts[mid]].append(mid)
        ordered: List[int] = []
        for count in sorted(by_count.keys()):
            bucket = by_count[count]
            random.shuffle(bucket)
            ordered.extend(bucket)

        picked = ordered[:open_slots]
        if picked:
            duties_touched += 1
        for mid in picked:
            proposals.append(
                _proposal_row(
                    duty,
                    member_by_id[mid],
                    assignment_count=counts[mid],
                )
            )
            counts[mid] += 1
            proposed_by_duty[duty.pk].add(mid)
        unfilled_slots += open_slots - len(picked)

    return {
        "assigned": 0,
        "duties_touched": duties_touched,
        "unfilled_slots": unfilled_slots,
        "skipped_duties": skipped_duties,
        "proposals": proposals,
        "assignments": [],
        "preview": True,
    }


def propose_random_fill_duty(duty: MinistryDuty) -> Dict:
    """Preview fills for one duty; fairness over that calendar month (no writes)."""
    month_start, month_end = _calendar_month_window(duty.call_time)

    duty = (
        MinistryDuty.objects.select_related("position", "ministry", "event")
        .prefetch_related(
            Prefetch(
                "assignments",
                queryset=DutyAssignment.objects.filter(
                    status__in=ACTIVE_ASSIGNMENT_STATUSES
                ),
            )
        )
        .get(pk=duty.pk)
    )
    filled = _active_count_on_duty(duty)
    open_slots = max(0, duty.slots_needed - filled)
    if open_slots == 0:
        return {
            "assigned": 0,
            "duties_touched": 0,
            "unfilled_slots": 0,
            "skipped_duties": 1,
            "proposals": [],
            "assignments": [],
            "preview": True,
        }

    memberships = list(
        MinistryMember.objects.filter(ministry_id=duty.ministry_id, is_active=True)
        .select_related("member")
        .prefetch_related("allowed_positions")
    )
    allowed_by_member = {
        m.member_id: {p.pk for p in m.allowed_positions.all()} for m in memberships
    }
    member_by_id = {m.member_id: m.member for m in memberships}
    counts: Dict[int, int] = defaultdict(int)
    for row in (
        DutyAssignment.objects.filter(
            duty__ministry_id=duty.ministry_id,
            status__in=ACTIVE_ASSIGNMENT_STATUSES,
            release_time__gte=month_start,
            call_time__lt=month_end,
        )
        .values("member_id")
        .annotate(c=Count("id"))
    ):
        counts[row["member_id"]] = row["c"]

    already = {a.member_id for a in duty.assignments.all()}
    eligible = []
    for m in memberships:
        if m.member_id in already:
            continue
        if member_is_free_for_duty(
            m.member_id, duty, m, allowed_ids=allowed_by_member.get(m.member_id)
        ):
            eligible.append(m.member_id)

    by_count: Dict[int, List[int]] = defaultdict(list)
    for mid in eligible:
        by_count[counts[mid]].append(mid)
    ordered: List[int] = []
    for count in sorted(by_count.keys()):
        bucket = by_count[count]
        random.shuffle(bucket)
        ordered.extend(bucket)

    picked = ordered[:open_slots]
    proposals = [
        _proposal_row(duty, member_by_id[mid], assignment_count=counts[mid])
        for mid in picked
    ]
    return {
        "assigned": 0,
        "duties_touched": 1 if proposals else 0,
        "unfilled_slots": open_slots - len(picked),
        "skipped_duties": 0 if open_slots else 1,
        "proposals": proposals,
        "assignments": [],
        "preview": True,
    }


@transaction.atomic
def commit_random_proposals(
    ministry: Ministry,
    proposals: List[Dict],
    *,
    assigned_by=None,
) -> Dict:
    """Create assignments from an explicit preview list; re-check Free at commit time."""
    created: List[DutyAssignment] = []
    skipped = 0
    seen_keys: Set[tuple] = set()
    duties_touched: Set[int] = set()

    # Preserve order from preview.
    for prop in proposals:
        duty_id = int(prop["duty_id"])
        member_id = int(prop["member_id"])
        key = (duty_id, member_id)
        if key in seen_keys:
            skipped += 1
            continue
        seen_keys.add(key)

        try:
            duty = MinistryDuty.objects.select_related("position", "ministry").get(
                pk=duty_id, ministry=ministry
            )
        except MinistryDuty.DoesNotExist:
            skipped += 1
            continue

        membership = MinistryMember.objects.filter(
            ministry=ministry, member_id=member_id, is_active=True
        ).first()
        if membership is None:
            skipped += 1
            continue

        if DutyAssignment.objects.filter(
            duty=duty,
            member_id=member_id,
            status__in=ACTIVE_ASSIGNMENT_STATUSES,
        ).exists():
            skipped += 1
            continue

        if _active_count_on_duty(duty) >= duty.slots_needed:
            skipped += 1
            continue

        if not member_is_free_for_duty(member_id, duty, membership):
            skipped += 1
            continue

        assignment = DutyAssignment.objects.create(
            duty=duty,
            member_id=member_id,
            position=_assignment_text_position(duty)
            or str(prop.get("position") or ""),
            status=DutyAssignmentStatus.ACCEPTED,
            assigned_by=assigned_by,
        )
        created.append(assignment)
        duties_touched.add(duty.pk)

    return {
        "assigned": len(created),
        "duties_touched": len(duties_touched),
        "unfilled_slots": skipped,
        "skipped_duties": 0,
        "proposals": [],
        "assignments": created,
        "preview": False,
        "skipped_proposals": skipped,
    }


@transaction.atomic
def random_assign_duties(
    ministry: Ministry,
    start: datetime,
    end: datetime,
    *,
    assigned_by=None,
) -> Dict:
    """Propose then immediately commit (legacy one-shot). Prefer preview + commit."""
    preview = propose_random_assign_duties(ministry, start, end)
    if not preview["proposals"]:
        return {
            "assigned": 0,
            "duties_touched": preview["duties_touched"],
            "unfilled_slots": preview["unfilled_slots"],
            "skipped_duties": preview["skipped_duties"],
            "proposals": [],
            "assignments": [],
            "preview": False,
            "skipped_proposals": 0,
        }
    result = commit_random_proposals(
        ministry, preview["proposals"], assigned_by=assigned_by
    )
    result["unfilled_slots"] = preview["unfilled_slots"] + result.get(
        "skipped_proposals", 0
    )
    result["skipped_duties"] = preview["skipped_duties"]
    return result


@transaction.atomic
def random_fill_duty(duty: MinistryDuty, *, assigned_by=None) -> Dict:
    """Propose then immediately commit for one duty (legacy one-shot)."""
    preview = propose_random_fill_duty(duty)
    if not preview["proposals"]:
        return {
            "assigned": 0,
            "duties_touched": preview["duties_touched"],
            "unfilled_slots": preview["unfilled_slots"],
            "skipped_duties": preview["skipped_duties"],
            "proposals": [],
            "assignments": [],
            "preview": False,
            "skipped_proposals": 0,
        }
    result = commit_random_proposals(
        duty.ministry, preview["proposals"], assigned_by=assigned_by
    )
    result["unfilled_slots"] = preview["unfilled_slots"] + result.get(
        "skipped_proposals", 0
    )
    result["skipped_duties"] = preview["skipped_duties"]
    return result


def member_conflict_map(assignments: Iterable[DutyAssignment]) -> Dict[int, List[Dict]]:
    return {a.pk: warnings_for_assignment(a) for a in assignments}
