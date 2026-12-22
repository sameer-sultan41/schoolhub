"""`:assign` and `:bulk-assign`: holders, dates, statuses and the notice to the holder."""

from __future__ import annotations

import datetime
import uuid
from unittest import mock

from django.utils import timezone

from apps.inventory_assets.asset_assignments.tests.base import ASSIGN, VIEW, CustodyTestCase
from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    campus,
    disposed_asset,
    returned_assignment,
    room,
    staff_member,
)
from apps.staff_management.models import EXITED_EMPLOYMENT_STATUSES, EmploymentStatus
from core.notifications.models import Notification
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

NOTIFY = "apps.inventory_assets.asset_assignments.services.notify"


class AssignTests(CustodyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, ASSIGN)
        self.teacher = staff_member(self.tenant, first_name="Sana", last_name="Khan")

    def test_an_asset_is_assigned_to_staff_or_a_room_and_audited(self) -> None:
        lab = room(self.tenant, campus=self.campus, name="Lab")
        cases = (
            ({"staff_id": self.teacher.pk}, "staff", "Sana Khan"),
            ({"room_id": lab.pk}, "room", "Lab"),
        )
        for holder, kind, name in cases:
            with self.subTest(kind):
                row = asset(self.tenant, campus=self.campus)

                response = self.assign(row, due_back_on=self.tomorrow, **holder)

                self.assertEqual(response.status_code, 201, response.content)
                data = response.json()["data"]
                self.assertEqual((data["assignee_type"], data["holder_name"]), (kind, name))
                (stored,) = self.assignments_of(row)
                self.assertEqual(
                    (stored.staff_id, stored.room_id, stored.assigned_on, stored.due_back_on),
                    (holder.get("staff_id"), holder.get("room_id"), self.today, self.tomorrow),
                )
                self.assertEqual((stored.status, stored.created_by), ("active", self.user.pk))
                changed = self.stored(row)
                self.assertEqual((changed.status, changed.updated_by), ("assigned", self.user.pk))
                self.assertEqual(self.audit_entry("assign", stored).after["asset_id"], str(row.pk))

    def test_assign_needs_exactly_one_of_staff_or_room(self) -> None:
        row = asset(self.tenant, campus=self.campus)
        lab = room(self.tenant, campus=self.campus)

        for holder in ({}, {"staff_id": self.teacher.pk, "room_id": lab.pk}):
            with self.subTest(len(holder)):
                self.assert_refused(self.assign(row, **holder), "staff_id")
        self.assertEqual(self.assignments_of(row), [])

    def test_second_assignment_is_refused(self) -> None:
        row = asset(self.tenant)
        self.assertEqual(self.assign(row, staff_id=self.teacher.pk).status_code, 201)

        response = self.assign(row, staff_id=staff_member(self.tenant).pk)

        self.assert_refused(response, "status")
        (kept,) = self.assignments_of(row)
        self.assertEqual(kept.staff_id, self.teacher.pk)

    def test_disposed_lost_and_under_maintenance_assets_cannot_be_assigned(self) -> None:
        rows = [
            disposed_asset(self.tenant),
            asset(self.tenant, status=AssetStatus.LOST),
            asset(self.tenant, status=AssetStatus.UNDER_MAINTENANCE),
        ]
        for row in rows:
            with self.subTest(row.status):
                self.assert_refused(self.assign(row, staff_id=self.teacher.pk), "status")
                self.assertEqual(self.stored(row).status, row.status)
                self.assertEqual(self.assignments_of(row), [])

    def test_exited_staff_cannot_receive_an_asset(self) -> None:
        for status in EmploymentStatus:
            with self.subTest(status):
                row = asset(self.tenant)
                holder = staff_member(self.tenant, employment_status=status)
                response = self.assign(row, staff_id=holder.pk)
                if status in EXITED_EMPLOYMENT_STATUSES:
                    self.assert_refused(response, "staff_id")
                else:
                    self.assertEqual(response.status_code, 201, response.content)

    def test_deleted_staff_answer_as_unknown(self) -> None:
        row = asset(self.tenant)
        deleted = staff_member(self.tenant, deleted_at=timezone.now())

        responses = [self.assign(row, staff_id=pk) for pk in (deleted.pk, uuid.uuid4())]

        for response in responses:
            self.assert_refused(response, "staff_id")
        self.assertEqual(*[response.json()["error"]["details"] for response in responses])

    def test_room_must_be_on_the_assets_campus(self) -> None:
        row = asset(self.tenant, campus=self.campus)
        refused = [
            room(self.tenant, campus=campus(self.tenant)).pk,
            room(self.tenant, campus=self.campus, is_active=False).pk,
            room(self.tenant, campus=self.campus, deleted_at=timezone.now()).pk,
            uuid.uuid4(),
        ]

        responses = [self.assign(row, room_id=pk) for pk in refused]

        for response in responses:
            self.assert_refused(response, "room_id")
            self.assertEqual(
                response.json()["error"]["details"], responses[0].json()["error"]["details"]
            )
        lab = room(self.tenant, campus=self.campus)
        self.assertEqual(self.assign(row, room_id=lab.pk).status_code, 201)

    def test_dates_are_checked(self) -> None:
        row = asset(self.tenant)
        cases = (
            ("assigned_on", {"assigned_on": self.tomorrow}),
            ("due_back_on", {"due_back_on": self.yesterday}),
        )
        for field, dates in cases:
            with self.subTest(field):
                response = self.assign(row, staff_id=self.teacher.pk, **dates)
                self.assert_refused(response, field)

        response = self.assign(row, staff_id=self.teacher.pk, due_back_on=self.today)
        self.assertEqual(response.status_code, 201, response.content)

    def test_an_assignment_does_not_start_before_the_last_return(self) -> None:
        row = asset(self.tenant)
        returned_assignment(self.tenant, asset=row, returned_on=datetime.date(2026, 6, 5))
        returned_assignment(self.tenant, asset=row, returned_on=datetime.date(2026, 6, 10))

        early = self.assign(row, staff_id=self.teacher.pk, assigned_on="2026-06-09")
        self.assert_refused(early, "assigned_on")
        self.assertIn("2026-06-10", early.json()["error"]["details"][0]["issue"])
        self.assertEqual(self.stored(row).status, AssetStatus.IN_STORE)

        same_day = self.assign(row, staff_id=self.teacher.pk, assigned_on="2026-06-10")
        self.assertEqual(same_day.status_code, 201, same_day.content)

    def test_today_is_the_schools_local_date(self) -> None:
        local = datetime.date(2026, 6, 5)

        with mock.patch.object(Tenant, "local_date", return_value=local):
            refused = self.assign(
                asset(self.tenant), staff_id=self.teacher.pk, assigned_on="2026-06-06"
            )
            accepted = self.assign(
                asset(self.tenant), staff_id=self.teacher.pk, assigned_on="2026-06-05"
            )

        self.assert_refused(refused, "assigned_on")
        self.assertEqual(accepted.status_code, 201, accepted.content)


