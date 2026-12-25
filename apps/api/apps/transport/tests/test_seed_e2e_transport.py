"""Tests for `seed_e2e_transport`: the fleet, the driver's record and the settings the live
specs read. Real Postgres via `TestCase`, because the command writes through `tenant_context`.
"""

from __future__ import annotations

from django.core.management import call_command
from django.test import TestCase

from apps.fees_finance.models import FeeHead, FeeHeadCategory
from apps.staff_management.models import Staff
from apps.transport.management.commands.seed_e2e_transport import (
    E2E_TRANSPORT_FEE,
    E2E_TRANSPORT_FEE_HEAD_CODE,
    E2E_TRANSPORT_OTHER_ROUTE,
    E2E_TRANSPORT_OTHER_VEHICLE,
    E2E_TRANSPORT_ROUTE,
    E2E_TRANSPORT_SECOND_ROUTE,
    E2E_TRANSPORT_STOP,
    E2E_TRANSPORT_VEHICLE,
)
from apps.transport.models import (
    Driver,
    Route,
    RouteStop,
    StudentTransportAssignment,
    Vehicle,
)
from apps.transport.settings.services import transport_settings, update_transport_settings
from apps.transport.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    enable_feature,
)
from core.rbac.management.commands.seed_e2e_data import (
    E2E_ADMIN_EMAIL,
    E2E_CAMPUS_CODE,
    E2E_DRIVER_EMAIL,
    E2E_OTHER_TENANT_SLUG,
    E2E_TENANT_SLUG,
)
from core.tenancy.context import tenant_context


class SeedE2ETransportTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        # What `seed_e2e_data` has made by the time it calls the command.
        self.tenant = TenantFactory(slug=E2E_TENANT_SLUG)
        self.other = TenantFactory(slug=E2E_OTHER_TENANT_SLUG)
        for tenant in (self.tenant, self.other):
            enable_feature(tenant, "module.transport")
            enable_feature(tenant, "module.fees_finance")
        self.admin = UserFactory(tenant=self.tenant, email=E2E_ADMIN_EMAIL)
        self.driver_user = UserFactory(tenant=self.tenant, email=E2E_DRIVER_EMAIL)
        with tenant_context(self.tenant.id):
            CampusFactory(tenant=self.tenant, code=E2E_CAMPUS_CODE)

    def seed(self) -> None:
        call_command("seed_e2e_transport")

    def test_the_driver_login_drives_one_of_the_two_routes(self) -> None:
        self.seed()

        with tenant_context(self.tenant.id):
            driven = Route.objects.filter(driver__staff__user_id=self.driver_user.pk)
            self.assertEqual([route.name for route in driven], [E2E_TRANSPORT_ROUTE])
            second = Route.objects.get(name=E2E_TRANSPORT_SECOND_ROUTE)
            self.assertIsNone(second.driver_id)

    def test_the_route_can_take_a_student_from_any_campus_and_has_a_price(self) -> None:
        self.seed()

        with tenant_context(self.tenant.id):
            route = Route.objects.select_related("vehicle").get(name=E2E_TRANSPORT_ROUTE)
            self.assertIsNone(route.campus_id)
            assert route.vehicle is not None
            self.assertEqual(route.vehicle.registration_no, E2E_TRANSPORT_VEHICLE)
            stop = RouteStop.objects.get(route=route, name=E2E_TRANSPORT_STOP)
            self.assertEqual(stop.fee_amount, E2E_TRANSPORT_FEE)
            self.assertIsNotNone(stop.pickup_time)

    def test_riders_are_billed_to_a_transport_head_and_none_is_seeded(self) -> None:
        self.seed()

        with tenant_context(self.tenant.id):
            head = FeeHead.objects.get(code=E2E_TRANSPORT_FEE_HEAD_CODE)
            self.assertEqual(head.category, FeeHeadCategory.TRANSPORT)
            config = transport_settings()
            self.assertEqual(config.fee_head_id, head.pk)
            self.assertEqual(config.billing_starts_on, self.tenant.local_date().replace(day=1))
            # A ride on a seeded student would add a line to the portal's seeded invoice.
            self.assertFalse(StudentTransportAssignment.objects.exists())

    def test_the_other_school_has_its_own_fleet(self) -> None:
        self.seed()

        with tenant_context(self.other.id):
            route = Route.objects.select_related("vehicle").get()
            assert route.vehicle is not None
            self.assertEqual(
                (route.name, route.vehicle.registration_no),
                (E2E_TRANSPORT_OTHER_ROUTE, E2E_TRANSPORT_OTHER_VEHICLE),
            )

    def test_is_idempotent_and_keeps_the_first_month_to_bill(self) -> None:
        self.seed()
        first_month = self.tenant.local_date().replace(year=2020, day=1)
        with tenant_context(self.tenant.id):
            update_transport_settings(
                tenant_id=self.tenant.pk,
                changes={"billing_starts_on": first_month},
                actor_id=self.admin.pk,
                may_change_approval=False,
            )
            before = self.rows()

        self.seed()

        with tenant_context(self.tenant.id):
            self.assertEqual(self.rows(), before)
            self.assertEqual(transport_settings().billing_starts_on, first_month)

    def rows(self) -> list[list]:
        return [
            sorted(model.objects.values_list("pk", flat=True))
            for model in (Vehicle, Driver, Route, RouteStop, FeeHead, Staff)
        ]
