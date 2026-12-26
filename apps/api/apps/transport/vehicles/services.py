"""Vehicle rules (transport.md §5.1, §11)."""

from __future__ import annotations

import uuid

from django.db import transaction
from django.db.models import Value
from django.db.models.functions import Replace, Upper
from django.http import Http404

from apps.transport.assignments.riders import route_rider_counts
from apps.transport.maintenance.services import cancel_for_retirement
from apps.transport.models import Route, Vehicle, VehicleStatus
from apps.transport.scope import CampusCheck
from apps.transport.uploads import VEHICLE_DOCUMENT
from core.api.exceptions import Conflict, DomainRuleViolation
from core.files.models import File
from core.files.services import assert_file_usable, get_download_url, servable_file
from core.tenancy.dates import local_date_for

DUPLICATE_REGISTRATION = "Another vehicle in the fleet already has this registration number."
TOO_FEW_SEATS = "{route} has {riders} riders. Move some of them, or change its vehicle, first."
RETIRED_IS_FINAL = "A retired vehicle cannot be changed."

DOCUMENT_FIELDS = ("registration_file", "insurance_file")
# A new date needs its own reminders, so the stage already sent is cleared with it.
ALERT_STAGE_OF = {
    "insurance_expiry": "insurance_alert_stage",
    "fitness_expiry": "fitness_alert_stage",
}


def _assert_registration_free(registration_no: str, *, exclude: uuid.UUID | None = None) -> None:
    """A readable 409; the unique constraint decides a race."""
    same = (
        Vehicle.objects.alive()
        .exclude(status=VehicleStatus.RETIRED)
        .annotate(plate=Upper(Replace("registration_no", Value(" "), Value(""))))
        .filter(plate=registration_no.replace(" ", "").upper())
    )
    if exclude is not None:
        same = same.exclude(pk=exclude)
    if same.exists():
        raise Conflict(DUPLICATE_REGISTRATION)


def _assert_documents_usable(
    data: dict, *, actor_id: uuid.UUID, vehicle: Vehicle | None = None
) -> None:
    """A newly attached document must be the caller's own upload; one already attached stays."""
    for field in DOCUMENT_FIELDS:
        file: File | None = data.get(field)
        if file is None or (vehicle is not None and getattr(vehicle, f"{field}_id") == file.pk):
            continue
        assert_file_usable(
            file=file,
            purpose=VEHICLE_DOCUMENT.key,
            uploaded_by=actor_id,
            field=f"{field}_id",
        )


def _assert_seats_enough(vehicle: Vehicle, capacity: int) -> None:
    """Every route a locked vehicle runs still fits. Assigning locks the vehicle too."""
    names = dict(
        Route.objects.alive().filter(vehicle=vehicle).order_by("name").values_list("pk", "name")
    )
    riders = route_rider_counts(list(names), from_date=local_date_for(vehicle.tenant_id))
    for route_id, name in names.items():
        if riders[route_id] > capacity:
            raise DomainRuleViolation(
                {"capacity": TOO_FEW_SEATS.format(route=name, riders=riders[route_id])}
            )


def lock_vehicle(vehicle: Vehicle, assert_reach: CampusCheck) -> Vehicle:
    """The live row under a lock, checked on the campus it is on now.

    A caller that records what a write changed reads `before` from this row.
    """
    locked = Vehicle.objects.select_for_update().alive().filter(pk=vehicle.pk).first()
    if locked is None:
        raise Http404("No such vehicle.")
    assert_reach(locked.campus_id)
    if locked.status == VehicleStatus.RETIRED:
        raise DomainRuleViolation({"non_field": RETIRED_IS_FINAL})
    return locked


def create_vehicle(*, data: dict, tenant_id: uuid.UUID, actor_id: uuid.UUID) -> Vehicle:
    _assert_registration_free(data["registration_no"])
    _assert_documents_usable(data, actor_id=actor_id)
    return Vehicle.objects.create(
        **data, tenant_id=tenant_id, created_by=actor_id, updated_by=actor_id
    )


@transaction.atomic
def update_vehicle(
    *, vehicle: Vehicle, data: dict, actor_id: uuid.UUID, assert_reach: CampusCheck
) -> Vehicle:
    locked = lock_vehicle(vehicle, assert_reach)
    if "registration_no" in data:
        _assert_registration_free(data["registration_no"], exclude=locked.pk)
    _assert_documents_usable(data, actor_id=actor_id, vehicle=locked)
    if data.get("capacity", locked.capacity) < locked.capacity:
        _assert_seats_enough(locked, data["capacity"])

    changed = dict(data)
    for date_field, stage_field in ALERT_STAGE_OF.items():
        if date_field in data and data[date_field] != getattr(locked, date_field):
            changed[stage_field] = None
    for field, value in changed.items():
        setattr(locked, field, value)
    locked.updated_by = actor_id
    locked.save(update_fields=[*changed, "updated_by", "updated_at"])
    return locked


@transaction.atomic
def retire_vehicle(*, vehicle: Vehicle, actor_id: uuid.UUID, assert_reach: CampusCheck) -> Vehicle:
    """Take the vehicle out of the fleet for good; its history stays.

    Refused while work on it is in progress; work not yet started is canceled.
    """
    locked = lock_vehicle(vehicle, assert_reach)
    cancel_for_retirement(vehicle=locked, actor_id=actor_id)
    locked.status = VehicleStatus.RETIRED
    locked.updated_by = actor_id
    locked.save(update_fields=["status", "updated_by", "updated_at"])
    return locked


def document_download_url(vehicle: Vehicle, field: str) -> str:
    """A signed link to one of the vehicle's documents; 404 when there is none to serve.

    The caller found ``vehicle`` through the scoped queryset, so who may read is settled.
    """
    file = servable_file(getattr(vehicle, field))
    if file is None:
        raise Http404("No such document.")
    return get_download_url(file)
