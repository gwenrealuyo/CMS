from django.contrib import admin

from .models import (
    DutyAssignment,
    DutyException,
    DutySwapRequest,
    MemberBlackout,
    Ministry,
    MinistryDuty,
    MinistryMember,
    MinistryPosition,
)


@admin.register(Ministry)
class MinistryAdmin(admin.ModelAdmin):
    list_display = (
        "name",
        "primary_coordinator",
        "activity_cadence",
        "visibility",
        "is_active",
        "created_at",
    )
    list_filter = ("activity_cadence", "visibility", "is_active", "category")
    search_fields = ("name", "description")
    filter_horizontal = ("support_coordinators",)


@admin.register(MinistryMember)
class MinistryMemberAdmin(admin.ModelAdmin):
    list_display = (
        "ministry",
        "member",
        "role",
        "join_date",
        "is_active",
    )
    list_filter = ("role", "is_active")
    search_fields = ("ministry__name", "member__username", "member__first_name", "member__last_name")


@admin.register(MinistryDuty)
class MinistryDutyAdmin(admin.ModelAdmin):
    list_display = ("ministry", "title", "call_time", "release_time", "slots_needed")
    list_filter = ("ministry",)
    search_fields = ("title", "ministry__name")
    raw_id_fields = ("event", "created_by")


@admin.register(DutyAssignment)
class DutyAssignmentAdmin(admin.ModelAdmin):
    list_display = ("duty", "member", "position", "status", "call_time", "release_time")
    list_filter = ("status",)
    search_fields = ("member__first_name", "member__last_name", "duty__ministry__name")
    raw_id_fields = ("duty", "member", "assigned_by")


@admin.register(MemberBlackout)
class MemberBlackoutAdmin(admin.ModelAdmin):
    list_display = ("member", "start_date", "end_date", "reason")
    search_fields = ("member__first_name", "member__last_name")
    raw_id_fields = ("member",)


@admin.register(DutySwapRequest)
class DutySwapRequestAdmin(admin.ModelAdmin):
    list_display = ("assignment", "requested_by", "proposed_replacement", "status", "created_at")
    list_filter = ("status",)
    raw_id_fields = ("assignment", "requested_by", "proposed_replacement", "reviewed_by")


@admin.register(MinistryPosition)
class MinistryPositionAdmin(admin.ModelAdmin):
    list_display = ("ministry", "name", "sort_order")
    list_filter = ("ministry",)
    search_fields = ("name", "ministry__name")


@admin.register(DutyException)
class DutyExceptionAdmin(admin.ModelAdmin):
    list_display = ("member", "ministry", "pattern", "weekday", "week_of_month", "reason")
    list_filter = ("pattern",)
    raw_id_fields = ("member", "ministry", "created_by")
