from datetime import date, datetime, timedelta

from rest_framework.test import APITestCase

from apps.events.models import Event, EventType
from apps.ministries.models import (
    DutyAssignment,
    DutyAssignmentStatus,
    DutySwapRequest,
    MemberBlackout,
    Ministry,
    MinistryDuty,
    MinistryMember,
    MinistryRole,
    MinistryScope,
)
from apps.ministries.services.scheduling import find_conflicts
from apps.people.models import Branch, Person
from core.datetime_utils import get_church_timezone

TZ = get_church_timezone()


def local(y, m, d, hh, mm=0):
    return datetime(y, m, d, hh, mm, tzinfo=TZ)


class SchedulingTestBase(APITestCase):
    def setUp(self):
        self.branch = Branch.objects.create(
            name="Sched Branch", code="SCHBR", is_active=True, is_headquarters=False
        )
        self.coord = self._person("schedcoord")
        self.ushers_coord = self._person("ushercoord")
        self.juan = self._person("juan")
        self.maria = self._person("maria")
        self.outsider = self._person("outsider")

        self.worship = Ministry.objects.create(
            name="Worship",
            code="WORSHIP_S",
            scope=MinistryScope.BRANCH,
            branch=self.branch,
            primary_coordinator=self.coord,
            default_call_offset_minutes=90,
            default_release_offset_minutes=15,
        )
        self.ushers = Ministry.objects.create(
            name="Ushers",
            code="USHERS_S",
            scope=MinistryScope.BRANCH,
            branch=self.branch,
            primary_coordinator=self.ushers_coord,
            default_call_offset_minutes=30,
        )
        for ministry in (self.worship, self.ushers):
            for person in (self.juan, self.maria):
                MinistryMember.objects.create(
                    ministry=ministry, member=person, role=MinistryRole.TEAM_MEMBER
                )

        self.sunday = date(2026, 12, 6)

    def _person(self, username):
        return Person.objects.create_user(
            username=username,
            password="pass12345",
            first_name=username.title(),
            last_name="Sched",
            role="MEMBER",
            status="ACTIVE",
            branch=self.branch,
            water_baptism_date=date(2020, 1, 1),
        )

    def _duty(self, ministry, start, end, **kw):
        return MinistryDuty.objects.create(
            ministry=ministry, call_time=start, release_time=end, **kw
        )

    def _assign(self, duty, member, as_user=None):
        self.client.force_authenticate(as_user or duty.ministry.primary_coordinator)
        return self.client.post(
            "/api/ministries/duty-assignments/",
            {"duty": duty.pk, "member_id": member.pk},
            format="json",
        )


