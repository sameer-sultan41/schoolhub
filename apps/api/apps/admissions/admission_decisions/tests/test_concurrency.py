"""Approvals race on the campaign's seat lock (L30).

`TransactionTestCase`s, as in `interviews/tests/test_concurrency.py`: the first approval
holds its transaction open on this connection while a second thread approves on its own
connection, and `pg_locks` shows when it waits. Without the campaign advisory lock, the
second approval of the last seat counts the seats before the first commits, sees one
free, and both accepts go through without an override.
"""

from __future__ import annotations

import datetime
import time
import uuid
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.exceptions import APIException

from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    AdmissionDecisionFactory,
    ApplicationFactory,
    ClassFactory,
    TenantFactory,
)
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class ApprovalRaceTestCase(TransactionTestCase):
    seats_target: int | None = None

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.drafter_id = uuid.uuid4()
        with tenant_atomic(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant)
            self.campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
                seats_target=self.seats_target,
            )
            self.first, self.second = (self.pending_accept(school_class) for _ in range(2))

    def pending_accept(self, school_class) -> AdmissionDecision:
        application = ApplicationFactory(
            tenant=self.tenant,
            admission_campaign=self.campaign,
            school_class=school_class,
            status=ApplicationStatus.DECISION_PENDING,
        )
        return AdmissionDecisionFactory(
            tenant=self.tenant,
            application=application,
            decision=DecisionOutcome.ACCEPTED,
            status=DecisionStatus.PENDING_APPROVAL,
            offer_expires_at=timezone.now() + datetime.timedelta(days=7),
            created_by=self.drafter_id,
        )

    def approve(self, decision: AdmissionDecision, actor_id: uuid.UUID) -> AdmissionDecision:
        from apps.admissions.admission_decisions.services.approve import approve_decision

        return approve_decision(decision=decision, actor_id=actor_id, seat_override_reason=None)

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the second approval returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second approval never waited on the first")

    def race(
        self, first: AdmissionDecision, second: AdmissionDecision
    ) -> AdmissionDecision | APIException:
        """Approve ``first`` and hold it open while another approver takes ``second``."""

        def contender() -> AdmissionDecision | APIException:
            try:
                with tenant_atomic(self.tenant.id):
                    return self.approve(second, uuid.uuid4())
            except APIException as exc:
                return exc
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.approve(first, uuid.uuid4())
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def approved(self) -> list[uuid.UUID]:
        with tenant_atomic(self.tenant.id):
            return list(
                AdmissionDecision.objects.filter(status=DecisionStatus.APPROVED).values_list(
                    "pk", flat=True
                )
            )


class SameDecisionRaceTests(ApprovalRaceTestCase):
    def test_concurrent_approve_second_is_conflict(self) -> None:
        second = self.race(self.first, self.first)

        assert isinstance(second, APIException)
        self.assertEqual(second.status_code, 409)
        self.assertEqual(self.approved(), [self.first.pk])
        with tenant_atomic(self.tenant.id):
            self.assertEqual(
                Application.objects.get(pk=self.first.application_id).status,
                ApplicationStatus.ACCEPTED,
            )


class LastSeatRaceTests(ApprovalRaceTestCase):
    seats_target = 1

    def test_two_approvers_last_seat_one_needs_override(self) -> None:
        second = self.race(self.first, self.second)

        assert isinstance(second, APIException)
        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.get_codes(), "seat_target_exceeded")
        self.assertEqual(self.approved(), [self.first.pk])
        with tenant_atomic(self.tenant.id):
            self.assertEqual(
                Application.objects.get(pk=self.second.application_id).status,
                ApplicationStatus.DECISION_PENDING,
            )
