"""ORM helpers for Ministry columns that may not exist yet mid-migrate."""

from __future__ import annotations

from django.db import connection
from django.utils import timezone

MINISTRY_FIELDS_DEFER_IF_PENDING = (
    "visibility",
    "default_call_offset_minutes",
    "default_release_offset_minutes",
)


def defer_pending_ministry_fields(queryset):
    """Omit Ministry columns that may be missing from the DB during migrate."""
    return queryset.defer(*MINISTRY_FIELDS_DEFER_IF_PENDING)


def _ministry_columns() -> set[str]:
    with connection.cursor() as cursor:
        columns = connection.introspection.get_table_description(
            cursor, "ministries_ministry"
        )
    return {col.name for col in columns}


def ministry_has_visibility_column() -> bool:
    """True when ministries_ministry.visibility exists (post-0009)."""
    return "visibility" in _ministry_columns()


def get_or_create_ministry_mid_migrate_safe(*, lookup: dict, defaults: dict):
    """
    get_or_create that works before later Ministry columns exist.

    Old RunPython migrations (e.g. 0007) call live ensure_* helpers. SELECT must
    defer pending columns; INSERT must omit them until their migration runs.
    """
    from .models import Ministry

    qs = defer_pending_ministry_fields(Ministry.objects)
    existing = qs.filter(**lookup).first()
    if existing is not None:
        return existing, False

    create_kwargs = {**lookup, **defaults}
    columns = _ministry_columns()
    if all(field in columns for field in MINISTRY_FIELDS_DEFER_IF_PENDING):
        return Ministry.objects.get_or_create(**lookup, defaults=defaults)

    # Older schema: insert only columns that exist.
    now = timezone.now()
    values = {
        "name": create_kwargs.get("name") or "",
        "code": create_kwargs.get("code"),
        "description": create_kwargs.get("description") or "",
        "category": create_kwargs.get("category") or "",
        "activity_cadence": create_kwargs.get("activity_cadence") or "weekly",
        "primary_coordinator_id": getattr(
            create_kwargs.get("primary_coordinator"), "pk", None
        )
        or create_kwargs.get("primary_coordinator_id"),
        "scope": create_kwargs.get("scope") or "BRANCH",
        "branch_id": getattr(create_kwargs.get("branch"), "pk", None)
        or create_kwargs.get("branch_id"),
        "meeting_location": create_kwargs.get("meeting_location") or "",
        "meeting_schedule": None,
        "communication_channel": create_kwargs.get("communication_channel") or "",
        "is_active": bool(create_kwargs.get("is_active", True)),
        "is_system": bool(create_kwargs.get("is_system", False)),
        "created_at": now,
        "updated_at": now,
    }
    if "visibility" in columns:
        values["visibility"] = create_kwargs.get("visibility") or "DIRECTORY"
    names = ", ".join(values)
    placeholders = ", ".join(["%s"] * len(values))
    with connection.cursor() as cursor:
        cursor.execute(
            f"INSERT INTO ministries_ministry ({names}) VALUES ({placeholders})",
            list(values.values()),
        )
    created = defer_pending_ministry_fields(Ministry.objects).get(**lookup)
    return created, True
