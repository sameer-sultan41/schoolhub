"""The rules of custody: who may hold an asset, and how it comes back.

Lock order: the staff row, the asset rows by id, then the assignment. An exit that commits
first refuses the assignment. The reverse is not covered: the exit does not check custody yet.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from django.db import transaction
from django.db.models import Max, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.inventory_assets import notifications
from apps.inventory_assets.assets.services import lock_asset, lock_assets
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


@dataclass(frozen=True, kw_only=True)
class Handover:
    """What the caller entered: one holder, and the dates."""

    staff_id: uuid.UUID | None = None
    room_id: uuid.UUID | None = None
    assigned_on: datetime.date
    due_back_on: datetime.date | None = None


@transaction.atomic
def assign_asset(
    *, assets: QuerySet[Asset], asset_id: uuid.UUID, handover: Handover, actor_id: uuid.UUID
) -> AssetAssignment:
    """Give one asset to a staff member or a room; 404 once it is not in ``assets``."""
    staff = _lock_holder(handover)
    locked = [lock_asset(assets, asset_id)]
    (assignment,) = _assign(locked, handover, staff=staff, actor_id=actor_id, asset_field="status")
    return assignment


@transaction.atomic
def assign_assets(
    *,
    assets: QuerySet[Asset],
    asset_ids: Sequence[uuid.UUID],
    handover: Handover,
    actor_id: uuid.UUID,
) -> list[AssetAssignment]:
    """Give every asset to one holder, or none of them; ``assets`` is the caller's scope."""
    staff = _lock_holder(handover)
    locked = list(lock_assets(assets.filter(pk__in=asset_ids)))
    # An asset out of the caller's reach answers as one that does not exist.
    if len(locked) != len(asset_ids):
        raise DomainRuleViolation({"asset_ids": "Choose existing assets."})
    return _assign(locked, handover, staff=staff, actor_id=actor_id, asset_field="asset_ids")


def _lock_holder(handover: Handover) -> Staff | None:
    """The locked staff member, or None for a room, which is checked against the assets."""
    if (handover.staff_id is None) == (handover.room_id is None):
        raise DomainRuleViolation({"staff_id": "Choose either a staff member or a room."})
    return _lock_staff(handover.staff_id) if handover.staff_id is not None else None


def _assign(
    locked: Sequence[Asset],
    handover: Handover,
    *,
    staff: Staff | None,
    actor_id: uuid.UUID,
    asset_field: str,
) -> list[AssetAssignment]:
    """Check the dates and every locked asset, then assign; ``asset_field`` names a refusal."""
    tenant_id = locked[0].tenant_id
    assigned_on, due_back_on = handover.assigned_on, handover.due_back_on
    _assert_not_future(assigned_on, tenant_id=tenant_id, field="assigned_on")
    if due_back_on is not None and due_back_on < assigned_on:
        raise DomainRuleViolation({"due_back_on": "This is before the assignment date."})
    for asset in locked:
        if asset.status != AssetStatus.IN_STORE:
            state = AssetStatus(asset.status).label.lower()
            raise DomainRuleViolation(
                {asset_field: f"{asset.asset_tag} is {state}. Only an asset in store is assigned."}
            )
    _assert_after_last_return(assigned_on, assets=locked)
    room_id = handover.room_id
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


def lock_assignment(
    assignments: QuerySet[AssetAssignment], assignment_id: uuid.UUID
) -> AssetAssignment:
    """The assignment, locked after its asset; 404 once it is not in ``assignments``."""
    asset_id = get_object_or_404(assignments, pk=assignment_id).asset_id
    lock_asset(Asset.objects.all(), asset_id)
    # Read again: with the asset locked, its campus and so the caller's scope are settled.
    return get_object_or_404(
        assignments.select_for_update(of=("self",), no_key=True), pk=assignment_id
    )


@transaction.atomic
def return_asset(
    *,
    assignment: AssetAssignment,
    returned_on: datetime.date,
    condition: str,
    actor_id: uuid.UUID,
) -> AssetAssignment:
    """Close an assignment from `lock_assignment` and copy the condition to the asset."""
    if assignment.status != AssignmentStatus.ACTIVE:
        raise DomainRuleViolation({"status": "This asset was already returned."})
    _assert_not_future(returned_on, tenant_id=assignment.tenant_id, field="returned_on")
    if returned_on < assignment.assigned_on:
        raise DomainRuleViolation({"returned_on": "This is before the assignment date."})

    assignment.status = AssignmentStatus.RETURNED
    assignment.returned_on = returned_on
    assignment.condition_on_return = condition
    assignment.updated_by = actor_id
    assignment.save(
        update_fields=["status", "returned_on", "condition_on_return", "updated_by", "updated_at"]
    )

    asset = assignment.asset
    asset.condition = condition
    # An asset under repair stays there until the repair ends.
    if asset.status == AssetStatus.ASSIGNED:
        asset.status = AssetStatus.IN_STORE
    asset.updated_by = actor_id
    asset.save(update_fields=["condition", "status", "updated_by", "updated_at"])
    return assignment


def _assert_not_future(value: datetime.date, *, tenant_id: uuid.UUID, field: str) -> None:
    if value > Tenant.objects.get(pk=tenant_id).local_date():
        raise DomainRuleViolation({field: "This date is in the future."})


def _assert_after_last_return(assigned_on: datetime.date, *, assets: Sequence[Asset]) -> None:
    """Refuse a date on which an earlier holder still had one of the locked ``assets``."""
    later_returns = (
        AssetAssignment.objects.filter(asset__in=assets, returned_on__gt=assigned_on)
        .values("asset_id")
        .annotate(latest=Max("returned_on"))
    )
    held_until = {row["asset_id"]: row["latest"] for row in later_returns}
    for asset in assets:
        if asset.pk in held_until:
            message = (
                f"{asset.asset_tag} was returned on {held_until[asset.pk]}. "
                "Choose that date or a later one."
            )
            raise DomainRuleViolation({"assigned_on": message})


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
