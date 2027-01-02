"""Transport tables: docs/05-database/entities/library-transport-inventory.md."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from django.db import models
from django.db.models.functions import Replace, Upper

from apps.fees_finance.models import PaymentMethod
from core.tenancy.models import TenantOwnedModel

if TYPE_CHECKING:
    from django.db.models import QuerySet

    from core.rbac.permissions import RbacUser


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

    @classmethod
    def filter_assigned_to_user(cls, queryset: QuerySet[Any], user: RbacUser) -> QuerySet[Any]:
        """Record scope `assigned`: the vehicles of the routes the user runs."""
        routes = Route.filter_assigned_to_user(Route.objects.alive(), user)
        return queryset.filter(pk__in=routes.exclude(vehicle=None).values("vehicle_id"))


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


def _on_runs_of(queryset: QuerySet[Any], user: RbacUser, *, route: str = "") -> QuerySet[Any]:
    """The rows whose route the user drives or attends, while their transport record is active.

    ``route`` is the lookup prefix from the row to its route.
    """
    if user is None or user.pk is None:
        # Filtering on a null user id would match crew who have no login.
        return queryset.none()
    runs = models.Q()
    for role in ("driver", "attendant"):
        crew = f"{route}{role}"
        runs |= models.Q(
            **{f"{crew}__status": DriverStatus.ACTIVE, f"{crew}__staff__user_id": user.pk}
        )
    return queryset.filter(runs)


class RouteShift(models.TextChoices):
    MORNING = "morning", "Morning"
    AFTERNOON = "afternoon", "Afternoon"
    BOTH = "both", "Both"


class TripShift(models.TextChoices):
    """One run of a route on a day."""

    MORNING = "morning", "Morning"
    AFTERNOON = "afternoon", "Afternoon"


class RouteStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    INACTIVE = "inactive", "Inactive"


class Route(TenantOwnedModel):
    """A named bus route and its standing vehicle, driver and attendant."""

    name = models.CharField(max_length=100)
    code = models.CharField(max_length=20, blank=True, default="")
    campus = models.ForeignKey(
        "school_organization.Campus",
        on_delete=models.PROTECT,
        related_name="transport_routes",
        null=True,
        blank=True,
        help_text="Null: shared by every campus.",
    )
    vehicle = models.ForeignKey(
        Vehicle, on_delete=models.PROTECT, related_name="routes", null=True, blank=True
    )
    driver = models.ForeignKey(
        Driver, on_delete=models.PROTECT, related_name="driven_routes", null=True, blank=True
    )
    attendant = models.ForeignKey(
        Driver, on_delete=models.PROTECT, related_name="attended_routes", null=True, blank=True
    )
    shift = models.CharField(max_length=10, choices=RouteShift.choices, default=RouteShift.BOTH)
    default_fee_amount = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, help_text="Per month."
    )
    status = models.CharField(
        max_length=10, choices=RouteStatus.choices, default=RouteStatus.ACTIVE
    )
    # When riders' families are told of the latest change (ADR-0077); null: nothing to tell.
    families_notice_due_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "routes"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "name"],
                condition=models.Q(deleted_at__isnull=True),
                name="routes_name_uniq",
            ),
            models.CheckConstraint(
                condition=models.Q(default_fee_amount__isnull=True)
                | models.Q(default_fee_amount__gte=0),
                name="routes_fee_not_negative",
            ),
        ]
        indexes = [models.Index(fields=["tenant", "vehicle"], name="routes_vehicle_idx")]

    def __str__(self) -> str:
        return self.name

    def runs(self, shift: str) -> bool:
        return self.shift in (RouteShift.BOTH, shift)

    @classmethod
    def filter_assigned_to_user(cls, queryset: QuerySet[Any], user: RbacUser) -> QuerySet[Any]:
        """Record scope `assigned`: the routes the user runs."""
        return _on_runs_of(queryset, user)


class RouteStop(TenantOwnedModel):
    """One stop of a route, in order."""

    route = models.ForeignKey(Route, on_delete=models.PROTECT, related_name="stops")
    name = models.CharField(max_length=150)
    sequence = models.SmallIntegerField(help_text="Order along the route; set by the server.")
    pickup_time = models.TimeField(null=True, blank=True)
    drop_time = models.TimeField(null=True, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    fee_amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Per month; overrides the route's default.",
    )

    class Meta:
        db_table = "route_stops"
        ordering = ["route", "sequence"]
        constraints = [
            models.UniqueConstraint(
                fields=["route", "sequence"],
                condition=models.Q(deleted_at__isnull=True),
                name="route_stops_sequence_uniq",
            ),
            models.CheckConstraint(
                condition=models.Q(fee_amount__isnull=True) | models.Q(fee_amount__gte=0),
                name="route_stops_fee_not_negative",
            ),
        ]
        indexes = [models.Index(fields=["tenant", "route"], name="route_stops_route_idx")]

    def __str__(self) -> str:
        return self.name


class AssignmentStatus(models.TextChoices):
    PENDING = "pending", "Pending approval"
    ACTIVE = "active", "Active"
    REJECTED = "rejected", "Rejected"
    ENDED = "ended", "Ended"


class StudentTransportAssignment(TenantOwnedModel):
    """One student's ride on a route for a session, or a request for one.

    Who rides on a day comes from the dates, never from `status`: an ended ride may still have
    days to run. Read it through `assignments/riders.py`.
    """

    student = models.ForeignKey(
        "student_management.Student", on_delete=models.PROTECT, related_name="transport_assignments"
    )
    route = models.ForeignKey(Route, on_delete=models.PROTECT, related_name="assignments")
    pickup_stop = models.ForeignKey(
        RouteStop, on_delete=models.PROTECT, related_name="pickup_assignments"
    )
    drop_stop = models.ForeignKey(
        RouteStop,
        on_delete=models.PROTECT,
        related_name="drop_assignments",
        null=True,
        blank=True,
        help_text="Null: the pickup stop.",
    )
    academic_session = models.ForeignKey(
        "school_organization.AcademicSession", on_delete=models.PROTECT, related_name="+"
    )
    start_date = models.DateField()
    end_date = models.DateField(
        null=True, blank=True, help_text="Last day ridden. Null: until the session ends."
    )
    status = models.CharField(
        max_length=10, choices=AssignmentStatus.choices, default=AssignmentStatus.ACTIVE
    )
    activated_at = models.DateTimeField(
        null=True, blank=True, help_text="When it was approved, or created if no approval applied."
    )
    replaces = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        related_name="replacements",
        null=True,
        blank=True,
        help_text="The ride a request takes over from; it runs until the request is approved.",
    )
    decided_by = models.UUIDField(null=True, blank=True, help_text="users(id).")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        db_table = "student_transport_assignments"
        ordering = ["-start_date"]
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "student", "academic_session"],
                condition=models.Q(deleted_at__isnull=True)
                & models.Q(status=AssignmentStatus.ACTIVE),
                name="transport_rides_one_active_uniq",
            ),
            models.UniqueConstraint(
                fields=["tenant", "student", "academic_session"],
                condition=models.Q(deleted_at__isnull=True)
                & models.Q(status=AssignmentStatus.PENDING),
                name="transport_rides_one_pending_uniq",
            ),
            models.CheckConstraint(
                condition=models.Q(end_date__isnull=True)
                | models.Q(end_date__gte=models.F("start_date")),
                name="transport_assignments_end_after_start",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "route", "status"], name="transport_rides_route_idx"),
            models.Index(fields=["tenant", "student"], name="transport_rides_student_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.student_id} on {self.route_id}"

    @classmethod
    def filter_owned_by_user(cls, queryset, user):
        """Record scope `own`: a student's own rides, a guardian's children's."""
        if user is None or not getattr(user, "is_authenticated", False):
            return queryset.none()
        from apps.student_management.models import Student

        visible = Student.filter_owned_by_user(Student.objects.alive(), user)
        return queryset.filter(student__in=visible)

    @classmethod
    def filter_assigned_to_user(cls, queryset: QuerySet[Any], user: RbacUser) -> QuerySet[Any]:
        """Record scope `assigned`: the rides on the routes the user runs."""
        return _on_runs_of(queryset, user, route="route__")


