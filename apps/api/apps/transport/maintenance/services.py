"""Vehicle maintenance rules (transport.md §5.6, §7, §11).

Every write locks the vehicle first, so a job, the vehicle's status and its retirement
change one at a time.
"""

from __future__ import annotations

import datetime
import uuid
from calendar import monthrange

from django.db import transaction
from django.db.models import Q
from django.http import Http404

from apps.inventory_assets.services import resolve_supplier
from apps.transport.maintenance.expenses import record_cost
from apps.transport.models import MaintenanceStatus, Vehicle, VehicleMaintenance, VehicleStatus
from apps.transport.notifications import vehicle_down
from apps.transport.scope import CampusCheck
from core.api.exceptions import DomainRuleViolation
from core.audit.services import record_system_audit
from core.money import quantize_money
from core.tenancy.features import is_feature_enabled

INVENTORY_FEATURE = "module.inventory"

VEHICLE_RETIRED = "A retired vehicle takes no new maintenance."
FINISHED_IS_FINAL = "Completed or canceled maintenance cannot be changed."
ONLY_SCHEDULED_STARTS = "Only scheduled maintenance can be started."
WORK_IN_PROGRESS = "Complete or cancel this vehicle's maintenance in progress before retiring it."
INVENTORY_OFF = "Naming a workshop needs the inventory module, which is off for your school."
NOT_IN_THE_FUTURE = "This date cannot be after today."
ENDS_BEFORE_START = "The last day off the road cannot be before the first."
NEEDS_DOWN_FROM = "Give the first day off the road as well."
TAX_WITHOUT_COST = "Enter the cost this tax belongs to."

ONLY_COMPLETED_CORRECTED = "Only completed maintenance has a reading to correct."

OPEN = (MaintenanceStatus.SCHEDULED, MaintenanceStatus.IN_PROGRESS)


def add_months(day: datetime.date, months: int) -> datetime.date:
    """``day`` that many months on, or the month's last day when it is shorter."""
    years, month0 = divmod(day.month - 1 + months, 12)
    year, month = day.year + years, month0 + 1
    return datetime.date(year, month, min(day.day, monthrange(year, month)[1]))


def _lock_vehicle(vehicle_id: uuid.UUID, assert_reach: CampusCheck) -> Vehicle:
    """The live vehicle under a lock, checked on the campus it is on now."""
    vehicle = Vehicle.objects.select_for_update(no_key=True).alive().filter(pk=vehicle_id).first()
    if vehicle is None:
        raise Http404("No such vehicle.")
    assert_reach(vehicle.campus_id)
    return vehicle


def _lock(job: VehicleMaintenance, assert_reach: CampusCheck) -> VehicleMaintenance:
    """The open job as it is now, its vehicle locked."""
    vehicle = _lock_vehicle(job.vehicle_id, assert_reach)
    current = VehicleMaintenance.objects.alive().select_related("supplier").get(pk=job.pk)
    if current.status not in OPEN:
        raise DomainRuleViolation({"status": FINISHED_IS_FINAL})
    current.vehicle = vehicle
    return current


def shows_suppliers(tenant_id: uuid.UUID) -> bool:
    return is_feature_enabled(INVENTORY_FEATURE, tenant_id=tenant_id)


def _assert_supplier(data: dict, *, tenant_id: uuid.UUID, current: uuid.UUID | None) -> None:
    """A newly named workshop must be an active supplier; the one already named stays."""
    supplier_id = data.get("supplier_id")
    if supplier_id is None or supplier_id == current:
        return
    if not shows_suppliers(tenant_id):
        raise DomainRuleViolation({"supplier_id": INVENTORY_OFF})
    resolve_supplier(tenant_id=tenant_id, supplier_id=supplier_id)


