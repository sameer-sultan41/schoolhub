"""The daily task: one digest per campus or holder, once per date (inventory-assets.md §12)."""

from __future__ import annotations

import datetime
import re
from unittest.mock import patch

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.daily_notices import send_daily_notices
from apps.inventory_assets.models import (
    Asset,
    AssetAssignment,
    AssetMaintenance,
    AssetStatus,
    MaintenanceStatus,
    MaintenanceType,
)
from apps.inventory_assets.tasks import inventory_daily_notices
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    asset,
    assignment,
    campus,
    disable_feature,
    disposed_asset,
    enable_feature,
    finished_repair,
    grant,
    maintenance,
    returned_assignment,
    room,
    staff_member,
)
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

WARRANTY = "inventory.asset-warranty-expiry"
OVERDUE = "inventory.asset-overdue-return"
MAINTENANCE = "inventory.asset-maintenance-due"


class DailyNoticesTestCase(TestCase):
    # The key whose holders at the campus get the notice under test.
    keeper_key = ""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        enable_feature(self.tenant, "module.inventory")
        self.campus = campus(self.tenant)
        self.today = self.tenant.local_date()
        self.keeper = self.keeper_of(self.campus)

    def keeper_of(self, place):
        user = UserFactory(tenant=place.tenant)
        grant(user, self.keeper_key, scope=RecordScope.CAMPUS, scope_ref=place.pk)
        return user

    def day(self, days: int) -> datetime.date:
        return self.today + datetime.timedelta(days=days)

    def notices(self, event_key: str, tenant=None) -> list[Notification]:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return list(Notification.objects.filter(event_key=event_key).order_by("created_at"))

    def told(self, event_key: str) -> list:
        return [notice.user_id for notice in self.notices(event_key)]

    def change(self, row, **fields) -> None:
        with tenant_context(self.tenant.id):
            type(row).objects.filter(pk=row.pk).update(**fields)


class WarrantyNoticeTests(DailyNoticesTestCase):
    keeper_key = "inventory.asset.view"

    def ending(self, days: int, **fields) -> Asset:
        values = {"campus": self.campus, "warranty_expiry": self.day(days)} | fields
        return asset(self.tenant, **values)

    def test_warranty_notice_is_sent_once_at_30_days(self) -> None:
        due = self.ending(30)

        inventory_daily_notices()
        inventory_daily_notices()

        (notice,) = self.notices(WARRANTY)
        self.assertEqual(notice.user_id, self.keeper.pk)
        self.assertIn(due.asset_tag, notice.body)

    def test_only_a_date_from_today_to_30_days_ahead_is_due(self) -> None:
        # A run that missed the 30th day still tells it on the 29th.
        for days, sent in ((31, 0), (29, 1), (0, 1), (-1, 0)):
            with self.subTest(days=days):
                before = len(self.notices(WARRANTY))
                self.ending(days)
                inventory_daily_notices()
                self.assertEqual(len(self.notices(WARRANTY)) - before, sent)

    def test_a_changed_warranty_date_is_told_again(self) -> None:
        due = self.ending(10)
        inventory_daily_notices()

        self.change(due, warranty_expiry=self.day(20))
        inventory_daily_notices()

        self.assertEqual(len(self.notices(WARRANTY)), 2)

    def test_disposed_and_lost_assets_are_left_out(self) -> None:
        gone = [
            disposed_asset(self.tenant, campus=self.campus, warranty_expiry=self.day(5)),
            self.ending(5, status=AssetStatus.LOST),
        ]
        kept = self.ending(5, status=AssetStatus.UNDER_MAINTENANCE)

        inventory_daily_notices()

        (notice,) = self.notices(WARRANTY)
        self.assertIn(kept.asset_tag, notice.body)
        for row in gone:
            self.assertNotIn(row.asset_tag, notice.body)

    def test_many_assets_give_one_digest_of_ten_tags(self) -> None:
        for number in range(12):
            self.ending(5, asset_tag=f"LAP-{number:02d}")

        inventory_daily_notices()

        (notice,) = self.notices(WARRANTY)
        self.assertIn("12 (LAP-00, ", notice.body)
        self.assertIn("LAP-09 and 2 more", notice.body)
        self.assertNotIn("LAP-10", notice.body)

    def test_a_keeper_is_told_of_their_own_campus_only(self) -> None:
        other = campus(self.tenant)
        other_keeper = self.keeper_of(other)
        mine, theirs = self.ending(5), self.ending(5, campus=other)

        inventory_daily_notices()

        bodies = {notice.user_id: notice.body for notice in self.notices(WARRANTY)}
        self.assertEqual(set(bodies), {self.keeper.pk, other_keeper.pk})
        self.assertIn(mine.asset_tag, bodies[self.keeper.pk])
        self.assertNotIn(theirs.asset_tag, bodies[self.keeper.pk])

    def test_a_campus_with_nobody_to_tell_is_told_once_there_is_somebody(self) -> None:
        unkept = campus(self.tenant)
        self.ending(5, campus=unkept)
        inventory_daily_notices()
        self.assertEqual(self.notices(WARRANTY), [])

        keeper = self.keeper_of(unkept)
        inventory_daily_notices()

        self.assertEqual(self.told(WARRANTY), [keeper.pk])


