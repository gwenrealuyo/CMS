from django.urls import path
from rest_framework.routers import DefaultRouter

from .schedule_views import (
    DutyAssignmentViewSet,
    DutyExceptionViewSet,
    DutySwapRequestViewSet,
    MemberBlackoutViewSet,
    MinistryDutyViewSet,
    MinistryPositionViewSet,
    MyScheduleView,
)
from .views import MinistryMemberViewSet, MinistryViewSet

app_name = "ministries"

router = DefaultRouter()
# Register more specific routes first (members) before the catch-all empty route
router.register(r"members", MinistryMemberViewSet, basename="ministry-member")
router.register(r"duties", MinistryDutyViewSet, basename="ministry-duty")
router.register(r"duty-assignments", DutyAssignmentViewSet, basename="duty-assignment")
router.register(r"blackouts", MemberBlackoutViewSet, basename="member-blackout")
router.register(r"exceptions", DutyExceptionViewSet, basename="duty-exception")
router.register(r"positions", MinistryPositionViewSet, basename="ministry-position")
router.register(r"swap-requests", DutySwapRequestViewSet, basename="duty-swap-request")
router.register(r"", MinistryViewSet, basename="ministry")

urlpatterns = [
    path("my-schedule/", MyScheduleView.as_view(), name="my-schedule"),
] + router.urls
