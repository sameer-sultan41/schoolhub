"""What the tests of sending scheduled reports share."""

from __future__ import annotations

import csv
import datetime
import io
from collections.abc import Callable
from typing import Any
from unittest import mock

from django.db import connection

from apps.reporting_analytics.models import ReportDelivery, ReportScheduleRun
from apps.reporting_analytics.schedules.tests.base import ScheduleTestCase
from apps.reporting_analytics.tasks import sweep_report_schedules
from apps.reporting_analytics.tests.base import EXPORT, RUN
from core.files.storage import NullPresigner
from core.notifications.models import Notification
from core.rbac.models import User
from core.reports.tests.support import SOURCE_EXPORT_KEY, VIEW_KEY
from core.reports.types import ReportContext, ReportRows
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

VIEWER_KEYS = (RUN, VIEW_KEY)
EXPORTER_KEYS = (*VIEWER_KEYS, EXPORT, SOURCE_EXPORT_KEY)

DELIVERED = "reports.schedule-delivered"
FAILED = "reports.schedule-failed"
PAUSED = "reports.schedule-paused"


def mock_presigner() -> mock.Mock:
    presigner = mock.Mock(spec=NullPresigner)
    presigner.presign_download.return_value = "https://files.test/report"
    return presigner


def at(day: int, hour: int, minute: int = 0) -> datetime.datetime:
    """A local time in September 2026."""
    return datetime.datetime(2026, 9, day, hour, minute)


def broken_query(marker: str = "") -> None:
    """Fail as the database does, with ``marker`` in the error's text."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT CAST(%s AS integer)", [f"not a number {marker}"])


def named(*names: str) -> Callable[[ReportContext], ReportRows]:
    def build(context: ReportContext) -> ReportRows:
        return ReportRows(rows=[{"name": name} for name in names][: context.limit])

    return build


class SendingTestCase(ScheduleTestCase):
    """A school in Karachi. A sweep runs every task it queues, and files go to a mock store.

    A schedule is made on 9 September at noon, so a daily 07:00 one is first due on the 10th.
    """

    def setUp(self) -> None:
        super().setUp()
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        self.presigner = mock_presigner()
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def clock(self, local: datetime.datetime):
        return school_clock(self.tenant, local)

    def scheduled(self, *recipients: User, **body: Any) -> dict[str, Any]:
        """The user's schedule to ``recipients``, or to the user alone."""
        user_ids = [str(user.pk) for user in recipients or (self.user,)]
        with self.clock(at(9, 12)):
            return self.schedule(**{"recipients": {"user_ids": user_ids}, **body})

    def sweep(self, local: datetime.datetime) -> dict[str, int]:
        with self.clock(local), self.captureOnCommitCallbacks(execute=True):
            result: dict[str, int] = sweep_report_schedules()
        return result

    def runs(self, schedule: dict[str, Any]) -> list[ReportScheduleRun]:
        with tenant_context(self.tenant.id):
            return list(
                ReportScheduleRun.objects.filter(schedule_id=schedule["id"]).order_by("local_date")
            )

    def only_run(self, schedule: dict[str, Any]) -> ReportScheduleRun:
        (run,) = self.runs(schedule)
        return run

    def assert_run(self, schedule: dict[str, Any], status: str, reason: str = "") -> None:
        run = self.only_run(schedule)
        self.assertEqual((run.status, run.reason), (status, reason))
        self.assertEqual(self.row(schedule).last_run_status, status)

    def delivery(self, user: User | None = None) -> ReportDelivery:
        """The only delivery to ``user``, or to the signed-in user."""
        with tenant_context(self.tenant.id):
            return ReportDelivery.objects.select_related("file").get(user=user or self.user)

    def assert_delivery(self, status: str, reason: str = "", *, user: User | None = None) -> None:
        delivery = self.delivery(user)
        self.assertEqual((delivery.status, delivery.reason), (status, reason))

    def told(self, event: str) -> list[Any]:
        """Who got ``event``, once for each notice."""
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(event_key=event)
            return list(rows.values_list("user_id", flat=True))

    def names_sent(self, user: User | None = None) -> list[str]:
        """The one column of the CSV file ``user`` got, without its header."""
        file = self.delivery(user).file
        assert file is not None
        (data,) = (
            call.kwargs["data"]
            for call in self.presigner.put.call_args_list
            if call.kwargs["storage_key"] == file.storage_key
        )
        header, *rows = csv.reader(io.StringIO(data.decode()))
        self.assertEqual(header, ["name"])
        return [row[0] for row in rows]
