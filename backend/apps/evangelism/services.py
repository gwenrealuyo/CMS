from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Sequence, Set

from django.db.models import Q, Count, Sum
from django.utils import timezone

from apps.people.models import Person, Journey
from apps.people.baptism_verifiers import UNSET, stash_baptism_verifiers
from apps.people.name_formatting import title_case_name
from apps.people.usernames import generate_unique_username
from apps.clusters.models import Cluster, ClusterWeeklyReport, member_attendance_rate_q
from apps.events.models import EventType
from core.datetime_utils import church_today

from .models import (
    EvangelismGroup,
    EvangelismSession,
    EvangelismWeeklyReport,
    Prospect,
    Conversion,
    MonthlyConversionTracking,
    Each1Reach1Goal,
    FollowUpTask,
    DropOff,
)

REPORT_BACKED_FIRST_ACTIVITIES = frozenset(
    {"CLUSTERING", "BS/CLUSTER_EVANGELISM", "BIBLE_STUDY"}
)


def bulk_enroll_members(evangelism_group: EvangelismGroup, person_ids: List[int]) -> int:
    """
    Bulk add people to the group's members M2M.
    Returns the number of new links added (not already in the group).
    """
    if not person_ids:
        return 0
    before = set(evangelism_group.members.values_list("id", flat=True))
    qs = Person.objects.filter(id__in=person_ids).exclude(role__in=["ADMIN", "VISITOR"])
    ids_to_add = [pid for pid in qs.values_list("id", flat=True) if pid not in before]
    if not ids_to_add:
        return 0
    evangelism_group.members.add(*ids_to_add)
    return len(ids_to_add)


def sync_prospect_invitation_journey_note(person: Person, prospect: Prospect) -> None:
    """Copy invitation-time notes to a Journey NOTE dated by first invitation."""
    text = (prospect.notes or "").strip()
    if not text:
        return
    invite_date = prospect.date_first_invited or church_today()
    Journey.objects.update_or_create(
        user=person,
        type="NOTE",
        date=invite_date,
        title="Invitation note",
        defaults={
            "description": text,
            "verified_by": None,
        },
    )


def create_person_from_prospect(
    prospect: Prospect,
    first_name: Optional[str] = None,
    last_name: Optional[str] = None,
    **kwargs,
) -> Person:
    """
    Create a Person record from a prospect when they first attend.
    Sets Person.inviter = prospect.invited_by.
    Links the prospect to the created Person.
    """
    date_first_attended = kwargs.pop("date_first_attended", church_today())

    fn = title_case_name((first_name or "").strip() or prospect.first_name)
    ln = title_case_name((last_name or "").strip() or prospect.last_name)

    username = generate_unique_username(
        fn,
        ln,
        fallback=f"user{prospect.pk}" if prospect.pk else "user",
    )

    middle_name = title_case_name(
        kwargs.pop("middle_name", prospect.middle_name) or ""
    )
    suffix = title_case_name(kwargs.pop("suffix", prospect.suffix) or "")
    gender = kwargs.pop("gender", prospect.gender) or ""
    facebook_name = kwargs.pop("facebook_name", prospect.facebook_name) or ""
    date_first_invited = kwargs.pop("date_first_invited", prospect.date_first_invited)

    person_data = {
        "username": username,
        "first_name": fn,
        "last_name": ln,
        "middle_name": middle_name,
        "suffix": suffix,
        "gender": gender,
        "facebook_name": facebook_name,
        "role": "VISITOR",
        "status": "ONGOING",
        "inviter": prospect.invited_by,
        "date_first_attended": date_first_attended,
        "date_first_invited": date_first_invited,
        **kwargs,
    }

    person = Person.objects.create(**person_data)
    prospect.person = person
    prospect.save(update_fields=["person"])

    sync_prospect_invitation_journey_note(person, prospect)

    return person


def find_duplicate_invited_prospects(
    cluster: Cluster,
    first_name: str,
    last_name: str,
    *,
    contact_info: str = "",
    facebook_name: str = "",
    exclude_prospect_id: Optional[int] = None,
) -> List[Prospect]:
    """
    Soft-match INVITED (non-dropped) prospects for a cluster by name,
    and by contact/facebook when those values are provided.
    """
    fn = (first_name or "").strip()
    ln = (last_name or "").strip()
    if not fn or not ln or not cluster:
        return []

    qs = Prospect.objects.filter(
        is_dropped_off=False,
        pipeline_stage=Prospect.PipelineStage.INVITED,
    ).filter(Q(inviter_cluster=cluster) | Q(endorsed_cluster=cluster))
    qs = qs.filter(first_name__iexact=fn, last_name__iexact=ln)

    contact = (contact_info or "").strip()
    facebook = (facebook_name or "").strip()
    if contact or facebook:
        extra = Q()
        if contact:
            extra |= Q(contact_info__iexact=contact)
        if facebook:
            extra |= Q(facebook_name__iexact=facebook)
        # Prefer matches that also share contact/facebook when provided,
        # but still treat same name as a duplicate for invite create.
        name_matches = list(qs)
        contact_matches = list(qs.filter(extra))
        matches = contact_matches if contact_matches else name_matches
    else:
        matches = list(qs)

    if exclude_prospect_id is not None:
        matches = [p for p in matches if p.pk != exclude_prospect_id]
    return matches


def create_invited_prospect_for_cluster(
    cluster: Cluster,
    *,
    first_name: str,
    last_name: str,
    invited_by: Person,
    middle_name: str = "",
    suffix: str = "",
    gender: str = "",
    contact_info: str = "",
    facebook_name: str = "",
    notes: str = "",
    date_first_invited: Optional[date] = None,
    evangelism_group=None,
) -> Prospect:
    """
    Create an INVITED Prospect attributed to a cluster (e.g. from a weekly report).
    Forces inviter_cluster to the given cluster. Does not create a Person.
    """
    if not cluster:
        raise ValueError("cluster is required")
    if not invited_by:
        raise ValueError("invited_by is required")

    invite_date = date_first_invited or church_today()
    prospect = Prospect.objects.create(
        first_name=title_case_name(first_name),
        last_name=title_case_name(last_name),
        middle_name=title_case_name(middle_name),
        suffix=title_case_name(suffix),
        gender=gender or "",
        contact_info=(contact_info or "").strip(),
        facebook_name=(facebook_name or "").strip(),
        notes=(notes or "").strip(),
        invited_by=invited_by,
        inviter_cluster=cluster,
        evangelism_group=evangelism_group,
        pipeline_stage=Prospect.PipelineStage.INVITED,
        date_first_invited=invite_date,
        last_activity_date=invite_date,
    )
    try:
        update_monthly_tracking(
            prospect,
            MonthlyConversionTracking.Stage.INVITED,
            cluster,
            invite_date,
        )
    except ValueError:
        pass
    from .visitor_follow_up import ensure_visitor_follow_up_case

    ensure_visitor_follow_up_case(prospect)
    return prospect


def find_duplicate_invited_prospects_for_group(
    group: EvangelismGroup,
    first_name: str,
    last_name: str,
    *,
    contact_info: str = "",
    facebook_name: str = "",
    exclude_prospect_id: Optional[int] = None,
) -> List[Prospect]:
    """Soft-match INVITED (non-dropped) prospects for an evangelism group by name."""
    fn = (first_name or "").strip()
    ln = (last_name or "").strip()
    if not fn or not ln or not group:
        return []

    qs = Prospect.objects.filter(
        is_dropped_off=False,
        pipeline_stage=Prospect.PipelineStage.INVITED,
        evangelism_group=group,
    ).filter(first_name__iexact=fn, last_name__iexact=ln)

    contact = (contact_info or "").strip()
    facebook = (facebook_name or "").strip()
    if contact or facebook:
        extra = Q()
        if contact:
            extra |= Q(contact_info__iexact=contact)
        if facebook:
            extra |= Q(facebook_name__iexact=facebook)
        name_matches = list(qs)
        contact_matches = list(qs.filter(extra))
        matches = contact_matches if contact_matches else name_matches
    else:
        matches = list(qs)

    if exclude_prospect_id is not None:
        matches = [p for p in matches if p.pk != exclude_prospect_id]
    return matches


def create_invited_prospect_for_evangelism_group(
    group: EvangelismGroup,
    *,
    first_name: str,
    last_name: str,
    invited_by: Person,
    middle_name: str = "",
    suffix: str = "",
    gender: str = "",
    contact_info: str = "",
    facebook_name: str = "",
    notes: str = "",
    date_first_invited: Optional[date] = None,
) -> Prospect:
    """
    Create an INVITED Prospect attributed to an evangelism group (weekly report).
    Does not copy the inviter's cluster. Does not create a Person.
    """
    if not group:
        raise ValueError("evangelism_group is required")
    if not invited_by:
        raise ValueError("invited_by is required")

    invite_date = date_first_invited or church_today()
    prospect = Prospect.objects.create(
        first_name=title_case_name(first_name),
        last_name=title_case_name(last_name),
        middle_name=title_case_name(middle_name),
        suffix=title_case_name(suffix),
        gender=gender or "",
        contact_info=(contact_info or "").strip(),
        facebook_name=(facebook_name or "").strip(),
        notes=(notes or "").strip(),
        invited_by=invited_by,
        evangelism_group=group,
        pipeline_stage=Prospect.PipelineStage.INVITED,
        date_first_invited=invite_date,
        last_activity_date=invite_date,
    )
    if group.cluster_id:
        try:
            update_monthly_tracking(
                prospect,
                MonthlyConversionTracking.Stage.INVITED,
                group.cluster,
                invite_date,
            )
        except ValueError:
            pass
    from .visitor_follow_up import ensure_visitor_follow_up_case

    ensure_visitor_follow_up_case(prospect)
    return prospect


def encoded_visitor_prospect_defaults(person: Person) -> dict:
    """Copy encoded VISITOR Person fields onto a Prospect create payload."""
    stage = (
        Prospect.PipelineStage.ATTENDED
        if person.date_first_attended
        else Prospect.PipelineStage.INVITED
    )
    activity = person.date_first_attended or person.date_first_invited
    return {
        "first_name": person.first_name,
        "middle_name": person.middle_name or "",
        "last_name": person.last_name,
        "suffix": person.suffix or "",
        "gender": person.gender or "",
        "facebook_name": person.facebook_name or "",
        "contact_info": (person.phone or "").strip(),
        "invited_by": person.inviter,
        "pipeline_stage": stage,
        "date_first_invited": person.date_first_invited,
        "last_activity_date": activity,
    }


