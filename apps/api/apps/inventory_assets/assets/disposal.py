"""How an asset leaves the register, and how a lost one comes back."""

from __future__ import annotations

import uuid

from django.db import transaction

from apps.inventory_assets.assets.services import lock_asset
from apps.inventory_assets.models import Asset, AssetStatus, DisposalOutcome
from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import Tenant

_ALLOWED_FROM = {
    DisposalOutcome.DISPOSED: {AssetStatus.IN_STORE, AssetStatus.LOST},
    DisposalOutcome.LOST: {AssetStatus.IN_STORE},
}
_REFUSALS = {
    AssetStatus.ASSIGNED: "This asset is assigned. Return it first.",
    AssetStatus.UNDER_MAINTENANCE: "This asset has an open repair. Finish it first.",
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


@transaction.atomic
def dispose_asset(*, asset: Asset, reason: str, outcome: str, actor_id: uuid.UUID) -> Asset:
    """Record ``asset`` as disposed, which is final, or as lost."""
    locked = lock_asset(asset)
    if locked.status not in _ALLOWED_FROM[DisposalOutcome(outcome)]:
        raise DomainRuleViolation({"status": _REFUSALS[AssetStatus(locked.status)]})
    locked.status = AssetStatus(outcome)
    locked.disposed_on = Tenant.objects.get(pk=locked.tenant_id).local_date()
    locked.disposed_by = actor_id
    locked.disposal_reason = reason
    locked.updated_by = actor_id
    locked.save(update_fields=_DISPOSAL_FIELDS)
    return locked


@transaction.atomic
def recover_asset(*, asset: Asset, actor_id: uuid.UUID) -> Asset:
    """Put a lost asset back in store; the audit entry keeps the reason."""
    locked = lock_asset(asset)
    if locked.status != AssetStatus.LOST:
        raise DomainRuleViolation({"status": "Only a lost asset can be recovered."})
    locked.status = AssetStatus.IN_STORE
    locked.disposed_on = None
    locked.disposed_by = None
    locked.disposal_reason = ""
    locked.updated_by = actor_id
    locked.save(update_fields=_DISPOSAL_FIELDS)
    return locked
