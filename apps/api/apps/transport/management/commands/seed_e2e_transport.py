"""Seed transport's live-lane fixtures: a fleet in both schools, and what billing needs.

Run by `seed_e2e_data`, never on its own against anything but a local or CI database. The
logins and the `module.transport` flag are `seed_e2e_data`'s (`core` imports no app, ADR-0013).

No ride is seeded: `seed_e2e_portal` bills the seeded students on every run, so a ride would
change the total the portal specs expect. Each spec assigns its own run-unique student.

Idempotent: an existing row is left as it is.
"""

from __future__ import annotations

from datetime import date, time
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction

from apps.fees_finance.models import FeeHead, FeeHeadCategory
from apps.fees_finance.services import ensure_system_accounts
from apps.school_organization.models import Campus
from apps.staff_management.models import EmploymentStatus, Staff, StaffType
from apps.transport.models import Driver, Route, RouteStop, Vehicle, VehicleType
from apps.transport.settings.services import update_transport_settings
from core.rbac.management.commands.seed_e2e_data import (
    E2E_ADMIN_EMAIL,
    E2E_CAMPUS_CODE,
    E2E_DRIVER_EMAIL,
    E2E_DRIVER_NAME,
    E2E_OTHER_TENANT_SLUG,
    E2E_TENANT_SLUG,
)
from core.rbac.models import User
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

# Mirrored in e2e/src/lib/seed-constants.ts.
E2E_TRANSPORT_VEHICLE = "E2E 1234"
E2E_TRANSPORT_ROUTE = "E2E Gulberg Route"
E2E_TRANSPORT_SECOND_ROUTE = "E2E Model Town Route"
E2E_TRANSPORT_STOP = "Main Market"
E2E_TRANSPORT_FEE = Decimal("3500.00")
E2E_TRANSPORT_FEE_HEAD_CODE = "E2E-TRANSPORT"
E2E_TRANSPORT_OTHER_VEHICLE = "E2E 9876"
E2E_TRANSPORT_OTHER_ROUTE = "E2E Canal Route"

E2E_DRIVER_EMPLOYEE_NUMBER = "E2E-DRIVER-1"
E2E_DRIVER_PHONE = "+15550000005"
# A kept database gains riders on every run, so no spec may run out of seats.
SEATS = 5000
FEE_INCOME_ACCOUNT_CODE = "4000"


class Command(BaseCommand):
    help = (
        "Seed transport's live-lane fixtures: a vehicle and routes in both e2e schools, the "
        "driver login's record, and the fee head riders are billed under. Run by seed_e2e_data."
    )

    @transaction.atomic
    def handle(self, *args, **options):
        tenant = Tenant.objects.get(slug=E2E_TENANT_SLUG)
        with tenant_context(tenant.id):
            self._ensure_route(
                tenant,
                E2E_TRANSPORT_ROUTE,
                vehicle=self._ensure_vehicle(tenant, E2E_TRANSPORT_VEHICLE),
                driver=self._ensure_driver(tenant),
            )
            self._ensure_route(tenant, E2E_TRANSPORT_SECOND_ROUTE)
            self._ensure_billing(tenant)

        # Its own rows, so a list that leaks shows more than one school's.
        other = Tenant.objects.get(slug=E2E_OTHER_TENANT_SLUG)
        with tenant_context(other.id):
            self._ensure_route(
                other,
                E2E_TRANSPORT_OTHER_ROUTE,
                vehicle=self._ensure_vehicle(other, E2E_TRANSPORT_OTHER_VEHICLE),
            )

        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded transport for '{tenant.slug}' and '{other.slug}'; "
                f"{E2E_DRIVER_EMAIL} drives '{E2E_TRANSPORT_ROUTE}'"
            )
        )

    def _ensure_vehicle(self, tenant: Tenant, registration_no: str) -> Vehicle:
        vehicle, _ = Vehicle.objects.alive().get_or_create(
            tenant=tenant,
            registration_no=registration_no,
            defaults={"vehicle_type": VehicleType.BUS, "capacity": SEATS},
        )
        return vehicle

    def _ensure_driver(self, tenant: Tenant) -> Driver:
        user = User.objects.get(tenant=tenant, email=E2E_DRIVER_EMAIL)
        staff, _ = Staff.objects.alive().get_or_create(
            tenant=tenant,
            user_id=user.pk,
            defaults={
                "employee_number": E2E_DRIVER_EMPLOYEE_NUMBER,
                "first_name": E2E_DRIVER_NAME[0],
                "last_name": E2E_DRIVER_NAME[1],
                "staff_type": StaffType.NON_TEACHING,
                "employment_status": EmploymentStatus.ACTIVE,
                "campus": Campus.objects.get(code=E2E_CAMPUS_CODE),
                "joining_date": date(2026, 1, 1),
                "phone": E2E_DRIVER_PHONE,
            },
        )
        driver, _ = Driver.objects.alive().get_or_create(
            tenant=tenant,
            staff=staff,
            defaults={"license_no": "E2E-LICENCE-1", "license_expiry": date(2099, 12, 31)},
        )
        return driver

    def _ensure_route(
        self,
        tenant: Tenant,
        name: str,
        *,
        vehicle: Vehicle | None = None,
        driver: Driver | None = None,
    ) -> None:
        """A route for every campus, because each spec builds its own, with one priced stop."""
        route, _ = Route.objects.alive().get_or_create(
            tenant=tenant, name=name, defaults={"vehicle": vehicle, "driver": driver}
        )
        RouteStop.objects.alive().get_or_create(
            tenant=tenant,
            route=route,
            name=E2E_TRANSPORT_STOP,
            defaults={
                "sequence": 1,
                "pickup_time": time(7, 10),
                "drop_time": time(14, 20),
                "fee_amount": E2E_TRANSPORT_FEE,
            },
        )

    def _ensure_billing(self, tenant: Tenant) -> None:
        accounts = ensure_system_accounts(tenant_id=tenant.id)
        head, _ = FeeHead.objects.alive().get_or_create(
            tenant=tenant,
            code=E2E_TRANSPORT_FEE_HEAD_CODE,
            defaults={
                "name": "E2E Transport Fee",
                "category": FeeHeadCategory.TRANSPORT,
                "ledger_account": accounts[FEE_INCOME_ACCOUNT_CODE],
            },
        )
        # The first run also sets the first month to bill; later ones keep it.
        update_transport_settings(
            tenant_id=tenant.id,
            changes={"fee_head_id": head.pk},
            actor_id=User.objects.get(tenant=tenant, email=E2E_ADMIN_EMAIL).pk,
            may_change_approval=False,
        )