def mark_prospect_attended(
    prospect: Prospect,
    *,
    activity_date: Optional[date] = None,
    first_name: Optional[str] = None,
    last_name: Optional[str] = None,
    first_activity_attended: Optional[EventType] = None,
) -> Prospect:
    """
    Mark a prospect as ATTENDED: create/link Person, update stage and monthly tracking.
    Shared by ProspectViewSet.mark_attended and cluster weekly report promotion.
    """
    if activity_date is None:
        activity_date = church_today()

    if not prospect.person:
        fn = (first_name or "").strip() or prospect.first_name
        ln = (last_name or "").strip() or prospect.last_name
        if not fn or not ln:
            raise ValueError("first_name and last_name are required to create Person")
        create_kwargs = {
            "date_first_attended": activity_date,
        }
        if first_activity_attended is not None:
            create_kwargs["first_activity_attended"] = first_activity_attended
        create_person_from_prospect(
            prospect,
            fn,
            ln,
            **create_kwargs,
        )
    else:
        person = prospect.person
        if person.role == "VISITOR":
            updates = []
            if person.status != "ONGOING":
                person.status = "ONGOING"
                updates.append("status")
            if not person.date_first_attended:
                person.date_first_attended = activity_date
                updates.append("date_first_attended")
            if first_activity_attended is not None and not person.first_activity_attended_id:
                person.first_activity_attended = first_activity_attended
                updates.append("first_activity_attended")
            if prospect.facebook_name and not person.facebook_name:
                person.facebook_name = prospect.facebook_name
                updates.append("facebook_name")
            if updates:
                person.save(update_fields=updates)
        sync_prospect_invitation_journey_note(person, prospect)

    prospect.pipeline_stage = Prospect.PipelineStage.ATTENDED
    prospect.last_activity_date = activity_date
    prospect.save(
        update_fields=["pipeline_stage", "last_activity_date", "updated_at"]
    )

    cluster = prospect.inviter_cluster or prospect.endorsed_cluster
    if cluster:
        update_monthly_tracking(
            prospect,
            MonthlyConversionTracking.Stage.ATTENDED,
            cluster,
            prospect.last_activity_date,
        )
    from .visitor_follow_up import ensure_visitor_follow_up_case

    ensure_visitor_follow_up_case(prospect)
    return prospect


def prospect_belongs_to_cluster(prospect: Prospect, cluster: Cluster) -> bool:
    """True if prospect is attributed to the cluster via inviter or endorsed cluster."""
    if not prospect or not cluster:
        return False
    return (
        prospect.inviter_cluster_id == cluster.pk
        or prospect.endorsed_cluster_id == cluster.pk
    )


def _prospect_cluster_ids(prospect: Prospect) -> set:
    ids = set()
    if prospect.inviter_cluster_id:
        ids.add(prospect.inviter_cluster_id)
    if prospect.endorsed_cluster_id:
        ids.add(prospect.endorsed_cluster_id)
    return ids


def _inviter_in_branch(prospect: Prospect, branch_id) -> bool:
    if not branch_id or not prospect.invited_by_id:
        return False
    invited_by = prospect.invited_by
    return getattr(invited_by, "branch_id", None) == branch_id


def _unassigned_same_branch_q(branch_id) -> Q:
    if not branch_id:
        return Q(pk__in=[])
    return Q(
        inviter_cluster__isnull=True,
        endorsed_cluster__isnull=True,
        evangelism_group__isnull=True,
        invited_by__branch_id=branch_id,
    )


def _invited_unlinked_prospects():
    return Prospect.objects.filter(
        is_dropped_off=False,
        pipeline_stage=Prospect.PipelineStage.INVITED,
        person__isnull=True,
    )


def prospects_for_cluster_report(cluster: Cluster):
    """Invited, unlinked prospects for a cluster weekly-report picker.

    Includes rows already attributed to this cluster, plus same-branch invites
    that have no cluster and no evangelism group.
    """
    if cluster is None or not getattr(cluster, "pk", None):
        return Prospect.objects.none()
    attributed = Q(inviter_cluster_id=cluster.pk) | Q(endorsed_cluster_id=cluster.pk)
    return (
        _invited_unlinked_prospects()
        .filter(attributed | _unassigned_same_branch_q(cluster.branch_id))
        .distinct()
    )


def prospects_for_group_report(group: EvangelismGroup):
    """Invited, unlinked prospects for an evangelism weekly-report picker."""
    if group is None or not getattr(group, "pk", None):
        return Prospect.objects.none()
    attributed = Q(evangelism_group_id=group.pk)
    return (
        _invited_unlinked_prospects()
        .filter(attributed | _unassigned_same_branch_q(group.branch_id))
        .distinct()
    )


def prospects_for_branch_report(branch_id):
    """Invited, unlinked prospects for a branch Sunday Bible study picker."""
    if not branch_id:
        return Prospect.objects.none()
    return (
        _invited_unlinked_prospects()
        .filter(_prospect_branch_q(branch_id))
        .distinct()
    )


def cluster_report_prospect_block_reason(prospect: Prospect, cluster: Cluster) -> Optional[str]:
    """None when this prospect may be invited or attended on the cluster report."""
    if not prospect or not cluster:
        return "Cluster is required."
    foreign = _prospect_cluster_ids(prospect) - {cluster.pk}
    if foreign:
        return f"Prospect {prospect.pk} is attributed to another cluster."
    if _prospect_cluster_ids(prospect):
        return None
    if prospect.evangelism_group_id:
        return f"Prospect {prospect.pk} is not attributed to this cluster."
    if not _inviter_in_branch(prospect, cluster.branch_id):
        return f"Prospect {prospect.pk} is not attributed to this cluster."
    return None


def claim_unassigned_prospect_for_cluster(prospect: Prospect, cluster: Cluster) -> Prospect:
    """Set inviter_cluster when the prospect is not yet tied to a cluster."""
    reason = cluster_report_prospect_block_reason(prospect, cluster)
    if reason:
        raise ValueError(reason)
    if not prospect.inviter_cluster_id:
        prospect.inviter_cluster = cluster
        prospect.save(update_fields=["inviter_cluster"])
    return prospect


def group_report_prospect_block_reason(prospect: Prospect, group: EvangelismGroup) -> Optional[str]:
    """None when this prospect may be linked on the evangelism group report."""
    if not prospect or not group:
        return "Evangelism group is required."
    if prospect.evangelism_group_id and prospect.evangelism_group_id != group.pk:
        return (
            f"Prospect {prospect.pk} is not attributed to this evangelism group."
        )
    if prospect.evangelism_group_id == group.pk:
        return None
    if prospect.inviter_cluster_id or prospect.endorsed_cluster_id:
        return (
            f"Prospect {prospect.pk} is not attributed to this evangelism group."
        )
    if not _inviter_in_branch(prospect, group.branch_id):
        return (
            f"Prospect {prospect.pk} is not attributed to this evangelism group."
        )
    return None


def claim_unassigned_prospect_for_group(prospect: Prospect, group: EvangelismGroup) -> Prospect:
    """Set evangelism_group when the prospect is not yet tied to a group."""
    reason = group_report_prospect_block_reason(prospect, group)
    if reason:
        raise ValueError(reason)
    if not prospect.evangelism_group_id:
        prospect.evangelism_group = group
        prospect.save(update_fields=["evangelism_group"])
    return prospect


def update_monthly_tracking(
    prospect: Prospect,
    stage: str,
    cluster: Optional[Cluster] = None,
    tracking_date: Optional[date] = None,
) -> MonthlyConversionTracking:
    """
    Update monthly conversion tracking when prospect reaches new stage.
    Creates or updates tracking record for the current month.
    """
    if tracking_date is None:
        tracking_date = church_today()
    
    if cluster is None:
        cluster = prospect.inviter_cluster or prospect.endorsed_cluster
    
    if not cluster:
        raise ValueError("Cluster is required for monthly tracking")

    year = tracking_date.year
    month = tracking_date.month

    tracking, created = MonthlyConversionTracking.objects.get_or_create(
        cluster=cluster,
        prospect=prospect,
        year=year,
        month=month,
        stage=stage,
        defaults={
            "person": prospect.person,
            "first_date_in_stage": tracking_date,
        }
    )

    if not created and tracking.first_date_in_stage > tracking_date:
        tracking.first_date_in_stage = tracking_date
        tracking.save()

    return tracking


def calculate_monthly_statistics(
    cluster: Optional[Cluster] = None,
    year: Optional[int] = None,
    month: Optional[int] = None,
    branch_id: Optional[int] = None,
) -> List[Dict]:
    """
    Calculate monthly statistics by stage with proper unique person counting.
    Returns list of statistics dictionaries.
    """
    if year is None:
        year = timezone.now().year
    if month is None:
        month = timezone.now().month

    query = MonthlyConversionTracking.objects.filter(year=year, month=month)
    if cluster:
        query = query.filter(cluster=cluster)
    elif branch_id is not None:
        query = query.filter(cluster__branch_id=branch_id)

    # Get unique persons per stage (independent — same prospect can count in multiple stages)
    invited_prospects = query.filter(stage=MonthlyConversionTracking.Stage.INVITED).values_list("prospect_id", flat=True).distinct()
    attended_prospects = query.filter(stage=MonthlyConversionTracking.Stage.ATTENDED).values_list("prospect_id", flat=True).distinct()
    baptized_prospects = query.filter(stage=MonthlyConversionTracking.Stage.BAPTIZED).values_list("prospect_id", flat=True).distinct()
    received_hg_prospects = query.filter(stage=MonthlyConversionTracking.Stage.RECEIVED_HG).values_list("prospect_id", flat=True).distinct()

    invited_count = len(set(invited_prospects))
    attended_count = len(set(attended_prospects))

    # For BAPTIZED: count events (journey count)
    baptized_count = query.filter(stage=MonthlyConversionTracking.Stage.BAPTIZED).count()

    # For RECEIVED_HG: count events (journey count)
    received_hg_count = query.filter(stage=MonthlyConversionTracking.Stage.RECEIVED_HG).count()

    # For REACHED: count unique persons who completed all milestones in this month
    reached_person_ids = set()
    reached_people = annotate_people_reached_date(
        people_meeting_reached_milestones(
            Person.objects.filter(
                prospect_record__is_dropped_off=False,
            ).distinct()
        )
    )
    if cluster:
        reached_people = reached_people.filter(
            Q(prospect_record__inviter_cluster=cluster)
            | Q(prospect_record__endorsed_cluster=cluster)
        ).distinct()
    elif branch_id is not None:
        reached_people = reached_people.filter(branch_id=branch_id)

    for person in reached_people:
        if (
            person.reached_date
            and person.reached_date.year == year
            and person.reached_date.month == month
        ):
            prospect_qs = person.prospect_record.filter(is_dropped_off=False)
            if cluster:
                prospect_qs = prospect_qs.filter(
                    Q(inviter_cluster=cluster) | Q(endorsed_cluster=cluster)
                )
            reached_person_ids.update(prospect_qs.values_list("id", flat=True))

    converted_count = len(reached_person_ids)

    taken_ncc_count = count_taken_ncc_prospects_for_month(
        year=year,
        month=month,
        branch_id=branch_id,
        cluster_id=cluster.id if cluster else None,
    )

    result = {
        "year": year,
        "month": month,
        "cluster_id": cluster.id if cluster else None,
        "cluster_name": cluster.name if cluster else "All Clusters",
        "invited_count": invited_count,
        "attended_count": attended_count,
        "taken_ncc_count": taken_ncc_count,
        "baptized_count": baptized_count,
        "received_hg_count": received_hg_count,
        "converted_count": converted_count,
    }

    return [result]


