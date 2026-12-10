"""Shared setup for the decision tests: an application under review, ready for a decision."""

from __future__ import annotations

import datetime
import uuid

from django.utils import timezone

from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)
from core.tenancy.context import tenant_context

URL = "/api/v1/admission-decisions"
VIEW = "admissions.decision.view"
CREATE = "admissions.decision.create"
APPROVE = "admissions.decision.approve"
PENDING_EVENT = "admissions.decision-pending"
OUTCOME_EVENT = "admissions.decision-outcome"


def in_a_week() -> datetime.datetime:
    return timezone.now() + datetime.timedelta(days=7)


class DecisionsTestCase(ApplicationsTestCase):
    def setUp(self) -> None:
        super().setUp()
        #: Who drafted the decisions a test builds directly; never the acting user.
        self.drafter_id = uuid.uuid4()
        self.application = self.ready(self.application)

    def ready(self, application: Application, **fields) -> Application:
        """Complete, under review, with an applicant email."""
        values = {"status": ApplicationStatus.UNDER_REVIEW, "guardian_email": "parent@example.com"}
        values.update(fields)
        for name, value in values.items():
            setattr(application, name, value)
        with tenant_context(self.tenant.id):
            application.save()
        return application

    def pending(self, application: Application | None = None, **overrides) -> AdmissionDecision:
        """A drafted decision awaiting approval; its application is `decision_pending`."""
        application = application or self.application
        self.ready(application, status=ApplicationStatus.DECISION_PENDING)
        fields = {
            "application": application,
            "decision": DecisionOutcome.ACCEPTED,
            "status": DecisionStatus.PENDING_APPROVAL,
            "offer_expires_at": in_a_week(),
            "created_by": self.drafter_id,
        }
        if overrides.get("decision") in (DecisionOutcome.REJECTED, DecisionOutcome.WAITLISTED):
            fields["offer_expires_at"] = None
            fields["reason"] = "Recorded reason."
        fields.update(overrides)
        return self.make_decision(**fields)

    def approved_waitlist(self, application: Application, position: int) -> AdmissionDecision:
        """An approved `waitlisted` decision standing on a `waitlisted` application."""
        self.ready(application, status=ApplicationStatus.WAITLISTED)
        return self.make_decision(
            application=application,
            decision=DecisionOutcome.WAITLISTED,
            status=DecisionStatus.APPROVED,
            reason="Class is full.",
            offer_expires_at=None,
            waitlist_position=position,
            created_by=self.drafter_id,
            decided_by=uuid.uuid4(),
            decided_at=timezone.now(),
        )

    def draft_body(self, **overrides) -> dict:
        body = {
            "application_id": str(self.application.pk),
            "decision": "accepted",
            "reason": "",
            "offer_expires_at": in_a_week().isoformat(),
        }
        body.update(overrides)
        return body