def _assert_odometer(job: VehicleMaintenance, *, is_correction: bool = False) -> None:
    """Readings rise with the work's date; one entered late fits between its neighbours.

    New work comes after the rest of its day. A correction may be to any job of the day.
    """
    if job.odometer_km is None:
        return
    readings = (
        VehicleMaintenance.objects.alive()
        .filter(vehicle_id=job.vehicle_id, status=MaintenanceStatus.COMPLETED)
        .exclude(odometer_km=None)
        .exclude(pk=job.pk)
    )
    earlier = Q(performed_on__lt=job.performed_on)
    if not is_correction:
        earlier |= Q(performed_on=job.performed_on)
    clash = (
        readings.filter(
            (earlier & Q(odometer_km__gt=job.odometer_km))
            | Q(performed_on__gt=job.performed_on, odometer_km__lt=job.odometer_km)
        )
        .order_by("performed_on")
        .first()
    )
    if clash is not None:
        raise DomainRuleViolation(
            {
                "odometer_km": (
                    f"This does not fit the {clash.odometer_km} km read on {clash.performed_on}."
                )
            }
        )


def _assert_dates(job: VehicleMaintenance, *, today: datetime.date) -> None:
    errors = {
        field: NOT_IN_THE_FUTURE
        for field in ("performed_on", "down_from", "down_until")
        if (day := getattr(job, field)) is not None and day > today
    }
    if job.down_until is not None and not errors:
        if job.down_from is None:
            errors["down_from"] = NEEDS_DOWN_FROM
        elif job.down_until < job.down_from:
            errors["down_until"] = ENDS_BEFORE_START
    if errors:
        raise DomainRuleViolation(errors)


def _save(job: VehicleMaintenance, *, actor_id: uuid.UUID) -> VehicleMaintenance:
    """Save the job, and make its locked vehicle's status follow its jobs."""
    job.updated_by = actor_id
    job.save()
    vehicle = job.vehicle
    in_progress = VehicleMaintenance.objects.alive().filter(
        vehicle=vehicle, status=MaintenanceStatus.IN_PROGRESS
    )
    status = VehicleStatus.IN_MAINTENANCE if in_progress.exists() else VehicleStatus.ACTIVE
    if vehicle.status != status:
        vehicle.status = status
        vehicle.updated_by = actor_id
        vehicle.save(update_fields=["status", "updated_by", "updated_at"])
    return job


@transaction.atomic
def create_maintenance(
    *, data: dict, tenant_id: uuid.UUID, actor_id: uuid.UUID, assert_reach: CampusCheck
) -> VehicleMaintenance:
    vehicle = _lock_vehicle(data["vehicle"].pk, assert_reach)
    if vehicle.status == VehicleStatus.RETIRED:
        raise DomainRuleViolation({"vehicle_id": VEHICLE_RETIRED})
    _assert_supplier(data, tenant_id=tenant_id, current=None)
    return VehicleMaintenance.objects.create(
        **{**data, "vehicle": vehicle},
        tenant_id=tenant_id,
        created_by=actor_id,
        updated_by=actor_id,
    )


@transaction.atomic
def update_maintenance(
    *, job: VehicleMaintenance, data: dict, actor_id: uuid.UUID, assert_reach: CampusCheck
) -> VehicleMaintenance:
    current = _lock(job, assert_reach)
    _assert_supplier(data, tenant_id=current.tenant_id, current=current.supplier_id)
    changed = {field: value for field, value in data.items() if field != "vehicle"}
    if not shows_suppliers(current.tenant_id):
        # The reader was shown null for a stored workshop, so a null sent back is not a choice.
        changed.pop("supplier_id", None)
    for field, value in changed.items():
        setattr(current, field, value)
    current.updated_by = actor_id
    current.save(update_fields=[*changed, "updated_by", "updated_at"])
    return current


@transaction.atomic
def start_maintenance(
    *,
    job: VehicleMaintenance,
    down_from: datetime.date | None,
    actor_id: uuid.UUID,
    today: datetime.date,
    assert_reach: CampusCheck,
) -> VehicleMaintenance:
    """Take the vehicle off the road, from ``down_from`` or today."""
    current = _lock(job, assert_reach)
    if current.status != MaintenanceStatus.SCHEDULED:
        raise DomainRuleViolation({"status": ONLY_SCHEDULED_STARTS})
    current.status = MaintenanceStatus.IN_PROGRESS
    current.down_from = down_from or today
    _assert_dates(current, today=today)
    was_running = current.vehicle.status == VehicleStatus.ACTIVE
    started = _save(current, actor_id=actor_id)
    if was_running:
        vehicle_down(tenant_id=started.tenant_id, job_id=started.pk, actor_id=actor_id)
    return started


