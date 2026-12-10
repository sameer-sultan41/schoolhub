"""The tracking link is single-use under concurrency (D5, L30).

`TransactionTestCase`, as in `website_cms/pages/tests/test_concurrency.py`: the first
exchange holds its transaction open on this connection while a second thread spends the
same link on its own connection, and `pg_locks` shows when it waits. Without the row
lock the second exchange reads the still-committed hash and also gets a session token.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from django.db import connections
from django.test import TransactionTestCase
from rest_framework.exceptions import NotFound

from apps.admissions.applications import services
from apps.admissions.models import Application
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    ApplicationFactory,
    ClassFactory,
    TenantFactory,
)
from apps.admissions.tests.races import LOCK_WAIT_SECONDS, ContenderPid, wait_until_blocked
from core.tenancy.context import tenant_atomic


class TrackingLinkRaceTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
            )
            self.application = ApplicationFactory(
                tenant=self.tenant, admission_campaign=campaign, school_class=school_class
            )
            self.raw_link = services.issue_tracking_link(self.application)

    def test_two_concurrent_exchanges_of_one_link_yield_one_session(self) -> None:
        pid = ContenderPid()

        def contender() -> str | type[Exception]:
            try:
                with tenant_atomic(self.tenant.id):
                    pid.record()
                    _, token = services.exchange_tracking_link(
                        tenant=self.tenant, raw_link=self.raw_link
                    )
                return token
            except NotFound:
                return NotFound
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                _, first = services.exchange_tracking_link(
                    tenant=self.tenant, raw_link=self.raw_link
                )
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, "second exchange")
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        self.assertIs(second, NotFound)
        with tenant_atomic(self.tenant.id):
            row = Application.objects.get(pk=self.application.pk)
            session = services.application_for_token(tenant=self.tenant, raw_token=first)
        self.assertIsNotNone(session)
        self.assertEqual(row.tracking_link_hash, "")
