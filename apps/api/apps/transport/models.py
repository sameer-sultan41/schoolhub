"""Transport tables: docs/05-database/entities/library-transport-inventory.md."""

from __future__ import annotations

from django.db import models
from django.db.models.functions import Replace, Upper

from core.tenancy.models import TenantOwnedModel


class VehicleType(models.TextChoices):
    BUS = "bus", "Bus"
    VAN = "van", "Van"
    COASTER = "coaster", "Coaster"
    CAR = "car", "Car"
    OTHER = "other", "Other"


class VehicleOwnership(models.TextChoices):
    OWNED = "owned", "Owned"
    LEASED = "leased", "Leased"
    CONTRACTED = "contracted", "Contracted"


class VehicleStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    IN_MAINTENANCE = "in_maintenance", "In maintenance"
    RETIRED = "retired", "Retired"


class Vehicle(TenantOwnedModel):
    """One vehicle of the fleet, with its seats and compliance dates."""

    registration_no = models.CharField(max_length=50)
    vehicle_type = models.CharField(max_length=15, choices=VehicleType.choices)
    make_model = models.CharField(max_length=100, blank=True, default="")
    capacity = models.PositiveSmallIntegerField(help_text="Seats; caps a route's riders.")
    campus = models.ForeignKey(
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="vehicles",
        null=True,
        blank=True,
        help_text="Null: shared by every campus.",
    )
    ownership = models.CharField(
        max_length=15, choices=VehicleOwnership.choices, default=VehicleOwnership.OWNED
    )
    insurance_expiry = models.DateField(null=True, blank=True)
    fitness_expiry = models.DateField(null=True, blank=True)
    # The reminder already sent for the current date (days before expiry); null: none.
    insurance_alert_stage = models.SmallIntegerField(null=True, blank=True)
    fitness_alert_stage = models.SmallIntegerField(null=True, blank=True)
    registration_file = models.ForeignKey(
        "files.File", on_delete=models.PROTECT, related_name="+", null=True, blank=True
    )
    insurance_file = models.ForeignKey(
        "files.File", on_delete=models.PROTECT, related_name="+", null=True, blank=True
    )
    gps_device_id = models.CharField(
        max_length=100, blank=True, default="", help_text="Reserved for live tracking (§17)."
    )
    status = models.CharField(
        max_length=15, choices=VehicleStatus.choices, default=VehicleStatus.ACTIVE
    )

    class Meta:
        db_table = "vehicles"
        ordering = ["registration_no"]
        constraints = [
            # "LEA 1234" and "lea1234" are the same plate. A retired vehicle frees its plate, so
            # one retired by mistake, or bought back, can be registered again.
            models.UniqueConstraint(
                models.F("tenant"),
                Upper(Replace("registration_no", models.Value(" "), models.Value(""))),
                condition=models.Q(deleted_at__isnull=True)
                & ~models.Q(status=VehicleStatus.RETIRED),
                name="vehicles_registration_no_uniq",
            ),
            models.CheckConstraint(
                condition=models.Q(capacity__gte=1), name="vehicles_capacity_positive"
            ),
        ]
        indexes = [models.Index(fields=["tenant", "status"], name="vehicles_status_idx")]

    def __str__(self) -> str:
        return self.registration_no


class TransportRole(models.TextChoices):
    DRIVER = "driver", "Driver"
    CONDUCTOR = "conductor", "Conductor"
    ATTENDANT = "attendant", "Attendant"


class DriverStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    INACTIVE = "inactive", "Inactive"


class Driver(TenantOwnedModel):
    """A staff member's transport record: driver, conductor or attendant."""

    staff = models.ForeignKey(
        "staff_management.Staff", on_delete=models.PROTECT, related_name="transport_records"
    )
    transport_role = models.CharField(
        max_length=10, choices=TransportRole.choices, default=TransportRole.DRIVER
    )
    license_no = models.CharField(max_length=50, blank=True, default="")
    license_type = models.CharField(max_length=50, blank=True, default="")
    license_expiry = models.DateField(null=True, blank=True)
    # The reminder already sent for the current date (days before expiry); null: none.
    license_alert_stage = models.SmallIntegerField(null=True, blank=True)
    verification_date = models.DateField(
        null=True, blank=True, help_text="Background or police verification."
    )
    status = models.CharField(
        max_length=10, choices=DriverStatus.choices, default=DriverStatus.ACTIVE
    )

    class Meta:
        db_table = "drivers"
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "staff"],
                condition=models.Q(deleted_at__isnull=True),
                name="drivers_staff_uniq",
            ),
            models.CheckConstraint(
                condition=~models.Q(transport_role=TransportRole.DRIVER)
                | (models.Q(license_expiry__isnull=False) & ~models.Q(license_no="")),
                name="drivers_driver_has_licence",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "license_expiry"], name="drivers_license_expiry_idx")
        ]

    def __str__(self) -> str:
        return f"{self.transport_role} {self.staff_id}"
