"""The family lock that serialises activation (L30).

`TransactionTestCase`, as in `apps/website_cms/pages/tests/test_concurrency.py`: one activation
holds its transaction open here while a second runs on its own connection, and `pg_locks` shows
when the second is waiting. Without the family lock the second still waits, on the uncommitted
entry of the one-active index, and then fails with an IntegrityError, so each test is decided by
the outcome and not by the wait.
"""

from __future__ import annotations

import time
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import IntegrityError, connection, connections
from django.test import TransactionTestCase

from apps.certificates_documents.models import DocumentTemplate, TemplateStatus
from apps.certificates_documents.templates.services import activate_template
from apps.certificates_documents.tests.factories import (
    DocumentTemplateFactory,
    TenantFactory,
    UserFactory,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class ActivationLockTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)

    def draft(self, version: int) -> DocumentTemplate:
        with tenant_atomic(self.tenant.id):
            return DocumentTemplateFactory(
                tenant=self.tenant, code="bonafide", version=version, status=TemplateStatus.DRAFT
            )

    def statuses(self) -> list[str]:
        with tenant_atomic(self.tenant.id):
            rows = DocumentTemplate.objects.filter(code="bonafide").order_by("version")
            return list(rows.values_list("status", flat=True))

    def activate(self, template: DocumentTemplate) -> None:
        activate_template(
            template=DocumentTemplate.objects.get(pk=template.pk), actor_id=self.user.pk
        )

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the contending call returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the contending call never waited on the family lock")

    def activate_both(
        self, first: DocumentTemplate, second: DocumentTemplate
    ) -> type[Exception] | None:
        """What ``second`` raised when activated before ``first``'s activation commits."""

        def contender() -> type[Exception] | None:
            try:
                with tenant_atomic(self.tenant.id):
                    self.activate(second)
                return None
            except (IntegrityError, DomainRuleViolation) as error:
                return type(error)
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.activate(first)
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def test_concurrent_activation_leaves_one_active(self) -> None:
        outcome = self.activate_both(self.draft(1), self.draft(2))

        self.assertIsNone(outcome)
        self.assertEqual(self.statuses(), [TemplateStatus.SUPERSEDED, TemplateStatus.ACTIVE])

    def test_activating_one_draft_twice_at_once_refuses_the_second(self) -> None:
        draft = self.draft(1)

        outcome = self.activate_both(draft, draft)

        self.assertIs(outcome, DomainRuleViolation)
        self.assertEqual(self.statuses(), [TemplateStatus.ACTIVE])
