"""A voucher run on real transactions: its own reads under RLS, and two runs at once."""

from __future__ import annotations

from unittest import mock

from django.test import TransactionTestCase
from rest_framework.test import APIClient

from apps.fees_finance import documents, voucher_runs
from apps.fees_finance.models import FeeVoucher, VoucherProvider
from apps.fees_finance.tasks import print_voucher_run_task
from apps.fees_finance.tests.base import FEATURE
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    FeeInvoiceFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from core.files.models import File
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import RaceMixin


class CommittedRunTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        patcher = mock.patch.object(documents, "render_pdf", return_value=b"%PDF-1.7")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, FEATURE)
            self.user = UserFactory(tenant=self.tenant)
            grant(self.user, "fees.invoice.view", "fees.payment.collect")
            self.clients = [APIClient(), APIClient()]
            for client in self.clients:
                authenticate(client, self.user)
            self.session = AcademicSessionFactory(tenant=self.tenant)
            FeeInvoiceFactory(
                tenant=self.tenant,
                student=StudentFactory(
                    tenant=self.tenant, campus=CampusFactory(tenant=self.tenant)
                ),
                academic_session=self.session,
                period_label="2026-09",
            )
        self.run_request = voucher_runs.RunRequest(
            academic_session_id=self.session.pk,
            period_label="2026-09",
            provider=VoucherProvider.BANK_BRANCH.value,
        )

    def queued_job(self) -> BackgroundJob:
        with tenant_atomic(self.tenant.id):
            return create_job(
                tenant_id=self.tenant.pk,
                job_type=voucher_runs.VOUCHER_RUN_JOB,
                payload=self.run_request.to_payload(),
                actor_id=self.user.pk,
            )

    def test_the_task_finds_its_rows_outside_any_transaction(self) -> None:
        """A query outside `tenant_atomic` has no tenant bound, and RLS hides every row."""
        job = self.queued_job()

        print_voucher_run_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        with tenant_atomic(self.tenant.id):
            job.refresh_from_db()
            self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
            self.assertEqual(job.result["issued"], 1)
            self.assertTrue(File.objects.filter(pk=job.result["result_file_id"]).exists())

    def test_two_runs_at_once_issue_one_voucher(self) -> None:
        jobs = [self.queued_job(), self.queued_job()]

        def run(job: BackgroundJob):
            return lambda: voucher_runs.run_job(job, actor_id=self.user.pk)

        self.race(*(run(job) for job in jobs))

        with tenant_atomic(self.tenant.id):
            self.assertEqual(FeeVoucher.objects.count(), 1)
            for job in jobs:
                job.refresh_from_db()
        self.assertEqual([job.result["issued"] for job in jobs], [1, 0])
        self.assertEqual([job.result["reprinted"] for job in jobs], [0, 1])

    def test_a_double_click_starts_one_job(self) -> None:
        answers: list = []
        payload = self.run_request.to_payload()

        def ask(client: APIClient):
            return lambda: answers.append(
                client.post(
                    "/api/v1/vouchers:issue-run",
                    {name: value for name, value in payload.items() if value is not None},
                    format="json",
                    HTTP_IDEMPOTENCY_KEY="run-1",
                )
            )

        with mock.patch.object(print_voucher_run_task, "apply_async") as sent:
            self.race(*(ask(client) for client in self.clients))

        self.assertEqual([row.status_code for row in answers], [202, 202], answers[-1].content)
        first, second = (row.json()["data"]["job_id"] for row in answers)
        self.assertEqual(first, second)
        sent.assert_called_once()