class ConflictRuleTests(SchedulingTestBase):
    def test_overlapping_cross_ministry_assignment_warns_but_saves(self):
        worship = self._duty(self.worship, local(2026, 12, 6, 7, 30), local(2026, 12, 6, 11, 15))
        ushers = self._duty(self.ushers, local(2026, 12, 6, 8, 30), local(2026, 12, 6, 11))

        first = self._assign(worship, self.juan)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(first.data["warnings"], [])

        second = self._assign(ushers, self.juan)
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(len(second.data["warnings"]), 1)
        warning = second.data["warnings"][0]
        self.assertEqual(warning["type"], "conflict")
        self.assertEqual(warning["ministry"], "Worship")
        self.assertEqual(DutyAssignment.objects.filter(member=self.juan).count(), 2)

    def test_back_to_back_windows_do_not_conflict(self):
        first = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 9))
        second = self._duty(self.ushers, local(2026, 12, 6, 9), local(2026, 12, 6, 11))
        self._assign(first, self.juan)
        resp = self._assign(second, self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.data["warnings"], [])

    def test_end_overlapping_next_start_conflicts(self):
        first = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 9, 15))
        second = self._duty(self.ushers, local(2026, 12, 6, 9), local(2026, 12, 6, 11))
        self._assign(first, self.juan)
        resp = self._assign(second, self.juan)
        self.assertEqual(len(resp.data["warnings"]), 1)

    def test_declined_assignments_do_not_count(self):
        first = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        DutyAssignment.objects.create(
            duty=first, member=self.juan, status=DutyAssignmentStatus.DECLINED
        )
        self.assertEqual(
            find_conflicts(self.juan.pk, local(2026, 12, 6, 8), local(2026, 12, 6, 10)), []
        )

    def test_blackout_warning(self):
        MemberBlackout.objects.create(
            member=self.juan, start_date=self.sunday, end_date=self.sunday, reason="Travel"
        )
        duty = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        resp = self._assign(duty, self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertEqual([w["type"] for w in resp.data["warnings"]], ["blackout"])

    def test_member_must_be_on_roster(self):
        duty = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        resp = self._assign(duty, self.outsider)
        self.assertEqual(resp.status_code, 400)

    def test_changing_duty_time_updates_assignment_window(self):
        duty = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        DutyAssignment.objects.create(duty=duty, member=self.juan)
        self.client.force_authenticate(self.coord)
        resp = self.client.patch(
            f"/api/ministries/duties/{duty.pk}/",
            {"call_time": local(2026, 12, 6, 6).isoformat()},
            format="json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        assignment = DutyAssignment.objects.get(duty=duty, member=self.juan)
        self.assertEqual(assignment.call_time, local(2026, 12, 6, 6))

    def test_availability_tags_roster(self):
        other = self._duty(self.ushers, local(2026, 12, 6, 8), local(2026, 12, 6, 10))
        DutyAssignment.objects.create(duty=other, member=self.juan)
        duty = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        self.client.force_authenticate(self.coord)
        resp = self.client.get(f"/api/ministries/duties/{duty.pk}/availability/")
        self.assertEqual(resp.status_code, 200)
        states = {row["member_id"]: row["state"] for row in resp.data}
        self.assertEqual(states[self.juan.pk], "conflict")
        self.assertEqual(states[self.maria.pk], "free")


class GenerateDutiesTests(SchedulingTestBase):
    def setUp(self):
        super().setUp()
        event_type, _ = EventType.objects.get_or_create(
            code="SUNDAY_SERVICE", defaults={"label": "Sunday Service"}
        )
        self.event = Event.objects.create(
            title="Sunday Service",
            start_date=local(2026, 12, 6, 9),
            end_date=local(2026, 12, 6, 11),
            event_type=event_type,
            location="Main",
            branch=self.branch,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "interval": 1,
                "weekdays": [6],
                "through": "2026-12-31",
                "excluded_dates": [],
            },
        )

    def test_generates_one_duty_per_occurrence_with_offsets(self):
        self.client.force_authenticate(self.coord)
        payload = {
            "ministry": self.worship.pk,
            "event": self.event.pk,
            "start_date": "2026-12-01",
            "end_date": "2026-12-31",
            "slots_needed": 3,
        }
        resp = self.client.post("/api/ministries/duties/generate/", payload, format="json")
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(resp.data["created"], 4)
        first = MinistryDuty.objects.filter(ministry=self.worship).order_by("call_time").first()
        self.assertEqual(first.call_time, local(2026, 12, 6, 7, 30))
        self.assertEqual(first.release_time, local(2026, 12, 6, 11, 15))
        self.assertEqual(first.slots_needed, 3)
        self.assertEqual(first.occurrence_date, date(2026, 12, 6))

        again = self.client.post("/api/ministries/duties/generate/", payload, format="json")
        self.assertEqual(again.data["created"], 0)

    def test_non_coordinator_cannot_generate(self):
        self.client.force_authenticate(self.ushers_coord)
        resp = self.client.post(
            "/api/ministries/duties/generate/",
            {
                "ministry": self.worship.pk,
                "event": self.event.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertIn(resp.status_code, (403, 404))


class RespondAndSwapTests(SchedulingTestBase):
    def setUp(self):
        super().setUp()
        self.duty = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        self.assignment = DutyAssignment.objects.create(duty=self.duty, member=self.juan)

    def test_only_assignee_can_respond(self):
        self.client.force_authenticate(self.coord)
        url = f"/api/ministries/duty-assignments/{self.assignment.pk}/respond/"
        self.assertEqual(self.client.post(url, {"status": "accepted"}).status_code, 403)

        self.client.force_authenticate(self.juan)
        resp = self.client.post(url, {"status": "accepted"})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.status, DutyAssignmentStatus.ACCEPTED)
        self.assertIsNotNone(self.assignment.responded_at)

    def test_my_schedule_lists_own_assignments_across_ministries(self):
        other = self._duty(self.ushers, local(2026, 12, 6, 8), local(2026, 12, 6, 10))
        DutyAssignment.objects.create(duty=other, member=self.juan)
        self.client.force_authenticate(self.juan)
        resp = self.client.get("/api/ministries/my-schedule/?include_past=1")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.data), 2)
        self.assertTrue(all(row["warnings"] for row in resp.data))

    def test_swap_approval_reassigns_and_rechecks_warnings(self):
        busy = self._duty(self.ushers, local(2026, 12, 6, 8), local(2026, 12, 6, 10))
        DutyAssignment.objects.create(duty=busy, member=self.maria)

        self.client.force_authenticate(self.juan)
        created = self.client.post(
            "/api/ministries/swap-requests/",
            {
                "assignment": self.assignment.pk,
                "proposed_replacement_id": self.maria.pk,
                "reason": "Out of town",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)

        self.client.force_authenticate(self.coord)
        resp = self.client.post(
            f"/api/ministries/swap-requests/{created.data['id']}/approve/", {}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.status, DutyAssignmentStatus.SWAPPED)
        new = DutyAssignment.objects.get(duty=self.duty, member=self.maria)
        self.assertEqual(new.status, DutyAssignmentStatus.PENDING)
        self.assertEqual(len(resp.data["warnings"]), 1)
        self.assertEqual(
            DutySwapRequest.objects.get(pk=created.data["id"]).status, "approved"
        )

    def test_cannot_request_swap_for_someone_else(self):
        self.client.force_authenticate(self.maria)
        resp = self.client.post(
            "/api/ministries/swap-requests/",
            {"assignment": self.assignment.pk},
            format="json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_requester_cannot_approve_own_swap(self):
        swap = DutySwapRequest.objects.create(
            assignment=self.assignment, requested_by=self.juan
        )
        self.client.force_authenticate(self.juan)
        resp = self.client.post(f"/api/ministries/swap-requests/{swap.pk}/approve/")
        self.assertEqual(resp.status_code, 403)


class SchedulingPermissionTests(SchedulingTestBase):
    def test_team_member_can_view_but_not_schedule(self):
        duty = self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        self.client.force_authenticate(self.juan)
        listing = self.client.get(f"/api/ministries/duties/?ministry={self.worship.pk}")
        self.assertEqual(listing.status_code, 200)
        self.assertEqual([d["id"] for d in listing.data], [duty.pk])

        resp = self._assign(duty, self.maria, as_user=self.juan)
        self.assertEqual(resp.status_code, 403)

    def test_other_ministry_coordinator_cannot_create_duty(self):
        self.client.force_authenticate(self.ushers_coord)
        resp = self.client.post(
            "/api/ministries/duties/",
            {
                "ministry": self.worship.pk,
                "call_time": local(2026, 12, 6, 7).isoformat(),
                "release_time": local(2026, 12, 6, 11).isoformat(),
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 403)

    def test_outsider_does_not_see_duties(self):
        self._duty(self.worship, local(2026, 12, 6, 7), local(2026, 12, 6, 11))
        self.client.force_authenticate(self.outsider)
        resp = self.client.get("/api/ministries/duties/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data, [])

    def test_blackouts_are_private_except_to_roster_coordinators(self):
        MemberBlackout.objects.create(
            member=self.juan, start_date=self.sunday, end_date=self.sunday
        )
        self.client.force_authenticate(self.outsider)
        resp = self.client.get(f"/api/ministries/blackouts/?member={self.juan.pk}")
        self.assertEqual(resp.data, [])

        self.client.force_authenticate(self.coord)
        resp = self.client.get(f"/api/ministries/blackouts/?member={self.juan.pk}")
        self.assertEqual(len(resp.data), 1)

    def test_member_creates_own_blackout(self):
        self.client.force_authenticate(self.juan)
        resp = self.client.post(
            "/api/ministries/blackouts/",
            {"start_date": "2026-12-20", "end_date": "2026-12-27", "reason": "Vacation"},
            format="json",
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(MemberBlackout.objects.get().member, self.juan)
