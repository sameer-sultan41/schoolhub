"""`/vehicles`: the fleet register (transport.md §5.1, §11)."""

from __future__ import annotations

import datetime
from unittest import mock

from django.db import IntegrityError, transaction
from rest_framework import status

from apps.transport.models import Vehicle, VehicleStatus
from apps.transport.tests.base import TransportAPITestCase
from apps.transport.tests.factories import (
    CampusFactory,
    FileFactory,
    TenantFactory,
    UserFactory,
    VehicleFactory,
    authenticate,
    enable_feature,
    grant,
)
from apps.transport.uploads import VEHICLE_DOCUMENT
from apps.transport.vehicles import services
from apps.transport.vehicles.viewset import VehicleViewSet
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VEHICLES = "/api/v1/vehicles"
VIEW = "transport.vehicle.view"
CREATE = "transport.vehicle.create"
UPDATE = "transport.vehicle.update"
RETIRE = "transport.vehicle.delete"
ALL_KEYS = (VIEW, CREATE, UPDATE, RETIRE)


class VehicleTestCase(TransportAPITestCase):
    def vehicle(self, *, tenant=None, **fields) -> Vehicle:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return VehicleFactory(tenant=tenant, **fields)

    def campus(self, **fields):
        with tenant_context(self.tenant.id):
            return CampusFactory(tenant=self.tenant, **fields)

    def document(self, **fields):
        with tenant_context(self.tenant.id):
            return FileFactory(
                tenant=self.tenant,
                **{"purpose": VEHICLE_DOCUMENT.key, "created_by": self.user.pk, **fields},
            )

    def reload(self, vehicle: Vehicle) -> Vehicle:
        with tenant_context(self.tenant.id):
            return Vehicle.objects.get(pk=vehicle.pk)

    def create(self, **fields):
        body = {"registration_no": "LEA 1234", "vehicle_type": "bus", "capacity": 40, **fields}
        return self.client.post(VEHICLES, body, format="json")

    def patch(self, vehicle: Vehicle, **fields):
        return self.client.patch(f"{VEHICLES}/{vehicle.pk}", fields, format="json")

    def listed(self, **params) -> set[str]:
        response = self.client.get(VEHICLES, params)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return {row["id"] for row in response.json()["data"]}


