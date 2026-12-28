from __future__ import annotations

import datetime
import itertools
from typing import Any

from apps.reporting_analytics.models import ReportSchedule, ReportScheduleRun
from apps.reporting_analytics.tests.base import (
    EXPORT,
    RUN,
    SAVED_KEYS,
    SCHEDULE_KEYS,
    SCHEDULES,
    ReportingTestCase,
)
from apps.school_organization.tests.factories import grant
from core.reports.tests.support import SOURCE_EXPORT_KEY, VIEW_KEY
from core.tenancy.context import tenant_context

OWNER_KEYS = (RUN, VIEW_KEY, EXPORT, SOURCE_EXPORT_KEY, *SAVED_KEYS, *SCHEDULE_KEYS)
OVERSEE = "reports.report-schedule.oversee"
SCHEDULE_VIEW = "reports.report-schedule.view"
# What it takes to open and stop anyone's schedule.
OVERSEER_KEYS = (SCHEDULE_VIEW, OVERSEE)

# A person cannot save two reports under one name.
_numbers = itertools.count(1)


class ScheduleTestCase(ReportingTestCase):
    """The user may save, export and schedule the one fake report."""

    def setUp(self) -> None:
        super().setUp()
        grant(self.user, *OWNER_KEYS)
        self.register()

    def request_schedule(self, client=None, *, report: dict[str, Any] | None = None, **body: Any):
        if report is None:
            report = self.save_report(client, name=f"Report {next(_numbers)}")
        body = {
            "saved_report_id": report["id"],
            "frequency": "daily",
            "run_at": {"time": "07:00"},
            "format": "csv",
            "recipients": {"user_ids": [str(self.user.pk)]},
            **body,
        }
        return (client or self.client).post(SCHEDULES, body, format="json")

    def schedule(self, client=None, **body: Any) -> dict[str, Any]:
        response = self.request_schedule(client, **body)
        self.assertEqual(response.status_code, 201, response.content)
        data: dict[str, Any] = response.json()["data"]
        return data

    def change(self, schedule: dict[str, Any], client=None, **body: Any):
        return (client or self.client).patch(f"{SCHEDULES}/{schedule['id']}", body, format="json")

    def act(self, schedule: dict[str, Any], action: str, client=None):
        return (client or self.client).post(f"{SCHEDULES}/{schedule['id']}:{action}")

    def row(self, schedule: dict[str, Any]) -> ReportSchedule:
        with tenant_context(self.tenant.id):
            return ReportSchedule.objects.get(pk=schedule["id"])

    def add_run(self, schedule: dict[str, Any], day: datetime.date) -> ReportScheduleRun:
        with tenant_context(self.tenant.id):
            return ReportScheduleRun.objects.create(
                tenant=self.tenant,
                schedule_id=schedule["id"],
                scheduled_for=datetime.datetime.combine(day, datetime.time(2), datetime.UTC),
                local_date=day,
                status="succeeded",
            )