class BulkAssignTests(CustodyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, ASSIGN)
        self.teacher = staff_member(self.tenant)

    def test_every_asset_goes_to_the_holder(self) -> None:
        rows = [asset(self.tenant) for _ in range(3)]

        response = self.bulk_assign(rows, staff_id=self.teacher.pk)

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(
            {data["asset_id"] for data in response.json()["data"]}, {str(row.pk) for row in rows}
        )
        for row in rows:
            (stored,) = self.assignments_of(row)
            self.assertEqual(stored.staff_id, self.teacher.pk)
            self.assertEqual(self.stored(row).status, AssetStatus.ASSIGNED)
            self.audit_entry("assign", stored)

    def test_bulk_assign_rolls_back_when_one_asset_fails(self) -> None:
        free = asset(self.tenant)
        lost = asset(self.tenant, asset_tag="LOST-7", status=AssetStatus.LOST)

        response = self.bulk_assign([free, lost], staff_id=self.teacher.pk)

        self.assert_refused(response, "asset_ids")
        self.assertIn("LOST-7", response.json()["error"]["details"][0]["issue"])
        self.assertEqual(self.assignments_of(free), [])
        self.assertEqual(self.stored(free).status, AssetStatus.IN_STORE)

    def test_a_date_before_one_assets_last_return_refuses_the_whole_request(self) -> None:
        free = asset(self.tenant)
        used = asset(self.tenant, asset_tag="USED-3")
        returned_assignment(self.tenant, asset=used, returned_on=datetime.date(2026, 6, 10))

        response = self.bulk_assign(
            [free, used], staff_id=self.teacher.pk, assigned_on="2026-06-09"
        )

        self.assert_refused(response, "assigned_on")
        self.assertIn("USED-3", response.json()["error"]["details"][0]["issue"])
        self.assertEqual(self.assignments_of(free), [])
        self.assertEqual(self.stored(free).status, AssetStatus.IN_STORE)

    def test_a_room_must_be_on_every_assets_campus(self) -> None:
        lab = room(self.tenant, campus=self.campus)
        near = asset(self.tenant, campus=self.campus)
        far = asset(self.tenant, asset_tag="FAR-1")

        response = self.bulk_assign([near, far], room_id=lab.pk)

        self.assert_refused(response, "room_id")
        self.assertIn("FAR-1", response.json()["error"]["details"][0]["issue"])
        self.assertEqual(self.assignments_of(near), [])

    def test_an_unknown_or_deleted_asset_refuses_the_whole_request(self) -> None:
        free = asset(self.tenant)
        deleted = asset(self.tenant, deleted_at=timezone.now())
        unknown = mock.Mock(pk=uuid.uuid4())

        for missing in (deleted, unknown):
            response = self.bulk_assign([free, missing], staff_id=self.teacher.pk)
            self.assert_refused(response, "asset_ids")
        self.assertEqual(self.assignments_of(free), [])

    def test_between_1_and_100_different_assets(self) -> None:
        row = asset(self.tenant)
        unknown = [mock.Mock(pk=uuid.uuid4()) for _ in range(101)]
        for rows in ([], [row, row], unknown):
            with self.subTest(len(rows)):
                response = self.bulk_assign(rows, staff_id=self.teacher.pk)
                self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.assignments_of(row), [])

        # 100 ids pass the size check, so these are refused only as unknown.
        self.assert_refused(self.bulk_assign(unknown[:100], staff_id=self.teacher.pk), "asset_ids")


