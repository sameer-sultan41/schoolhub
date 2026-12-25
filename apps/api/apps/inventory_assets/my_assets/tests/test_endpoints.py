"""Tests for `/my-assets`: the caller's own items, and a fault reported on one."""

from __future__ import annotations

import datetime
import uuid
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.asset_maintenance.tests.base import MaintenanceTestCase
from apps.inventory_assets.models import AssetMaintenance, AssetStatus, MaintenanceType
from apps.inventory_assets.my_assets.serializers import MAX_FAULT_DESCRIPTION, MyAssetSerializer
from apps.inventory_assets.tests.base import MY_ASSETS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    asset_category,
    assignment,
    authenticate,
    campus,
    disable_feature,
    grant,
    grant_default_role,
    maintenance,
    repair_in_progress,
    returned_assignment,
    room,
    staff_member,
)
from apps.staff_management.models import Staff
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.rbac.roles import ALL_TENANT_ROLES, PORTAL_ROLES
from core.tenancy.context import tenant_context

VIEW, REPORT = "inventory.custody.view", "inventory.custody.report-fault"
KEEP = "inventory.maintenance.update"
NOTIFY = "apps.inventory_assets.my_assets.services.notify"


class MyAssetsTestCase(MaintenanceTestCase):
    """The caller is staff on ``self.campus``."""

    def setUp(self) -> None:
        super().setUp()
        self.me = staff_member(self.tenant, user_id=self.user.pk, campus=self.campus)

    def held(self, **fields):
        """An asset the caller holds."""
        row = asset(self.tenant, campus=self.campus, status=AssetStatus.ASSIGNED, **fields)
        return assignment(self.tenant, asset=row, staff=self.me).asset

    def listed(self, **params) -> list[dict]:
        response = self.client.get(MY_ASSETS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def listed_ids(self) -> list[str]:
        return [row["asset_id"] for row in self.listed()]

    def report(self, asset_id, **body):
        body = {"description": "Dead screen"} | body
        return self.client.post(f"{MY_ASSETS_URL}/{asset_id}:report-fault", body, format="json")

    def records_of(self, row) -> list[AssetMaintenance]:
        with tenant_context(self.tenant.id):
            return list(AssetMaintenance.objects.filter(asset=row).order_by("created_at"))


class ListTests(MyAssetsTestCase):
    def test_my_assets_lists_only_my_active_assignments(self) -> None:
        self.allow(VIEW)
        mine = self.held()
        returned_assignment(self.tenant, staff=self.me)
        assignment(self.tenant)

        self.assertEqual(self.listed_ids(), [str(mine.pk)])

    def test_a_role_scope_neither_widens_nor_hides_the_own_items(self) -> None:
        mine = self.held()
        assignment(self.tenant, asset=asset(self.tenant, campus=self.campus))
        elsewhere = campus(self.tenant)
        for scope, ref in (
            (RecordScope.ALL, None),
            (RecordScope.CAMPUS, elsewhere.pk),
            (RecordScope.ASSIGNED, None),
            (RecordScope.OWN, None),
        ):
            with self.subTest(scope):
                user = UserFactory(tenant=self.tenant)
                with tenant_context(self.tenant.id):
                    Staff.objects.filter(pk=self.me.pk).update(user_id=user.pk)
                grant(user, VIEW, scope=scope, scope_ref=ref)
                authenticate(self.client, user)

                self.assertEqual(self.listed_ids(), [str(mine.pk)])

    def test_a_keeper_sees_only_their_own(self) -> None:
        grant_default_role(self.user, "store_keeper")
        mine = self.held()
        assignment(self.tenant)

        self.assertEqual(self.listed_ids(), [str(mine.pk)])

    def test_an_asset_held_by_a_room_is_not_listed(self) -> None:
        self.allow(VIEW, REPORT)
        lab = room(self.tenant, campus=self.campus)
        row = asset(self.tenant, campus=self.campus, status=AssetStatus.ASSIGNED)
        assignment(self.tenant, asset=row, room=lab)

        self.assertEqual(self.listed(), [])
        self.assertEqual(self.report(row.pk).status_code, 404)

    def test_user_without_a_staff_record_gets_an_empty_list(self) -> None:
        user = UserFactory(tenant=self.tenant)
        self.allow(VIEW, REPORT, user=user)
        # Its holder has no account either: a missing one must not match.
        other = assignment(self.tenant)
        authenticate(self.client, user)

        self.assertEqual(self.listed(), [])
        self.assertEqual(self.report(other.asset_id).status_code, 404)

    def test_a_deleted_staff_record_holds_nothing(self) -> None:
        self.allow(VIEW, REPORT)
        row = self.held()
        self.assertEqual(self.listed_ids(), [str(row.pk)])
        with tenant_context(self.tenant.id):
            Staff.objects.filter(pk=self.me.pk).update(deleted_at=timezone.now())

        self.assertEqual(self.listed(), [])
        self.assertEqual(self.report(row.pk).status_code, 404)

    def test_a_row_shows_the_item_and_nothing_the_keeper_keeps(self) -> None:
        self.allow(VIEW)
        row = asset(
            self.tenant,
            campus=self.campus,
            status=AssetStatus.ASSIGNED,
            asset_category=asset_category(self.tenant, name="Laptops"),
            serial_no="SN-7",
        )
        due = datetime.date(2026, 6, 30)
        assignment(self.tenant, asset=row, staff=self.me, due_back_on=due)

        self.assertEqual(
            self.listed(),
            [
                {
                    "asset_id": str(row.pk),
                    "asset_tag": row.asset_tag,
                    "asset_name": row.name,
                    "category_name": "Laptops",
                    "serial_no": "SN-7",
                    "asset_status": "assigned",
                    "assigned_on": "2026-06-01",
                    "due_back_on": "2026-06-30",
                    "repair_status": None,
                }
            ],
        )

    def test_repair_status_names_the_record_that_keeps_the_asset_out(self) -> None:
        self.allow(VIEW)
        planned, reported, running = self.held(), self.held(), self.held()
        maintenance(self.tenant, asset=planned)
        for row in (reported, running):
            maintenance(self.tenant, asset=row, reported_by=self.user.pk)
        repair_in_progress(self.tenant, asset=running)

        self.assertEqual(
            {row["asset_id"]: row["repair_status"] for row in self.listed()},
            {
                str(planned.pk): None,
                str(reported.pk): "scheduled",
                str(running.pk): "in_progress",
            },
        )

    def test_a_row_read_without_its_repair_status_fails(self) -> None:
        row = assignment(self.tenant, staff=self.me)

        with tenant_context(self.tenant.id), self.assertRaisesRegex(KeyError, "repair_status"):
            _ = MyAssetSerializer(row).data

    def test_ordering_by_due_date(self) -> None:
        self.allow(VIEW)
        days = [datetime.date(2026, 7, day) for day in (2, 3, 1)]
        for day in days:
            assignment(self.tenant, staff=self.me, due_back_on=day)

        dates = [row["due_back_on"] for row in self.listed(ordering="due_back_on")]

        self.assertEqual(dates, [str(day) for day in sorted(days)])

    def test_list_query_count_is_constant(self) -> None:
        self.allow(VIEW)

        def add_row() -> None:
            """An item with its own category and an open fault report."""
            row = self.held(asset_category=asset_category(self.tenant))
            maintenance(self.tenant, asset=row, reported_by=self.user.pk)

        def count(rows: int) -> int:
            with CaptureQueriesContext(connection) as queries:
                data = self.listed()
            # An empty relation costs no query, so it would hide a missing join.
            self.assertEqual(len({row["category_name"] for row in data} - {None}), rows)
            self.assertEqual([row["repair_status"] for row in data], ["scheduled"] * rows)
            return len(queries)

        add_row()
        count(1)  # Fills the permission and feature caches.
        one = count(1)
        for _ in range(3):
            add_row()

        self.assertEqual(count(4), one)


class AccessTests(MyAssetsTestCase):
    def test_each_key_opens_its_own_request(self) -> None:
        row = self.held()
        self.assertEqual(self.client.get(MY_ASSETS_URL).status_code, 403)
        self.allow(VIEW)
        self.assertEqual(self.client.get(MY_ASSETS_URL).status_code, 200)
        self.assertEqual(self.report(row.pk).status_code, 403)
        self.allow(REPORT)
        self.assertEqual(self.report(row.pk).status_code, 201)

    def test_students_and_guardians_are_refused(self) -> None:
        # The holder's own account, so only the role can refuse it.
        for slug in PORTAL_ROLES:
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                holder = staff_member(self.tenant, user_id=user.pk, campus=self.campus)
                row = assignment(self.tenant, staff=holder).asset
                grant_default_role(user, slug)
                authenticate(self.client, user)

                self.assertEqual(self.client.get(MY_ASSETS_URL).status_code, 403)
                self.assertEqual(self.report(row.pk).status_code, 403)
                self.assertEqual(self.records_of(row), [])

    def test_every_staff_role_may_list_and_report(self) -> None:
        for slug in set(ALL_TENANT_ROLES) - set(PORTAL_ROLES):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                holder = staff_member(self.tenant, user_id=user.pk, campus=self.campus)
                row = assignment(self.tenant, staff=holder).asset
                grant_default_role(user, slug)
                authenticate(self.client, user)

                self.assertEqual(self.listed_ids(), [str(row.pk)])
                self.assertEqual(self.report(row.pk).status_code, 201)

    def test_the_module_flag_gates_the_routes(self) -> None:
        self.allow(VIEW, REPORT)
        row = self.held()
        self.assertEqual(self.client.get(MY_ASSETS_URL).status_code, 200)
        disable_feature(self.tenant, "module.inventory")

        for response in (self.client.get(MY_ASSETS_URL), self.report(row.pk)):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")


class ReportFaultTests(MyAssetsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, REPORT)

    def test_fault_creates_a_repair_and_flags_the_asset(self) -> None:
        row = self.held()

        response = self.report(row.pk, description="  Dead screen ")

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        self.assertEqual(
            (data["asset_id"], data["asset_status"], data["repair_status"]),
            (str(row.pk), "under_maintenance", "scheduled"),
        )
        (record,) = self.records_of(row)
        self.assertEqual(
            (record.maintenance_type, record.status, record.reported_by, record.fault_description),
            (MaintenanceType.REPAIR, "scheduled", self.user.pk, "Dead screen"),
        )
        self.assert_asset_status(row, "under_maintenance")
        entry = self.audit_entry("report_fault", record)
        self.assertEqual(entry.after["fault_description"], "Dead screen")
        entry = self.audit_entry("report_fault", row)
        self.assertEqual(
            (entry.before["status"], entry.after["status"]), ("assigned", "under_maintenance")
        )

    def test_the_keeper_repairs_a_reported_fault_with_the_usual_actions(self) -> None:
        row = self.held()
        self.assertEqual(self.report(row.pk).status_code, 201)
        (record,) = self.records_of(row)
        self.allow("inventory.maintenance.view", KEEP)

        self.moved(record, "start")
        self.assertEqual(self.listed()[0]["repair_status"], "in_progress")
        self.moved(record, "complete")

        (item,) = self.listed()
        self.assertEqual((item["asset_status"], item["repair_status"]), ("assigned", None))
        self.assertEqual(self.report(row.pk).status_code, 201)

    def test_fault_on_someone_elses_asset_is_404(self) -> None:
        other = assignment(self.tenant).asset

        refused, unknown = self.report(other.pk), self.report(uuid.uuid4())

        self.assertEqual((refused.status_code, unknown.status_code), (404, 404))
        self.assertEqual(refused.json()["error"]["message"], unknown.json()["error"]["message"])
        self.assertEqual(self.records_of(other), [])
        self.assert_asset_status(other, "assigned")

    def test_fault_on_a_returned_asset_is_404(self) -> None:
        row = returned_assignment(self.tenant, staff=self.me).asset

        self.assertEqual(self.report(row.pk).status_code, 404)

        self.assertEqual(self.records_of(row), [])
        self.assert_asset_status(row, "in_store")

    def test_second_report_while_one_is_open_is_refused(self) -> None:
        reported, running = self.held(), self.held()
        self.assertEqual(self.report(reported.pk).status_code, 201)
        repair_in_progress(self.tenant, asset=running)
        for name, row in (("reported", reported), ("in progress", running)):
            with self.subTest(name):
                self.assert_refused(self.report(row.pk), "asset_id")
                self.assertEqual(len(self.records_of(row)), 1)

    def test_an_ordinary_scheduled_record_does_not_block_a_report(self) -> None:
        row = self.held()
        maintenance(self.tenant, asset=row, maintenance_type=MaintenanceType.SERVICE)

        self.assertEqual(self.report(row.pk).status_code, 201)

        self.assertEqual(len(self.records_of(row)), 2)

    def test_a_blank_or_missing_description_is_refused(self) -> None:
        row = self.held()
        url = f"{MY_ASSETS_URL}/{row.pk}:report-fault"
        for body in ({"description": ""}, {"description": "   "}, {}):
            with self.subTest(body):
                response = self.client.post(url, body, format="json")

                self.assertEqual(response.status_code, 400, response.content)
                (detail,) = response.json()["error"]["details"]
                self.assertEqual(detail["field"], "description")
                self.assertTrue(detail["issue"])
        self.assertEqual(self.records_of(row), [])
        self.assert_asset_status(row, "assigned")

    def test_a_description_has_a_longest_length(self) -> None:
        row = self.held()

        refused = self.report(row.pk, description="x" * (MAX_FAULT_DESCRIPTION + 1))
        self.assertEqual(refused.status_code, 400, refused.content)
        self.assertEqual(self.field_errors(refused), {"description"})

        longest = self.report(row.pk, description="x" * MAX_FAULT_DESCRIPTION)
        self.assertEqual(longest.status_code, 201, longest.content)


class FaultNoticeTests(MyAssetsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, REPORT)

    def keeper(self, place=None):
        """A user who may update maintenance, everywhere or on campus ``place``."""
        user = UserFactory(tenant=self.tenant)
        scope = RecordScope.CAMPUS if place else RecordScope.ALL
        grant(user, KEEP, scope=scope, scope_ref=place.pk if place else None)
        return user

    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key="inventory.asset-fault"))

    def test_keepers_are_notified(self) -> None:
        here, everywhere = self.keeper(self.campus), self.keeper()
        self.keeper(campus(self.tenant))
        with tenant_context(self.tenant.id):
            Staff.objects.filter(pk=self.me.pk).update(first_name="Fatima")
        row = self.held()

        self.assertEqual(self.report(row.pk).status_code, 201)

        notices = self.notices()
        self.assertCountEqual([notice.user_id for notice in notices], [here.pk, everywhere.pk])
        (record,) = self.records_of(row)
        for notice in notices:
            self.assertEqual((notice.category, notice.source_id), ("inventory", record.pk))
            self.assertIn(row.asset_tag, notice.body)
            for private in ("Fatima", "Dead screen"):
                self.assertNotIn(private, notice.title + notice.body)

    def test_a_keeper_who_reports_is_not_told_and_the_report_needs_no_keeper(self) -> None:
        self.allow(KEEP)
        row = self.held()

        self.assertEqual(self.report(row.pk).status_code, 201)

        self.assertEqual(self.notices(), [])
        self.assert_asset_status(row, "under_maintenance")

    def test_a_failed_notice_does_not_undo_the_report(self) -> None:
        self.keeper()
        row = self.held()

        with mock.patch(NOTIFY, side_effect=RuntimeError("down")) as notify:
            response = self.report(row.pk)

        notify.assert_called_once()
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(len(self.records_of(row)), 1)
