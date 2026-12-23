"""The status path of maintenance, and what it does to the asset (docs/03-modules §20)."""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Mapping
from typing import Any

from django.db import transaction
from django.db.models import Q, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.fees_finance.services import expense_problems
from apps.inventory_assets.asset_maintenance.expenses import (
    assert_not_with_finance,
    record_cost,
)
from apps.inventory_assets.assets.services import lock_asset, lock_assets
from apps.inventory_assets.dates import assert_not_future
from apps.inventory_assets.expenses import finance_enabled
from apps.inventory_assets.models import (
    GONE_ASSET_STATUSES,
    OPEN_MAINTENANCE_STATUSES,
    Asset,
    AssetAssignment,
    AssetMaintenance,
    AssetStatus,
    AssignmentStatus,
    MaintenanceStatus,
    MaintenanceType,
)
from apps.inventory_assets.services import resolve_supplier
from apps.inventory_assets.settings.services import (
    UNKNOWN_EXPENSE_CATEGORY,
    is_usable_expense_category,
)
from core.api.exceptions import DomainRuleViolation


def lock_maintenance(records: QuerySet[AssetMaintenance], record_id: uuid.UUID) -> AssetMaintenance:
    """The record, locked after its asset; 404 once it is not in ``records``."""
    asset_id = get_object_or_404(records, pk=record_id).asset_id
    lock_asset(Asset.objects.all(), asset_id)
    # Read again: with the asset locked, its campus and so the caller's scope are settled.
    return get_object_or_404(records.select_for_update(of=("self",), no_key=True), pk=record_id)


def assert_can_schedule(
    changes: Mapping[str, Any], *, assets: QuerySet[Asset], tenant_id: uuid.UUID
) -> None:
    """Refuse a new record whose asset is not in ``assets``, and lock the asset it names."""
    asset = lock_assets(assets).filter(pk=changes["asset_id"]).first()
    if asset is None:
        raise DomainRuleViolation({"asset_id": "Choose an existing asset."})
    if asset.status in GONE_ASSET_STATUSES:
        raise DomainRuleViolation({"asset_id": _gone_message(asset)})
    if changes.get("performed_on") is not None:
        raise DomainRuleViolation({"performed_on": "This is set when the work is completed."})
    _assert_references_usable(changes, tenant_id=tenant_id)


def assert_can_edit(record: AssetMaintenance, changes: Mapping[str, Any]) -> None:
    """Refuse an edit of the locked ``record``; only a value that differs is checked."""
    if record.status == MaintenanceStatus.CANCELED:
        raise DomainRuleViolation({"status": "A canceled record cannot be edited."})
    changed = _changed(record, changes)
    if "asset_id" in changed:
        raise DomainRuleViolation({"asset_id": "The asset of a record cannot be changed."})
    if "performed_on" in changed:
        completed = record.status == MaintenanceStatus.COMPLETED
        if completed and changed["performed_on"] is None:
            raise DomainRuleViolation({"performed_on": "Completed work needs its date."})
        if not completed:
            raise DomainRuleViolation({"performed_on": "This is set when the work is completed."})
    assert_not_with_finance(record, changed)
    _assert_references_usable(changed, tenant_id=record.tenant_id)
    _assert_dates(record, changed)


def out_of_service_records() -> QuerySet[AssetMaintenance]:
    """Records that keep their asset out of service: work in progress or an open fault report."""
    return AssetMaintenance.objects.alive().filter(
        Q(status=MaintenanceStatus.IN_PROGRESS)
        | Q(status=MaintenanceStatus.SCHEDULED, reported_by__isnull=False)
    )


@transaction.atomic
def open_fault_report(
    asset: Asset, *, description: str, reported_by: uuid.UUID
) -> AssetMaintenance:
    """Schedule a repair of the locked ``asset`` and take it out of service at once."""
    if out_of_service_records().filter(asset=asset).exists():
        raise DomainRuleViolation(
            {"asset_id": "A fault is already reported, or work is in progress, on this asset."}
        )
    record = AssetMaintenance.objects.create(
        tenant_id=asset.tenant_id,
        asset=asset,
        maintenance_type=MaintenanceType.REPAIR,
        reported_by=reported_by,
        fault_description=description,
        created_by=reported_by,
        updated_by=reported_by,
    )
    _set_asset_status(asset, AssetStatus.UNDER_MAINTENANCE, actor_id=reported_by)
    return record


@transaction.atomic
def start_maintenance(record: AssetMaintenance, *, actor_id: uuid.UUID) -> AssetMaintenance:
    """Begin the work, which takes the asset out of service."""
    if record.status != MaintenanceStatus.SCHEDULED:
        raise DomainRuleViolation({"status": "Only a scheduled record can be started."})
    if record.asset.status in GONE_ASSET_STATUSES:
        raise DomainRuleViolation({"status": _gone_message(record.asset)})
    record.status = MaintenanceStatus.IN_PROGRESS
    record.started_at = timezone.now()
    record.updated_by = actor_id
    record.save(update_fields=["status", "started_at", "updated_by", "updated_at"])
    _set_asset_status(record.asset, AssetStatus.UNDER_MAINTENANCE, actor_id=actor_id)
    return record


