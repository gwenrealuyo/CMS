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

    def test_generate_uses_explicit_call_and_release_times(self):
        self.client.force_authenticate(self.coord)
        resp = self.client.post(
            "/api/ministries/duties/generate/",
            {
                "ministry": self.worship.pk,
                "event": self.event.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-14",
                "slots_needed": 1,
                "call_time": "08:00:00",
                "release_time": "12:00:00",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        first = MinistryDuty.objects.filter(ministry=self.worship).order_by(
            "call_time"
        ).first()
        self.assertEqual(first.call_time, local(2026, 12, 6, 8, 0))
        self.assertEqual(first.release_time, local(2026, 12, 6, 12, 0))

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

    def test_assign_defaults_to_accepted(self):
        self.assertEqual(self.assignment.status, DutyAssignmentStatus.ACCEPTED)

    def test_member_can_acknowledge_without_changing_status(self):
        self.assertIsNone(self.assignment.responded_at)
        url = f"/api/ministries/duty-assignments/{self.assignment.pk}/respond/"

        self.client.force_authenticate(self.coord)
        self.assertEqual(
            self.client.post(url, {"status": "acknowledged"}).status_code, 403
        )

        self.client.force_authenticate(self.juan)
        resp = self.client.post(url, {"status": "acknowledged"})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.status, DutyAssignmentStatus.ACCEPTED)
        self.assertIsNotNone(self.assignment.responded_at)

    def test_only_assignee_can_decline_and_rejoin(self):
        self.client.force_authenticate(self.coord)
        url = f"/api/ministries/duty-assignments/{self.assignment.pk}/respond/"
        self.assertEqual(self.client.post(url, {"status": "declined"}).status_code, 403)

        self.client.force_authenticate(self.juan)
        resp = self.client.post(url, {"status": "declined"})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.status, DutyAssignmentStatus.DECLINED)
        self.assertIsNotNone(self.assignment.responded_at)

        # Member can rejoin after declining.
        again = self.client.post(url, {"status": "accepted"})
        self.assertEqual(again.status_code, 200, again.data)
        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.status, DutyAssignmentStatus.ACCEPTED)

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
        self.assertEqual(new.status, DutyAssignmentStatus.ACCEPTED)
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


