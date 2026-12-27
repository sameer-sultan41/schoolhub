"""Report files are deleted 30 days after they were made."""

from __future__ import annotations

import datetime
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from apps.reporting_analytics import retention
from apps.reporting_analytics.schedules.tests.sending import mock_presigner
from apps.reporting_analytics.tasks import prune_report_files
from apps.school_organization.tests.factories import TenantFactory
from core.files.models import File
from core.files.services import create_ready_file
from core.tenancy.context import tenant_context


class PruneReportFilesTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.presigner = mock_presigner()
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _file(self, *, days: int, purpose: str = "reports.export") -> File:
        file = create_ready_file(
            tenant_id=self.tenant.pk,
            purpose=purpose,
            original_name="report.csv",
            mime_type="text/csv",
            data=b"name",
            actor_id=None,
        )
        made = timezone.now() - datetime.timedelta(days=days)
        with tenant_context(self.tenant.id):
            File.objects.filter(pk=file.pk).update(created_at=made)
        return file

    def _kept(self) -> set[File]:
        with tenant_context(self.tenant.id):
            return set(File.objects.alive())

    def test_files_older_than_30_days_are_deleted(self) -> None:
        old = [self._file(days=31), self._file(days=31, purpose="reports.delivery")]
        recent = self._file(days=29)
        other = self._file(days=31, purpose="library.export")

        result = prune_report_files()

        self.assertEqual(self._kept(), {recent, other})
        self.assertEqual(result["affected"], 2)
        deleted = {call.kwargs["storage_key"] for call in self.presigner.delete.call_args_list}
        self.assertEqual(deleted, {file.storage_key for file in old})

    def test_file_without_a_delivery_is_pruned(self) -> None:
        # As a worker leaves it that dies between storing its file and attaching it.
        self._file(days=31, purpose="reports.delivery")

        prune_report_files()

        self.assertEqual(self._kept(), set())

    def test_a_file_storage_will_not_delete_is_tried_again(self) -> None:
        stuck = self._file(days=33)
        self._file(days=32)

        def refuse(*, storage_key: str) -> None:
            if storage_key == stuck.storage_key:
                raise OSError("storage is down")

        self.presigner.delete.side_effect = refuse
        with self.assertLogs(retention.logger, "ERROR"):
            prune_report_files()
        self.assertEqual(self._kept(), {stuck})

        self.presigner.delete.side_effect = None
        prune_report_files()
        self.assertEqual(self._kept(), set())