UNASSIGNED_CLUSTER_SENTINELS = frozenset({"null", "none", "unassigned"})
PEOPLE_TALLY_GROUP_BY_MONTH = "month"
PEOPLE_TALLY_GROUP_BY_CLUSTER = "cluster"
PEOPLE_TALLY_GROUP_BY_CORD = "cord"
PEOPLE_TALLY_ROW_CLUSTER = "cluster"
PEOPLE_TALLY_ROW_UNASSIGNED = "unassigned"
PEOPLE_TALLY_ROW_CORD = "cord"
PEOPLE_TALLY_ROW_UNCORDED = "uncorded"
PEOPLE_TALLY_ROW_TOTAL = "total"


def parse_people_tally_months(raw: Optional[str]) -> List[int]:
    """Parse comma-separated months; empty/missing means the full year."""
    if raw in (None, ""):
        return list(range(1, 13))
    months: List[int] = []
    seen = set()
    for part in str(raw).split(","):
        token = part.strip()
        if not token:
            continue
        try:
            month = int(token)
        except (TypeError, ValueError) as exc:
            raise ValueError("months must be comma-separated integers 1-12.") from exc
        if month < 1 or month > 12:
            raise ValueError("months must be comma-separated integers 1-12.")
        if month not in seen:
            seen.add(month)
            months.append(month)
    if not months:
        return list(range(1, 13))
    months.sort()
    return months


def date_field_in_iso_weeks_q(
    field: str,
    year: int,
    weeks: Sequence[int],
) -> Q:
    """Match DateField / DateTimeField values that fall in any selected ISO week."""
    q = Q()
    for week in weeks:
        start = date.fromisocalendar(year, int(week), 1)
        end_exclusive = date.fromisocalendar(year, int(week), 7) + timedelta(days=1)
        start_dt = timezone.make_aware(datetime.combine(start, datetime.min.time()))
        end_exclusive_dt = timezone.make_aware(
            datetime.combine(end_exclusive, datetime.min.time())
        )
        q |= Q(**{f"{field}__gte": start_dt, f"{field}__lt": end_exclusive_dt})
    return q if weeks else Q(pk__in=[])


def people_tally_date_window_q(
    field: str,
    *,
    year: int,
    months: Sequence[int],
    weeks: Optional[Sequence[int]] = None,
) -> Q:
    """Year+months filter, or ISO-week ranges when ``weeks`` is provided."""
    if weeks:
        return date_field_in_iso_weeks_q(field, year, weeks)
    month_list = list(months)
    if not month_list:
        return Q(pk__in=[])
    return Q(**{f"{field}__year": year, f"{field}__month__in": month_list})


def parse_people_tally_group_by(raw: Optional[str]) -> str:
    if raw in (None, "", PEOPLE_TALLY_GROUP_BY_MONTH):
        return PEOPLE_TALLY_GROUP_BY_MONTH
    if raw == PEOPLE_TALLY_GROUP_BY_CLUSTER:
        return PEOPLE_TALLY_GROUP_BY_CLUSTER
    if raw == PEOPLE_TALLY_GROUP_BY_CORD:
        return PEOPLE_TALLY_GROUP_BY_CORD
    raise ValueError("group_by must be month, cluster, or cord.")


def is_unassigned_cluster_param(raw: Optional[str]) -> bool:
    if raw in (None, ""):
        return False
    return str(raw).lower() in UNASSIGNED_CLUSTER_SENTINELS


UNCORDED_CORD_SENTINELS = frozenset({"uncorded", "none", "null"})


def is_uncorded_cord_param(raw: Optional[str]) -> bool:
    if raw in (None, ""):
        return False
    return str(raw).lower() in UNCORDED_CORD_SENTINELS


def person_ids_with_ncc_sessions_for_months(
    *,
    year: int,
    months: Sequence[int],
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    group_person_ids: Optional[frozenset] = None,
    unclustered: bool = False,
    weeks: Optional[Sequence[int]] = None,
) -> set:
    """Distinct people whose lessons_started_at falls in any of the given months/weeks."""
    month_list = list(months)
    if not weeks and not month_list:
        return set()

    qs = Person.objects.exclude(role="ADMIN").filter(
        people_tally_date_window_q(
            "lessons_started_at",
            year=year,
            months=month_list,
            weeks=weeks,
        )
    )
    if branch_id is not None:
        qs = qs.filter(branch_id=branch_id)
    if unclustered:
        qs = qs.filter(clusters__isnull=True)
    elif cluster_id is not None:
        qs = qs.filter(clusters__id=cluster_id)
    elif evangelism_group_id is not None:
        gp_ids = group_person_ids or frozenset()
        if gp_ids:
            qs = qs.filter(id__in=gp_ids)
        else:
            qs = qs.none()

    return set(qs.values_list("id", flat=True).distinct())


def person_ids_with_ncc_sessions_for_month(
    *,
    year: int,
    month: int,
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    group_person_ids: Optional[frozenset] = None,
) -> set:
    """Distinct people whose lessons_started_at falls in a month (People Tally NCC)."""
    return person_ids_with_ncc_sessions_for_months(
        year=year,
        months=[month],
        branch_id=branch_id,
        cluster_id=cluster_id,
        evangelism_group_id=evangelism_group_id,
        group_person_ids=group_person_ids,
    )


def ensure_earliest_invite_date(
    prospect: Prospect,
    meeting_date: Optional[date],
) -> Prospect:
    """Keep the earliest invite date on Prospect.

    If a linked Person exists but has not attended yet, sync the same earliest
    invite onto the Person. Once they have attended, Person milestones are the
    source of truth and are left alone.
    """
    if meeting_date is None:
        return prospect

    prospect_updates: List[str] = []
    if prospect.date_first_invited is None:
        prospect.date_first_invited = meeting_date
        prospect_updates.append("date_first_invited")
    elif meeting_date < prospect.date_first_invited:
        prospect.date_first_invited = meeting_date
        prospect_updates.append("date_first_invited")

    if prospect_updates:
        prospect.save(update_fields=prospect_updates)

    from .visitor_follow_up import touch_prospect_activity

    touch_prospect_activity(prospect, meeting_date)

    person = prospect.person
    if person is not None and person.date_first_attended is None:
        person_updates: List[str] = []
        invite = prospect.date_first_invited or meeting_date
        if person.date_first_invited is None:
            person.date_first_invited = invite
            person_updates.append("date_first_invited")
        elif invite < person.date_first_invited:
            person.date_first_invited = invite
            person_updates.append("date_first_invited")
        if person_updates:
            person.save(update_fields=person_updates)

    return prospect


def people_tally_unlinked_invited_prospect_ids(
    *,
    year: int,
    months: Sequence[int],
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    unclustered: bool = False,
    weeks: Optional[Sequence[int]] = None,
) -> Set[int]:
    """Still-unlinked Prospects whose first invite falls in the tally window."""
    month_list = list(months)
    qs = Prospect.objects.filter(
        person__isnull=True,
        is_dropped_off=False,
    ).filter(
        people_tally_date_window_q(
            "date_first_invited",
            year=year,
            months=month_list,
            weeks=weeks,
        )
    )
    if branch_id is not None:
        qs = qs.filter(_prospect_branch_q(branch_id))
    if unclustered:
        qs = qs.filter(
            inviter_cluster__isnull=True,
            endorsed_cluster__isnull=True,
        )
    elif cluster_id is not None:
        qs = qs.filter(
            Q(inviter_cluster_id=cluster_id) | Q(endorsed_cluster_id=cluster_id)
        )
    elif evangelism_group_id is not None:
        qs = qs.filter(evangelism_group_id=evangelism_group_id)
    return set(qs.values_list("id", flat=True))


PEOPLE_TALLY_PROSPECT_SET_KEYS = frozenset({"invited_prospects", "followed_up_prospects"})


def people_tally_followed_up_id_sets(
    *,
    year: int,
    months: Sequence[int],
    base_qs,
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    unclustered: bool = False,
    weeks: Optional[Sequence[int]] = None,
) -> Dict[str, Set[int]]:
    """Distinct visitors with ≥1 completed FollowUpTask in the tally window.

    Linked prospects contribute Person PKs (``followed_up``); still-unlinked
    non-dropped prospects contribute Prospect PKs (``followed_up_prospects``).
    Multiple completed tasks for the same visitor still count once.
    """
    month_list = list(months)
    empty = {"followed_up": set(), "followed_up_prospects": set()}
    if not weeks and not month_list:
        return empty

    completed_tasks = FollowUpTask.objects.filter(
        status=FollowUpTask.Status.COMPLETED,
        completed_date__isnull=False,
    ).filter(
        people_tally_date_window_q(
            "completed_date",
            year=year,
            months=month_list,
            weeks=weeks,
        )
    )
    prospect_ids_with_completion = set(
        completed_tasks.values_list("prospect_id", flat=True).distinct()
    )
    if not prospect_ids_with_completion:
        return empty

    linked_person_ids = set(
        Prospect.objects.filter(
            id__in=prospect_ids_with_completion,
            person_id__isnull=False,
        ).values_list("person_id", flat=True)
    )
    scoped_person_ids = set(base_qs.values_list("id", flat=True))
    followed_up = linked_person_ids & scoped_person_ids

    unlinked_qs = Prospect.objects.filter(
        id__in=prospect_ids_with_completion,
        person__isnull=True,
        is_dropped_off=False,
    )
    if branch_id is not None:
        unlinked_qs = unlinked_qs.filter(_prospect_branch_q(branch_id))
    if unclustered:
        unlinked_qs = unlinked_qs.filter(
            inviter_cluster__isnull=True,
            endorsed_cluster__isnull=True,
        )
    elif cluster_id is not None:
        unlinked_qs = unlinked_qs.filter(
            Q(inviter_cluster_id=cluster_id) | Q(endorsed_cluster_id=cluster_id)
        )
    elif evangelism_group_id is not None:
        unlinked_qs = unlinked_qs.filter(evangelism_group_id=evangelism_group_id)
    followed_up_prospects = set(unlinked_qs.values_list("id", flat=True))

    return {
        "followed_up": followed_up,
        "followed_up_prospects": followed_up_prospects,
    }


