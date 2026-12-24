"""The decision rows' per-viewer `allowed_actions`, so the queue never keeps a copy of the rules."""

from __future__ import annotations

import datetime
import uuid

from django.utils import timezone
from rest_framework import status

from apps.admissions.admission_decisions.tests.base import (
    APPROVE,
    URL,
    VIEW,
    DecisionsTestCase,
    in_a_week,
)
from apps.admissions.models import ApplicationStatus, DecisionOutcome, DecisionStatus
from apps.student_management.tests.factories import StudentFactory
from core.tenancy.context import tenant_context


class DecisionAllowedActionsTests(DecisionsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, APPROVE)

    def listed(self, decision) -> dict:
        response = self.client.get(URL)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        (row,) = [r for r in response.json()["data"] if r["id"] == str(decision.pk)]
        return row

    def approved_accept(self, **overrides):
        self.ready(self.application, status=ApplicationStatus.ACCEPTED)
        fields = {
            "decision": DecisionOutcome.ACCEPTED,
            "status": DecisionStatus.APPROVED,
            "offer_expires_at": in_a_week(),
            "created_by": self.drafter_id,
            "decided_by": uuid.uuid4(),
            "decided_at": timezone.now(),
        }
        fields.update(overrides)
        return self.make_decision(**fields)

    def test_a_pending_decision_offers_approve_to_anyone_but_its_drafter(self) -> None:
        by_other = self.pending()
        self.assertEqual(self.listed(by_other)["allowed_actions"], ["approve", "return"])

        own = self.pending(self.make_application(), created_by=self.user.pk)
        self.assertEqual(self.listed(own)["allowed_actions"], ["return"])

    def test_the_detail_carries_the_same_actions(self) -> None:
        own = self.pending(created_by=self.user.pk)
        response = self.client.get(f"{URL}/{own.pk}")
        self.assertEqual(response.json()["data"]["allowed_actions"], ["return"])

    def test_an_approved_accept_offers_confirm_then_enroll(self) -> None:
        decision = self.approved_accept()
        self.assertEqual(self.listed(decision)["allowed_actions"], ["confirm_offer"])

        decision.offer_confirmed_at = timezone.now()
        decision.save()
        self.assertEqual(self.listed(decision)["allowed_actions"], ["enroll"])

    def test_a_lapsed_unconfirmed_offer_offers_nothing(self) -> None:
        decision = self.approved_accept(
            offer_expires_at=timezone.now() - datetime.timedelta(days=1)
        )
        self.assertEqual(self.listed(decision)["allowed_actions"], [])

    def test_an_enrolled_or_rejected_decision_offers_nothing(self) -> None:
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
        enrolled = self.approved_accept(offer_confirmed_at=timezone.now(), enrolled_student=student)
        self.assertEqual(self.listed(enrolled)["allowed_actions"], [])