class MaintenanceType(models.TextChoices):
    SERVICE = "service", "Service"
    REPAIR = "repair", "Repair"
    INSPECTION = "inspection", "Inspection"
    TIRES = "tires", "Tires"
    OTHER = "other", "Other"


class MaintenanceStatus(models.TextChoices):
    SCHEDULED = "scheduled", "Scheduled"
    IN_PROGRESS = "in_progress", "In progress"
    COMPLETED = "completed", "Completed"
    CANCELED = "canceled", "Canceled"


class VehicleMaintenance(TenantOwnedModel):
    """One service or repair of a vehicle, and what it cost."""

    vehicle = models.ForeignKey(Vehicle, on_delete=models.PROTECT, related_name="maintenance")
    maintenance_type = models.CharField(max_length=15, choices=MaintenanceType.choices)
    description = models.TextField(blank=True, default="")
    supplier = models.ForeignKey(
        "inventory_assets.Supplier",
        on_delete=models.PROTECT,
        related_name="vehicle_maintenance",
        null=True,
        blank=True,
        help_text="The workshop.",
    )
    scheduled_on = models.DateField(null=True, blank=True)
    performed_on = models.DateField(null=True, blank=True)
    down_from = models.DateField(null=True, blank=True, help_text="First day off the road.")
    down_until = models.DateField(null=True, blank=True, help_text="Last day off the road.")
    odometer_km = models.PositiveIntegerField(null=True, blank=True)
    cost = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, help_text="Net of tax."
    )
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    expense_category = models.ForeignKey(
        "fees_finance.ExpenseCategory",
        on_delete=models.PROTECT,
        related_name="+",
        null=True,
        blank=True,
    )
    payment_method = models.CharField(
        max_length=20, choices=PaymentMethod.choices, blank=True, default=""
    )
    expense = models.OneToOneField(
        "fees_finance.Expense",
        on_delete=models.PROTECT,
        related_name="+",
        null=True,
        blank=True,
        help_text="Null: no cost, or fees-finance was off when the work was completed.",
    )
    repeat_months = models.PositiveSmallIntegerField(
        null=True, blank=True, help_text="Completing the work sets the next due date this far on."
    )
    next_due_on = models.DateField(null=True, blank=True)
    # The due date the manager was already reminded of; null: none.
    due_notified_for = models.DateField(null=True, blank=True)
    status = models.CharField(
        max_length=15, choices=MaintenanceStatus.choices, default=MaintenanceStatus.SCHEDULED
    )

    class Meta:
        db_table = "vehicle_maintenance"
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=(models.Q(cost__isnull=True) | models.Q(cost__gte=0))
                & (models.Q(tax_amount__isnull=True) | models.Q(tax_amount__gte=0)),
                name="vehicle_maintenance_cost_not_negative",
            ),
            models.CheckConstraint(
                condition=models.Q(down_until__isnull=True)
                | models.Q(down_until__gte=models.F("down_from"), down_from__isnull=False),
                name="vehicle_maintenance_down_dates_ordered",
            ),
            models.CheckConstraint(
                condition=~models.Q(status=MaintenanceStatus.COMPLETED)
                | models.Q(performed_on__isnull=False),
                name="vehicle_maintenance_completed_has_date",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "vehicle", "status"], name="vehicle_work_status_idx"),
            models.Index(fields=["tenant", "next_due_on"], name="vehicle_work_next_due_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.maintenance_type} {self.vehicle_id}"
