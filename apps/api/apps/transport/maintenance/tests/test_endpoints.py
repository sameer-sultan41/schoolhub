"""`/vehicle-maintenance`: jobs, the vehicle's status, and the expense (transport.md §5.6, §11)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from functools import partial
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.fees_finance.models import Expense, ExpenseStatus
from apps.inventory_assets.models import SupplierStatus
from apps.inventory_assets.tests.factories import expense_category, supplier
from apps.transport.maintenance import services
from apps.transport.maintenance.services import add_months
from apps.transport.maintenance.viewset import VehicleMaintenanceViewSet
from apps.transport.models import (
    MaintenanceStatus,
    RouteStatus,
    Vehicle,
    VehicleMaintenance,
    VehicleStatus,
)
from apps.transport.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    VehicleFactory,
    VehicleMaintenanceFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from apps.transport.tests.route_base import ROUTES, VEHICLE_VIEW, RouteTestCase, locked_tables
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

JOBS = "/api/v1/vehicle-maintenance"
CATEGORIES = f"{JOBS}/expense-categories"
VIEW = "transport.maintenance.view"
CREATE = "transport.maintenance.create"
UPDATE = "transport.maintenance.update"
RETIRE = "transport.vehicle.delete"
KEYS = (VIEW, CREATE, UPDATE, VEHICLE_VIEW)
DAY = datetime.timedelta(days=1)
UNPROCESSABLE = status.HTTP_422_UNPROCESSABLE_ENTITY


class MaintenanceTestCase(RouteTestCase):
    def job(self, *, tenant=None, vehicle=None, **fields) -> VehicleMaintenance:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return VehicleMaintenanceFactory(
                tenant=tenant, vehicle=vehicle or VehicleFactory(tenant=tenant), **fields
            )

    def done(self, vehicle: Vehicle, on: datetime.date, km: int) -> VehicleMaintenance:
        return self.job(
            vehicle=vehicle,
            status=MaintenanceStatus.COMPLETED,
            performed_on=on,
            odometer_km=km,
        )

    def create(self, vehicle: Vehicle, **fields):
        body = {"vehicle_id": str(vehicle.pk), "maintenance_type": "service", **fields}
        return self.client.post(JOBS, body, format="json")

    def patch(self, job: VehicleMaintenance, **fields):
        return self.client.patch(f"{JOBS}/{job.pk}", fields, format="json")

    def start(self, job: VehicleMaintenance, **body):
        return self.client.post(f"{JOBS}/{job.pk}:start", body, format="json")

    def cancel(self, job: VehicleMaintenance):
        return self.client.post(f"{JOBS}/{job.pk}:cancel")

    def complete(self, job: VehicleMaintenance, *, key: str | None = None, **body):
        return self.client.post(
            f"{JOBS}/{job.pk}:complete",
            body,
            format="json",
            headers={"Idempotency-Key": key or str(uuid.uuid4())},
        )

    def correct(self, job: VehicleMaintenance, km: int):
        return self.client.post(
            f"{JOBS}/{job.pk}:correct-odometer", {"odometer_km": km}, format="json"
        )

    def retire(self, vehicle: Vehicle):
        return self.client.post(f"/api/v1/vehicles/{vehicle.pk}:retire")

    def assert_refused(self, response, *fields: str) -> None:
        self.assertEqual(response.status_code, UNPROCESSABLE, response.json())
        self.assertEqual(self.field_errors(response), set(fields))

    def assert_ok(self, response) -> dict:
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["data"]


class MaintenanceJobTests(MaintenanceTestCase):
    def test_each_write_needs_its_own_key(self) -> None:
        vehicle = self.vehicle()
        writes = (
            (CREATE, lambda: self.create(vehicle)),
            (UPDATE, lambda: self.patch(self.job(), description="Brakes")),
            (UPDATE, lambda: self.start(self.job())),
            (UPDATE, lambda: self.complete(self.job())),
            (UPDATE, lambda: self.correct(self.done(self.vehicle(), self.today, 9), 10)),
            (UPDATE, lambda: self.cancel(self.job())),
        )

        for index, (key, write) in enumerate(writes):
            with self.subTest(key=key, index=index):
                user = UserFactory(tenant=self.tenant)
                authenticate(self.client, user)
                grant(user, *(other for other in KEYS if other != key))
                self.assertEqual(write().status_code, status.HTTP_403_FORBIDDEN)

                grant(user, key)
                self.assertIn(write().status_code, (status.HTTP_200_OK, status.HTTP_201_CREATED))

    def test_a_new_job_is_scheduled_and_leaves_the_vehicle_active(self) -> None:
        self.allow(*KEYS)
        vehicle = self.vehicle()

        response = self.create(vehicle, scheduled_on="2027-01-05", status="completed", cost="5")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual((data["status"], data["cost"]), ("scheduled", None))
        self.assertIsNone(data["payment_method"])
        self.assertEqual(data["vehicle_registration_no"], vehicle.registration_no)
        self.assertEqual(self.reload(vehicle).status, VehicleStatus.ACTIVE)
        self.assertTrue(AuditLog.objects.filter(resource_id=data["id"], action="create").exists())

    def test_retired_vehicle_refuses_new_job(self) -> None:
        self.allow(*KEYS)

        self.assert_refused(self.create(self.vehicle(status=VehicleStatus.RETIRED)), "vehicle_id")

    def test_a_job_never_moves_to_another_vehicle(self) -> None:
        self.allow(*KEYS)
        job = self.job()

        moved = self.patch(job, vehicle_id=str(self.vehicle().pk))
        kept = self.patch(job, vehicle_id=str(job.vehicle_id), description="Brakes")

        self.assertEqual(moved.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(moved), {"vehicle_id"})
        self.assertEqual(self.assert_ok(kept)["description"], "Brakes")

    def test_filters(self) -> None:
        self.allow(VIEW)
        due = self.done(self.vehicle(campus=self.campus), self.today, 10)
        with tenant_context(self.tenant.id):
            VehicleMaintenance.objects.filter(pk=due.pk).update(next_due_on=self.today)
        self.job()

        for params in (
            {"vehicle_id": str(due.vehicle_id)},
            {"campus_id": str(self.campus.pk)},
            {"status": "completed"},
            {"due_by": self.today.isoformat()},
            {"performed_on__gte": self.today.isoformat()},
        ):
            with self.subTest(params=params):
                self.assertEqual(self.listed(JOBS, **params), [str(due.pk)])
        self.assertEqual(self.listed(JOBS, due_by=(self.today - DAY).isoformat()), [])

    def test_due_by_leaves_out_work_done_again_and_retired_vehicles(self) -> None:
        self.allow(VIEW)
        bus, retired = self.vehicle(), self.vehicle(status=VehicleStatus.RETIRED)
        older = self.done(bus, self.today - 180 * DAY, 10)
        newer = self.done(bus, self.today - DAY, 20)
        gone = self.done(retired, self.today - 180 * DAY, 10)
        with tenant_context(self.tenant.id):
            rows = VehicleMaintenance.objects
            rows.filter(pk__in=[older.pk, gone.pk]).update(next_due_on=self.today)
            rows.filter(pk=newer.pk).update(next_due_on=self.today + 180 * DAY)

        self.assertEqual(self.listed(JOBS, due_by=self.today.isoformat()), [])
        later = (self.today + 180 * DAY).isoformat()
        self.assertEqual(self.listed(JOBS, due_by=later), [str(newer.pk)])


class VehicleStatusTests(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS, RETIRE)

    def test_start_makes_its_routes_uncovered(self) -> None:
        self.allow("transport.route.view", "transport.route.update")
        vehicle = self.vehicle()
        route = self.route(vehicle=vehicle, driver=self.driver(), status=RouteStatus.ACTIVE)
        url = f"{ROUTES}/{route.pk}"
        self.assertEqual(self.client.get(url).json()["data"]["uncovered_reasons"], [])

        started = self.assert_ok(self.start(self.job(vehicle=vehicle)))

        self.assertEqual(started["down_from"], self.today.isoformat())
        self.assertEqual(self.reload(vehicle).status, VehicleStatus.IN_MAINTENANCE)
        self.assertEqual(
            self.client.get(url).json()["data"]["uncovered_reasons"], ["vehicle_in_maintenance"]
        )

    def test_vehicle_stays_down_while_second_job_open(self) -> None:
        vehicle = self.vehicle()
        brakes, tires = self.job(vehicle=vehicle), self.job(vehicle=vehicle)
        self.start(brakes)
        self.start(tires)

        self.assert_ok(self.complete(brakes))
        self.assertEqual(self.reload(vehicle).status, VehicleStatus.IN_MAINTENANCE)

        canceled = self.assert_ok(self.cancel(tires))
        self.assertEqual(self.reload(vehicle).status, VehicleStatus.ACTIVE)
        self.assertEqual(canceled["down_until"], self.today.isoformat())

    def test_only_a_scheduled_job_starts_and_a_finished_one_is_final(self) -> None:
        job = self.job()
        self.assert_ok(self.start(job))
        self.assert_refused(self.start(job), "status")
        self.assert_ok(self.cancel(job))

        for name, write in (
            ("start", self.start),
            ("complete", self.complete),
            ("cancel", self.cancel),
            ("patch", lambda row: self.patch(row, description="Late")),
        ):
            with self.subTest(write=name):
                self.assert_refused(write(job), "status")

    def test_retiring_cancels_scheduled_work_and_is_refused_while_work_is_in_progress(self) -> None:
        vehicle = self.vehicle()
        planned, running = self.job(vehicle=vehicle), self.job(vehicle=vehicle)
        elsewhere = self.job()
        self.start(running)

        self.assert_refused(self.retire(vehicle), "non_field")
        self.assertEqual(self.reload(planned).status, MaintenanceStatus.SCHEDULED)

        self.cancel(running)
        self.assert_ok(self.retire(vehicle))

        self.assertEqual(self.reload(vehicle).status, VehicleStatus.RETIRED)
        self.assertEqual(self.reload(planned).status, MaintenanceStatus.CANCELED)
        self.assertEqual(self.reload(elsewhere).status, MaintenanceStatus.SCHEDULED)
        self.assertTrue(AuditLog.objects.filter(resource_id=planned.pk, action="cancel").exists())

    def test_a_start_that_waited_for_a_retirement_is_refused(self) -> None:
        job = self.job()
        found = VehicleMaintenanceViewSet.get_object

        def then_retired(view):
            row = found(view)
            Vehicle.objects.filter(pk=row.vehicle_id).update(status=VehicleStatus.RETIRED)
            VehicleMaintenance.objects.filter(pk=row.pk).update(status=MaintenanceStatus.CANCELED)
            return row

        with mock.patch.object(VehicleMaintenanceViewSet, "get_object", then_retired):
            response = self.start(job)

        self.assert_refused(response, "status")

    def test_every_write_locks_the_vehicle(self) -> None:
        vehicle = self.vehicle()
        for name, write in (
            ("create", lambda: self.create(vehicle)),
            ("patch", lambda: self.patch(self.job(vehicle=vehicle), description="x")),
            ("start", lambda: self.start(self.job(vehicle=vehicle))),
            ("complete", lambda: self.complete(self.job(vehicle=vehicle))),
            ("cancel", lambda: self.cancel(self.job(vehicle=vehicle))),
        ):
            with self.subTest(write=name), CaptureQueriesContext(connection) as captured:
                write()
            locks = [
                query["sql"]
                for query in captured.captured_queries
                if "FOR NO KEY UPDATE" in query["sql"]
            ]
            self.assertTrue(locks, name)
            for lock in locks:
                self.assertIn('FROM "vehicles"', lock)

    def test_before_is_the_job_as_it_was_when_locked(self) -> None:
        """Another request changed it after this one loaded it."""
        lock = services.lock_vehicle
        for action, send in (
            ("update", lambda job: self.patch(job, scheduled_on="2027-01-05")),
            ("start", self.start),
            ("complete", self.complete),
            ("cancel", self.cancel),
        ):
            job = self.job(description="Oil")

            def after_another(*args, job=job):
                VehicleMaintenance.objects.filter(pk=job.pk).update(description="Brakes")
                return lock(*args)

            with (
                self.subTest(action),
                mock.patch.object(services, "lock_vehicle", side_effect=after_another),
            ):
                self.assert_ok(send(job))

                with tenant_context(self.tenant.id):
                    entry = AuditLog.objects.get(action=action, resource_id=job.pk)
                self.assertEqual(entry.before["description"], "Brakes")


class CompletionTests(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)
        self.category = expense_category(self.tenant)

    def costed(self, **overrides) -> dict:
        return {
            "cost": "900.00",
            "tax_amount": "100.00",
            "payment_method": "cash",
            "expense_category_id": str(self.category.pk),
            **overrides,
        }

    def expenses(self) -> list[Expense]:
        with tenant_context(self.tenant.id):
            return list(Expense.objects.all())

    def configure(self, category_id) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant,
                defaults={"transport": {"default_expense_category_id": str(category_id)}},
            )

    def test_complete_requires_idempotency_key(self) -> None:
        job = self.job()

        response = self.client.post(f"{JOBS}/{job.pk}:complete", self.costed(), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_required")
        self.assertEqual(self.reload(job).status, MaintenanceStatus.SCHEDULED)
        self.assertEqual(self.expenses(), [])

    def test_same_key_replays_one_expense(self) -> None:
        job = self.job()

        first = self.complete(job, key="k-1", **self.costed())
        second = self.complete(job, key="k-1", **self.costed())

        self.assert_ok(first)
        self.assertEqual(second.json()["data"], first.json()["data"])
        self.assertEqual(second.status_code, first.status_code)
        self.assertEqual(len(self.expenses()), 1)

    def test_second_complete_with_new_key_is_refused(self) -> None:
        job = self.job()
        self.assert_ok(self.complete(job, **self.costed()))

        self.assert_refused(self.complete(job, **self.costed(cost="950.00")), "status")

        (expense,) = self.expenses()
        self.assertEqual(expense.amount, Decimal("900.00"))

    def test_expense_is_submitted_not_approved(self) -> None:
        enable_feature(self.tenant, "module.inventory")
        workshop = supplier(self.tenant, name="Ali Motors")
        vehicle = self.vehicle(campus=self.campus, registration_no="LEA 7")
        job = self.job(vehicle=vehicle, supplier=workshop, description="Brake pads")
        worked_on = self.today - DAY

        data = self.assert_ok(
            self.complete(job, performed_on=worked_on.isoformat(), **self.costed())
        )

        (expense,) = self.expenses()
        self.assertEqual(data["expense_id"], str(expense.pk))
        self.assertEqual(data["payment_method"], "cash")
        self.assertEqual(expense.status, ExpenseStatus.SUBMITTED)
        self.assertEqual(expense.submitted_by, self.user.pk)
        self.assertEqual((expense.amount, expense.tax_amount), (Decimal("900"), Decimal("100")))
        self.assertEqual(expense.expense_category_id, self.category.pk)
        self.assertEqual((expense.source_module, expense.source_reference), ("transport", job.pk))
        self.assertEqual(expense.campus_id, self.campus.pk)
        self.assertEqual(expense.vendor_name, "Ali Motors")
        self.assertEqual(expense.expense_date, worked_on)
        self.assertIn("LEA 7", expense.description)
        self.assertIn("Brake pads", expense.description)

    def test_completes_without_expense_when_finance_off(self) -> None:
        disable_feature(self.tenant, "module.fees_finance")
        job = self.job()

        response = self.complete(job, cost="900.00")

        data = self.assert_ok(response)
        self.assertEqual((data["cost"], data["expense_id"]), ("900.00", None))
        self.assertIn("not sent", response.json()["meta"]["message"])
        self.assertEqual(self.expenses(), [])

    def test_zero_cost_posts_no_expense(self) -> None:
        for body in ({}, {"cost": "0.00"}):
            with self.subTest(body=body):
                data = self.assert_ok(self.complete(self.job(), **body))
                self.assertEqual((data["status"], data["expense_id"]), ("completed", None))
        self.assertEqual(self.expenses(), [])

    def test_missing_category_is_a_field_error(self) -> None:
        job = self.job()

        self.assert_refused(
            self.complete(job, cost="900.00"),
            "expense_category_id",
            "payment_method",
            "tax_amount",
        )
        self.assertEqual(self.reload(job).status, MaintenanceStatus.SCHEDULED)

    def test_the_category_defaults_from_the_settings(self) -> None:
        self.configure(self.category.pk)
        body = self.costed()
        del body["expense_category_id"]

        data = self.assert_ok(self.complete(self.job(), **body))

        self.assertEqual(data["expense_category_id"], str(self.category.pk))
        (expense,) = self.expenses()
        self.assertEqual(expense.expense_category_id, self.category.pk)

    def test_finances_refusal_names_this_forms_field_and_changes_nothing(self) -> None:
        inactive = expense_category(self.tenant, is_active=False)
        job = self.job()

        self.assert_refused(
            self.complete(job, **self.costed(expense_category_id=str(inactive.pk))),
            "expense_category_id",
        )
        self.assert_refused(
            self.complete(job, **self.costed(payment_method="online_gateway")), "payment_method"
        )
        self.assertEqual(self.reload(job).status, MaintenanceStatus.SCHEDULED)

    def test_other_tenants_category_is_refused(self) -> None:
        foreign = expense_category(TenantFactory())
        job = self.job()

        response = self.complete(job, **self.costed(expense_category_id=str(foreign.pk)))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(response), {"expense_category_id"})
        self.assertEqual(self.reload(job).status, MaintenanceStatus.SCHEDULED)

    def test_tax_without_a_cost_is_refused(self) -> None:
        self.assert_refused(self.complete(self.job(), tax_amount="10.00"), "cost")

    def test_repeat_months_sets_next_due(self) -> None:
        job = self.job(repeat_months=6)

        data = self.assert_ok(self.complete(job, performed_on="2026-01-31"))

        self.assertEqual(data["next_due_on"], "2026-07-31")
        self.assertIsNone(self.assert_ok(self.complete(self.job()))["next_due_on"])

    def test_a_shorter_month_ends_the_step_on_its_last_day(self) -> None:
        day = datetime.date
        for start, months, expected in (
            (day(2026, 1, 31), 1, day(2026, 2, 28)),
            (day(2028, 1, 31), 1, day(2028, 2, 29)),
            (day(2026, 11, 30), 1, day(2026, 12, 30)),
            (day(2026, 12, 15), 1, day(2027, 1, 15)),
            (day(2026, 12, 31), 12, day(2027, 12, 31)),
        ):
            with self.subTest(start=start, months=months):
                self.assertEqual(add_months(start, months), expected)

    def test_odometer_cannot_go_below_last_reading(self) -> None:
        vehicle = self.vehicle()
        self.done(vehicle, self.today - 10 * DAY, 5000)
        self.done(self.vehicle(), self.today - 10 * DAY, 9000)

        self.assert_refused(
            self.complete(self.job(vehicle=vehicle), odometer_km=4999), "odometer_km"
        )
        self.assert_ok(self.complete(self.job(vehicle=vehicle), odometer_km=5000))

    def test_a_late_entry_fits_between_the_readings_around_it(self) -> None:
        vehicle = self.vehicle()
        self.done(vehicle, self.today - 10 * DAY, 5000)
        self.done(vehicle, self.today, 7000)
        between = (self.today - 5 * DAY).isoformat()

        self.assert_refused(
            self.complete(self.job(vehicle=vehicle), odometer_km=7001, performed_on=between),
            "odometer_km",
        )
        self.assert_ok(
            self.complete(self.job(vehicle=vehicle), odometer_km=6000, performed_on=between)
        )

    def test_a_mistyped_reading_is_corrected_and_audited(self) -> None:
        vehicle = self.vehicle()
        self.done(vehicle, self.today - 10 * DAY, 5000)
        wrong = self.done(vehicle, self.today - 5 * DAY, 60_000)
        true = self.job(vehicle=vehicle)
        self.assert_refused(self.complete(true, odometer_km=6500), "odometer_km")

        body = self.assert_ok(self.correct(wrong, 6000))

        self.assertEqual((body["odometer_km"], body["status"]), (6000, "completed"))
        self.assert_ok(self.complete(true, odometer_km=6500))
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(action="correct_odometer", resource_id=wrong.pk)
        self.assertEqual((entry.before["odometer_km"], entry.after["odometer_km"]), (60_000, 6000))

    def test_a_correction_audits_the_reading_it_replaced(self) -> None:
        """Another correction landed between reading the job and locking its vehicle."""
        job = self.done(self.vehicle(), self.today, 60_000)
        lock = services.lock_vehicle

        def after_another(*args):
            VehicleMaintenance.objects.filter(pk=job.pk).update(odometer_km=6100)
            return lock(*args)

        with mock.patch.object(services, "lock_vehicle", side_effect=after_another):
            self.assert_ok(self.correct(job, 6000))

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(action="correct_odometer", resource_id=job.pk)
        self.assertEqual((entry.before["odometer_km"], entry.after["odometer_km"]), (6100, 6000))

    def test_a_correction_must_fit_the_days_around_it(self) -> None:
        vehicle = self.vehicle()
        self.done(vehicle, self.today - 10 * DAY, 5000)
        job = self.done(vehicle, self.today - 5 * DAY, 6000)
        # Nothing says which of two jobs on one day came first.
        self.done(vehicle, self.today - 5 * DAY, 6050)
        self.done(vehicle, self.today, 7000)

        for km in (4999, 7001):
            with self.subTest(km=km):
                self.assert_refused(self.correct(job, km), "odometer_km")
        self.assert_ok(self.correct(job, 6040))

    def test_only_completed_work_is_corrected_and_its_expense_stays(self) -> None:
        for job in (self.job(), self.job(status=MaintenanceStatus.CANCELED)):
            with self.subTest(status=job.status):
                self.assert_refused(self.correct(job, 5000), "status")
        done = self.job()
        before = self.assert_ok(self.complete(done, odometer_km=9, **self.costed()))

        after = self.assert_ok(self.correct(done, 9000))

        changed = {key for key in before if before[key] != after[key]}
        self.assertEqual(changed, {"odometer_km", "updated_at"})
        self.assertEqual(len(self.expenses()), 1)

    def test_a_correction_locks_the_vehicle(self) -> None:
        job = self.done(self.vehicle(), self.today, 5000)

        with CaptureQueriesContext(connection) as captured:
            self.assert_ok(self.correct(job, 5100))

        self.assertEqual(locked_tables(captured)[:1], ["vehicles"])

    def test_days_off_the_road(self) -> None:
        job = self.job()
        first, last = self.today - 4 * DAY, self.today - 2 * DAY
        self.assert_ok(self.start(job, down_from=first.isoformat()))

        data = self.assert_ok(self.complete(job, performed_on=last.isoformat()))

        self.assertEqual((data["down_from"], data["down_until"]), (str(first), str(last)))
        # A repair written up afterwards took the vehicle off the road only if it says so.
        self.assertIsNone(self.assert_ok(self.complete(self.job()))["down_until"])

    def test_impossible_dates_are_refused(self) -> None:
        today, before = self.today.isoformat(), (self.today - DAY).isoformat()
        tomorrow = (self.today + DAY).isoformat()

        for field, body in (
            ("performed_on", {"performed_on": tomorrow}),
            ("down_from", {"down_from": tomorrow}),
            ("down_from", {"down_until": today}),
            ("down_until", {"down_from": today, "down_until": before}),
        ):
            with self.subTest(body=body):
                self.assert_refused(self.complete(self.job(), **body), field)
        self.assert_refused(self.start(self.job(), down_from=tomorrow), "down_from")


class WorkshopTests(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)

    def test_supplier_refused_when_inventory_off(self) -> None:
        workshop = supplier(self.tenant)
        vehicle = self.vehicle()

        self.assert_refused(self.create(vehicle, supplier_id=str(workshop.pk)), "supplier_id")

        enable_feature(self.tenant, "module.inventory")
        response = self.create(vehicle, supplier_id=str(workshop.pk))
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["supplier_name"], workshop.name)

    def test_only_this_schools_active_supplier_can_be_named(self) -> None:
        enable_feature(self.tenant, "module.inventory")
        inactive = supplier(self.tenant, status=SupplierStatus.INACTIVE)
        foreign = supplier(TenantFactory())

        for refused in (inactive, foreign):
            self.assert_refused(
                self.create(self.vehicle(), supplier_id=str(refused.pk)), "supplier_id"
            )
            self.assert_refused(self.patch(self.job(), supplier_id=str(refused.pk)), "supplier_id")

    def test_the_workshop_is_hidden_and_kept_while_inventory_is_off(self) -> None:
        workshop = supplier(self.tenant, name="Ali Motors")
        job = self.job(supplier=workshop)
        hidden = (None, None)

        read = self.assert_ok(self.client.get(f"{JOBS}/{job.pk}"))
        (listed,) = self.client.get(JOBS).json()["data"]
        # The form sends back the null it was shown.
        edited = self.assert_ok(self.patch(job, supplier_id=None, description="Brakes"))

        for body in (read, listed, edited):
            self.assertEqual((body["supplier_id"], body["supplier_name"]), hidden)
        enable_feature(self.tenant, "module.inventory")
        body = self.assert_ok(self.client.get(f"{JOBS}/{job.pk}"))
        self.assertEqual((body["supplier_name"], body["description"]), ("Ali Motors", "Brakes"))
        self.assertIsNone(self.assert_ok(self.patch(job, supplier_id=None))["supplier_id"])

    def test_the_workshop_already_named_survives_an_edit(self) -> None:
        enable_feature(self.tenant, "module.inventory")
        workshop = supplier(self.tenant, status=SupplierStatus.INACTIVE)
        job = self.job(supplier=workshop)

        response = self.patch(job, supplier_id=str(workshop.pk), description="Brakes")

        self.assertEqual(self.assert_ok(response)["supplier_id"], str(workshop.pk))


class MaintenanceScopeTests(MaintenanceTestCase):
    def test_campus_manager_sees_shared_jobs_but_writes_only_on_the_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        own = self.job(vehicle=self.vehicle(campus=self.campus))
        shared = self.job(vehicle=self.vehicle(campus=None))
        hidden = self.job(vehicle=self.vehicle(campus=elsewhere))

        self.assertCountEqual(self.listed(JOBS), [str(own.pk), str(shared.pk)])
        self.assertEqual(self.start(own).status_code, status.HTTP_200_OK)
        correct = partial(self.correct, km=5)
        for write in (self.start, self.complete, self.cancel, correct):
            self.assertEqual(write(shared).status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(write(hidden).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.create(shared.vehicle).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.create(hidden.vehicle).status_code, status.HTTP_400_BAD_REQUEST)

    def test_cross_tenant_maintenance_is_404(self) -> None:
        self.allow(*KEYS)
        other = TenantFactory()
        enable_feature(other, "module.transport")
        foreign = self.job(tenant=other)

        for response in (
            self.client.get(f"{JOBS}/{foreign.pk}"),
            self.patch(foreign, description="x"),
            self.start(foreign),
            self.complete(foreign),
            self.cancel(foreign),
            self.correct(foreign, 5),
        ):
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.listed(JOBS), [])
        self.assertEqual(self.create(foreign.vehicle).status_code, status.HTTP_400_BAD_REQUEST)


class ExpenseCategoryOptionTests(MaintenanceTestCase):
    def test_it_lists_only_this_schools_active_categories(self) -> None:
        category = expense_category(self.tenant, name="Vehicle repairs")
        expense_category(self.tenant, is_active=False)
        expense_category(TenantFactory())
        self.assertEqual(self.client.get(CATEGORIES).status_code, status.HTTP_403_FORBIDDEN)
        self.allow(VIEW)

        response = self.client.get(CATEGORIES)

        self.assertEqual(
            self.assert_ok(response),
            [{"id": str(category.pk), "code": category.code, "name": "Vehicle repairs"}],
        )
        self.assertIs(response.json()["meta"]["finance_enabled"], True)

    def test_an_empty_list_says_whether_finance_is_off(self) -> None:
        self.allow(VIEW)
        expense_category(self.tenant, is_active=False)

        response = self.client.get(CATEGORIES)
        self.assertEqual(self.assert_ok(response), [])
        self.assertIs(response.json()["meta"]["finance_enabled"], True)

        expense_category(self.tenant)
        disable_feature(self.tenant, "module.fees_finance")
        response = self.client.get(CATEGORIES)
        self.assertEqual(self.assert_ok(response), [])
        self.assertIs(response.json()["meta"]["finance_enabled"], False)