def people_tally_id_sets(
    *,
    year: int,
    months: Sequence[int],
    base_qs,
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    group_person_ids: Optional[frozenset] = None,
    unclustered: bool = False,
    weeks: Optional[Sequence[int]] = None,
) -> Dict[str, Set[int]]:
    """ID sets for each people-tally column over the given months/weeks.

    Person-keyed sets use Person PKs. ``invited_prospects`` and
    ``followed_up_prospects`` use Prospect PKs for still-unlinked rows and must
    not be mixed into person membership lookups. Followed-up is not part of
    Unique HC.
    """
    month_list = list(months)
    scoped_qs = base_qs
    if unclustered:
        scoped_qs = scoped_qs.filter(clusters__isnull=True).distinct()

    invited_ids = set(
        scoped_qs.filter(role="VISITOR")
        .filter(
            people_tally_date_window_q(
                "date_first_invited",
                year=year,
                months=month_list,
                weeks=weeks,
            )
        )
        .values_list("id", flat=True)
    )
    invited_prospect_ids = people_tally_unlinked_invited_prospect_ids(
        year=year,
        months=month_list,
        weeks=weeks,
        branch_id=branch_id,
        cluster_id=cluster_id,
        evangelism_group_id=evangelism_group_id,
        unclustered=unclustered,
    )
    attended_ids = set(
        scoped_qs.filter(role="VISITOR")
        .filter(
            people_tally_date_window_q(
                "date_first_attended",
                year=year,
                months=month_list,
                weeks=weeks,
            )
        )
        .values_list("id", flat=True)
    )
    followed_up_sets = people_tally_followed_up_id_sets(
        year=year,
        months=month_list,
        weeks=weeks,
        base_qs=scoped_qs,
        branch_id=branch_id,
        cluster_id=cluster_id,
        evangelism_group_id=evangelism_group_id,
        unclustered=unclustered,
    )
    students_ids = person_ids_with_ncc_sessions_for_months(
        year=year,
        months=month_list,
        weeks=weeks,
        branch_id=branch_id,
        cluster_id=cluster_id,
        evangelism_group_id=evangelism_group_id,
        group_person_ids=group_person_ids,
        unclustered=unclustered,
    )
    baptized_ids = set(
        scoped_qs.filter(
            people_tally_date_window_q(
                "water_baptism_date",
                year=year,
                months=month_list,
                weeks=weeks,
            )
        ).values_list("id", flat=True)
    )
    received_hg_ids = set(
        scoped_qs.filter(
            people_tally_date_window_q(
                "spirit_baptism_date",
                year=year,
                months=month_list,
                weeks=weeks,
            )
        ).values_list("id", flat=True)
    )
    reached_ids = set(
        annotate_people_reached_date(people_meeting_reached_milestones(scoped_qs))
        .filter(
            people_tally_date_window_q(
                "reached_date",
                year=year,
                months=month_list,
                weeks=weeks,
            )
        )
        .values_list("id", flat=True)
    )
    unique_hc_ids = (
        invited_ids
        | attended_ids
        | students_ids
        | baptized_ids
        | received_hg_ids
        | reached_ids
    )
    return {
        "invited": invited_ids,
        "invited_prospects": invited_prospect_ids,
        "attended": attended_ids,
        "followed_up": followed_up_sets["followed_up"],
        "followed_up_prospects": followed_up_sets["followed_up_prospects"],
        "students": students_ids,
        "baptized": baptized_ids,
        "received_hg": received_hg_ids,
        "reached": reached_ids,
        "unique_hc": unique_hc_ids,
    }


def people_tally_counts_from_ids(id_sets: Dict[str, Set[int]]) -> Dict[str, int]:
    # Unlinked prospects fill Invited and Followed up. Unique HC and other
    # harvest milestones are Person-profile based.
    invited_prospects = id_sets.get("invited_prospects") or set()
    followed_up_prospects = id_sets.get("followed_up_prospects") or set()
    return {
        "invited_count": len(id_sets["invited"]) + len(invited_prospects),
        "attended_count": len(id_sets["attended"]),
        "followed_up_count": len(id_sets.get("followed_up") or set())
        + len(followed_up_prospects),
        "students_count": len(id_sets["students"]),
        "baptized_count": len(id_sets["baptized"]),
        "received_hg_count": len(id_sets["received_hg"]),
        "reached_count": len(id_sets["reached"]),
        "unique_hc_count": len(id_sets["unique_hc"]),
    }


def _person_id_sets_only(id_sets: Dict[str, Set[int]]) -> Set[int]:
    """Union of person-keyed tally sets (excludes prospect-keyed sets)."""
    person_ids: Set[int] = set()
    for key, ids in id_sets.items():
        if key in PEOPLE_TALLY_PROSPECT_SET_KEYS:
            continue
        person_ids |= ids
    return person_ids


def _prospect_cluster_ids_map(prospect_ids: Set[int]) -> Dict[int, Set[int]]:
    mapping: Dict[int, Set[int]] = defaultdict(set)
    if not prospect_ids:
        return mapping
    rows = Prospect.objects.filter(id__in=prospect_ids).values_list(
        "id", "inviter_cluster_id", "endorsed_cluster_id"
    )
    for prospect_id, inviter_cluster_id, endorsed_cluster_id in rows:
        if inviter_cluster_id:
            mapping[prospect_id].add(inviter_cluster_id)
        if endorsed_cluster_id:
            mapping[prospect_id].add(endorsed_cluster_id)
    return mapping


def build_people_tally_month_rows(
    *,
    year: int,
    base_qs,
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    group_person_ids: Optional[frozenset] = None,
    unclustered: bool = False,
) -> List[dict]:
    rows = []
    for month in range(1, 13):
        id_sets = people_tally_id_sets(
            year=year,
            months=[month],
            base_qs=base_qs,
            branch_id=branch_id,
            cluster_id=cluster_id,
            evangelism_group_id=evangelism_group_id,
            group_person_ids=group_person_ids,
            unclustered=unclustered,
        )
        rows.append(
            {
                "month": month,
                "year": year,
                **people_tally_counts_from_ids(id_sets),
            }
        )
    # Year Total is a distinct-person union across all 12 months (not a sum of
    # monthly cells), matching cluster/cord Total semantics.
    year_sets = people_tally_id_sets(
        year=year,
        months=list(range(1, 13)),
        base_qs=base_qs,
        branch_id=branch_id,
        cluster_id=cluster_id,
        evangelism_group_id=evangelism_group_id,
        group_person_ids=group_person_ids,
        unclustered=unclustered,
    )
    rows.append(
        {
            "month": None,
            "year": year,
            "row_kind": PEOPLE_TALLY_ROW_TOTAL,
            **people_tally_counts_from_ids(year_sets),
        }
    )
    return rows


def _cluster_display_name(cluster: Cluster) -> str:
    return (cluster.name or cluster.code or f"Cluster {cluster.id}").strip()


def _subset_ids_for_clusters(
    id_sets: Dict[str, Set[int]],
    person_cluster_ids: Dict[int, Set[int]],
    *,
    cluster_id: Optional[int] = None,
    unassigned: bool = False,
    prospect_cluster_ids: Optional[Dict[int, Set[int]]] = None,
) -> Dict[str, Set[int]]:
    prospect_cluster_ids = prospect_cluster_ids or {}

    def matches_person(person_id: int) -> bool:
        memberships = person_cluster_ids.get(person_id) or set()
        if unassigned:
            return not memberships
        return cluster_id in memberships

    def matches_prospect(prospect_id: int) -> bool:
        memberships = prospect_cluster_ids.get(prospect_id) or set()
        if unassigned:
            return not memberships
        return cluster_id in memberships

    result: Dict[str, Set[int]] = {}
    for key, ids in id_sets.items():
        if key in PEOPLE_TALLY_PROSPECT_SET_KEYS:
            result[key] = {pid for pid in ids if matches_prospect(pid)}
        else:
            result[key] = {pid for pid in ids if matches_person(pid)}
    return result


def build_people_tally_cluster_rows(
    *,
    year: int,
    months: Sequence[int],
    branch_id: int,
    base_qs,
    weeks: Optional[Sequence[int]] = None,
) -> List[dict]:
    """One row per active cluster, optional Unassigned, then a Total union row."""
    clusters = list(
        Cluster.objects.filter(branch_id=branch_id, is_active=True).order_by(
            "name", "code", "id"
        )
    )
    id_sets = people_tally_id_sets(
        year=year,
        months=months,
        weeks=weeks,
        base_qs=base_qs,
        branch_id=branch_id,
    )
    all_ids = _person_id_sets_only(id_sets)
    prospect_cluster_ids = _prospect_cluster_ids_map(
        (id_sets.get("invited_prospects") or set())
        | (id_sets.get("followed_up_prospects") or set())
    )

    person_cluster_ids: Dict[int, Set[int]] = defaultdict(set)
    if clusters and all_ids:
        memberships = Cluster.members.through.objects.filter(
            cluster_id__in=[cluster.id for cluster in clusters],
            person_id__in=all_ids,
        ).values_list("person_id", "cluster_id")
        for person_id, cluster_id in memberships:
            person_cluster_ids[person_id].add(cluster_id)

    rows: List[dict] = []
    for cluster in clusters:
        clustered = _subset_ids_for_clusters(
            id_sets,
            person_cluster_ids,
            cluster_id=cluster.id,
            prospect_cluster_ids=prospect_cluster_ids,
        )
        rows.append(
            {
                "month": None,
                "year": year,
                "cluster_id": cluster.id,
                "cluster_name": _cluster_display_name(cluster),
                "cluster_code": cluster.code,
                "row_kind": PEOPLE_TALLY_ROW_CLUSTER,
                **people_tally_counts_from_ids(clustered),
            }
        )

    unassigned_sets = _subset_ids_for_clusters(
        id_sets,
        person_cluster_ids,
        unassigned=True,
        prospect_cluster_ids=prospect_cluster_ids,
    )
    if any(unassigned_sets.values()):
        rows.append(
            {
                "month": None,
                "year": year,
                "cluster_id": None,
                "cluster_name": "Unassigned",
                "cluster_code": None,
                "row_kind": PEOPLE_TALLY_ROW_UNASSIGNED,
                **people_tally_counts_from_ids(unassigned_sets),
            }
        )

    rows.append(
        {
            "month": None,
            "year": year,
            "cluster_id": None,
            "cluster_name": "Total",
            "cluster_code": None,
            "row_kind": PEOPLE_TALLY_ROW_TOTAL,
            **people_tally_counts_from_ids(id_sets),
        }
    )
    return rows


