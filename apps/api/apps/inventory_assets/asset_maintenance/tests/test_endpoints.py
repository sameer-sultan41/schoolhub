"""Tests for `/asset-maintenance`: scheduling, the status path and who may do what."""

from __future__ import annotations

import datetime
import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.fees_finance.tests.factories import ExpenseFactory
from apps.inventory_assets.asset_maintenance.services import open_fault_report
from apps.inventory_assets.asset_maintenance.tests.base import (
    CREATE,
    UPDATE,
    VIEW,
    MaintenanceTestCase,
)
from apps.inventory_assets.models import (
    AssetAssignment,
    AssetMaintenance,
    AssetStatus,
    MaintenanceStatus,
    MaintenanceType,
    SupplierStatus,
)
from apps.inventory_assets.tests.base import ASSET_MAINTENANCE_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    assignment,
    authenticate,
    campus,
    disable_feature,
    disposed_asset,
    expense_category,
    finished_repair,
    grant,
    grant_default_role,
    maintenance,
    repair_in_progress,
    supplier,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ScheduleTests(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE, UPDATE)

    def test_a_record_is_scheduled_and_audited(self) -> None:
        row, workshop = asset(self.tenant), supplier(self.tenant, name="Lens Lab")

        response = self.schedule(
            row,
            description="Lamp flickers",
            scheduled_on=str(self.tomorrow),
            supplier_id=str(workshop.pk),
            cost="1500.00",
        )

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        expected = {
            "asset_id": str(row.pk),
            "asset_tag": row.asset_tag,
            "status": "scheduled",
            "supplier_name": "Lens Lab",
            "cost": "1500.00",
            "payment_method": None,
            "expense_status": None,
        }
        self.assertEqual({key: data[key] for key in expected}, expected)
        with tenant_context(self.tenant.id):
            record = AssetMaintenance.objects.get(pk=data["id"])
        self.assertEqual(record.created_by, self.user.pk)
        self.assertEqual(self.audit_entry("create", record).after["description"], "Lamp flickers")
        # Scheduling alone leaves the asset usable.
        self.assert_asset_status(row, "in_store")

    def test_a_scheduled_record_does_not_block_assigning(self) -> None:
        self.allow("inventory.asset.view", "inventory.asset.assign")
        record = maintenance(self.tenant)
        holder = assignment(self.tenant).staff

        response = self.assign(record.asset, staff_id=str(holder.pk))

        self.assertEqual(response.status_code, 201, response.content)

    def test_an_asset_that_left_the_register_gets_no_maintenance(self) -> None:
        for row in (disposed_asset(self.tenant), asset(self.tenant, status=AssetStatus.LOST)):
            with self.subTest(row.status):
                self.assert_refused(self.schedule(row), "asset_id")
                record = maintenance(self.tenant, asset=row)
                self.assert_refused(self.move(record, "start"), "status")
                self.assert_asset_status(row, row.status)
        self.assertEqual(self.schedule(asset(self.tenant)).status_code, 201)

    def test_an_unknown_asset_or_supplier_is_refused(self) -> None:
        row = asset(self.tenant)
        closed = supplier(self.tenant, status=SupplierStatus.INACTIVE)

        self.assert_refused(self.schedule(row, asset_id=str(uuid.uuid4())), "asset_id")
        for supplier_id in (uuid.uuid4(), closed.pk):
            self.assert_refused(self.schedule(row, supplier_id=str(supplier_id)), "supplier_id")
        self.assertEqual(self.schedule(row).status_code, 201)

    def test_an_edit_is_audited_and_keeps_an_inactive_supplier(self) -> None:
        closed = supplier(self.tenant, status=SupplierStatus.INACTIVE)
        record = maintenance(self.tenant, supplier=closed)

        response = self.edit(record, description="Fan is loud", supplier_id=str(closed.pk))

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.stored_record(record).description, "Fan is loud")
        entry = self.audit_entry("update", record)
        self.assertEqual(
            (entry.before["description"], entry.after["description"]), ("", "Fan is loud")
        )

    def test_the_asset_status_and_report_cannot_be_written(self) -> None:
        record = maintenance(self.tenant)

        self.assert_refused(self.edit(record, asset_id=str(asset(self.tenant).pk)), "asset_id")
        response = self.edit(
            record,
            asset_id=str(record.asset_id),
            status="completed",
            reported_by=str(uuid.uuid4()),
            fault_description="Forged",
        )

        self.assertEqual(response.status_code, 200, response.content)
        stored = self.stored_record(record)
        self.assertEqual(
            (stored.status, stored.reported_by, stored.fault_description), ("scheduled", None, "")
        )

    def test_a_canceled_record_is_not_edited(self) -> None:
        record = maintenance(self.tenant)
        self.assertEqual(self.edit(record, description="Before").status_code, 200)
        self.moved(record, "cancel")

        self.assert_refused(self.edit(record, description="After"), "status")

        self.assertEqual(self.stored_record(record).description, "Before")