class OverdueReturnNoticeTests(DailyNoticesTestCase):
    keeper_key = "inventory.asset.assign"

    def out(self, *, days: int = -1, place=None, **fields) -> AssetAssignment:
        lent = asset(self.tenant, campus=place or self.campus, status=AssetStatus.ASSIGNED)
        return assignment(self.tenant, asset=lent, due_back_on=self.day(days), **fields)

    def holder(self, **user_fields):
        user = UserFactory(tenant=self.tenant, **user_fields)
        return user, staff_member(self.tenant, campus=self.campus, user_id=user.pk)

    def test_overdue_return_notice_goes_to_holder_and_keepers(self) -> None:
        user, staff = self.holder()
        rows = [self.out(staff=staff), self.out(staff=staff)]

        inventory_daily_notices()
        inventory_daily_notices()

        self.assertCountEqual(self.told(OVERDUE), [user.pk, self.keeper.pk])
        for notice in self.notices(OVERDUE):
            for row in rows:
                self.assertIn(row.asset.asset_tag, notice.body)

    def test_each_holder_is_told_of_their_own_items_only(self) -> None:
        (first, first_staff), (second, second_staff) = self.holder(), self.holder()
        mine, theirs = self.out(staff=first_staff), self.out(staff=second_staff)

        inventory_daily_notices()

        bodies = {notice.user_id: notice.body for notice in self.notices(OVERDUE)}
        self.assertIn(mine.asset.asset_tag, bodies[first.pk])
        self.assertNotIn(theirs.asset.asset_tag, bodies[first.pk])
        self.assertIn(theirs.asset.asset_tag, bodies[second.pk])

    def test_a_room_or_a_holder_without_a_live_account_tells_keepers_only(self) -> None:
        _, left = self.holder(is_active=False)
        self.out(room=room(self.tenant, campus=self.campus))
        self.out(staff=staff_member(self.tenant, campus=self.campus))
        self.out(staff=left)

        inventory_daily_notices()

        self.assertEqual(self.told(OVERDUE), [self.keeper.pk])

    def test_an_item_due_today_or_already_returned_is_not_overdue(self) -> None:
        self.out(days=0)
        lent = asset(self.tenant, campus=self.campus)
        returned_assignment(self.tenant, asset=lent, due_back_on=self.day(-1))
        inventory_daily_notices()
        self.assertEqual(self.notices(OVERDUE), [])

        self.out(days=-1)
        inventory_daily_notices()
        self.assertEqual(len(self.notices(OVERDUE)), 1)

    def test_a_new_due_date_that_passes_is_told_again(self) -> None:
        row = self.out(days=-5)
        inventory_daily_notices()

        self.change(row, due_back_on=self.day(-1))
        inventory_daily_notices()

        self.assertEqual(self.told(OVERDUE), [self.keeper.pk, self.keeper.pk])

    def test_a_return_with_nobody_to_tell_is_told_once_there_is_somebody(self) -> None:
        unkept = campus(self.tenant)
        self.out(place=unkept, room=room(self.tenant, campus=unkept))
        inventory_daily_notices()
        self.assertEqual(self.notices(OVERDUE), [])

        keeper = self.keeper_of(unkept)
        inventory_daily_notices()

        self.assertEqual(self.told(OVERDUE), [keeper.pk])

    def test_today_is_the_schools_own_date(self) -> None:
        # 26 hours apart, so the two schools never share a date.
        behind = TenantFactory(timezone="Etc/GMT+12")
        ahead = TenantFactory(timezone="Etc/GMT-14")
        due = behind.local_date()
        for school in (behind, ahead):
            enable_feature(school, "module.inventory")
            place = campus(school)
            self.keeper_of(place)
            lent = asset(school, campus=place, status=AssetStatus.ASSIGNED)
            assignment(school, asset=lent, due_back_on=due)

        inventory_daily_notices()

        self.assertEqual(len(self.notices(OVERDUE, behind)), 0)
        self.assertEqual(len(self.notices(OVERDUE, ahead)), 1)


