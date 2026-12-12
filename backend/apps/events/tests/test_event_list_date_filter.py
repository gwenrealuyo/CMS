from datetime import datetime

from django.utils.timezone import make_aware
from rest_framework.test import APITestCase

from apps.events.models import Event, EventType
from apps.people.models import Branch, Person


def aware(year, month, day, hour=9):
    return make_aware(datetime(year, month, day, hour, 0, 0))


class EventListDateFilterTests(APITestCase):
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
        self.branch = Branch.objects.create(
            name="HQ List Filter",
            code="HQLF",
            is_headquarters=True,
            is_active=True,
        )
        self.admin = Person.objects.create_user(
            username="listfilteradmin",
            password="pass12345",
            first_name="Admin",
            last_name="User",
            role="ADMIN",
            status="ACTIVE",
            branch=self.branch,
        )
        self.client.force_authenticate(self.admin)

    def test_recurring_series_included_when_first_occurrence_before_range(self):
        series = Event.objects.create(
            title="Sunday Service",
            event_type=self.event_type,
            branch=self.branch,
            start_date=aware(2020, 1, 5, 9),
            end_date=aware(2020, 1, 5, 11),
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "interval": 1,
                "through": "2026-12-31",
            },
            booking_status=Event.BookingStatus.APPROVED,
            created_by=self.admin,
        )
        ended = Event.objects.create(
            title="Old Series",
            event_type=self.event_type,
            branch=self.branch,
            start_date=aware(2019, 1, 6, 9),
            end_date=aware(2019, 1, 6, 11),
            is_recurring=True,
            recurrence_pattern={
                "frequency": "weekly",
                "interval": 1,
                "through": "2020-12-31",
            },
            booking_status=Event.BookingStatus.APPROVED,
            created_by=self.admin,
        )
        one_off = Event.objects.create(
            title="One-off Past",
            event_type=self.event_type,
            branch=self.branch,
            start_date=aware(2020, 6, 1, 9),
            end_date=aware(2020, 6, 1, 11),
            is_recurring=False,
            booking_status=Event.BookingStatus.APPROVED,
            created_by=self.admin,
        )
        future_one_off = Event.objects.create(
            title="One-off In Range",
            event_type=self.event_type,
            branch=self.branch,
            start_date=aware(2026, 11, 15, 9),
            end_date=aware(2026, 11, 15, 11),
            is_recurring=False,
            booking_status=Event.BookingStatus.APPROVED,
            created_by=self.admin,
        )

        response = self.client.get(
            "/api/events/",
            {
                "start": "2026-11-01T00:00:00Z",
                "end": "2026-11-30T23:59:59Z",
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        ids = {row["id"] for row in response.data}
        self.assertIn(series.id, ids)
        self.assertIn(future_one_off.id, ids)
        self.assertNotIn(ended.id, ids)
        self.assertNotIn(one_off.id, ids)