class StatusTests(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE, UPDATE, "inventory.asset.view", "inventory.asset.assign")

    def fault_report(self, row) -> AssetMaintenance:
        """An open fault report on ``row``, as its holder's request leaves it."""
        with tenant_context(self.tenant.id):
            return open_fault_report(row, description="Dead screen", reported_by=uuid.uuid4())

    def test_start_moves_the_asset_to_under_maintenance(self) -> None:
        record = maintenance(self.tenant)

        data = self.moved(record, "start")

        self.assertEqual(data["status"], "in_progress")
        self.assertIsNotNone(data["started_at"])
        self.assert_asset_status(record.asset, "under_maintenance")
        entry = self.audit_entry("start", record.asset)
        self.assertEqual(
            (entry.before["status"], entry.after["status"]), ("in_store", "under_maintenance")
        )

    def test_complete_returns_an_assigned_asset_to_its_holder(self) -> None:
        held = assignment(self.tenant)
        record = maintenance(self.tenant, asset=held.asset)
        self.moved(record, "start")
        self.assert_asset_status(held.asset, "under_maintenance")

        data = self.moved(record, "complete")

        self.assertEqual((data["status"], data["performed_on"]), ("completed", str(self.today)))
        self.assertEqual(data["completed_by"], str(self.user.pk))
        self.assertIsNotNone(data["finished_at"])
        self.assert_asset_status(held.asset, "assigned")
        self.assertEqual(self.audit_entry("complete", held.asset).after["status"], "assigned")

    def test_return_during_repair_stays_under_maintenance_then_goes_to_store(self) -> None:
        held = assignment(self.tenant)
        record = maintenance(self.tenant, asset=held.asset)
        self.moved(record, "start")

        self.assertEqual(self.give_back(held).status_code, 200)
        self.assert_asset_status(held.asset, "under_maintenance")
        self.moved(record, "complete")

        self.assert_asset_status(held.asset, "in_store")

    def test_two_open_repairs_keep_the_asset_out_of_service_until_both_end(self) -> None:
        for last in ("complete", "cancel"):
            with self.subTest(last):
                row = asset(self.tenant)
                first, second = (maintenance(self.tenant, asset=row) for _ in range(2))
                self.moved(first, "start")
                self.moved(second, "start")

                self.moved(first, "complete")
                self.assert_asset_status(row, "under_maintenance")
                self.moved(second, last)

                self.assert_asset_status(row, "in_store")

    def test_cancel_of_a_repair_in_progress_restores_the_asset(self) -> None:
        held = assignment(self.tenant)
        for row, expected in ((asset(self.tenant), "in_store"), (held.asset, "assigned")):
            with self.subTest(expected):
                record = maintenance(self.tenant, asset=row)
                self.moved(record, "start")

                self.assertEqual(self.moved(record, "cancel")["status"], "canceled")

                self.assert_asset_status(row, expected)

    def test_canceling_a_scheduled_record_leaves_a_running_repair_alone(self) -> None:
        running = repair_in_progress(self.tenant)
        planned = maintenance(self.tenant, asset=running.asset)

        self.moved(planned, "cancel")

        self.assert_asset_status(running.asset, "under_maintenance")

    def test_cancel_of_a_scheduled_fault_report_frees_the_asset(self) -> None:
        held, returned = (self.fault_report(assignment(self.tenant).asset) for _ in range(2))
        with tenant_context(self.tenant.id):
            back = AssetAssignment.objects.get(asset=returned.asset)
        self.assertEqual(self.give_back(back).status_code, 200)
        for record, expected in ((held, "assigned"), (returned, "in_store")):
            with self.subTest(expected):
                self.assert_asset_status(record.asset, "under_maintenance")

                self.moved(record, "cancel")

                self.assert_asset_status(record.asset, expected)
                entry = self.audit_entry("cancel", record.asset)
                self.assertEqual(entry.after["status"], expected)

    def test_cancel_of_an_ordinary_scheduled_record_leaves_the_asset_untouched(self) -> None:
        reported = self.fault_report(asset(self.tenant)).asset
        # No open record explains this status, so only a needless release would change it.
        unexplained = asset(self.tenant, status=AssetStatus.UNDER_MAINTENANCE)
        for name, row in (("fault reported", reported), ("no other record", unexplained)):
            with self.subTest(name):
                self.moved(maintenance(self.tenant, asset=row), "cancel")

                self.assert_asset_status(row, "under_maintenance")

    def test_an_open_fault_report_outlasts_other_work_on_the_asset(self) -> None:
        for last in ("complete", "cancel"):
            with self.subTest(last):
                row = self.fault_report(asset(self.tenant)).asset
                service = maintenance(self.tenant, asset=row)
                self.moved(service, "start")

                self.moved(service, last)

                self.assert_asset_status(row, "under_maintenance")

    def test_an_action_out_of_order_is_refused(self) -> None:
        allowed = {
            "scheduled": {"start", "cancel"},
            "in_progress": {"complete", "cancel"},
            "completed": set(),
            "canceled": set(),
        }
        for status, accepted in allowed.items():
            for action in ("start", "complete", "cancel"):
                with self.subTest(status, action=action):
                    make = finished_repair if status == "completed" else maintenance
                    record = make(self.tenant, status=status)
                    response = self.move(record, action)
                    if action in accepted:
                        self.assertEqual(response.status_code, 200, response.content)
                    else:
                        self.assert_refused(response, "status")
                        self.assertEqual(self.stored_record(record).status, status)

    def test_next_due_must_follow_performed_date(self) -> None:
        for days, accepted in ((-1, False), (0, False), (1, True)):
            due = str(self.yesterday + datetime.timedelta(days=days))
            with self.subTest(days, request="complete"):
                record = repair_in_progress(self.tenant)
                response = self.move(
                    record, "complete", performed_on=str(self.yesterday), next_due_on=due
                )
                if accepted:
                    self.assertEqual(response.status_code, 200, response.content)
                else:
                    self.assert_refused(response, "next_due_on")
                    self.assert_asset_status(record.asset, "under_maintenance")
            with self.subTest(days, request="edit"):
                done = finished_repair(self.tenant, performed_on=self.yesterday)
                response = self.edit(done, next_due_on=due)
                self.assertEqual(response.status_code, 200 if accepted else 422, response.content)

    def test_a_due_date_already_on_the_record_is_checked_at_completion(self) -> None:
        record = repair_in_progress(self.tenant, next_due_on=self.yesterday)

        self.assert_refused(self.move(record, "complete"), "next_due_on")
        self.moved(record, "complete", next_due_on=str(self.tomorrow))

    def test_performed_date_belongs_to_a_completed_record_and_is_not_future(self) -> None:
        planned, running = maintenance(self.tenant), repair_in_progress(self.tenant)
        done = finished_repair(self.tenant)
        today, tomorrow = str(self.today), str(self.tomorrow)

        self.assert_refused(self.schedule(planned.asset, performed_on=today), "performed_on")
        self.assert_refused(self.edit(planned, performed_on=today), "performed_on")
        self.assert_refused(self.move(running, "complete", performed_on=tomorrow), "performed_on")
        self.assert_refused(self.edit(done, performed_on=tomorrow), "performed_on")
        self.assert_refused(self.edit(done, performed_on=None), "performed_on")
        self.assertEqual(self.edit(done, performed_on=today).status_code, 200)