def _person_active_cord_map(
    *,
    branch_id: int,
    person_ids: Set[int],
    allowed_cluster_ids: Optional[Set[int]] = None,
) -> Dict[int, "ClusterCord"]:
    """Map person_id → first active cord in the branch (lowest cord id)."""
    from apps.clusters.models import ClusterCord, ClusterCordMembership

    if not person_ids:
        return {}
    qs = (
        ClusterCordMembership.objects.filter(
            person_id__in=person_ids,
            cord__is_active=True,
            cord__cluster__branch_id=branch_id,
            cord__cluster__is_active=True,
        )
        .select_related("cord", "cord__cluster")
        .order_by("person_id", "cord_id")
    )
    if allowed_cluster_ids is not None:
        qs = qs.filter(cord__cluster_id__in=allowed_cluster_ids)
    mapping: Dict[int, ClusterCord] = {}
    for membership in qs:
        if membership.person_id not in mapping:
            mapping[membership.person_id] = membership.cord
    return mapping


def build_people_tally_cord_rows(
    *,
    year: int,
    months: Sequence[int],
    branch_id: int,
    base_qs,
    weeks: Optional[Sequence[int]] = None,
    allowed_cluster_ids: Optional[Set[int]] = None,
) -> List[dict]:
    """One row per active 5x5 cord, optional Uncorded, then Total."""
    from apps.clusters.models import ClusterCord

    cords_qs = ClusterCord.objects.filter(
        is_active=True,
        cluster__branch_id=branch_id,
        cluster__is_active=True,
    ).select_related("cluster")
    if allowed_cluster_ids is not None:
        cords_qs = cords_qs.filter(cluster_id__in=allowed_cluster_ids)
    cords = list(cords_qs.order_by("name", "id"))

    id_sets = people_tally_id_sets(
        year=year,
        months=months,
        weeks=weeks,
        base_qs=base_qs,
        branch_id=branch_id,
    )
    all_ids = _person_id_sets_only(id_sets)
    unlinked_prospects = (id_sets.get("invited_prospects") or set()) | (
        id_sets.get("followed_up_prospects") or set()
    )

    person_cord = _person_active_cord_map(
        branch_id=branch_id,
        person_ids=all_ids,
        allowed_cluster_ids=allowed_cluster_ids,
    )
    cord_member_ids: Dict[int, Set[int]] = defaultdict(set)
    for person_id, cord in person_cord.items():
        cord_member_ids[cord.id].add(person_id)

    rows: List[dict] = []
    for cord in cords:
        # Unlinked prospects have no cord membership — cord rows stay person-only.
        subset = {
            key: (
                set()
                if key in PEOPLE_TALLY_PROSPECT_SET_KEYS
                else ids & cord_member_ids.get(cord.id, set())
            )
            for key, ids in id_sets.items()
        }
        cluster = cord.cluster
        rows.append(
            {
                "month": None,
                "year": year,
                "cord_id": cord.id,
                "cord_name": (cord.name or f"Cord {cord.id}").strip(),
                "cluster_id": cluster.id,
                "cluster_name": _cluster_display_name(cluster),
                "cluster_code": cluster.code,
                "row_kind": PEOPLE_TALLY_ROW_CORD,
                **people_tally_counts_from_ids(subset),
            }
        )

    corded_ids = set(person_cord.keys())
    uncorded = {
        key: (
            set(ids)
            if key in PEOPLE_TALLY_PROSPECT_SET_KEYS
            else ids - corded_ids
        )
        for key, ids in id_sets.items()
    }
    if any(uncorded.values()) or unlinked_prospects:
        rows.append(
            {
                "month": None,
                "year": year,
                "cord_id": None,
                "cord_name": "Uncorded",
                "cluster_id": None,
                "cluster_name": None,
                "cluster_code": None,
                "row_kind": PEOPLE_TALLY_ROW_UNCORDED,
                **people_tally_counts_from_ids(uncorded),
            }
        )

    rows.append(
        {
            "month": None,
            "year": year,
            "cord_id": None,
            "cord_name": "Total",
            "cluster_id": None,
            "cluster_name": None,
            "cluster_code": None,
            "row_kind": PEOPLE_TALLY_ROW_TOTAL,
            **people_tally_counts_from_ids(id_sets),
        }
    )
    return rows


def count_taken_ncc_prospects_for_month(
    *,
    year: int,
    month: int,
    branch_id: Optional[int] = None,
    cluster_id: Optional[int] = None,
    evangelism_group_id: Optional[int] = None,
    group_person_ids: Optional[frozenset] = None,
) -> int:
    """Count unique people whose lessons_started_at falls in a month (People Tally NCC)."""
    return len(
        person_ids_with_ncc_sessions_for_month(
            year=year,
            month=month,
            branch_id=branch_id,
            cluster_id=cluster_id,
            evangelism_group_id=evangelism_group_id,
            group_person_ids=group_person_ids,
        )
    )


def check_conversion_completion(
    prospect: Prospect,
    year: int,
    cluster: Optional[Cluster] = None,
) -> bool:
    """
    Check if prospect has completed both BAPTIZED and RECEIVED_HG within same year.
    """
    if cluster is None:
        cluster = prospect.inviter_cluster or prospect.endorsed_cluster
    
    if not cluster:
        return False

    baptized = MonthlyConversionTracking.objects.filter(
        prospect=prospect,
        cluster=cluster,
        year=year,
        stage=MonthlyConversionTracking.Stage.BAPTIZED
    ).exists()

    received_hg = MonthlyConversionTracking.objects.filter(
        prospect=prospect,
        cluster=cluster,
        year=year,
        stage=MonthlyConversionTracking.Stage.RECEIVED_HG
    ).exists()

    return baptized and received_hg


def endorse_visitor_to_cluster(prospect: Prospect, cluster: Cluster) -> Prospect:
    """
    Transfer visitor to a different cluster.
    """
    prospect.endorsed_cluster = cluster
    prospect.save(update_fields=["endorsed_cluster"])
    return prospect


def get_cluster_visitors(cluster: Cluster) -> List[Prospect]:
    """
    Get all visitors for a cluster (from inviter's cluster or endorsed).
    """
    return Prospect.objects.filter(
        Q(inviter_cluster=cluster) | Q(endorsed_cluster=cluster),
        is_dropped_off=False
    ).distinct()


def _prior_year_week_q(year: int, week_number: int) -> Q:
    return Q(year__lt=year) | Q(year=year, week_number__lt=week_number)


def previous_report_visitors_for_group(
    group: EvangelismGroup,
    *,
    year: int,
    week_number: int,
    exclude_report_id: Optional[int] = None,
) -> Dict[str, List[int]]:
    """
    Person IDs from earlier weekly reports for this group.

    Visitors: unique visitors_attended on prior evangelism reports, plus
    prior cluster weekly reports when the group has a linked cluster.
    Members: unique members_attended on prior evangelism reports only
    (group roster attendance).
    Auto-select (most_recent_*): attendees on the latest prior evangelism
    report, and for visitors also the latest prior linked cluster report.
    """
    ev_qs = EvangelismWeeklyReport.objects.filter(
        evangelism_group=group,
    ).filter(_prior_year_week_q(year, week_number))
    if exclude_report_id is not None:
        ev_qs = ev_qs.exclude(pk=exclude_report_id)

    previously_visitors: Set[int] = set(
        Person.objects.filter(evangelism_reports_as_visitor__in=ev_qs)
        .values_list("id", flat=True)
        .distinct()
    )
    previously_members: Set[int] = set(
        Person.objects.filter(evangelism_reports_as_member__in=ev_qs)
        .values_list("id", flat=True)
        .distinct()
    )
    most_recent_visitors: Set[int] = set()
    most_recent_members: Set[int] = set()

    latest_ev = ev_qs.order_by("-year", "-week_number", "-id").first()
    if latest_ev is not None:
        most_recent_visitors.update(
            latest_ev.visitors_attended.values_list("id", flat=True)
        )
        most_recent_members.update(
            latest_ev.members_attended.values_list("id", flat=True)
        )

    if group.cluster_id:
        cluster_qs = ClusterWeeklyReport.objects.filter(
            cluster_id=group.cluster_id,
        ).filter(_prior_year_week_q(year, week_number))
        previously_visitors.update(
            Person.objects.filter(cluster_reports_as_visitor__in=cluster_qs)
            .values_list("id", flat=True)
            .distinct()
        )
        latest_cluster = cluster_qs.order_by("-year", "-week_number", "-id").first()
        if latest_cluster is not None:
            most_recent_visitors.update(
                latest_cluster.visitors_attended.values_list("id", flat=True)
            )

    return {
        "previously_attended_visitor_ids": sorted(previously_visitors),
        "most_recent_visitor_ids": sorted(most_recent_visitors),
        "previously_attended_member_ids": sorted(previously_members),
        "most_recent_member_ids": sorted(most_recent_members),
    }


def detect_drop_offs(inactivity_days: int = 30) -> List[Prospect]:
    """
    Auto-detect drop-offs based on inactivity period (default 30 days).
    Returns list of prospects that should be marked as dropped off.
    """
    cutoff_date = church_today() - timedelta(days=inactivity_days)
    
    prospects = Prospect.objects.filter(
        is_dropped_off=False,
        last_activity_date__lt=cutoff_date
    ).exclude(
        pipeline_stage=Prospect.PipelineStage.REACHED
    )

    return list(prospects)


def check_lesson_completion(prospect: Prospect) -> bool:
    """Whether the prospect's lesson completion flag allows baptism."""

    return prospect.has_finished_lessons