@transaction.atomic
def complete_maintenance(
    *,
    job: VehicleMaintenance,
    data: dict,
    actor_id: uuid.UUID,
    today: datetime.date,
    assert_reach: CampusCheck,
) -> VehicleMaintenance:
    """Record the work done and send its cost to finance, where it waits for approval.

    A job never started may be completed: a repair is often written up afterwards.
    """
    current = _lock(job, assert_reach)
    for field, value in data.items():
        setattr(current, field, value)
    current.status = MaintenanceStatus.COMPLETED
    performed_on = current.performed_on = current.performed_on or today
    _assert_dates(current, today=today)
    if current.down_from is not None and current.down_until is None:
        current.down_until = max(performed_on, current.down_from)
    _assert_odometer(current)

    if current.cost is not None:
        current.cost = quantize_money(current.cost)
    if current.tax_amount is not None:
        current.tax_amount = quantize_money(current.tax_amount)
    if current.tax_amount and not current.cost:
        raise DomainRuleViolation({"cost": TAX_WITHOUT_COST})
    if current.repeat_months is not None:
        current.next_due_on = add_months(performed_on, current.repeat_months)

    current.expense = record_cost(current, actor_id=actor_id)
    return _save(current, actor_id=actor_id)


@transaction.atomic
def correct_odometer(
    *, job: VehicleMaintenance, odometer_km: int, actor_id: uuid.UUID, assert_reach: CampusCheck
) -> tuple[VehicleMaintenance, int | None]:
    """Fix the reading of completed work, the one thing on it that can change.

    A mistyped one would otherwise refuse every true reading after it. Also returns the reading
    replaced, as it was under the lock.
    """
    vehicle = _lock_vehicle(job.vehicle_id, assert_reach)
    current = VehicleMaintenance.objects.alive().select_related("supplier").get(pk=job.pk)
    if current.status != MaintenanceStatus.COMPLETED:
        raise DomainRuleViolation({"status": ONLY_COMPLETED_CORRECTED})
    current.vehicle = vehicle
    replaced = current.odometer_km
    current.odometer_km = odometer_km
    _assert_odometer(current, is_correction=True)
    current.updated_by = actor_id
    current.save(update_fields=["odometer_km", "updated_by", "updated_at"])
    return current, replaced


def _cancel(
    job: VehicleMaintenance, *, actor_id: uuid.UUID, today: datetime.date
) -> VehicleMaintenance:
    job.status = MaintenanceStatus.CANCELED
    if job.down_from is not None:
        job.down_until = today
    return _save(job, actor_id=actor_id)


@transaction.atomic
def cancel_maintenance(
    *,
    job: VehicleMaintenance,
    actor_id: uuid.UUID,
    today: datetime.date,
    assert_reach: CampusCheck,
) -> VehicleMaintenance:
    """Call the work off; the days already spent off the road stay recorded."""
    return _cancel(_lock(job, assert_reach), actor_id=actor_id, today=today)


def cancel_for_retirement(*, vehicle: Vehicle, actor_id: uuid.UUID) -> None:
    """Close the jobs of a locked vehicle that is about to retire.

    Work in progress has a cost still to record, so it is refused rather than dropped.
    """
    jobs = VehicleMaintenance.objects.alive().filter(vehicle=vehicle)
    if jobs.filter(status=MaintenanceStatus.IN_PROGRESS).exists():
        raise DomainRuleViolation({"non_field": WORK_IN_PROGRESS})
    for job in jobs.filter(status=MaintenanceStatus.SCHEDULED):
        job.status = MaintenanceStatus.CANCELED
        job.updated_by = actor_id
        job.save(update_fields=["status", "updated_by", "updated_at"])
        record_system_audit(
            job.tenant_id,
            "cancel",
            job,
            actor_id=actor_id,
            context={"status": job.status, "reason": "vehicle_retired"},
        )