class ListTests(MaintenanceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def listed(self, **params) -> list[str]:
        response = self.client.get(ASSET_MAINTENANCE_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["id"] for row in response.json()["data"]]

    def test_filters(self) -> None:
        workshop = supplier(self.tenant)
        wanted = repair_in_progress(
            self.tenant,
            maintenance_type=MaintenanceType.CALIBRATION,
            supplier=workshop,
            next_due_on=self.today,
        )
        maintenance(self.tenant, next_due_on=self.tomorrow)

        self.assertEqual(len(self.listed()), 2)
        for params in (
            {"asset_id": wanted.asset_id},
            {"status": MaintenanceStatus.IN_PROGRESS},
            {"maintenance_type": MaintenanceType.CALIBRATION},
            {"campus_id": wanted.asset.campus_id},
            {"supplier_id": workshop.pk},
            {"next_due_before": self.tomorrow},
            {"search": wanted.asset.asset_tag},
        ):
            with self.subTest(params):
                self.assertEqual(self.listed(**params), [str(wanted.pk)])

    def test_ordering_by_next_due(self) -> None:
        later = maintenance(self.tenant, next_due_on=self.tomorrow)
        sooner = maintenance(self.tenant, next_due_on=self.today)

        self.assertEqual(self.listed(ordering="next_due_on"), [str(sooner.pk), str(later.pk)])
        self.assertEqual(self.listed(ordering="-next_due_on"), [str(later.pk), str(sooner.pk)])


class AccessTests(MaintenanceTestCase):
    def requests(self, row) -> list[int]:
        """List, create, edit and every action but `:post-expense`, in one life of a record."""
        create = self.schedule(row)
        record = maintenance(self.tenant, asset=row)
        return [
            self.client.get(ASSET_MAINTENANCE_URL).status_code,
            create.status_code,
            self.edit(record, description="Checked").status_code,
            self.move(record, "start").status_code,
            self.move(record, "complete").status_code,
            self.move(record, "cancel").status_code,
            self.move(record, "post-expense").status_code,
        ]

    def test_each_key_opens_its_own_requests(self) -> None:
        row = asset(self.tenant)
        self.assertEqual(self.requests(row), [403] * 7)
        self.allow(VIEW)
        self.assertEqual(self.requests(row), [200] + [403] * 6)
        self.allow(CREATE)
        self.assertEqual(self.requests(row), [200, 201] + [403] * 5)
        self.allow(UPDATE)
        # A completed record cannot be canceled, and one without a cost has nothing to post.
        self.assertEqual(self.requests(row), [200, 201, 200, 200, 200, 422, 422])

    def test_default_roles(self) -> None:
        for slug, accepted in (("store_keeper", True), ("teacher", False)):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)

                expected = [200, 201, 200, 200, 200, 422, 422] if accepted else [403] * 7
                self.assertEqual(self.requests(asset(self.tenant)), expected)

    def test_the_module_flag_gates_the_routes(self) -> None:
        self.allow(VIEW)
        self.assertEqual(self.client.get(ASSET_MAINTENANCE_URL).status_code, 200)
        disable_feature(self.tenant, "module.inventory")

        response = self.client.get(ASSET_MAINTENANCE_URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_a_record_is_not_deleted(self) -> None:
        self.allow_everything()
        record = maintenance(self.tenant)

        response = self.client.delete(f"{ASSET_MAINTENANCE_URL}/{record.pk}")

        self.assertEqual(response.status_code, 405, response.content)

    def test_a_record_on_a_campus_out_of_scope_is_404(self) -> None:
        keys = (VIEW, CREATE, UPDATE)
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        own = asset(self.tenant, campus=self.campus)
        elsewhere = asset(self.tenant, campus=campus(self.tenant))
        mine, other = (maintenance(self.tenant, asset=row) for row in (own, elsewhere))

        listed = self.client.get(ASSET_MAINTENANCE_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        for action in ("start", "complete", "cancel", "post-expense"):
            self.assertEqual(self.move(other, action).status_code, 404)
        self.assertEqual(self.edit(other, description="x").status_code, 404)
        self.assertEqual(self.edit(mine, description="x").status_code, 200)
        self.assertEqual(self.move(mine, "start").status_code, 200)

        refused, unknown = self.schedule(elsewhere), self.schedule(own, asset_id=str(uuid.uuid4()))
        self.assert_refused(refused, "asset_id")
        self.assertEqual(refused.json()["error"]["details"], unknown.json()["error"]["details"])
        self.assertEqual(self.schedule(own).status_code, 201)


class QueryCountTests(MaintenanceTestCase):
    def test_list_query_count_is_constant(self) -> None:
        self.allow(VIEW)

        def add_row() -> None:
            """A record with its own asset, supplier and expense."""
            category = expense_category(self.tenant)
            with tenant_context(self.tenant.id):
                expense = ExpenseFactory(tenant=self.tenant, expense_category=category)
            finished_repair(self.tenant, supplier=supplier(self.tenant), expense=expense)

        def count(rows: int) -> int:
            with CaptureQueriesContext(connection) as queries:
                response = self.client.get(ASSET_MAINTENANCE_URL)
            data = response.json()["data"]
            self.assertEqual(len(data), rows)
            # An empty relation costs no query, so it would hide a missing join.
            for field in ("asset_tag", "supplier_name", "expense_status"):
                self.assertNotIn(None, [row[field] for row in data], field)
            for field in ("asset_id", "supplier_id", "expense_id"):
                self.assertEqual(len({row[field] for row in data}), rows, field)
            return len(queries)

        add_row()
        count(1)  # Fills the permission and feature caches.
        one = count(1)
        for _ in range(3):
            add_row()

        self.assertEqual(count(4), one)
