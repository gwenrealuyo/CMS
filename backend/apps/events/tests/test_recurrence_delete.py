from datetime import date, datetime, timedelta
from unittest.mock import patch

from django.utils.timezone import make_aware
from rest_framework.test import APITestCase

from apps.attendance.models import AttendanceRecord
from apps.events.models import Event, EventType
from apps.people.models import Branch, ModuleCoordinator, Person
from core.datetime_utils import church_calendar_date


def make_aware_local(year, month, day, hour=9):
    return make_aware(datetime(year, month, day, hour, 0, 0))


class RecurringEventDeleteAPITests(APITestCase):
    def setUp(self):
        self.event_type, _ = EventType.objects.get_or_create(
            code="SUNDAY_SERVICE",
            defaults={
                "label": "Sunday Service",
                "sort_order": 10,
                "color": "#1e40af",
                "is_system": True,
            },
        )
        self.hq, _ = Branch.objects.get_or_create(
            code="HQ",
            defaults={
                "name": "Headquarters",
                "is_headquarters": True,
                "is_active": True,
            },
        )
        self.admin = Person.objects.create_user(
            username="adminuser",
            password="pass12345",
            first_name="Admin",
            last_name="User",
            role="ADMIN",
            status="ACTIVE",
            branch=self.hq,
        )
        self.coordinator = Person.objects.create_user(
            username="eventcoord",
            password="pass12345",
            first_name="Events",
            last_name="Coord",
            role="MEMBER",
            status="ACTIVE",
            branch=self.hq,
        )
        ModuleCoordinator.objects.create(
            person=self.coordinator,
            module=ModuleCoordinator.ModuleType.EVENTS,
            level=ModuleCoordinator.CoordinatorLevel.COORDINATOR,
        )
        self.member = Person.objects.create_user(
            username="plainmember",
            password="pass12345",
            first_name="Plain",
            last_name="Member",
            role="MEMBER",
            status="ACTIVE",
            branch=self.hq,
        )
        self.start = make_aware_local(2026, 9, 6)
        self.event = Event.objects.create(
            title="Weekly Service",
            description="",
            start_date=self.start,
            end_date=self.start + timedelta(hours=2),
            event_type=self.event_type,
            location="HQ",
            branch=self.hq,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "weekdays": [6],
                "through": "2026-10-04",
                "excluded_dates": [],
            },
            created_by=self.coordinator,
        )

    def test_exclude_occurrence_keeps_series(self):
        self.client.force_authenticate(self.coordinator)
        response = self.client.post(
            f"/api/events/{self.event.id}/exclude-occurrence/",
            {"date": "2026-09-13"},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.event.refresh_from_db()
        self.assertTrue(Event.objects.filter(pk=self.event.id).exists())
        self.assertIn("2026-09-13", self.event.recurrence_pattern["excluded_dates"])
        occurrence_dates = [
            occ.get("occurrence_date")
            for occ in response.data.get("occurrences", [])
        ]
        self.assertNotIn("2026-09-13", occurrence_dates)
        occurrence_starts = [
            occ["start_date"][:10] for occ in response.data.get("occurrences", [])
        ]
        self.assertNotIn("2026-09-13", occurrence_starts)

    def test_exclude_iso_datetime_uses_church_calendar_day(self):
        """A UTC timestamp on the previous calendar day still skips the Manila day."""
        from datetime import timezone as dt_timezone
        from zoneinfo import ZoneInfo

        manila = ZoneInfo("Asia/Manila")
        start = datetime(2026, 9, 13, 1, 0, tzinfo=manila)
        event = Event.objects.create(
            title="Dawn Service",
            description="",
            start_date=start,
            end_date=start + timedelta(hours=2),
            event_type=self.event_type,
            location="HQ",
            branch=self.hq,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "weekdays": [6],
                "through": "2026-10-04",
                "excluded_dates": [],
            },
            created_by=self.coordinator,
        )
        self.client.force_authenticate(self.coordinator)
        utc_iso = start.astimezone(dt_timezone.utc).isoformat().replace(
            "+00:00", "Z"
        )
        self.assertTrue(utc_iso.startswith("2026-09-12"))
        response = self.client.post(
            f"/api/events/{event.id}/exclude-occurrence/",
            {"date": utc_iso},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        event.refresh_from_db()
        self.assertIn("2026-09-13", event.recurrence_pattern["excluded_dates"])
        occ_dates = [
            occ.get("occurrence_date")
            for occ in response.data.get("occurrences", [])
        ]
        self.assertNotIn("2026-09-13", occ_dates)
        self.assertTrue(
            all(occ.get("occurrence_date") for occ in response.data["occurrences"])
        )

    def test_end_recurrence_iso_datetime_uses_church_calendar_day(self):
        from datetime import timezone as dt_timezone
        from zoneinfo import ZoneInfo

        manila = ZoneInfo("Asia/Manila")
        start = datetime(2026, 9, 6, 1, 0, tzinfo=manila)
        event = Event.objects.create(
            title="Dawn Series",
            description="",
            start_date=start,
            end_date=start + timedelta(hours=2),
            event_type=self.event_type,
            location="HQ",
            branch=self.hq,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "weekdays": [6],
                "through": "2026-10-04",
                "excluded_dates": [],
            },
            created_by=self.coordinator,
        )
        self.client.force_authenticate(self.coordinator)
        target = datetime(2026, 9, 20, 1, 0, tzinfo=manila)
        utc_iso = target.astimezone(dt_timezone.utc).isoformat().replace(
            "+00:00", "Z"
        )
        self.assertTrue(utc_iso.startswith("2026-09-19"))
        response = self.client.post(
            f"/api/events/{event.id}/end-recurrence/",
            {"date": utc_iso},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        event.refresh_from_db()
        self.assertEqual(event.recurrence_pattern["through"], "2026-09-19")
        occ_dates = [
            occ.get("occurrence_date")
            for occ in response.data.get("occurrences", [])
        ]
        self.assertNotIn("2026-09-20", occ_dates)
        self.assertNotIn("2026-09-27", occ_dates)

    def test_end_recurrence_removes_selected_and_later(self):
        self.client.force_authenticate(self.coordinator)
        response = self.client.post(
            f"/api/events/{self.event.id}/end-recurrence/",
            {"date": "2026-09-20"},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.event.refresh_from_db()
        self.assertTrue(Event.objects.filter(pk=self.event.id).exists())
        self.assertEqual(self.event.recurrence_pattern["through"], "2026-09-19")
        occurrence_starts = [
            occ["start_date"][:10] for occ in response.data.get("occurrences", [])
        ]
        self.assertTrue(any(date.startswith("2026-09-06") for date in occurrence_starts))
        self.assertTrue(any(date.startswith("2026-09-13") for date in occurrence_starts))
        self.assertFalse(any(date.startswith("2026-09-20") for date in occurrence_starts))
        self.assertFalse(any(date.startswith("2026-09-27") for date in occurrence_starts))

    def test_end_recurrence_rejects_first_occurrence(self):
        self.client.force_authenticate(self.coordinator)
        response = self.client.post(
            f"/api/events/{self.event.id}/end-recurrence/",
            {"date": "2026-09-06"},
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_member_cannot_exclude_occurrence(self):
        self.client.force_authenticate(self.member)
        response = self.client.post(
            f"/api/events/{self.event.id}/exclude-occurrence/",
            {"date": "2026-09-13"},
            format="json",
        )
        self.assertEqual(response.status_code, 403)

    def test_coordinator_can_delete_series(self):
        self.client.force_authenticate(self.coordinator)
        response = self.client.delete(f"/api/events/{self.event.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Event.objects.filter(pk=self.event.id).exists())

    def test_member_cannot_delete_series(self):
        self.client.force_authenticate(self.member)
        response = self.client.delete(f"/api/events/{self.event.id}/")
        self.assertEqual(response.status_code, 403)
        self.assertTrue(Event.objects.filter(pk=self.event.id).exists())

    def test_admin_can_delete_series(self):
        self.client.force_authenticate(self.admin)
        response = self.client.delete(f"/api/events/{self.event.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Event.objects.filter(pk=self.event.id).exists())


class RecurringEventSplitEditAPITests(APITestCase):
    def setUp(self):
        RecurringEventDeleteAPITests.setUp(self)

    def test_split_edit_occurrence_creates_one_off(self):
        self.client.force_authenticate(self.coordinator)
        start = make_aware_local(2026, 9, 13)
        response = self.client.post(
            f"/api/events/{self.event.id}/split-edit/",
            {
                "scope": "occurrence",
                "date": "2026-09-13",
                "title": "Special Service",
                "description": "",
                "type": "SUNDAY_SERVICE",
                "location": "Annex",
                "start_date": start.isoformat(),
                "end_date": (start + timedelta(hours=2)).isoformat(),
                "is_recurring": False,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.event.refresh_from_db()
        self.assertIn("2026-09-13", self.event.recurrence_pattern["excluded_dates"])
        created_id = response.data["created_event"]["id"]
        created = Event.objects.get(pk=created_id)
        self.assertFalse(created.is_recurring)
        self.assertEqual(created.title, "Special Service")
        self.assertEqual(created.location, "Annex")
        orig_starts = [
            occ["start_date"][:10]
            for occ in response.data["event"].get("occurrences", [])
        ]
        self.assertNotIn("2026-09-13", orig_starts)

    def test_split_edit_iso_datetime_uses_church_calendar_day(self):
        from datetime import timezone as dt_timezone
        from zoneinfo import ZoneInfo

        manila = ZoneInfo("Asia/Manila")
        start = datetime(2026, 9, 6, 1, 0, tzinfo=manila)
        event = Event.objects.create(
            title="Dawn Split",
            description="",
            start_date=start,
            end_date=start + timedelta(hours=2),
            event_type=self.event_type,
            location="HQ",
            branch=self.hq,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "weekdays": [6],
                "through": "2026-10-04",
                "excluded_dates": [],
            },
            created_by=self.coordinator,
        )
        target = datetime(2026, 9, 13, 1, 0, tzinfo=manila)
        utc_iso = target.astimezone(dt_timezone.utc).isoformat().replace(
            "+00:00", "Z"
        )
        self.assertTrue(utc_iso.startswith("2026-09-12"))
        self.client.force_authenticate(self.coordinator)
        response = self.client.post(
            f"/api/events/{event.id}/split-edit/",
            {
                "scope": "occurrence",
                "date": utc_iso,
                "title": "Special Dawn",
                "description": "",
                "type": "SUNDAY_SERVICE",
                "location": "Annex",
                "start_date": target.isoformat(),
                "end_date": (target + timedelta(hours=2)).isoformat(),
                "is_recurring": False,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        event.refresh_from_db()
        self.assertIn("2026-09-13", event.recurrence_pattern["excluded_dates"])
        orig_dates = [
            occ.get("occurrence_date")
            for occ in response.data["event"].get("occurrences", [])
        ]
        self.assertNotIn("2026-09-13", orig_dates)

    def test_split_edit_following_starts_new_series(self):
        self.client.force_authenticate(self.coordinator)
        start = make_aware_local(2026, 9, 20)
        response = self.client.post(
            f"/api/events/{self.event.id}/split-edit/",
            {
                "scope": "following",
                "date": "2026-09-20",
                "title": "Evening Service",
                "description": "",
                "type": "SUNDAY_SERVICE",
                "location": "HQ",
                "start_date": start.isoformat(),
                "end_date": (start + timedelta(hours=2)).isoformat(),
                "is_recurring": True,
                "recurrence_pattern": {
                    "frequency": "weekly",
                    "weekdays": [6],
                    "through": "2026-10-04",
                    "excluded_dates": [],
                },
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        self.event.refresh_from_db()
        self.assertEqual(self.event.recurrence_pattern["through"], "2026-09-19")
        created = Event.objects.get(pk=response.data["created_event"]["id"])
        self.assertTrue(created.is_recurring)
        self.assertEqual(created.title, "Evening Service")
        orig_starts = [
            occ["start_date"][:10]
            for occ in response.data["event"].get("occurrences", [])
        ]
        self.assertFalse(any(value.startswith("2026-09-20") for value in orig_starts))

    def test_split_edit_following_rejects_first_occurrence(self):
        self.client.force_authenticate(self.coordinator)
        start = make_aware_local(2026, 9, 6)
        response = self.client.post(
            f"/api/events/{self.event.id}/split-edit/",
            {
                "scope": "following",
                "date": "2026-09-06",
                "title": "Weekly Service",
                "type": "SUNDAY_SERVICE",
                "location": "HQ",
                "start_date": start.isoformat(),
                "end_date": (start + timedelta(hours=2)).isoformat(),
                "is_recurring": True,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_member_cannot_split_edit(self):
        self.client.force_authenticate(self.member)
        response = self.client.post(
            f"/api/events/{self.event.id}/split-edit/",
            {
                "scope": "occurrence",
                "date": "2026-09-13",
                "title": "Nope",
                "type": "SUNDAY_SERVICE",
                "location": "HQ",
                "start_date": make_aware_local(2026, 9, 13).isoformat(),
                "end_date": make_aware_local(2026, 9, 13, 11).isoformat(),
            },
            format="json",
        )
        self.assertEqual(response.status_code, 403)

    def test_split_edit_series_unstarted_updates_in_place(self):
        self.client.force_authenticate(self.coordinator)
        new_start = make_aware_local(2026, 9, 6, hour=10)
        with patch("apps.events.views.church_today", return_value=date(2026, 9, 1)):
            response = self.client.post(
                f"/api/events/{self.event.id}/split-edit/",
                {
                    "scope": "series",
                    "date": "2026-09-06",
                    "title": "Renamed Whole Series",
                    "description": "",
                    "type": "SUNDAY_SERVICE",
                    "location": "HQ",
                    "start_date": new_start.isoformat(),
                    "end_date": (new_start + timedelta(hours=2)).isoformat(),
                    "is_recurring": True,
                    "recurrence_pattern": {
                        "frequency": "weekly",
                        "weekdays": [6],
                        "through": "2026-10-04",
                        "excluded_dates": [],
                    },
                },
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(response.data.get("created_event"))
        self.assertEqual(response.data["event"]["id"], self.event.id)
        self.event.refresh_from_db()
        self.assertEqual(self.event.title, "Renamed Whole Series")
        self.assertEqual(self.event.start_date.hour, 10)
        self.assertEqual(Event.objects.filter(title="Renamed Whole Series").count(), 1)

    def test_split_edit_series_mid_series_splits_at_first_future(self):
        attendee = Person.objects.create_user(
            username="seriesattendee",
            password="pass12345",
            first_name="Series",
            last_name="Attendee",
            role="MEMBER",
            status="ACTIVE",
        )
        past_row = AttendanceRecord.objects.create(
            event=self.event,
            person=attendee,
            occurrence_date=date(2026, 9, 6),
        )
        future_row = AttendanceRecord.objects.create(
            event=self.event,
            person=attendee,
            occurrence_date=date(2026, 9, 20),
        )
        self.client.force_authenticate(self.coordinator)
        # Form still sends the original series start (past); backend remaps.
        payload_start = make_aware_local(2026, 9, 6, hour=11)
        with patch("apps.events.views.church_today", return_value=date(2026, 9, 15)):
            response = self.client.post(
                f"/api/events/{self.event.id}/split-edit/",
                {
                    "scope": "series",
                    "date": "2026-09-20",
                    "title": "Future Series Only",
                    "description": "",
                    "type": "SUNDAY_SERVICE",
                    "location": "Annex",
                    "start_date": payload_start.isoformat(),
                    "end_date": (payload_start + timedelta(hours=2)).isoformat(),
                    "is_recurring": True,
                    "recurrence_pattern": {
                        "frequency": "weekly",
                        "weekdays": [6],
                        "through": "2026-10-04",
                        "excluded_dates": [],
                    },
                },
                format="json",
            )
        self.assertEqual(response.status_code, 201, response.data)
        self.event.refresh_from_db()
        self.assertEqual(self.event.recurrence_pattern["through"], "2026-09-19")
        self.assertEqual(self.event.title, "Weekly Service")
        created = Event.objects.get(pk=response.data["created_event"]["id"])
        self.assertEqual(created.title, "Future Series Only")
        self.assertEqual(created.location, "Annex")
        self.assertEqual(church_calendar_date(created.start_date), date(2026, 9, 20))
        self.assertEqual(created.start_date.hour, 11)
        past_row.refresh_from_db()
        future_row.refresh_from_db()
        self.assertEqual(past_row.event_id, self.event.id)
        self.assertEqual(future_row.event_id, created.id)

    def test_split_edit_series_all_past_rejected(self):
        self.client.force_authenticate(self.coordinator)
        start = make_aware_local(2026, 9, 6, hour=10)
        with patch("apps.events.views.church_today", return_value=date(2026, 10, 10)):
            response = self.client.post(
                f"/api/events/{self.event.id}/split-edit/",
                {
                    "scope": "series",
                    "date": "2026-09-06",
                    "title": "Too Late",
                    "description": "",
                    "type": "SUNDAY_SERVICE",
                    "location": "HQ",
                    "start_date": start.isoformat(),
                    "end_date": (start + timedelta(hours=2)).isoformat(),
                    "is_recurring": True,
                    "recurrence_pattern": {
                        "frequency": "weekly",
                        "weekdays": [6],
                        "through": "2026-10-04",
                        "excluded_dates": [],
                    },
                },
                format="json",
            )
        self.assertEqual(response.status_code, 400)
        self.assertIn("future", str(response.data).lower())

    def test_split_edit_multi_day_occurrence_stores_override(self):
        start = make_aware_local(2026, 11, 10, hour=8)
        multi_day = Event.objects.create(
            title="Youth Revival",
            description="Series description",
            start_date=start,
            end_date=start + timedelta(hours=4),
            event_type=self.event_type,
            location="Main hall",
            branch=self.hq,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "daily",
                "interval": 1,
                "weekdays": [],
                "through": "2026-11-12",
                "excluded_dates": [],
            },
            created_by=self.coordinator,
        )
        day_two = make_aware_local(2026, 11, 11, hour=8)
        self.client.force_authenticate(self.coordinator)
        response = self.client.post(
            f"/api/events/{multi_day.id}/split-edit/",
            {
                "scope": "occurrence",
                "date": "2026-11-11",
                "title": "Day 2 focus: Worship",
                "description": "Worship night notes",
                "location": "Annex",
                "type": "SUNDAY_SERVICE",
                "start_date": day_two.isoformat(),
                "end_date": (day_two + timedelta(hours=4)).isoformat(),
                "is_recurring": True,
                "recurrence_pattern": {
                    "frequency": "daily",
                    "interval": 1,
                    "weekdays": [],
                    "through": "2026-11-12",
                    "excluded_dates": [],
                },
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(response.data.get("created_event"))
        multi_day.refresh_from_db()
        self.assertEqual(multi_day.title, "Youth Revival")
        self.assertEqual(
            multi_day.recurrence_pattern.get("occurrence_overrides"),
            {
                "2026-11-11": {
                    "title": "Day 2 focus: Worship",
                    "description": "Worship night notes",
                    "location": "Annex",
                }
            },
        )
        self.assertEqual(Event.objects.filter(title="Day 2 focus: Worship").count(), 0)
        occ_by_day = {
            occ.get("occurrence_date"): occ
            for occ in response.data["event"].get("occurrences", [])
        }
        self.assertEqual(occ_by_day["2026-11-10"]["title"], "Youth Revival")
        self.assertEqual(occ_by_day["2026-11-11"]["title"], "Day 2 focus: Worship")
        self.assertEqual(
            occ_by_day["2026-11-11"]["description"], "Worship night notes"
        )
        self.assertEqual(occ_by_day["2026-11-11"]["location"], "Annex")
        self.assertEqual(occ_by_day["2026-11-12"]["title"], "Youth Revival")

    def test_split_edit_multi_day_series_clears_overrides(self):
        start = make_aware_local(2026, 11, 10, hour=8)
        multi_day = Event.objects.create(
            title="Camp",
            description="Camp series",
            start_date=start,
            end_date=start + timedelta(hours=4),
            event_type=self.event_type,
            location="Main hall",
            branch=self.hq,
            is_recurring=True,
            recurrence_pattern={
                "frequency": "daily",
                "interval": 1,
                "weekdays": [],
                "through": "2026-11-12",
                "excluded_dates": [],
                "occurrence_overrides": {
                    "2026-11-11": {"title": "Special day"},
                },
            },
            created_by=self.coordinator,
        )
        self.client.force_authenticate(self.coordinator)
        with patch(
            "apps.events.views.church_today", return_value=date(2026, 11, 1)
        ):
            response = self.client.post(
                f"/api/events/{multi_day.id}/split-edit/",
                {
                    "scope": "series",
                    "date": "2026-11-10",
                    "title": "Camp renamed",
                    "description": "Updated",
                    "type": "SUNDAY_SERVICE",
                    "location": "Main hall",
                    "start_date": start.isoformat(),
                    "end_date": (start + timedelta(hours=4)).isoformat(),
                    "is_recurring": True,
                    "recurrence_pattern": {
                        "frequency": "daily",
                        "interval": 1,
                        "weekdays": [],
                        "through": "2026-11-12",
                        "excluded_dates": [],
                    },
                },
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.data)
        multi_day.refresh_from_db()
        self.assertEqual(multi_day.title, "Camp renamed")
        self.assertNotIn(
            "occurrence_overrides", multi_day.recurrence_pattern or {}
        )