def update_person_baptism_dates(
    conversion: Conversion, notes: Optional[str] = None
) -> None:
    """
    Sync conversion data to Person model.
    """
    person = conversion.person
    baptized_by = getattr(conversion, "_baptism_verified_by", UNSET)
    hg_witnessed_by = getattr(conversion, "_spirit_verified_by", UNSET)
    stash_baptism_verifiers(
        person,
        baptized_by=baptized_by,
        hg_witnessed_by=hg_witnessed_by,
        baptized_by_first_name=getattr(conversion, "_baptism_hist_first", UNSET),
        baptized_by_last_name=getattr(conversion, "_baptism_hist_last", UNSET),
        hg_witnessed_by_first_name=getattr(conversion, "_spirit_hist_first", UNSET),
        hg_witnessed_by_last_name=getattr(conversion, "_spirit_hist_last", UNSET),
    )
    if conversion.water_baptism_date:
        person.water_baptism_date = conversion.water_baptism_date
    if conversion.spirit_baptism_date:
        person.spirit_baptism_date = conversion.spirit_baptism_date
    person.save(update_fields=["water_baptism_date", "spirit_baptism_date"])

    if not notes:
        return

    if person.date_first_attended:
        Journey.objects.filter(
            user=person, type="NOTE", date=person.date_first_attended
        ).update(description=notes)

    if conversion.water_baptism_date:
        Journey.objects.filter(
            user=person, type="BAPTISM", date=conversion.water_baptism_date
        ).update(description=notes)

    if conversion.spirit_baptism_date:
        Journey.objects.filter(
            user=person, type="SPIRIT", date=conversion.spirit_baptism_date
        ).update(description=notes)


_PIPELINE_STAGE_ORDER = {
    Prospect.PipelineStage.INVITED: 0,
    Prospect.PipelineStage.ATTENDED: 1,
    Prospect.PipelineStage.TAKEN_NCC: 2,
    Prospect.PipelineStage.BAPTIZED: 3,
    Prospect.PipelineStage.RECEIVED_HG: 4,
    Prospect.PipelineStage.REACHED: 5,
}


def stages_at_or_beyond(stage: str) -> List[str]:
    min_order = _PIPELINE_STAGE_ORDER[stage]
    return [
        key for key, order in _PIPELINE_STAGE_ORDER.items() if order >= min_order
    ]


def person_has_ncc_session(person: Person) -> bool:
    from apps.lessons.models import LessonSessionReport

    return LessonSessionReport.objects.filter(student_id=person.pk).exists()


def person_has_active_lesson_teacher(person: Person) -> bool:
    from apps.lessons.models import LessonStudentEnrollment

    return LessonStudentEnrollment.objects.filter(
        student_id=person.pk,
        is_active=True,
        teacher_id__isnull=False,
    ).exists()


def person_has_taken_ncc_milestone(
    person: Person,
    *,
    lesson_start_date: Optional[date] = None,
) -> bool:
    """
    Taken NCC for pipeline / reached milestones.

    Requires lessons_started_at (or an explicit lesson_start_date) or an active
    Lessons enrollment with a teacher — not a bare session report alone.
    """
    if lesson_start_date or getattr(person, "lessons_started_at", None):
        return True
    return person_has_active_lesson_teacher(person)


def get_earliest_ncc_session_date(person: Person) -> Optional[date]:
    from apps.lessons.models import LessonSessionReport

    return (
        LessonSessionReport.objects.filter(student_id=person.pk)
        .order_by("session_date")
        .values_list("session_date", flat=True)
        .first()
    )


def person_meets_all_reached_milestones(person: Person) -> bool:
    if not person.date_first_invited:
        return False
    if not person.date_first_attended:
        return False
    if not person_has_taken_ncc_milestone(person):
        return False
    if not person.water_baptism_date:
        return False
    if not person.spirit_baptism_date:
        return False
    return True


def get_latest_milestone_date(person: Person) -> Optional[date]:
    dates = [
        person.date_first_invited,
        person.date_first_attended,
        get_earliest_ncc_session_date(person),
        getattr(person, "lessons_started_at", None),
        person.water_baptism_date,
        person.spirit_baptism_date,
    ]
    present = [d for d in dates if d is not None]
    return max(present) if present else None


def people_meeting_reached_milestones(qs):
    from django.db.models import Exists, OuterRef, Q

    from apps.lessons.models import LessonStudentEnrollment

    active_teacher = LessonStudentEnrollment.objects.filter(
        student_id=OuterRef("pk"),
        is_active=True,
        teacher_id__isnull=False,
    )
    return qs.filter(
        date_first_invited__isnull=False,
        date_first_attended__isnull=False,
        water_baptism_date__isnull=False,
        spirit_baptism_date__isnull=False,
    ).filter(Q(lessons_started_at__isnull=False) | Exists(active_teacher))


def annotate_people_reached_date(qs):
    from django.db.models import OuterRef, Subquery
    from django.db.models.functions import Coalesce, Greatest
    from apps.lessons.models import LessonSessionReport

    earliest_ncc = (
        LessonSessionReport.objects.filter(student_id=OuterRef("pk"))
        .order_by("session_date")
        .values("session_date")[:1]
    )
    return qs.annotate(
        earliest_ncc_date=Coalesce(Subquery(earliest_ncc), "lessons_started_at")
    ).annotate(
        reached_date=Greatest(
            "date_first_invited",
            "date_first_attended",
            "earliest_ncc_date",
            "water_baptism_date",
            "spirit_baptism_date",
        )
    )


def resolve_pipeline_stage_for_person(
    person: Person,
    *,
    lesson_start_date: Optional[date] = None,
) -> str:
    if person_meets_all_reached_milestones(person):
        return Prospect.PipelineStage.REACHED

    has_ncc_tracking = person_has_taken_ncc_milestone(
        person, lesson_start_date=lesson_start_date
    )

    milestones = [
        (Prospect.PipelineStage.INVITED, bool(person.date_first_invited)),
        (Prospect.PipelineStage.ATTENDED, bool(person.date_first_attended)),
        (Prospect.PipelineStage.TAKEN_NCC, has_ncc_tracking),
        (Prospect.PipelineStage.BAPTIZED, bool(person.water_baptism_date)),
        (Prospect.PipelineStage.RECEIVED_HG, bool(person.spirit_baptism_date)),
    ]

    highest = Prospect.PipelineStage.INVITED
    for stage, satisfied in milestones:
        if satisfied:
            highest = stage
        else:
            break
    return highest


def advance_prospect_to_taken_ncc(
    person: Person,
    *,
    activity_date: Optional[date] = None,
) -> None:
    if not person_has_taken_ncc_milestone(person):
        return

    prospect = (
        Prospect.objects.filter(person=person, is_dropped_off=False)
        .order_by("-updated_at")
        .first()
    )
    if not prospect:
        return

    current_order = _PIPELINE_STAGE_ORDER.get(prospect.pipeline_stage, -1)
    ncc_order = _PIPELINE_STAGE_ORDER[Prospect.PipelineStage.TAKEN_NCC]
    if current_order >= ncc_order:
        return

    prospect.pipeline_stage = Prospect.PipelineStage.TAKEN_NCC
    if activity_date:
        prospect.last_activity_date = activity_date
        prospect.save(update_fields=["pipeline_stage", "last_activity_date"])
    else:
        prospect.save(update_fields=["pipeline_stage"])


def sync_person_evangelism_pipeline(
    person: Person,
    *,
    prospect: Optional[Prospect] = None,
    notes: Optional[str] = None,
    activity_date: Optional[date] = None,
    lesson_start_date: Optional[date] = None,
) -> Optional[Prospect]:
    """
    Advance linked Prospect pipeline / monthly tracking / E1R1 from Person
    milestones. Does not create or update Conversion rows.
    """
    person.refresh_from_db()

    if prospect is None:
        prospect = (
            Prospect.objects.filter(person=person, is_dropped_off=False)
            .order_by("-updated_at")
            .first()
        )

    if notes:
        if person.date_first_attended:
            Journey.objects.filter(
                user=person, type="NOTE", date=person.date_first_attended
            ).update(description=notes)
        if person.water_baptism_date:
            Journey.objects.filter(
                user=person, type="BAPTISM", date=person.water_baptism_date
            ).update(description=notes)
        if person.spirit_baptism_date:
            Journey.objects.filter(
                user=person, type="SPIRIT", date=person.spirit_baptism_date
            ).update(description=notes)

    if not prospect:
        return None

    new_stage = resolve_pipeline_stage_for_person(
        person,
        lesson_start_date=lesson_start_date or person.lessons_started_at,
    )
    is_complete = person_meets_all_reached_milestones(person)
    resolved_activity = (
        activity_date
        or get_latest_milestone_date(person)
        or church_today()
    )

    prospect_updates = ["pipeline_stage", "last_activity_date"]
    prospect.pipeline_stage = new_stage
    prospect.last_activity_date = resolved_activity
    if person.date_first_invited and (
        prospect.date_first_invited != person.date_first_invited
    ):
        prospect.date_first_invited = person.date_first_invited
        prospect_updates.append("date_first_invited")
    prospect.save(update_fields=list(dict.fromkeys(prospect_updates)))

    cluster = (
        prospect.inviter_cluster
        or prospect.endorsed_cluster
        or (
            prospect.evangelism_group.cluster
            if prospect.evangelism_group_id
            else None
        )
    )
    if cluster:
        stage_dates = {
            Prospect.PipelineStage.INVITED: person.date_first_invited,
            Prospect.PipelineStage.ATTENDED: person.date_first_attended,
            Prospect.PipelineStage.TAKEN_NCC: get_earliest_ncc_session_date(person)
            or lesson_start_date
            or person.lessons_started_at,
            Prospect.PipelineStage.BAPTIZED: person.water_baptism_date,
            Prospect.PipelineStage.RECEIVED_HG: person.spirit_baptism_date,
            Prospect.PipelineStage.REACHED: get_latest_milestone_date(person),
        }
        tracking_date = stage_dates.get(new_stage) or resolved_activity
        if new_stage in MonthlyConversionTracking.Stage.values:
            update_monthly_tracking(
                prospect,
                new_stage,
                cluster,
                tracking_date,
            )
        if is_complete:
            year = (get_latest_milestone_date(person) or church_today()).year
            recount_each1reach1_goal_for_cluster(cluster, year)

    return prospect