class AssignmentNoticeTests(CustodyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, ASSIGN)
        self.account = UserFactory(tenant=self.tenant)
        self.teacher = staff_member(self.tenant, user_id=self.account.pk, first_name="Sana")

    def notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key="inventory.asset-assignment"))

    def test_assignment_notifies_the_staff_member(self) -> None:
        row = asset(self.tenant)

        self.assertEqual(self.assign(row, staff_id=self.teacher.pk).status_code, 201)

        (notice,) = self.notices()
        (stored,) = self.assignments_of(row)
        self.assertEqual((notice.user_id, notice.category), (self.account.pk, "inventory"))
        self.assertEqual(notice.source_id, stored.pk)
        self.assertTrue(notice.body.endswith(": 1."), notice.body)
        self.assertNotIn("Sana", notice.title + notice.body)

    def test_a_bulk_assignment_sends_one_notice_with_the_count(self) -> None:
        rows = [asset(self.tenant) for _ in range(3)]

        self.assertEqual(self.bulk_assign(rows, staff_id=self.teacher.pk).status_code, 201)

        (notice,) = self.notices()
        self.assertTrue(notice.body.endswith(": 3."), notice.body)

    def test_a_room_or_staff_without_an_account_gets_no_notice(self) -> None:
        lab = room(self.tenant, campus=self.campus)
        for holder in ({"room_id": lab.pk}, {"staff_id": staff_member(self.tenant).pk}):
            row = asset(self.tenant, campus=self.campus)
            self.assertEqual(self.assign(row, **holder).status_code, 201)

        self.assertEqual(self.notices(), [])

    def test_a_failed_notice_does_not_undo_the_assignment(self) -> None:
        row = asset(self.tenant)

        with mock.patch(NOTIFY, side_effect=RuntimeError("down")) as notify:
            response = self.assign(row, staff_id=self.teacher.pk)

        notify.assert_called_once()
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(len(self.assignments_of(row)), 1)