class MaintenanceDueNoticeTests(DailyNoticesTestCase):
    keeper_key = "inventory.maintenance.update"

    def serviced(self, *, due_in: int = 0, row: Asset | None = None, **fields) -> AssetMaintenance:
        row = row or asset(self.tenant, campus=self.campus)
        return finished_repair(self.tenant, asset=row, next_due_on=self.day(due_in), **fields)

    def test_maintenance_due_is_told_once_from_its_date(self) -> None:
        early, due = self.serviced(due_in=1), self.serviced(due_in=0)

        inventory_daily_notices()
        inventory_daily_notices()

        (notice,) = self.notices(MAINTENANCE)
        self.assertEqual(notice.user_id, self.keeper.pk)
        self.assertIn(due.asset.asset_tag, notice.body)
        self.assertNotIn(early.asset.asset_tag, notice.body)

    def test_a_record_a_later_service_replaced_is_ignored(self) -> None:
        old = self.serviced(due_in=-10)
        self.serviced(row=old.asset, due_in=90, performed_on=self.day(-5))
        inventory_daily_notices()
        self.assertEqual(self.notices(MAINTENANCE), [])

        self.serviced(due_in=-10)
        inventory_daily_notices()
        self.assertEqual(len(self.notices(MAINTENANCE)), 1)

    def test_a_later_repair_does_not_cancel_a_due_service(self) -> None:
        due = self.serviced(maintenance_type=MaintenanceType.SERVICE, performed_on=self.day(-30))
        finished_repair(self.tenant, asset=due.asset, performed_on=self.day(-5))

        inventory_daily_notices()

        (notice,) = self.notices(MAINTENANCE)
        self.assertIn(due.asset.asset_tag, notice.body)

    def test_an_asset_due_for_two_types_is_counted_once(self) -> None:
        due = self.serviced(maintenance_type=MaintenanceType.SERVICE)
        self.serviced(row=due.asset, maintenance_type=MaintenanceType.INSPECTION)

        inventory_daily_notices()
        inventory_daily_notices()

        (notice,) = self.notices(MAINTENANCE)
        self.assertEqual(notice.body.count(due.asset.asset_tag), 1)
        self.assertIn(f"1 ({due.asset.asset_tag})", notice.body)

    def test_an_asset_with_open_maintenance_is_left_out_until_it_closes(self) -> None:
        due = self.serviced()
        opened = maintenance(self.tenant, asset=due.asset)
        inventory_daily_notices()
        self.assertEqual(self.notices(MAINTENANCE), [])

        self.change(opened, status=MaintenanceStatus.CANCELED)
        inventory_daily_notices()
        self.assertEqual(len(self.notices(MAINTENANCE)), 1)

    def test_disposed_and_lost_assets_are_left_out(self) -> None:
        self.serviced(row=disposed_asset(self.tenant, campus=self.campus))
        self.serviced(row=asset(self.tenant, campus=self.campus, status=AssetStatus.LOST))
        inventory_daily_notices()
        self.assertEqual(self.notices(MAINTENANCE), [])

        self.serviced()
        inventory_daily_notices()
        self.assertEqual(len(self.notices(MAINTENANCE)), 1)

    def test_a_service_with_nobody_to_tell_is_told_once_there_is_somebody(self) -> None:
        unkept = campus(self.tenant)
        self.serviced(row=asset(self.tenant, campus=unkept))
        inventory_daily_notices()
        self.assertEqual(self.notices(MAINTENANCE), [])

        keeper = self.keeper_of(unkept)
        inventory_daily_notices()

        self.assertEqual(self.told(MAINTENANCE), [keeper.pk])


