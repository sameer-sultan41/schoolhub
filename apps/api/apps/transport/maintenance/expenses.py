"""A maintenance cost as a finance expense (ADR-0046)."""

from __future__ import annotations

import uuid

from apps.fees_finance.models import Expense
from apps.fees_finance.services import FEATURE as FINANCE_FEATURE
from apps.fees_finance.services import record_module_expense
from apps.transport.models import VehicleMaintenance
from apps.transport.settings.services import transport_settings
from core.api.exceptions import DomainRuleViolation
from core.tenancy.features import is_feature_enabled

SOURCE_MODULE = "transport"
REQUIRED = "Finance needs this to record the cost."

# Finance's field names in a refusal, as this API's.
OUR_FIELDS = {
    "amount": "cost",
    "source_reference": "cost",
    "expense_category": "expense_category_id",
    "vendor_name": "supplier_id",
    "campus": "vehicle_id",
}


def record_cost(job: VehicleMaintenance, *, actor_id: uuid.UUID) -> Expense | None:
    """Submit the completed ``job``'s cost to finance.

    None when there is no cost, or finance is off; the job then keeps the cost by itself.
    """
    if not job.cost or not is_feature_enabled(FINANCE_FEATURE, tenant_id=job.tenant_id):
        return None
    if job.expense_category_id is None:
        job.expense_category_id = transport_settings().default_expense_category_id
    if (
        job.expense_category_id is None
        or not job.payment_method
        or job.tax_amount is None
        or job.performed_on is None
    ):
        given = {
            "expense_category_id": job.expense_category_id,
            "payment_method": job.payment_method,
            "tax_amount": job.tax_amount,
            "performed_on": job.performed_on,
        }
        raise DomainRuleViolation(
            {field: REQUIRED for field, value in given.items() if value in (None, "")}
        )

    summary = f"{job.get_maintenance_type_display()}: {job.vehicle.registration_no}"
    try:
        return record_module_expense(
            tenant_id=job.tenant_id,
            source_module=SOURCE_MODULE,
            source_reference=job.pk,
            expense_category_id=job.expense_category_id,
            campus_id=job.vehicle.campus_id,
            vendor_name=job.supplier.name if job.supplier else None,
            description=f"{summary}. {job.description}" if job.description else summary,
            amount=job.cost,
            tax_amount=job.tax_amount,
            expense_date=job.performed_on,
            payment_method=job.payment_method,
            receipt_file=None,
            actor_id=actor_id,
        )
    except DomainRuleViolation as exc:
        if not isinstance(exc.detail, dict):
            raise
        raise DomainRuleViolation(
            {OUR_FIELDS.get(field, field): issue for field, issue in exc.detail.items()}
        ) from exc
