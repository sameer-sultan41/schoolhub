"""Approvals race on the campaign's seat lock (L30).

`TransactionTestCase`s, as in `interviews/tests/test_concurrency.py`: the first approval
holds its transaction open on this connection while a second thread approves on its own
connection, and `pg_locks` shows when it waits. Without the campaign advisory lock, the
second approval of the last seat counts the seats before the first commits, sees one
free, and both accepts go through without an override.
"""

from __future__ import annotations

import datetime
import uuid
from concurrent.futures import ThreadPoolExecutor

from django.db import connections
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
    enable_feature,
)
from apps.admissions.tests.races import LOCK_WAIT_SECONDS, ContenderPid, wait_until_blocked
from apps.admissions.views import FEATURE
from core.tenancy.context import tenant_atomic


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

        return approve_decision(
            decision=decision, actor_id=actor_id, seat_override_reason=None
        ).decision

    def race(
        self, first: AdmissionDecision, second: AdmissionDecision
    ) -> AdmissionDecision | APIException:
        """Approve ``first`` and hold it open while another approver takes ``second``."""

        pid = ContenderPid()

        def contender() -> AdmissionDecision | APIException:
            try:
                with tenant_atomic(self.tenant.id):
                    pid.record()
                    return self.approve(second, uuid.uuid4())
            except APIException as exc:
                return exc
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.approve(first, uuid.uuid4())
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, "second approval")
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


class OfferLapseConfirmRaceTests(TransactionTestCase):
    """The offer sweep and `:confirm-offer` take the same application and decision locks.

    Whichever holds them first wins, and the other re-reads the row after it commits.
    """

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, FEATURE)
            school_class = ClassFactory(tenant=self.tenant)
            campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
            )
            self.application = ApplicationFactory(
                tenant=self.tenant,
                admission_campaign=campaign,
                school_class=school_class,
                status=ApplicationStatus.ACCEPTED,
            )

    def offer(self, expires_in: datetime.timedelta) -> AdmissionDecision:
        with tenant_atomic(self.tenant.id):
            return AdmissionDecisionFactory(
                tenant=self.tenant,
                application=self.application,
                decision=DecisionOutcome.ACCEPTED,
                status=DecisionStatus.APPROVED,
                offer_expires_at=timezone.now() + expires_in,
                decided_by=uuid.uuid4(),
                decided_at=timezone.now(),
            )

    def sweep(self) -> int:
        from apps.admissions.admission_decisions.services import lapse_and_remind_offers

        return lapse_and_remind_offers(self.tenant.id)

    def confirm(self, decision: AdmissionDecision) -> AdmissionDecision:
        from apps.admissions.admission_decisions.services.offers import confirm_offer

        return confirm_offer(decision=decision, actor_id=None)

    def held_while(self, hold, contend, what: str):
        """Run ``hold`` in an open transaction until ``contend`` waits on its locks."""
        pid = ContenderPid()

        def contender():
            try:
                with tenant_atomic(self.tenant.id):
                    pid.record()
                    return contend()
            except APIException as exc:
                return exc
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                held = hold()
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, what)
            return held, contending.result(timeout=LOCK_WAIT_SECONDS)

    def test_a_sweep_waiting_on_a_confirm_skips_the_offer(self) -> None:
        """Due for its T-1 reminder when the sweep read it, confirmed by the time it locks it."""
        decision = self.offer(datetime.timedelta(hours=12))

        _, acted = self.held_while(lambda: self.confirm(decision), self.sweep, "offer sweep")

        self.assertEqual(acted, 0)
        with tenant_atomic(self.tenant.id):
            decision.refresh_from_db()
            self.application.refresh_from_db()
        self.assertIsNotNone(decision.offer_confirmed_at)
        self.assertEqual(decision.offer_reminder_stage, "")
        self.assertEqual(self.application.status, ApplicationStatus.ACCEPTED)

    def test_a_confirm_waiting_on_a_lapse_is_409_offer_expired(self) -> None:
        decision = self.offer(-datetime.timedelta(hours=1))

        acted, refused = self.held_while(
            self.sweep, lambda: self.confirm(decision), "offer confirmation"
        )

        self.assertEqual(acted, 1)
        assert isinstance(refused, APIException)
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(refused.get_codes(), "offer_expired")
        with tenant_atomic(self.tenant.id):
            decision.refresh_from_db()
            self.application.refresh_from_db()
        self.assertIsNone(decision.offer_confirmed_at)
        self.assertEqual(self.application.status, ApplicationStatus.OFFER_LAPSED)