def sync_conversion_pipeline(
    conversion: Conversion,
    *,
    date_first_invited: Optional[date] = None,
    date_first_attended: Optional[date] = None,
    lesson_start_date: Optional[date] = None,
) -> Conversion:
    """Legacy Conversion sync — copies onto Person then runs person pipeline sync."""
    person = conversion.person
    person_updates = []

    if date_first_invited is not None:
        person.date_first_invited = date_first_invited
        person_updates.append("date_first_invited")
    if date_first_attended is not None:
        person.date_first_attended = date_first_attended
        person_updates.append("date_first_attended")
    if person_updates:
        person.save(update_fields=person_updates)

    if lesson_start_date is not None:
        conversion.lesson_start_date = lesson_start_date

    update_person_baptism_dates(conversion, conversion.notes or None)
    person.refresh_from_db()

    prospect = conversion.prospect
    if prospect is None:
        prospect = (
            Prospect.objects.filter(person=person, is_dropped_off=False)
            .order_by("-updated_at")
            .first()
        )

    synced_prospect = sync_person_evangelism_pipeline(
        person,
        prospect=prospect,
        notes=conversion.notes or None,
        activity_date=conversion.conversion_date,
        lesson_start_date=conversion.lesson_start_date or lesson_start_date,
    )

    is_complete = person_meets_all_reached_milestones(person)
    conversion.is_complete = is_complete
    conversion_updates = ["is_complete"]
    if lesson_start_date is not None:
        conversion_updates.append("lesson_start_date")
    if synced_prospect and conversion.prospect_id != synced_prospect.pk:
        conversion.prospect = synced_prospect
        conversion_updates.append("prospect")
    conversion.save(update_fields=conversion_updates)

    return conversion


def get_default_each1reach1_target(cluster: Cluster) -> int:
    """
    Compute default target conversions for a cluster.
    Business rule: target is 2x non-admin cluster members whose status is
    ACTIVE, SEMIACTIVE, or INACTIVE (same roster as member_attendance_rate).
    """
    member_count = cluster.members.filter(member_attendance_rate_q()).count()
    return member_count * 2


def _each1reach1_status_for_progress(achieved: int, target: int) -> str:
    if achieved <= 0:
        return Each1Reach1Goal.Status.NOT_STARTED
    if achieved >= target:
        return Each1Reach1Goal.Status.COMPLETED
    return Each1Reach1Goal.Status.IN_PROGRESS


def recalculate_each1reach1_goal_targets() -> int:
    """
    Reset every Each 1 Reach 1 goal target to the current default rule and
    recompute status from achieved vs the new target. Returns rows updated.
    """
    updated = 0
    goals = Each1Reach1Goal.objects.select_related("cluster").all()
    for goal in goals:
        if goal.cluster_id is None:
            continue
        new_target = get_default_each1reach1_target(goal.cluster)
        new_status = _each1reach1_status_for_progress(
            goal.achieved_conversions, new_target
        )
        if (
            goal.target_conversions == new_target
            and goal.status == new_status
        ):
            continue
        goal.target_conversions = new_target
        goal.status = new_status
        goal.save(update_fields=["target_conversions", "status", "updated_at"])
        updated += 1
    return updated


def recount_each1reach1_goal_for_cluster(cluster: Cluster, year: int) -> None:
    """
    Set achieved_conversions from Person reached milestones attributed to this
    cluster via Prospect (inviter/endorsed/group cluster) for the given year.
    """
    reached = annotate_people_reached_date(
        people_meeting_reached_milestones(Person.objects.exclude(role="ADMIN"))
    ).filter(reached_date__year=year)

    attributed_person_ids = (
        Prospect.objects.filter(
            is_dropped_off=False,
            person_id__in=reached.values_list("id", flat=True),
        )
        .filter(
            Q(inviter_cluster=cluster)
            | Q(endorsed_cluster=cluster)
            | Q(evangelism_group__cluster=cluster)
        )
        .values_list("person_id", flat=True)
        .distinct()
    )
    achieved = len(set(attributed_person_ids))

    goal, _created = Each1Reach1Goal.objects.get_or_create(
        cluster=cluster,
        year=year,
        defaults={
            "target_conversions": get_default_each1reach1_target(cluster),
            "achieved_conversions": 0,
            "status": Each1Reach1Goal.Status.NOT_STARTED,
        },
    )
    goal.achieved_conversions = achieved
    goal.status = _each1reach1_status_for_progress(
        achieved, goal.target_conversions
    )
    goal.save(
        update_fields=["achieved_conversions", "status", "updated_at"]
    )


def update_each1reach1_goal(conversion: Conversion) -> None:
    """Legacy wrapper — recount from Person reached for the conversion cluster."""
    cluster = conversion.cluster
    if not cluster and conversion.prospect_id:
        prospect = conversion.prospect
        cluster = (
            prospect.inviter_cluster
            or prospect.endorsed_cluster
            or (
                prospect.evangelism_group.cluster
                if prospect.evangelism_group_id
                else None
            )
        )
    if not cluster:
        return
    year = conversion.conversion_date.year if conversion.conversion_date else church_today().year
    recount_each1reach1_goal_for_cluster(cluster, year)