@transaction.atomic
def complete_maintenance(
    record: AssetMaintenance, *, changes: Mapping[str, Any], actor_id: uuid.UUID
) -> AssetMaintenance:
    """Finish the work with ``changes``, record its cost in finance and free the asset."""
    if record.status != MaintenanceStatus.IN_PROGRESS:
        raise DomainRuleViolation({"status": "Only a record in progress can be completed."})
    values = dict(changes)
    if values.get("performed_on") is None:
        values["performed_on"] = record.tenant.local_date()
    if values.get("expense_category_id") is None:
        # No category in the request: the record's own is used.
        values.pop("expense_category_id", None)
    changed = _changed(record, values)
    _assert_references_usable(changed, tenant_id=record.tenant_id)
    _assert_dates(record, changed)

    for field, value in changed.items():
        setattr(record, field, value)
    record.status = MaintenanceStatus.COMPLETED
    record.finished_at = timezone.now()
    record.completed_by = actor_id
    record.updated_by = actor_id
    if record.cost and finance_enabled(record.tenant_id):
        record_cost(record, actor_id=actor_id)
    record.save()
    _release_asset(record, actor_id=actor_id)
    return record


@transaction.atomic
def cancel_maintenance(record: AssetMaintenance, *, actor_id: uuid.UUID) -> AssetMaintenance:
    """Call the work off; the asset is freed when this record kept it out of service."""
    if record.status not in OPEN_MAINTENANCE_STATUSES:
        raise DomainRuleViolation(
            {"status": "Only a scheduled record or one in progress can be canceled."}
        )
    kept_out = out_of_service_records().filter(pk=record.pk).exists()
    record.status = MaintenanceStatus.CANCELED
    record.updated_by = actor_id
    record.save(update_fields=["status", "updated_by", "updated_at"])
    if kept_out:
        _release_asset(record, actor_id=actor_id)
    return record


@transaction.atomic
def post_expense(record: AssetMaintenance, *, actor_id: uuid.UUID) -> AssetMaintenance:
    """Record the cost of completed work in finance; a repeat keeps the live expense."""
    if record.status != MaintenanceStatus.COMPLETED:
        raise DomainRuleViolation({"status": "Only completed work has an expense."})
    if not record.cost:
        raise DomainRuleViolation({"cost": "Enter a cost first."})
    previous_id = record.expense_id
    record_cost(record, actor_id=actor_id)
    if record.expense_id != previous_id:
        record.updated_by = actor_id
        record.save(update_fields=["expense", "expense_category", "updated_by", "updated_at"])
    return record


def _changed(record: AssetMaintenance, changes: Mapping[str, Any]) -> dict[str, Any]:
    return {field: value for field, value in changes.items() if value != getattr(record, field)}


def _gone_message(asset: Asset) -> str:
    return f"This asset is {asset.get_status_display().lower()}."


def _assert_references_usable(changes: Mapping[str, Any], *, tenant_id: uuid.UUID) -> None:
    """Refuse a supplier, expense category or payment method the record may not name."""
    if (supplier_id := changes.get("supplier_id")) is not None:
        resolve_supplier(tenant_id=tenant_id, supplier_id=supplier_id)
    category_id = changes.get("expense_category_id")
    if category_id is not None and not is_usable_expense_category(category_id):
        raise DomainRuleViolation({"expense_category_id": UNKNOWN_EXPENSE_CATEGORY})
    if problems := expense_problems(payment_method=changes.get("payment_method")):
        raise DomainRuleViolation(problems)


def _assert_dates(record: AssetMaintenance, changed: Mapping[str, Any]) -> None:
    performed_on: datetime.date | None = changed.get("performed_on", record.performed_on)
    next_due_on: datetime.date | None = changed.get("next_due_on", record.next_due_on)
    if performed_on is None:
        return
    if "performed_on" in changed:
        assert_not_future(performed_on, tenant_id=record.tenant_id, field="performed_on")
    if next_due_on is not None and next_due_on <= performed_on:
        raise DomainRuleViolation(
            {"next_due_on": "The next due date must be after the date the work was done."}
        )


def _release_asset(record: AssetMaintenance, *, actor_id: uuid.UUID) -> None:
    """Back to its holder or the store, unless another record keeps it out of service."""
    asset = record.asset
    if asset.status != AssetStatus.UNDER_MAINTENANCE:
        return
    if out_of_service_records().filter(asset=asset).exclude(pk=record.pk).exists():
        return
    is_held = (
        AssetAssignment.objects.alive().filter(asset=asset, status=AssignmentStatus.ACTIVE).exists()
    )
    status = AssetStatus.ASSIGNED if is_held else AssetStatus.IN_STORE
    _set_asset_status(asset, status, actor_id=actor_id)


def _set_asset_status(asset: Asset, status: AssetStatus, *, actor_id: uuid.UUID) -> None:
    if asset.status == status:
        return
    asset.status = status
    asset.updated_by = actor_id
    asset.save(update_fields=["status", "updated_by", "updated_at"])
