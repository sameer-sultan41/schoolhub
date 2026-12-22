"""A staff member's own items, and the fault they report on one (docs/03-modules §20)."""

from __future__ import annotations

import logging
import uuid

from django.db import transaction
from django.db.models import OuterRef, QuerySet, Subquery
from django.shortcuts import get_object_or_404

from apps.inventory_assets import notifications
from apps.inventory_assets.asset_maintenance.services import (
    open_fault_report,
    out_of_service_records,
)
from apps.inventory_assets.assets.services import lock_asset
from apps.inventory_assets.models import (
    Asset,
    AssetAssignment,
    AssetMaintenance,
    AssignmentStatus,
)
from core.notifications.services import Recipient, notify
from core.rbac.permissions import holders_reaching_campus

logger = logging.getLogger(__name__)


def held_by(user_id: uuid.UUID) -> QuerySet[AssetAssignment]:
    """What the staff member with this account holds now, each with its `repair_status`."""
    # `in_progress` sorts before `scheduled`, so work under way wins.
    repair = out_of_service_records().filter(asset_id=OuterRef("asset_id")).order_by("status")
    return (
        AssetAssignment.objects.alive()
        .filter(
            status=AssignmentStatus.ACTIVE,
            staff__user_id=user_id,
            staff__deleted_at__isnull=True,
        )
        .annotate(repair_status=Subquery(repair.values("status")[:1]))
    )


def lock_held(held: QuerySet[AssetAssignment], asset_id: uuid.UUID) -> AssetAssignment:
    """The assignment of a locked asset; 404 once the asset is not in ``held``."""
    lock_asset(Asset.objects.filter(pk__in=held.values("asset_id")), asset_id)
    # Read again: a return waits for the asset lock, so the holder is settled now.
    return get_object_or_404(held, asset_id=asset_id)


@transaction.atomic
def report_fault(asset: Asset, *, description: str, reporter_id: uuid.UUID) -> AssetMaintenance:
    """Open a repair of an asset from `lock_held`, and tell its keepers."""
    record = open_fault_report(asset, description=description, reported_by=reporter_id)
    _notify_keepers(record, reporter_id=reporter_id)
    return record


def _notify_keepers(record: AssetMaintenance, *, reporter_id: uuid.UUID) -> None:
    """Tell who can act on it at the asset's campus; a failed notice never undoes the report."""
    asset = record.asset
    try:
        with transaction.atomic():
            keepers = holders_reaching_campus(
                "inventory.maintenance.update",
                tenant_id=record.tenant_id,
                campus_id=asset.campus_id,
            )
            recipients = [Recipient(user_id=pk) for pk in keepers if pk != reporter_id]
            if not recipients:
                return
            notify(
                notifications.ASSET_FAULT,
                tenant_id=record.tenant_id,
                recipients=recipients,
                context={"asset.tag": asset.asset_tag},
                source_type="asset_maintenance",
                source_id=record.pk,
            )
    except Exception:
        logger.exception("asset-fault notification failed for %s", record.pk)
