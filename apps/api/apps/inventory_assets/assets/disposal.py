"""How an asset leaves the register, and how a lost one comes back.

Each function takes a row that `lock_asset` returned.
"""

from __future__ import annotations

import uuid

from apps.inventory_assets.models import (
    OPEN_MAINTENANCE_STATUSES,
    Asset,
    AssetMaintenance,
    AssetStatus,
    DisposalOutcome,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import Tenant

_ALLOWED_FROM = {
    DisposalOutcome.DISPOSED: {AssetStatus.IN_STORE, AssetStatus.LOST},
    DisposalOutcome.LOST: {AssetStatus.IN_STORE},
}
_REFUSALS = {
    AssetStatus.ASSIGNED: "This asset is assigned. Return it first.",
    AssetStatus.UNDER_MAINTENANCE: "This asset has an open repair. Finish or cancel it first.",
    AssetStatus.DISPOSED: "This asset is already disposed.",
    AssetStatus.LOST: "This asset is already recorded as lost.",
}
_DISPOSAL_FIELDS = [
    "status",
    "disposed_on",
    "disposed_by",
    "disposal_reason",
    "updated_by",
    "updated_at",
]


def dispose_asset(*, asset: Asset, reason: str, outcome: str, actor_id: uuid.UUID) -> Asset:
    """Record ``asset`` as disposed, which is final, or as lost."""
    if asset.status not in _ALLOWED_FROM[DisposalOutcome(outcome)]:
        raise DomainRuleViolation({"status": _REFUSALS[AssetStatus(asset.status)]})
    # A scheduled repair leaves the asset in store, so its status does not show it.
    open_repairs = AssetMaintenance.objects.alive().filter(
        asset=asset, status__in=OPEN_MAINTENANCE_STATUSES
    )
    if open_repairs.exists():
        raise DomainRuleViolation({"status": _REFUSALS[AssetStatus.UNDER_MAINTENANCE]})
    asset.status = AssetStatus(outcome)
    asset.disposed_on = Tenant.objects.get(pk=asset.tenant_id).local_date()
    asset.disposed_by = actor_id
    asset.disposal_reason = reason
    asset.updated_by = actor_id
    asset.save(update_fields=_DISPOSAL_FIELDS)
    return asset


def recover_asset(*, asset: Asset, actor_id: uuid.UUID) -> Asset:
    """Put a lost asset back in store; the audit entry keeps the reason."""
    if asset.status != AssetStatus.LOST:
        raise DomainRuleViolation({"status": "Only a lost asset can be recovered."})
    asset.status = AssetStatus.IN_STORE
    asset.disposed_on = None
    asset.disposed_by = None
    asset.disposal_reason = ""
    asset.updated_by = actor_id
    asset.save(update_fields=_DISPOSAL_FIELDS)
    return asset
