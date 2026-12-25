"""Two callers at once: creating one code twice, and activating one family twice (L30).

`TransactionTestCase`, as in `apps/website_cms/pages/tests/test_concurrency.py`: the first call
holds its transaction open here while the second runs on its own connection, and
`pg_blocking_pids` shows when the second is waiting for this one. A wait alone proves nothing,
because an insert also waits on another transaction's uncommitted index entry, so each test is
decided by the outcome.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import IntegrityError, connection, connections
from django.test import TransactionTestCase

from apps.certificates_documents.models import DocumentTemplate, TemplateStatus
from apps.certificates_documents.templates.services import activate_template, create_template
from apps.certificates_documents.tests.factories import (
    DocumentTemplateFactory,
    TenantFactory,
    UserFactory,
)
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class TwoCallersTestCase(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)

    def race(self, first: Callable[[], object], second: Callable[[], object]) -> Exception | None:
        """What ``second`` raised, having started before ``first``'s transaction committed."""

        def first_then_second(start_second: Callable[[], None]) -> None:
            first()
            start_second()

        return self.race_from_inside(first_then_second, second)

    def race_from_inside(
        self, first: Callable[[Callable[[], None]], object], second: Callable[[], object]
    ) -> Exception | None:
        """`race`, where ``first`` starts ``second`` itself and does more once that one waits."""
        contending: list[Future[Exception | None]] = []
        second_pid: Future[int] = Future()

        def contender() -> Exception | None:
            try:
                with tenant_atomic(self.tenant.id):
                    with connection.cursor() as cursor:
                        cursor.execute("SELECT pg_backend_pid()")
                        second_pid.set_result(cursor.fetchone()[0])
                    second()
                return None
            except (IntegrityError, DomainRuleViolation, Conflict) as error:
                return error
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:

            def start_second() -> None:
                contending.append(pool.submit(contender))
                pid = second_pid.result(timeout=LOCK_WAIT_SECONDS)
                self.wait_until_blocked(pid, contending[0])

            with tenant_atomic(self.tenant.id):
                first(start_second)
            return contending[0].result(timeout=LOCK_WAIT_SECONDS)

    def wait_until_blocked(self, pid: int, contending: Future) -> None:
        """Until backend ``pid`` waits for this connection; other workers' waits do not count."""
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_backend_pid() = ANY(pg_blocking_pids(%s))", [pid])
                (blocked,) = cursor.fetchone()
            if blocked:
                return
            self.assertFalse(contending.done(), "the contending call returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the contending call never waited for the first one")

    def statuses(self) -> list[str]:
        with tenant_atomic(self.tenant.id):
            rows = DocumentTemplate.objects.filter(code="bonafide").order_by("version")
            return list(rows.values_list("status", flat=True))


class CreateRaceTests(TwoCallersTestCase):
    def test_creating_one_new_code_twice_at_once_refuses_the_second(self) -> None:
        """A new code has no row to lock, so only the version constraint stops the second."""
        values = {
            "name": "Bonafide",
            "code": "bonafide",
            "category": "bonafide",
            "subject_type": "student",
            "body_html": "<p>{{student.full_name}}</p>",
            "merge_fields": [{"key": "student.full_name"}],
        }

        def create() -> None:
            create_template(tenant_id=self.tenant.id, values=values, actor_id=self.user.pk)

        outcome = self.race(create, create)

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(set(outcome.detail), {"code"})
        self.assertEqual(self.statuses(), [TemplateStatus.DRAFT])


class ActivationLockTests(TwoCallersTestCase):
    def draft(self, version: int) -> DocumentTemplate:
        with tenant_atomic(self.tenant.id):
            return DocumentTemplateFactory(
                tenant=self.tenant, code="bonafide", version=version, status=TemplateStatus.DRAFT
            )

    def activate(self, template: DocumentTemplate) -> None:
        activate_template(
            template=DocumentTemplate.objects.get(pk=template.pk), actor_id=self.user.pk
        )

    def test_concurrent_activation_leaves_one_active(self) -> None:
        first, second = self.draft(1), self.draft(2)

        outcome = self.race(lambda: self.activate(first), lambda: self.activate(second))

        self.assertIsNone(outcome)
        self.assertEqual(self.statuses(), [TemplateStatus.SUPERSEDED, TemplateStatus.ACTIVE])

    def test_activating_one_draft_twice_at_once_refuses_the_second(self) -> None:
        draft = self.draft(1)

        outcome = self.race(lambda: self.activate(draft), lambda: self.activate(draft))

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(self.statuses(), [TemplateStatus.ACTIVE])