class DailyTaskTests(DailyNoticesTestCase):
    keeper_key = "inventory.asset.view"

    def second_school(self):
        school = TenantFactory()
        enable_feature(school, "module.inventory")
        place = campus(school)
        self.keeper_of(place)
        asset(school, campus=place, warranty_expiry=self.day(5))
        return school

    def test_daily_task_skips_tenants_with_the_module_off(self) -> None:
        off = self.second_school()
        disable_feature(off, "module.inventory")
        asset(self.tenant, campus=self.campus, warranty_expiry=self.day(5))

        inventory_daily_notices()

        self.assertEqual(self.notices(WARRANTY, off), [])
        self.assertEqual(len(self.notices(WARRANTY)), 1)

    def test_a_failing_school_does_not_stop_the_next(self) -> None:
        asset(self.tenant, campus=self.campus, warranty_expiry=self.day(5))
        schools = {self.tenant.pk: self.tenant}
        second = self.second_school()
        schools[second.pk] = second
        visited = []

        def fail_first(tenant_id):
            visited.append(tenant_id)
            if len(visited) == 1:
                raise RuntimeError("bad data")
            return send_daily_notices(tenant_id)

        with patch("apps.inventory_assets.tasks.send_daily_notices", side_effect=fail_first):
            result = inventory_daily_notices()

        self.assertEqual(result["failed"], 1)
        failed, passed = (schools[tenant_id] for tenant_id in visited)
        self.assertEqual(self.notices(WARRANTY, failed), [])
        self.assertEqual(len(self.notices(WARRANTY, passed)), 1)

    def one_of_each_due(self) -> None:
        asset(self.tenant, campus=self.campus, warranty_expiry=self.day(5))
        lent = asset(self.tenant, campus=self.campus, status=AssetStatus.ASSIGNED)
        assignment(self.tenant, asset=lent, due_back_on=self.day(-1))
        serviced = asset(self.tenant, campus=self.campus)
        finished_repair(self.tenant, asset=serviced, next_due_on=self.today)

    def test_a_failed_notice_does_not_stop_or_undo_the_others(self) -> None:
        grant(self.keeper, "inventory.asset.assign", "inventory.maintenance.update")
        self.one_of_each_due()

        def broken(tenant_id, today):
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1 / 0")

        with patch("apps.inventory_assets.daily_notices._warranties_ending", broken):
            result = inventory_daily_notices()

        self.assertEqual(result["failed"], 1)
        self.assertEqual(self.notices(WARRANTY), [])
        self.assertEqual(self.told(OVERDUE), [self.keeper.pk])
        self.assertEqual(self.told(MAINTENANCE), [self.keeper.pk])

        # The next run tells the failed one and does not repeat the others.
        inventory_daily_notices()
        for event_key in (WARRANTY, OVERDUE, MAINTENANCE):
            with self.subTest(event_key):
                self.assertEqual(self.told(event_key), [self.keeper.pk])

    def test_assets_are_locked_before_the_rows_that_name_them(self) -> None:
        grant(self.keeper, "inventory.asset.assign", "inventory.maintenance.update")
        self.one_of_each_due()

        with CaptureQueriesContext(connection) as captured:
            send_daily_notices(self.tenant.pk)

        locked = [
            re.findall(r'FROM "(\w+)"', query["sql"])[0]
            for query in captured
            if "FOR NO KEY UPDATE" in query["sql"]
        ]
        # Warranty, then overdue return, then maintenance due.
        self.assertEqual(
            [table for table in locked if table.startswith("asset")],
            ["assets", "assets", "asset_assignments", "assets", "asset_maintenance"],
        )

    def test_more_assets_take_no_more_queries(self) -> None:
        grant(self.keeper, "inventory.asset.assign", "inventory.maintenance.update")

        def queries(count: int) -> int:
            for _ in range(count):
                self.one_of_each_due()
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(send_daily_notices(self.tenant.pk), 3 * count)
            return len(captured)

        queries(1)  # Fills the per-process caches.
        self.assertEqual(queries(1), queries(6))
