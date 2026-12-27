"""What an audit row records about a saved report or a schedule.

The report's name, its filters and the recipients' names can be personal, and an audit row is
never deleted. So a row holds ids and states, and names the fields that changed.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, NamedTuple

if TYPE_CHECKING:
    from django.db.models import Model

    from apps.reporting_analytics.models import ReportSchedule, SavedReport

_REPORT_FIELDS = ("name", "config", "visibility", "shared_role_id")
_SCHEDULE_FIELDS = (
    "frequency",
    "run_at",
    "format",
    "recipients",
    "is_active",
    "paused_reason",
)


class Change[T](NamedTuple):
    """One row before and after a write, both read under its row lock."""

    before: T
    after: T


def _changed_fields(before: Model, after: Model, names: tuple[str, ...]) -> list[str]:
    return [name for name in names if getattr(before, name) != getattr(after, name)]


def report_state(report: SavedReport) -> dict[str, Any]:
    return {
        "report_key": report.report_key,
        "visibility": report.visibility,
        "shared_role_id": report.shared_role_id,
    }


def edited_report_state(change: Change[SavedReport]) -> dict[str, Any]:
    changed = _changed_fields(change.before, change.after, _REPORT_FIELDS)
    return {**report_state(change.after), "changed_fields": changed}


def schedule_state(schedule: ReportSchedule) -> dict[str, Any]:
    return {
        "saved_report_id": schedule.saved_report_id,
        "is_active": schedule.is_active,
        "paused_reason": schedule.paused_reason,
        "recipients": schedule.recipients,
    }


def edited_schedule_state(change: Change[ReportSchedule]) -> dict[str, Any]:
    changed = _changed_fields(change.before, change.after, _SCHEDULE_FIELDS)
    return {**schedule_state(change.after), "changed_fields": changed}
