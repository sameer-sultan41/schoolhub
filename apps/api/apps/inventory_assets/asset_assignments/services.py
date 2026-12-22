"""The rules of custody: who may hold an asset, and how it comes back.

Lock order: the staff row, the asset rows by id, then the assignment. A staff exit locks the
same staff row, so an exit and an assignment cannot both succeed.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Sequence

from django.db import transaction
from django.utils import timezone

from apps.inventory_assets import notifications
from apps.inventory_assets.assets.services import lock_asset
from apps.inventory_assets.constraints import refuse_duplicate
from apps.inventory_assets.models import (
    Asset,
    AssetAssignment,
    AssetStatus,
    AssigneeType,
    AssignmentStatus,
)
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, Staff
from apps.timetable.models import Room
from core.api.exceptions import DomainRuleViolation
from core.notifications.services import Recipient, notify
from core.tenancy.models import Tenant

logger = logging.getLogger(__name__)


def assign_asset(
    *,
    asset: Asset,
    staff_id: uuid.UUID | None = None,
    room_id: uuid.UUID | None = None,
    assigned_on: datetime.date,
    due_back_on: datetime.date | None = None,
    actor_id: uuid.UUID,
) -> AssetAssignment:
    """Give one asset to a staff member or a room."""
    (assignment,) = assign_assets(
        assets=[asset],
        staff_id=staff_id,
        room_id=room_id,
        assigned_on=assigned_on,
        due_back_on=due_back_on,
        actor_id=actor_id,
        asset_field="status",
    )
    return assignment


@transaction.atomic
def assign_assets(
    *,
    assets: Sequence[Asset],
    staff_id: uuid.UUID | None = None,
    room_id: uuid.UUID | None = None,
    assigned_on: datetime.date,
    due_back_on: datetime.date | None = None,
    actor_id: uuid.UUID,
    asset_field: str = "asset_ids",
) -> list[AssetAssignment]:
    """Give every asset to one holder, or none of them; ``asset_field`` names an asset refusal."""
    if (staff_id is None) == (room_id is None):
        raise DomainRuleViolation({"staff_id": "Choose either a staff member or a room."})
    tenant_id = assets[0].tenant_id
    _assert_not_future(assigned_on, tenant_id=tenant_id, field="assigned_on")
    if due_back_on is not None and due_back_on < assigned_on:
        raise DomainRuleViolation({"due_back_on": "This is before the assignment date."})

    staff = _lock_staff(staff_id) if staff_id is not None else None
    locked = list(
        Asset.objects.filter(pk__in=[asset.pk for asset in assets])
        .order_by("id")
        .select_for_update(no_key=True)
    )
    for asset in locked:
        if asset.status != AssetStatus.IN_STORE:
            state = AssetStatus(asset.status).label.lower()
            raise DomainRuleViolation(
                {asset_field: f"{asset.asset_tag} is {state}. Only an asset in store is assigned."}
            )
    room = _usable_room(room_id, assets=locked) if room_id is not None else None

    now = timezone.now()
    with refuse_duplicate(
        "asset_assignments_active_unique", field=asset_field, message="An asset is already held."
    ):
        assignments = AssetAssignment.objects.bulk_create(
            AssetAssignment(
                tenant_id=tenant_id,
                asset=asset,
                assignee_type=AssigneeType.STAFF if staff else AssigneeType.ROOM,
                staff=staff,
                room=room,
                assigned_on=assigned_on,
                due_back_on=due_back_on,
                created_by=actor_id,
                updated_by=actor_id,
            )
            for asset in locked
        )
    Asset.objects.filter(pk__in=[asset.pk for asset in locked]).update(
        status=AssetStatus.ASSIGNED, updated_by=actor_id, updated_at=now
    )
    if staff is not None:
        _notify_holder(staff, assignments)
    return assignments


@transaction.atomic
def return_asset(
    *,
    assignment: AssetAssignment,
    returned_on: datetime.date,
    condition: str,
    actor_id: uuid.UUID,
) -> AssetAssignment:
    """Close an assignment and copy the condition to the asset."""
    asset = lock_asset(assignment.asset)
    locked = AssetAssignment.objects.select_for_update(no_key=True).get(pk=assignment.pk)
    if locked.status != AssignmentStatus.ACTIVE:
        raise DomainRuleViolation({"status": "This asset was already returned."})
    _assert_not_future(returned_on, tenant_id=locked.tenant_id, field="returned_on")
    if returned_on < locked.assigned_on:
        raise DomainRuleViolation({"returned_on": "This is before the assignment date."})

    locked.status = AssignmentStatus.RETURNED
    locked.returned_on = returned_on
    locked.condition_on_return = condition
    locked.updated_by = actor_id
    locked.save(
        update_fields=["status", "returned_on", "condition_on_return", "updated_by", "updated_at"]
    )

    asset.condition = condition
    # An asset under repair stays there until the repair ends.
    if asset.status == AssetStatus.ASSIGNED:
        asset.status = AssetStatus.IN_STORE
    asset.updated_by = actor_id
    asset.save(update_fields=["condition", "status", "updated_by", "updated_at"])
    locked.asset = asset
    return locked


def _assert_not_future(value: datetime.date, *, tenant_id: uuid.UUID, field: str) -> None:
    if value > Tenant.objects.get(pk=tenant_id).local_date():
        raise DomainRuleViolation({field: "This date is in the future."})


def _lock_staff(staff_id: uuid.UUID) -> Staff:
    staff = Staff.objects.alive().select_for_update(no_key=True).filter(pk=staff_id).first()
    if staff is None:
        raise DomainRuleViolation({"staff_id": "Choose an existing staff member."})
    if staff.employment_status in EXITED_EMPLOYMENT_STATUSES:
        raise DomainRuleViolation({"staff_id": "This staff member has left the school."})
    return staff


def _usable_room(room_id: uuid.UUID, *, assets: Sequence[Asset]) -> Room:
    """The active room; a missing one and one on another campus get the same answer."""
    room = Room.objects.alive().filter(pk=room_id, is_active=True).first()
    refused = [asset for asset in assets if room is None or room.campus_id != asset.campus_id]
    if room is None or refused:
        raise DomainRuleViolation(
            {"room_id": f"Choose an active room on the campus of {refused[0].asset_tag}."}
        )
    return room


def _notify_holder(staff: Staff, assignments: Sequence[AssetAssignment]) -> None:
    """One notice for the whole handover; a failed notice never undoes it."""
    if staff.user_id is None:
        return
    try:
        with transaction.atomic():
            notify(
                notifications.ASSET_ASSIGNMENT,
                tenant_id=staff.tenant_id,
                recipients=[Recipient(user_id=staff.user_id)],
                context={"asset.count": len(assignments)},
                source_type="asset_assignment",
                source_id=assignments[0].pk,
            )
    except Exception:
        logger.exception("asset-assignment notification failed for %s", assignments[0].pk)
