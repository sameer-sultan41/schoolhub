"""Which work is due again, for the list's filter and the reminders alike."""

from __future__ import annotations

import datetime

from django.db.models import QuerySet

from apps.transport.models import MaintenanceStatus, VehicleMaintenance, VehicleStatus


def jobs_due(*, by: datetime.date) -> QuerySet[VehicleMaintenance]:
    """The latest completed job of each vehicle and type, where the next is due by ``by``.

    An older job keeps its `next_due_on` after the work was done again, so its date alone says
    nothing. Retired vehicles need no more work.
    """
    latest = (
        VehicleMaintenance.objects.alive()
        .filter(status=MaintenanceStatus.COMPLETED, vehicle__deleted_at__isnull=True)
        .exclude(vehicle__status=VehicleStatus.RETIRED)
        .order_by("vehicle_id", "maintenance_type", "-performed_on", "-created_at")
        .distinct("vehicle_id", "maintenance_type")
    )
    return VehicleMaintenance.objects.filter(pk__in=latest.values("pk"), next_due_on__lte=by)
