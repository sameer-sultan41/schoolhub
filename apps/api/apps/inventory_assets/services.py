"""What other apps may import from inventory-assets (ADR-0013)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass

from apps.inventory_assets.models import Supplier, SupplierStatus
from core.api.exceptions import DomainRuleViolation


@dataclass(frozen=True)
class SupplierSummary:
    id: uuid.UUID
    name: str
    phone: str
    email: str
    is_active: bool


def resolve_supplier(
    *, tenant_id: uuid.UUID, supplier_id: uuid.UUID, field: str = "supplier_id"
) -> Supplier:
    """The active supplier a new record may name.

    A missing, foreign, deleted and inactive supplier get one 422 on ``field``, so the answer
    never tells a caller that another school's row exists.
    """
    supplier = (
        Supplier.objects.alive()
        .filter(tenant_id=tenant_id, pk=supplier_id, status=SupplierStatus.ACTIVE)
        .first()
    )
    if supplier is None:
        raise DomainRuleViolation({field: "Choose an active supplier."})
    return supplier


def supplier_summaries(*, supplier_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, SupplierSummary]:
    """Summaries by id, in one query; an id this school does not own is left out.

    Inactive and deleted suppliers are included, because old records still name them.
    """
    return {
        supplier.pk: SupplierSummary(
            id=supplier.pk,
            name=supplier.name,
            phone=supplier.phone,
            email=supplier.email,
            is_active=supplier.status == SupplierStatus.ACTIVE and supplier.deleted_at is None,
        )
        for supplier in Supplier.objects.filter(pk__in=set(supplier_ids))
    }
