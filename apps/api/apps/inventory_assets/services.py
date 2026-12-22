"""What other apps may import from inventory-assets (ADR-0013).

A caller that posts to several stock items locks the staff row first, if it names one, then all
the items in one `lock_items` call (id order), and only then posts.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass

from django.db.models import OuterRef, Subquery

from apps.inventory_assets.models import (
    Asset,
    AssetAssignment,
    AssignmentStatus,
    Supplier,
    SupplierStatus,
)
from apps.inventory_assets.stock_adjustments.services import request_adjustment
from apps.inventory_assets.stock_movements.services import (
    Posting,
    issue_stock,
    lock_items,
    post_movement,
    record_posting,
    record_transfer,
    transfer_stock,
)
from core.api.exceptions import DomainRuleViolation

__all__ = [
    "AssetSummary",
    "Posting",
    "SupplierSummary",
    "asset_summaries",
    "issue_stock",
    "lock_items",
    "post_movement",
    "record_posting",
    "record_transfer",
    "request_adjustment",
    "resolve_supplier",
    "supplier_summaries",
    "transfer_stock",
]


@dataclass(frozen=True)
class SupplierSummary:
    id: uuid.UUID
    name: str
    phone: str
    email: str
    is_active: bool


@dataclass(frozen=True)
class AssetSummary:
    id: uuid.UUID
    asset_tag: str
    name: str
    status: str
    campus_id: uuid.UUID
    # None when nobody holds it, and when a room does.
    holder_staff_id: uuid.UUID | None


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


def asset_summaries(*, asset_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, AssetSummary]:
    """Summaries by id, in one query; an id this school does not own is left out.

    Disposed, lost and deleted assets are included, because old records still name them.
    """
    holder = AssetAssignment.objects.filter(
        asset=OuterRef("pk"), status=AssignmentStatus.ACTIVE
    ).values("staff_id")
    assets = Asset.objects.filter(pk__in=set(asset_ids)).annotate(holder_staff_id=Subquery(holder))
    return {
        asset.pk: AssetSummary(
            id=asset.pk,
            asset_tag=asset.asset_tag,
            name=asset.name,
            status=asset.status,
            campus_id=asset.campus_id,
            holder_staff_id=asset.holder_staff_id,
        )
        for asset in assets
    }