class VehicleTests(VehicleTestCase):
    def test_each_write_needs_its_own_key(self) -> None:
        vehicle = self.vehicle()
        writes = {
            CREATE: self.create,
            UPDATE: lambda: self.patch(vehicle, capacity=10),
            RETIRE: lambda: self.client.post(f"{VEHICLES}/{vehicle.pk}:retire"),
        }

        for key, write in writes.items():
            with self.subTest(key=key):
                user = UserFactory(tenant=self.tenant)
                authenticate(self.client, user)
                grant(user, *(other for other in ALL_KEYS if other != key))
                self.assertEqual(write().status_code, status.HTTP_403_FORBIDDEN)

                grant(user, key)
                self.assertIn(write().status_code, (status.HTTP_200_OK, status.HTTP_201_CREATED))

    def test_create_records_the_school_and_an_audit_row(self) -> None:
        self.allow(*ALL_KEYS)

        response = self.create()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual((data["status"], data["ownership"]), ("active", "owned"))
        with tenant_context(self.tenant.id):
            self.assertTrue(Vehicle.objects.filter(pk=data["id"]).exists())
        self.assertTrue(AuditLog.objects.filter(resource_id=data["id"], action="create").exists())

    def test_registration_no_unique_per_tenant_ignoring_case_and_spaces(self) -> None:
        self.allow(*ALL_KEYS)
        self.vehicle(registration_no="LEA 1234")
        other = self.vehicle(registration_no="LEB 9")
        self.vehicle(tenant=TenantFactory(), registration_no="KHI 1")

        self.assertEqual(
            self.create(registration_no="lea1234").status_code, status.HTTP_409_CONFLICT
        )
        self.assertEqual(
            self.patch(other, registration_no="Lea 12 34").status_code, status.HTTP_409_CONFLICT
        )
        self.assertEqual(self.create(registration_no="KHI 1").status_code, status.HTTP_201_CREATED)

    def test_the_database_refuses_a_duplicate_the_service_check_missed(self) -> None:
        self.vehicle(registration_no="LEA 1234")

        with self.assertRaises(IntegrityError), transaction.atomic():
            self.vehicle(registration_no="lea1234")

    def test_a_vehicle_keeps_its_own_registration_on_edit(self) -> None:
        self.allow(*ALL_KEYS)
        vehicle = self.vehicle(registration_no="LEA 1234")

        response = self.patch(vehicle, registration_no="LEA 12 34", capacity=30)
        retyped = self.patch(vehicle, registration_no="lea1234")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(retyped.status_code, status.HTTP_200_OK, retyped.json())

    def test_capacity_must_be_positive(self) -> None:
        self.allow(*ALL_KEYS)

        for capacity in (0, -1):
            with self.subTest(capacity=capacity):
                response = self.create(capacity=capacity)

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.field_errors(response), {"capacity"})

    def test_retire_is_audited_and_final(self) -> None:
        self.allow(*ALL_KEYS)
        vehicle = self.vehicle()

        retired = self.client.post(f"{VEHICLES}/{vehicle.pk}:retire")
        again = self.client.post(f"{VEHICLES}/{vehicle.pk}:retire")

        self.assertEqual(retired.status_code, status.HTTP_200_OK, retired.json())
        self.assertEqual(retired.json()["data"]["status"], "retired")
        self.assertEqual(again.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        rows = AuditLog.objects.filter(resource_id=vehicle.pk, action="retire")
        self.assertEqual(rows.count(), 1)

    def test_a_retired_vehicles_plate_can_be_registered_again(self) -> None:
        self.allow(*ALL_KEYS)
        vehicle = self.vehicle(registration_no="LEA 1234")
        self.client.post(f"{VEHICLES}/{vehicle.pk}:retire")

        response = self.create(registration_no="LEA 1234")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_retired_vehicle_cannot_be_edited(self) -> None:
        self.allow(*ALL_KEYS)
        vehicle = self.vehicle(status=VehicleStatus.RETIRED)

        response = self.patch(vehicle, capacity=10)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.reload(vehicle).capacity, 40)

    def test_status_is_not_writable_by_patch(self) -> None:
        self.allow(*ALL_KEYS)
        vehicle = self.vehicle()

        self.patch(vehicle, status="retired")

        self.assertEqual(self.reload(vehicle).status, VehicleStatus.ACTIVE)

    def test_filter_insurance_expiry_lte(self) -> None:
        self.allow(VIEW)
        due = self.vehicle(insurance_expiry=datetime.date(2026, 1, 31))
        self.vehicle(insurance_expiry=datetime.date(2026, 2, 1))
        self.vehicle(insurance_expiry=None)

        self.assertEqual(self.listed(insurance_expiry__lte="2026-01-31"), {str(due.pk)})

    def test_a_new_expiry_date_clears_only_its_own_alert_stage(self) -> None:
        self.allow(*ALL_KEYS)
        day = datetime.date(2026, 1, 31)
        vehicle = self.vehicle(
            insurance_expiry=day,
            insurance_alert_stage=30,
            fitness_expiry=day,
            fitness_alert_stage=7,
        )

        self.patch(vehicle, insurance_expiry="2026-01-31")
        self.assertEqual(self.reload(vehicle).insurance_alert_stage, 30)

        self.patch(vehicle, insurance_expiry="2027-01-31")
        updated = self.reload(vehicle)
        self.assertIsNone(updated.insurance_alert_stage)
        self.assertEqual(updated.fitness_alert_stage, 7)


class VehicleDocumentTests(VehicleTestCase):
    def test_cannot_attach_another_users_or_purpose_file(self) -> None:
        self.allow(*ALL_KEYS)
        vehicle = self.vehicle()
        theirs = self.document(created_by=UserFactory(tenant=self.tenant).pk)
        wrong_purpose = self.document(purpose="hr.leave-attachment")

        for file in (theirs, wrong_purpose):
            for field in ("registration_file_id", "insurance_file_id"):
                with self.subTest(purpose=file.purpose, field=field):
                    response = self.patch(vehicle, **{field: str(file.pk)})

                    self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                    self.assertEqual(self.field_errors(response), {field})

    def test_a_colleagues_attached_document_survives_an_edit(self) -> None:
        self.allow(*ALL_KEYS)
        theirs = self.document(created_by=UserFactory(tenant=self.tenant).pk)
        vehicle = self.vehicle(registration_file=theirs)

        response = self.patch(vehicle, registration_file_id=str(theirs.pk), capacity=12)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_each_document_downloads_from_its_own_route(self) -> None:
        self.allow(VIEW)
        vehicle = self.vehicle(registration_file=self.document())

        found = self.client.get(f"{VEHICLES}/{vehicle.pk}/registration-file:download")
        missing = self.client.get(f"{VEHICLES}/{vehicle.pk}/insurance-file:download")

        self.assertEqual(found.status_code, status.HTTP_200_OK, found.json())
        self.assertTrue(found.json()["data"]["download_url"])
        self.assertEqual(missing.status_code, status.HTTP_404_NOT_FOUND)


