"""Notification triggers and platform default templates (reporting-analytics.md §12).

`reports.schedule-delivered` goes to each recipient of a scheduled report. `reports.schedule-failed`
and `reports.schedule-paused` go to the schedule's owner, or to the staff who oversee the
school's schedules when the owner cannot open the schedule's page. The first is also sent when a
run reached nobody. They carry a link, never the file: the link's page checks the reader's access
again.

Each is sent in the transaction that changes the delivery, run or schedule, so once.
"""

from __future__ import annotations

import logging
import uuid
from typing import TYPE_CHECKING

from apps.reporting_analytics.features import FEATURE
from apps.reporting_analytics.models import (
    ReportResultReason,
    SchedulePausedReason,
    ScheduleRunStatus,
)
from apps.reporting_analytics.people import staff_accounts
from apps.reporting_analytics.permissions import SCHEDULE_OVERSEE, SCHEDULE_VIEW
from apps.reporting_analytics.schedules.recipients import owners_who_can_view
from core.notifications.catalog import registry as catalog
from core.notifications.models import NotificationCategory, NotificationChannel
from core.notifications.services import Recipient, notify
from core.notifications.templates import registry as templates
from core.rbac.permissions import holders_of_permission
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant
from core.tenancy.urls import tenant_app_url

if TYPE_CHECKING:
    from apps.reporting_analytics.models import ReportDelivery, ReportSchedule, ReportScheduleRun

logger = logging.getLogger(__name__)

SCHEDULE_DELIVERED = "reports.schedule-delivered"
SCHEDULE_FAILED = "reports.schedule-failed"
SCHEDULE_PAUSED = "reports.schedule-paused"

DELIVERY_SOURCE = "report_delivery"
RUN_SOURCE = "report_schedule_run"
SCHEDULE_SOURCE = "report_schedule"

# The dashboard's pages for one delivery and one schedule.
DELIVERY_PATH = "/reports/deliveries/{id}"
SCHEDULE_PATH = "/reports/schedules/{id}"

_DELIVERED_VARS = {"report_name", "report_date", "report_url"}
_FAILED_VARS = {"report_name", "report_date", "problem", "schedule_url"}
_PAUSED_VARS = {"report_name", "problem", "schedule_url"}

catalog.register(
    SCHEDULE_DELIVERED,
    template_code=SCHEDULE_DELIVERED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_DELIVERED_VARS,
    description="A scheduled report is ready for this person.",
)
catalog.register(
    SCHEDULE_FAILED,
    template_code=SCHEDULE_FAILED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_FAILED_VARS,
    description="A scheduled report failed for someone, or was sent to nobody.",
)
catalog.register(
    SCHEDULE_PAUSED,
    template_code=SCHEDULE_PAUSED,
    category=NotificationCategory.GENERAL,
    channels={NotificationChannel.EMAIL},
    variables=_PAUSED_VARS,
    description="A report schedule was paused because its owner may no longer send it.",
)
for _channel in (NotificationChannel.IN_APP, NotificationChannel.EMAIL):
    templates.register(
        SCHEDULE_DELIVERED,
        channel=_channel,
        subject="Report ready: {{ report_name }}",
        body="{{ report_name }} for {{ report_date }} is ready. Open it: {{ report_url }}",
        variables=_DELIVERED_VARS,
    )
    templates.register(
        SCHEDULE_FAILED,
        channel=_channel,
        subject="Report not sent: {{ report_name }}",
        body=(
            "{{ report_name }} for {{ report_date }} was not sent as planned. {{ problem }} "
            "See the schedule: {{ schedule_url }}"
        ),
        variables=_FAILED_VARS,
    )
    templates.register(
        SCHEDULE_PAUSED,
        channel=_channel,
        subject="Report schedule paused: {{ report_name }}",
        body=(
            "The schedule of {{ report_name }} was paused. {{ problem }}. "
            "See the schedule: {{ schedule_url }}"
        ),
        variables=_PAUSED_VARS,
    )


def _link(tenant_id: uuid.UUID, path: str, record_id: uuid.UUID) -> str:
    return tenant_app_url(Tenant.objects.get(pk=tenant_id), path.format(id=record_id))


def _owner_or_overseers(schedule: ReportSchedule) -> list[Recipient]:
    """Only people who can open the page the notice links to."""
    tenant_id = schedule.tenant_id
    owners = owners_who_can_view([schedule], tenant_id=tenant_id)
    if owners:
        return [Recipient(user_id=pk) for pk in owners]
    staff = staff_accounts(tenant_id)
    for key in (SCHEDULE_VIEW, SCHEDULE_OVERSEE):
        staff = staff.filter(pk__in=holders_of_permission(key, tenant_id=tenant_id).values("pk"))
    overseers = [Recipient(user_id=pk) for pk in staff.order_by("pk").values_list("pk", flat=True)]
    if not overseers:
        logger.warning("nobody can be told about report schedule %s", schedule.pk)
    return overseers


def notify_delivered(delivery: ReportDelivery) -> None:
    """Tell the recipient. The text is the same with and without a file."""
    notify(
        SCHEDULE_DELIVERED,
        tenant_id=delivery.tenant_id,
        recipients=[Recipient(user_id=delivery.user_id)],
        context={
            "report_name": delivery.run.schedule.saved_report.name,
            "report_date": delivery.run.local_date.isoformat(),
            "report_url": _link(delivery.tenant_id, DELIVERY_PATH, delivery.pk),
        },
        source_type=DELIVERY_SOURCE,
        source_id=delivery.pk,
    )


_REACHED_NOBODY = (ReportResultReason.NO_RECIPIENTS, ReportResultReason.NOBODY_RECEIVED)


def _is_page_closed(schedule: ReportSchedule) -> bool:
    """Deleted, or its school is suspended or has reporting off: the notice's link opens nothing."""
    tenant = Tenant.objects.get(pk=schedule.tenant_id)
    return (
        schedule.deleted_at is not None
        or not tenant.is_operational
        or not is_feature_enabled(FEATURE, tenant_id=tenant.pk)
    )


def notify_if_unsent(run: ReportScheduleRun) -> None:
    """Tell the owner about a run that failed or reached nobody. Call it once, as the run ends."""
    schedule = run.schedule
    if run.status != ScheduleRunStatus.FAILED and (
        run.reason not in _REACHED_NOBODY or _is_page_closed(schedule)
    ):
        return
    notify(
        SCHEDULE_FAILED,
        tenant_id=run.tenant_id,
        recipients=_owner_or_overseers(schedule),
        context={
            "report_name": schedule.saved_report.name,
            "report_date": run.local_date.isoformat(),
            "problem": ReportResultReason(run.reason).label,
            "schedule_url": _link(run.tenant_id, SCHEDULE_PATH, schedule.pk),
        },
        source_type=RUN_SOURCE,
        source_id=run.pk,
    )


def notify_paused(schedule: ReportSchedule) -> None:
    notify(
        SCHEDULE_PAUSED,
        tenant_id=schedule.tenant_id,
        recipients=_owner_or_overseers(schedule),
        context={
            "report_name": schedule.saved_report.name,
            "problem": SchedulePausedReason(schedule.paused_reason).label,
            "schedule_url": _link(schedule.tenant_id, SCHEDULE_PATH, schedule.pk),
        },
        source_type=SCHEDULE_SOURCE,
        source_id=schedule.pk,
    )
