"""Row locks and the status move the decision services share."""

from __future__ import annotations

import uuid

from django.db import transaction

from apps.admissions.applications.state import assert_transition
from apps.admissions.models import AdmissionDecision, Application, DecisionStatus
from apps.admissions.tasks import notify_decision_outcome, notify_decision_pending
from core.api.exceptions import Conflict


def locked_application(application_id: uuid.UUID) -> Application:
    return (
        Application.objects.select_for_update(of=("self",))
        .select_related("tenant", "admission_campaign")
        .get(pk=application_id)
    )


def locked_decision(decision_id: uuid.UUID) -> AdmissionDecision:
    return AdmissionDecision.objects.select_for_update(of=("self",)).get(pk=decision_id)


def assert_pending(decision: AdmissionDecision) -> None:
    """409 unless the decision still waits for approval; call with it locked."""
    if decision.status != DecisionStatus.PENDING_APPROVAL:
        raise Conflict(f"This decision is already {decision.status}.")


def move(application: Application, to: str, actor_id: uuid.UUID | None) -> None:
    assert_transition(application, to)
    application.status = to
    application.updated_by = actor_id
    application.save(update_fields=["status", "updated_by", "updated_at"])


def announce_pending(decision: AdmissionDecision) -> None:
    tenant_id, decision_id = str(decision.tenant_id), str(decision.pk)
    transaction.on_commit(
        lambda: notify_decision_pending.delay(tenant_id=tenant_id, decision_id=decision_id)
    )


def announce_outcome(decision: AdmissionDecision) -> None:
    tenant_id, decision_id = str(decision.tenant_id), str(decision.pk)
    transaction.on_commit(
        lambda: notify_decision_outcome.delay(tenant_id=tenant_id, decision_id=decision_id)
    )