class VehicleCampusScopeTests(VehicleTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.mine = self.campus()
        self.theirs = self.campus()
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.mine.pk)

    def test_campus_manager_sees_shared_vehicle_not_other_campus(self) -> None:
        own = self.vehicle(campus=self.mine)
        shared = self.vehicle(campus=None)
        hidden = self.vehicle(campus=self.theirs)

        self.assertEqual(self.listed(), {str(own.pk), str(shared.pk)})
        self.assertEqual(
            self.client.get(f"{VEHICLES}/{hidden.pk}").status_code, status.HTTP_404_NOT_FOUND
        )

    def test_campus_manager_cannot_create_for_other_campus(self) -> None:
        for campus_id in (str(self.theirs.pk), None):
            with self.subTest(campus_id=campus_id):
                response = self.create(campus_id=campus_id)

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.field_errors(response), {"campus_id"})
        self.assertEqual(
            self.create(campus_id=str(self.mine.pk)).status_code, status.HTTP_201_CREATED
        )

    def test_campus_manager_cannot_take_or_retire_a_shared_vehicle(self) -> None:
        shared = self.vehicle(campus=None)

        taken = self.patch(shared, campus_id=str(self.mine.pk))
        retired = self.client.post(f"{VEHICLES}/{shared.pk}:retire")

        self.assertEqual(taken.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(retired.status_code, status.HTTP_403_FORBIDDEN)
        after = self.reload(shared)
        self.assertEqual((after.campus_id, after.status), (None, VehicleStatus.ACTIVE))

    def test_the_campus_is_checked_on_the_locked_row(self) -> None:
        stale = self.vehicle(campus=self.mine)
        with tenant_context(self.tenant.id):
            Vehicle.objects.filter(pk=stale.pk).update(campus=self.theirs)
            checked = []
            services.retire_vehicle(
                vehicle=stale, actor_id=self.user.pk, assert_reach=checked.append
            )

        self.assertEqual(checked, [self.theirs.pk])

    def test_a_vehicle_moved_out_of_reach_meanwhile_is_404(self) -> None:
        moved = self.vehicle(campus=self.mine)
        found = VehicleViewSet.get_object

        def then_moved(view):
            row = found(view)
            Vehicle.objects.filter(pk=row.pk).update(campus=self.theirs)
            return row

        with mock.patch.object(VehicleViewSet, "get_object", then_moved):
            response = self.client.post(f"{VEHICLES}/{moved.pk}:retire")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.reload(moved).status, VehicleStatus.ACTIVE)

    def test_the_audit_entry_leaves_out_a_colleagues_change(self) -> None:
        found = VehicleViewSet.get_object

        def then_changed(view):
            row = found(view)
            Vehicle.objects.filter(pk=row.pk).update(capacity=30)
            return row

        edited, retired = (self.vehicle(campus=self.mine, capacity=40) for _ in range(2))
        with mock.patch.object(VehicleViewSet, "get_object", then_changed):
            self.patch(edited, make_model="Coaster")
            self.client.post(f"{VEHICLES}/{retired.pk}:retire")

        for vehicle, action in ((edited, "update"), (retired, "retire")):
            entry = AuditLog.objects.get(resource_id=vehicle.pk, action=action)
            self.assertEqual(entry.before["capacity"], 30)


class VehicleCrossTenantTests(VehicleTestCase):
    def test_cross_tenant_vehicle_is_404(self) -> None:
        self.allow(*ALL_KEYS)
        other = TenantFactory()
        enable_feature(other, "module.transport")
        foreign = self.vehicle(tenant=other)
        url = f"{VEHICLES}/{foreign.pk}"

        for response in (
            self.client.get(url),
            self.patch(foreign, capacity=1),
            self.client.post(f"{url}:retire"),
            self.client.get(f"{url}/registration-file:download"),
            self.client.get(f"{url}/insurance-file:download"),
        ):
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.listed(), set())

    def test_other_tenants_campus_and_file_are_refused(self) -> None:
        self.allow(*ALL_KEYS)
        other = TenantFactory()
        with tenant_context(other.id):
            campus = CampusFactory(tenant=other)
            file = FileFactory(tenant=other, purpose=VEHICLE_DOCUMENT.key, created_by=self.user.pk)

        for field, row in (("campus_id", campus), ("registration_file_id", file)):
            with self.subTest(field=field):
                response = self.create(**{field: str(row.pk)})

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.field_errors(response), {field})
