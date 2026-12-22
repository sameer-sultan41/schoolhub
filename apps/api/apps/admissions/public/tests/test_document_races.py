"""Two uploads race for the last place under a cap (L30).

A `TransactionTestCase`, as in `admission_decisions/tests/test_concurrency.py`: the first
presign holds its transaction open on this connection while a second thread asks for a slot
on its own connection. The cap's count-then-insert runs under the application's row lock,
so the second waits, then counts the first's slot and is refused. Without the lock both
would count one free place and both slots would be issued.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from unittest import mock

from django.db import connections
from django.test import TransactionTestCase, override_settings
from rest_framework.exceptions import APIException

from apps.admissions.models import Application, ApplicationDocumentUpload
from apps.admissions.public import services
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    ApplicationFactory,
    ClassFactory,
    TenantFactory,
)
from apps.admissions.tests.races import LOCK_WAIT_SECONDS, ContenderPid, wait_until_blocked
from core.tenancy.context import tenant_atomic


class LastUploadPlaceRaceTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
                required_documents=["birth_certificate"],
            )
            self.application = ApplicationFactory(
                tenant=self.tenant, admission_campaign=campaign, school_class=school_class
            )

    def presign(self, name: str) -> ApplicationDocumentUpload:
        application = Application.objects.get(pk=self.application.pk)
        slot, _ = services.start_document_upload(
            application=application,
            document_type="birth_certificate",
            title="",
            original_name=name,
            mime_type="application/pdf",
            size_bytes=100,
        )
        return slot

    def test_two_requests_for_the_last_place_issue_one_slot(self) -> None:
        pid = ContenderPid()

        def contender() -> ApplicationDocumentUpload | APIException:
            try:
                with tenant_atomic(self.tenant.id):
                    pid.record()
                    return self.presign("second.pdf")
            except APIException as exc:
                return exc
            finally:
                connections.close_all()  # this thread's own connection

        with (
            mock.patch("apps.admissions.application_documents.services.MAX_UPLOADS_PER_TYPE", 1),
            ThreadPoolExecutor(max_workers=1) as pool,
        ):
            with tenant_atomic(self.tenant.id):
                self.presign("first.pdf")
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, "second presign")
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        assert isinstance(second, APIException)
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.get_codes(), "upload_limit_reached")
        with tenant_atomic(self.tenant.id):
            names = ApplicationDocumentUpload.objects.values_list("file__original_name", flat=True)
            self.assertEqual(list(names), ["first.pdf"])


class PublicBudgetRaceTests(TransactionTestCase):
    """Two applications race for the last of a school's public pending bytes.

    Different applications, so the application row lock does not order them: only the
    per-school `PUBLIC_UPLOADS` advisory lock does. Without it the second presign does not
    wait, counts none of the first's bytes, and both are issued.
    """

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
                required_documents=["birth_certificate"],
            )
            self.applications = [
                ApplicationFactory(
                    tenant=self.tenant, admission_campaign=campaign, school_class=school_class
                )
                for _ in range(2)
            ]

    def presign(self, application: Application, name: str) -> ApplicationDocumentUpload:
        slot, _ = services.start_document_upload(
            application=Application.objects.get(pk=application.pk),
            document_type="birth_certificate",
            title="",
            original_name=name,
            mime_type="application/pdf",
            size_bytes=100,
        )
        return slot

    @override_settings(PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL=150)
    def test_two_uploads_at_the_cap_issue_one_slot(self) -> None:
        pid = ContenderPid()

        def contender() -> ApplicationDocumentUpload | APIException:
            try:
                with tenant_atomic(self.tenant.id):
                    pid.record()
                    return self.presign(self.applications[1], "second.pdf")
            except APIException as exc:
                return exc
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.presign(self.applications[0], "first.pdf")
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, "second presign")
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        assert isinstance(second, APIException)
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.get_codes(), "public_upload_budget_exhausted")
        with tenant_atomic(self.tenant.id):
            names = ApplicationDocumentUpload.objects.values_list("file__original_name", flat=True)
            self.assertEqual(list(names), ["first.pdf"])