class RandomAssignAndExceptionTests(SchedulingTestBase):
    def setUp(self):
        super().setUp()
        self.ana = self._person("ana")
        self.ben = self._person("ben")
        for person in (self.ana, self.ben):
            MinistryMember.objects.create(
                ministry=self.worship, member=person, role=MinistryRole.TEAM_MEMBER
            )
        # Four Sundays in December 2026: 6, 13, 20, 27
        self.sundays = [
            date(2026, 12, 6),
            date(2026, 12, 13),
            date(2026, 12, 20),
            date(2026, 12, 27),
        ]
        self.duties = [
            self._duty(
                self.worship,
                local(d.year, d.month, d.day, 7, 30),
                local(d.year, d.month, d.day, 11, 15),
                slots_needed=1,
                title=f"Sunday {d.isoformat()}",
            )
            for d in self.sundays
        ]

    def test_random_assign_preview_then_commit(self):
        self.client.force_authenticate(self.coord)
        preview = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
                "preview": True,
            },
            format="json",
        )
        self.assertEqual(preview.status_code, 200, preview.data)
        self.assertTrue(preview.data["preview"])
        self.assertEqual(len(preview.data["proposals"]), 4)
        self.assertEqual(preview.data["assigned"], 0)
        self.assertEqual(DutyAssignment.objects.filter(duty__ministry=self.worship).count(), 0)

        commit = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
                "proposals": [
                    {"duty_id": p["duty_id"], "member_id": p["member_id"]}
                    for p in preview.data["proposals"]
                ],
            },
            format="json",
        )
        self.assertEqual(commit.status_code, 200, commit.data)
        self.assertEqual(commit.data["assigned"], 4)
        self.assertFalse(commit.data["preview"])
        counts = {}
        for a in DutyAssignment.objects.filter(duty__ministry=self.worship):
            counts[a.member_id] = counts.get(a.member_id, 0) + 1
        # Four free members (juan, maria, ana, ben) and four slots → each gets 1
        self.assertEqual(sorted(counts.values()), [1, 1, 1, 1])

    def test_random_assign_spreads_fairly_across_month(self):
        self.client.force_authenticate(self.coord)
        resp = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data["assigned"], 4)
        self.assertEqual(resp.data["unfilled_slots"], 0)
        counts = {}
        for a in DutyAssignment.objects.filter(duty__ministry=self.worship):
            counts[a.member_id] = counts.get(a.member_id, 0) + 1
        # Four free members (juan, maria, ana, ben) and four slots → each gets 1
        self.assertEqual(sorted(counts.values()), [1, 1, 1, 1])

    def test_fairness_resets_each_calendar_month(self):
        """November load must not push a member behind for December slots."""
        nov_duty = self._duty(
            self.worship,
            local(2026, 11, 8, 7, 30),
            local(2026, 11, 8, 11, 15),
            slots_needed=1,
            title="November Sunday",
        )
        DutyAssignment.objects.create(duty=nov_duty, member=self.juan)
        DutyAssignment.objects.create(
            duty=self._duty(
                self.worship,
                local(2026, 11, 15, 7, 30),
                local(2026, 11, 15, 11, 15),
                slots_needed=1,
                title="November Sunday 2",
            ),
            member=self.juan,
        )
        DutyAssignment.objects.create(
            duty=self._duty(
                self.worship,
                local(2026, 11, 22, 7, 30),
                local(2026, 11, 22, 11, 15),
                slots_needed=1,
                title="November Sunday 3",
            ),
            member=self.juan,
        )

        self.client.force_authenticate(self.coord)
        preview = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-11-01",
                "end_date": "2026-12-31",
                "preview": True,
            },
            format="json",
        )
        self.assertEqual(preview.status_code, 200, preview.data)
        dec_props = [
            p for p in preview.data["proposals"] if p["month"] == "2026-12"
        ]
        self.assertEqual(len(dec_props), 4)
        # Juan already has 3 November duties but 0 in December, so December
        # picks should treat him as least-assigned (count 0) like everyone else.
        juan_dec = [p for p in dec_props if p["member_id"] == self.juan.pk]
        self.assertEqual(len(juan_dec), 1)
        self.assertEqual(juan_dec[0]["assignment_count"], 0)

    def test_random_assign_skips_blackout_and_conflict(self):
        MemberBlackout.objects.create(
            member=self.juan, start_date=self.sundays[0], end_date=self.sundays[0]
        )
        other = self._duty(
            self.ushers,
            local(2026, 12, 13, 8),
            local(2026, 12, 13, 11),
        )
        DutyAssignment.objects.create(duty=other, member=self.maria)

        self.client.force_authenticate(self.coord)
        resp = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        assigned = {
            (a.duty_id, a.member_id)
            for a in DutyAssignment.objects.filter(duty__ministry=self.worship)
        }
        self.assertNotIn((self.duties[0].pk, self.juan.pk), assigned)
        self.assertNotIn((self.duties[1].pk, self.maria.pk), assigned)

    def test_commit_can_drop_proposals(self):
        self.client.force_authenticate(self.coord)
        preview = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
                "preview": True,
            },
            format="json",
        )
        self.assertEqual(preview.status_code, 200, preview.data)
        # Confirm only the first proposal.
        first = preview.data["proposals"][0]
        commit = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
                "proposals": [
                    {"duty_id": first["duty_id"], "member_id": first["member_id"]}
                ],
            },
            format="json",
        )
        self.assertEqual(commit.status_code, 200, commit.data)
        self.assertEqual(commit.data["assigned"], 1)
        self.assertEqual(
            DutyAssignment.objects.filter(duty__ministry=self.worship).count(), 1
        )

    def test_ministry_scoped_blackout_does_not_block_other_ministry(self):
        MemberBlackout.objects.create(
            member=self.juan,
            ministry=self.worship,
            start_date=self.sunday,
            end_date=self.sunday,
        )
        usher_duty = self._duty(
            self.ushers, local(2026, 12, 6, 8, 30), local(2026, 12, 6, 11)
        )
        resp = self._assign(usher_duty, self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.data["warnings"], [])

        worship_duty = self.duties[0]
        resp = self._assign(worship_duty, self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertTrue(any(w["type"] == "blackout" for w in resp.data["warnings"]))

    def test_recurring_exception_blocks_first_sunday(self):
        from apps.ministries.models import DutyException, DutyExceptionPattern

        DutyException.objects.create(
            member=self.juan,
            ministry=self.worship,
            pattern=DutyExceptionPattern.NTH_WEEKDAY,
            weekday=6,  # Sunday
            week_of_month=1,
            reason="Family Sunday",
        )
        # Dec 6 2026 is the first Sunday of December
        resp = self._assign(self.duties[0], self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertTrue(any(w["type"] == "exception" for w in resp.data["warnings"]))

        # Dec 13 is second Sunday — should be fine
        resp = self._assign(self.duties[1], self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(any(w["type"] == "exception" for w in resp.data["warnings"]))

    def test_coordinator_can_create_blackout_for_roster_member(self):
        self.client.force_authenticate(self.coord)
        resp = self.client.post(
            "/api/ministries/blackouts/",
            {
                "member_id": self.juan.pk,
                "ministry": self.worship.pk,
                "start_date": "2026-12-20",
                "end_date": "2026-12-20",
                "reason": "Training",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        blackout = MemberBlackout.objects.get()
        self.assertEqual(blackout.member_id, self.juan.pk)
        self.assertEqual(blackout.created_by_id, self.coord.pk)

    def test_member_cannot_create_blackout_for_someone_else(self):
        self.client.force_authenticate(self.juan)
        resp = self.client.post(
            "/api/ministries/blackouts/",
            {
                "member_id": self.maria.pk,
                "start_date": "2026-12-20",
                "end_date": "2026-12-20",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 403)

    def test_non_coordinator_cannot_random_assign(self):
        self.client.force_authenticate(self.juan)
        resp = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertIn(resp.status_code, (403, 404))

    def test_random_fill_single_duty(self):
        self.client.force_authenticate(self.coord)
        duty = self.duties[0]
        duty.slots_needed = 2
        duty.save(update_fields=["slots_needed"])
        resp = self.client.post(f"/api/ministries/duties/{duty.pk}/random-fill/")
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data["assigned"], 2)


class PositionLockTests(SchedulingTestBase):
    def setUp(self):
        super().setUp()
        from apps.ministries.models import MinistryPosition

        self.pre = MinistryPosition.objects.create(
            ministry=self.worship, name="Pre-service", sort_order=1
        )
        self.post = MinistryPosition.objects.create(
            ministry=self.worship, name="Post-service", sort_order=2
        )
        self.pre_duty = self._duty(
            self.worship,
            local(2026, 12, 6, 7, 30),
            local(2026, 12, 6, 9),
            position=self.pre,
            title="Pre",
            slots_needed=1,
        )
        self.post_duty = self._duty(
            self.worship,
            local(2026, 12, 6, 11),
            local(2026, 12, 6, 12),
            position=self.post,
            title="Post",
            slots_needed=1,
        )
        membership = MinistryMember.objects.get(ministry=self.worship, member=self.juan)
        membership.allowed_positions.set([self.post])

    def test_locked_member_warned_on_wrong_position(self):
        resp = self._assign(self.pre_duty, self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertTrue(any(w["type"] == "position" for w in resp.data["warnings"]))

    def test_locked_member_ok_on_matching_position(self):
        resp = self._assign(self.post_duty, self.juan)
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(any(w["type"] == "position" for w in resp.data["warnings"]))

    def test_unlocked_member_can_take_any_position(self):
        resp = self._assign(self.pre_duty, self.maria)
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(any(w["type"] == "position" for w in resp.data["warnings"]))

    def test_random_assign_respects_position_locks(self):
        self.client.force_authenticate(self.coord)
        resp = self.client.post(
            "/api/ministries/duties/random-assign/",
            {
                "ministry": self.worship.pk,
                "start_date": "2026-12-01",
                "end_date": "2026-12-31",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        pre_assignees = set(
            DutyAssignment.objects.filter(duty=self.pre_duty).values_list(
                "member_id", flat=True
            )
        )
        self.assertNotIn(self.juan.pk, pre_assignees)

    def test_position_crud_and_membership_locks(self):
        self.client.force_authenticate(self.coord)
        created = self.client.post(
            "/api/ministries/positions/",
            {"ministry": self.worship.pk, "name": "Door", "sort_order": 3},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        membership = MinistryMember.objects.get(ministry=self.worship, member=self.maria)
        resp = self.client.patch(
            f"/api/ministries/members/{membership.pk}/",
            {"allowed_position_ids": [self.post.pk]},
            format="json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(
            [p["id"] for p in resp.data["allowed_positions"]], [self.post.pk]
        )
