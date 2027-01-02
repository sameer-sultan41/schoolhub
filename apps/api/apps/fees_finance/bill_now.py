"""Bill now: one student's charges on an invoice of their own, recorded and announced.

The per-student action and another module's bulk job both come through here, so an invoice always
leaves the same audit row and the family always gets the same notice.
"""

from __future__ import annotations

import datetime
import uuid
from functools import partial

from django.db import transaction
from rest_framework.request import Request

from apps.fees_finance import services
from apps.fees_finance.serializers import FeeInvoiceSerializer
from apps.fees_finance.tasks import notify_invoice_issued
from core.audit.services import record_audit, record_system_audit


@transaction.atomic
def bill_charges_now(
    *,
    student_id: uuid.UUID,
    session_id: uuid.UUID,
    through: datetime.date,
    actor_id: uuid.UUID,
    request: Request | None = None,
    impersonated_by: uuid.UUID | None = None,
) -> dict | None:
    """The new invoice as the API shows it, or None when nothing is owed.

    ``request`` puts the caller's address on the audit row. A job has none, so it passes the
    operator who was impersonating ``actor_id`` when it was requested.
    """
    invoice = services.invoice_student_charges(
        student_id=student_id, session_id=session_id, through=through, actor_id=actor_id
    )
    if invoice is None:
        return None
    data: dict = FeeInvoiceSerializer(invoice).data
    if request is None:
        record_system_audit(
            invoice.tenant_id,
            "create",
            invoice,
            context=data,
            actor_id=actor_id,
            impersonated_by=impersonated_by,
        )
    else:
        record_audit(request, "create", invoice, after=data)
    notify = partial(
        notify_invoice_issued.delay, tenant_id=str(invoice.tenant_id), invoice_id=str(invoice.pk)
    )
    # Robust: the invoice is committed by then, so a queue that is down must not fail the caller.
    transaction.on_commit(notify, robust=True)
    return data