def _reached_person_ids_for_scope(
    *,
    group: Optional[EvangelismGroup] = None,
    cluster: Optional[Cluster] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> Set[int]:
    people = annotate_people_reached_date(
        people_meeting_reached_milestones(Person.objects.exclude(role="ADMIN"))
    )
    if start_date:
        people = people.filter(reached_date__gte=start_date)
    if end_date:
        people = people.filter(reached_date__lte=end_date)
    person_ids = set(people.values_list("id", flat=True))
    if not person_ids:
        return set()

    prospects = Prospect.objects.filter(
        is_dropped_off=False, person_id__in=person_ids
    )
    if group:
        prospects = prospects.filter(evangelism_group=group)
    if cluster:
        prospects = prospects.filter(
            Q(inviter_cluster=cluster)
            | Q(endorsed_cluster=cluster)
            | Q(evangelism_group__cluster=cluster)
        )
    if group or cluster:
        return set(prospects.values_list("person_id", flat=True).distinct())
    return person_ids


def calculate_conversion_rate(
    group: Optional[EvangelismGroup] = None,
    cluster: Optional[Cluster] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> Optional[float]:
    """
    Conversion rate = reached people / prospects for a group or cluster.
    """
    total_conversions = len(
        _reached_person_ids_for_scope(
            group=group,
            cluster=cluster,
            start_date=start_date,
            end_date=end_date,
        )
    )

    prospects = Prospect.objects.all()
    if group:
        prospects = prospects.filter(evangelism_group=group)
    if cluster:
        prospects = prospects.filter(
            Q(inviter_cluster=cluster) | Q(endorsed_cluster=cluster)
        )

    total_prospects = prospects.count()

    if total_prospects == 0:
        return None

    return round((total_conversions / total_prospects) * 100, 2)


def get_group_statistics(group: EvangelismGroup) -> Dict:
    """
    Get group-level analytics.
    """
    members_count = group.members.exclude(role__in=["ADMIN", "VISITOR"]).count()
    prospects_count = group.prospects.count()
    conversions_count = len(_reached_person_ids_for_scope(group=group))
    conversion_rate = calculate_conversion_rate(group=group)

    return {
        "group_id": group.id,
        "group_name": group.name,
        "members_count": members_count,
        "prospects_count": prospects_count,
        "conversions_count": conversions_count,
        "conversion_rate": conversion_rate,
    }


def get_cluster_statistics(cluster: Cluster, year: Optional[int] = None) -> Dict:
    """
    Get cluster-level evangelism analytics.
    """
    if year is None:
        year = timezone.now().year

    prospects = get_cluster_visitors(cluster)
    start = date(year, 1, 1)
    end = date(year, 12, 31)
    conversions_count = len(
        _reached_person_ids_for_scope(
            cluster=cluster, start_date=start, end_date=end
        )
    )

    goal = Each1Reach1Goal.objects.filter(cluster=cluster, year=year).first()

    return {
        "cluster_id": cluster.id,
        "cluster_name": cluster.name,
        "year": year,
        "prospects_count": prospects.count(),
        "conversions_count": conversions_count,
        "goal": {
            "target": goal.target_conversions if goal else 0,
            "achieved": goal.achieved_conversions if goal else 0,
            "progress_percentage": goal.progress_percentage if goal else 0.0,
            "status": goal.status if goal else Each1Reach1Goal.Status.NOT_STARTED,
        },
    }


def create_recurring_sessions(
    evangelism_group: EvangelismGroup,
    start_date: date,
    end_date: Optional[date],
    num_occurrences: Optional[int],
    recurrence_pattern: str,
    day_of_week: Optional[int] = None,
    default_topic: str = "",
) -> List[EvangelismSession]:
    """
    Create multiple sessions based on recurrence pattern.
    Returns list of created sessions.
    """
    from apps.events.models import Event, EventType

    sessions = []
    current_date = start_date
    occurrence_count = 0
    recurring_group_id = f"{evangelism_group.id}_{timezone.now().timestamp()}"

    # Determine end condition
    if num_occurrences:
        max_occurrences = num_occurrences
    elif end_date:
        max_occurrences = 1000
    else:
        max_occurrences = 52

    # Get group meeting time
    meeting_time = evangelism_group.meeting_time or timezone.now().time()

    # Determine event type based on cluster affiliation
    event_type = "BS/CLUSTER_EVANGELISM" if evangelism_group.cluster else "BIBLE_STUDY"

    while occurrence_count < max_occurrences:
        if end_date and current_date > end_date:
            break

        # For weekly patterns, adjust to the correct day of week
        if recurrence_pattern == "weekly" and day_of_week is not None:
            current_weekday = current_date.weekday()
            days_to_add = (day_of_week - current_weekday) % 7
            if days_to_add > 0:
                current_date += timedelta(days=days_to_add)
            if end_date and current_date > end_date:
                break

        # Create session
        session = EvangelismSession.objects.create(
            evangelism_group=evangelism_group,
            session_date=current_date,
            session_time=meeting_time,
            topic=default_topic,
            is_recurring_instance=True,
            recurring_group_id=recurring_group_id,
        )

        # Create corresponding Event
        session_datetime = datetime.combine(current_date, meeting_time)
        session_datetime = timezone.make_aware(session_datetime)
        end_datetime = session_datetime + timedelta(hours=1)

        event_title = evangelism_group.name
        if default_topic:
            event_title = f"{event_title} - {default_topic}"

        event = Event.objects.create(
            title=event_title,
            description=f"Bible Study session for {evangelism_group.name}",
            start_date=session_datetime,
            end_date=end_datetime,
            event_type_id=event_type,
            location=evangelism_group.location or "",
            is_recurring=False,
        )

        session.event = event
        session.save()

        sessions.append(session)
        occurrence_count += 1

        # Calculate next date based on pattern
        if recurrence_pattern == "weekly":
            current_date += timedelta(weeks=1)
        elif recurrence_pattern == "bi_weekly":
            current_date += timedelta(weeks=2)
        elif recurrence_pattern == "monthly":
            current_date += timedelta(days=30)

    return sessions


def generate_each1reach1_report(cluster: Optional[Cluster] = None, year: Optional[int] = None) -> Dict:
    """
    Generate yearly progress reports (cluster-based).
    """
    if year is None:
        year = timezone.now().year

    goals = Each1Reach1Goal.objects.filter(year=year)
    if cluster:
        goals = goals.filter(cluster=cluster)

    total_target = sum(goal.target_conversions for goal in goals)
    total_achieved = sum(goal.achieved_conversions for goal in goals)
    completed_goals = goals.filter(status=Each1Reach1Goal.Status.COMPLETED).count()

    return {
        "year": year,
        "total_clusters": goals.count(),
        "total_target": total_target,
        "total_achieved": total_achieved,
        "completed_goals": completed_goals,
        "overall_progress": round((total_achieved / total_target * 100), 2) if total_target > 0 else 0.0,
        "goals": [
            {
                "cluster_id": goal.cluster.id,
                "cluster_name": goal.cluster.name,
                "target": goal.target_conversions,
                "achieved": goal.achieved_conversions,
                "progress_percentage": goal.progress_percentage,
                "status": goal.status,
            }
            for goal in goals
        ],
    }


def _prospect_branch_q(branch_id: int) -> Q:
    """Filter prospects tied to a branch via cluster, group, person, or inviter."""
    return (
        Q(inviter_cluster__branch_id=branch_id)
        | Q(endorsed_cluster__branch_id=branch_id)
        | Q(person__branch_id=branch_id)
        | Q(evangelism_group__branch_id=branch_id)
        | Q(invited_by__branch_id=branch_id)
    )


def _drop_off_branch_q(branch_id: int) -> Q:
    return (
        Q(prospect__inviter_cluster__branch_id=branch_id)
        | Q(prospect__endorsed_cluster__branch_id=branch_id)
        | Q(prospect__person__branch_id=branch_id)
    )


_PIPELINE_FUNNEL_STAGES = [
    (Prospect.PipelineStage.INVITED, "Invited"),
    (Prospect.PipelineStage.ATTENDED, "Attended"),
    (Prospect.PipelineStage.TAKEN_NCC, "Taken NCC"),
    (Prospect.PipelineStage.BAPTIZED, "Baptized"),
    (Prospect.PipelineStage.RECEIVED_HG, "Received Holy Ghost"),
    (Prospect.PipelineStage.REACHED, "Reached"),
]


def build_pipeline_funnel(prospects_qs) -> List[Dict]:
    """Cumulative funnel counts for active (non-dropped-off) prospects."""
    active = prospects_qs.filter(is_dropped_off=False)
    funnel = []
    previous_count = None

    for stage, label in _PIPELINE_FUNNEL_STAGES:
        count = active.filter(
            pipeline_stage__in=stages_at_or_beyond(stage)
        ).count()
        rate_from_previous = None
        if previous_count is not None and previous_count > 0:
            rate_from_previous = round((count / previous_count) * 100, 1)
        funnel.append(
            {
                "stage": stage,
                "label": label,
                "count": count,
                "rate_from_previous": rate_from_previous,
            }
        )
        previous_count = count

    return funnel


def build_drop_off_leakage(drop_offs_qs) -> Dict:
    """Aggregate drop-off leakage metrics."""
    total = drop_offs_qs.count()
    recovered = drop_offs_qs.filter(recovered=True).count()
    recovery_rate = round((recovered / total * 100), 2) if total > 0 else 0.0

    by_stage = []
    for stage, label in Prospect.PipelineStage.choices:
        count = drop_offs_qs.filter(drop_off_stage=stage).count()
        if count > 0:
            by_stage.append({"stage": stage, "label": label, "count": count})

    by_reason = []
    for reason, label in DropOff.DropOffReason.choices:
        count = drop_offs_qs.filter(reason=reason).count()
        if count > 0:
            by_reason.append({"reason": reason, "label": label, "count": count})

    return {
        "total_drop_offs": total,
        "recovered": recovered,
        "recovery_rate": recovery_rate,
        "by_stage": by_stage,
        "by_reason": by_reason,
    }


def calculate_yearly_monthly_trend(
    *,
    branch_id: Optional[int] = None,
    year: Optional[int] = None,
) -> List[Dict]:
    """Monthly stage statistics for each month in a calendar year."""
    if year is None:
        year = timezone.now().year

    trend = []
    for month in range(1, 13):
        trend.append(
            calculate_monthly_statistics(
                branch_id=branch_id,
                year=year,
                month=month,
            )[0]
        )
    return trend


def _count_completed_conversions(*, branch_id: Optional[int], year: int) -> int:
    """Alias for Person reached in year (legacy V2B 'completed conversions' metric)."""
    return _count_total_reached(branch_id=branch_id, year=year)


def _count_total_reached(*, branch_id: Optional[int], year: int) -> int:
    people = people_meeting_reached_milestones(
        Person.objects.exclude(role="ADMIN")
    )
    if branch_id is not None:
        people = people.filter(branch_id=branch_id)
    people = annotate_people_reached_date(people).filter(
        reached_date__year=year,
    )
    return people.values("id").distinct().count()


def _build_v2b_by_cluster(*, branch_id: Optional[int], year: int) -> List[Dict]:
    clusters = Cluster.objects.all()
    if branch_id is not None:
        clusters = clusters.filter(branch_id=branch_id)

    start = date(year, 1, 1)
    end = date(year, 12, 31)
    rows = []
    for cluster in clusters.order_by("name"):
        prospects = get_cluster_visitors(cluster)
        active_prospects = prospects.count()
        completed = len(
            _reached_person_ids_for_scope(
                cluster=cluster, start_date=start, end_date=end
            )
        )
        drop_offs = DropOff.objects.filter(
            prospect__in=prospects,
            drop_off_date__year=year,
        ).count()
        if active_prospects == 0 and completed == 0 and drop_offs == 0:
            continue
        rows.append(
            {
                "cluster_id": cluster.id,
                "cluster_name": cluster.name or cluster.code or f"Cluster {cluster.id}",
                "active_prospects": active_prospects,
                "completed_conversions": completed,
                "drop_offs": drop_offs,
            }
        )
    return rows


def generate_branch_scoped_v2b_summary(
    *,
    branch_id: Optional[int] = None,
    year: Optional[int] = None,
    single_branch_view: bool = False,
) -> Dict:
    """Build Visitor-to-Brethren analytics for optional branch and year scope."""
    if year is None:
        year = timezone.now().year

    prospects = Prospect.objects.all()
    if branch_id is not None:
        prospects = prospects.filter(_prospect_branch_q(branch_id))

    drop_offs = DropOff.objects.filter(drop_off_date__year=year)
    if branch_id is not None:
        drop_offs = drop_offs.filter(_drop_off_branch_q(branch_id))

    leakage = build_drop_off_leakage(drop_offs)

    return {
        "year": year,
        "summary": {
            "active_prospects": prospects.filter(is_dropped_off=False).count(),
            "completed_conversions": _count_completed_conversions(
                branch_id=branch_id, year=year
            ),
            "total_reached": _count_total_reached(branch_id=branch_id, year=year),
            "drop_offs": leakage["total_drop_offs"],
            "recovery_rate": leakage["recovery_rate"],
        },
        "funnel": build_pipeline_funnel(prospects),
        "monthly_trend": calculate_yearly_monthly_trend(branch_id=branch_id, year=year),
        "leakage": leakage,
        "by_cluster": []
        if single_branch_view
        else _build_v2b_by_cluster(branch_id=branch_id, year=year),
    }


def get_evangelism_dashboard_stats(year: int) -> Dict:
    """
    Aggregate counts for evangelism dashboard stat cards.

    - total_visitors: distinct VISITOR people who have already attended — listed on
      evangelism or cluster weekly reports as visitors_attended, or a linked
      non-dropped prospect at pipeline stage ATTENDED or beyond (not INVITED).
    - total_reached: distinct non-admin people with both baptism dates in `year`.
    - completed_conversions: Conversion records with is_complete for `year`.
    """
    total_groups = EvangelismGroup.objects.filter(
        approval_status=EvangelismGroup.ApprovalStatus.APPROVED
    ).count()
    active_groups = EvangelismGroup.objects.filter(
        is_active=True,
        approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
    ).count()

    attended_prospect_person_ids = set(
        Prospect.objects.filter(
            is_dropped_off=False,
            person_id__isnull=False,
            pipeline_stage__in=[
                Prospect.PipelineStage.ATTENDED,
                Prospect.PipelineStage.TAKEN_NCC,
                Prospect.PipelineStage.BAPTIZED,
                Prospect.PipelineStage.RECEIVED_HG,
                Prospect.PipelineStage.REACHED,
            ],
        ).values_list("person_id", flat=True)
    )

    ev_visitor_ids = set(
        Person.objects.filter(
            role="VISITOR",
            evangelism_reports_as_visitor__isnull=False,
        )
        .values_list("id", flat=True)
        .distinct()
    )

    cluster_visitor_ids = set(
        Person.objects.filter(
            role="VISITOR",
            cluster_reports_as_visitor__isnull=False,
        )
        .values_list("id", flat=True)
        .distinct()
    )

    total_visitors = len(
        attended_prospect_person_ids | ev_visitor_ids | cluster_visitor_ids
    )

    v2b = generate_branch_scoped_v2b_summary(branch_id=None, year=year)
    goal_totals = Each1Reach1Goal.objects.filter(year=year).aggregate(
        target=Sum("target_conversions"),
        achieved=Sum("achieved_conversions"),
    )

    return {
        "total_groups": total_groups,
        "active_groups": active_groups,
        "total_visitors": total_visitors,
        "total_reached": v2b["summary"]["total_reached"],
        "completed_conversions": v2b["summary"]["completed_conversions"],
        "year": year,
        "each1reach1_target": goal_totals["target"] or 0,
        "each1reach1_achieved": goal_totals["achieved"] or 0,
    }

