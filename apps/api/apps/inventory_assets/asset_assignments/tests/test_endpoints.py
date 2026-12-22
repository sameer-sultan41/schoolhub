"""`/asset-assignments`: the list, its filters, `:return`, scope and access."""

from __future__ import annotations

import datetime

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.asset_assignments.tests.base import ASSIGN, VIEW, CustodyTestCase
from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.tests.base import ASSET_ASSIGNMENTS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    assignment,
    authenticate,
    campus,
    grant,
    grant_default_role,
    returned_assignment,
    room,
    staff_member,
)
from core.rbac.models import RecordScope


class ReturnTests(CustodyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, ASSIGN)

    def test_return_updates_asset_condition_and_status(self) -> None:
        row = assignment(self.tenant)

        response = self.give_back(row, condition="poor")

        self.assertEqual(response.status_code, 200, response.content)
        (stored,) = self.assignments_of(row.asset)
        self.assertEqual(
            (stored.status, stored.returned_on, stored.condition_on_return, stored.updated_by),
            ("returned", self.today, "poor", self.user.pk),
        )
        changed = self.stored(row.asset)
        self.assertEqual((changed.status, changed.condition), ("in_store", "poor"))
        entry = self.audit_entry("return", row)
        self.assertEqual((entry.before["status"], entry.after["status"]), ("active", "returned"))

    def test_a_return_is_in_the_assets_own_audit_history(self) -> None:
        held = asset(self.tenant, asset_tag="A-1", status=AssetStatus.ASSIGNED, condition="fair")

        self.give_back(assignment(self.tenant, asset=held), condition="poor")

        entry = self.audit_entry("return", held)
        self.assertEqual(
            entry.before, {"asset_tag": "A-1", "condition": "fair", "status": "assigned"}
        )
        self.assertEqual(
            entry.after, {"asset_tag": "A-1", "condition": "poor", "status": "in_store"}
        )

    def test_a_return_during_a_repair_leaves_the_asset_under_maintenance(self) -> None:
        in_repair = asset(self.tenant, status=AssetStatus.UNDER_MAINTENANCE)
        row = assignment(self.tenant, asset=in_repair)

        self.assertEqual(self.give_back(row, condition="broken").status_code, 200)

        changed = self.stored(in_repair)
        self.assertEqual((changed.status, changed.condition), ("under_maintenance", "broken"))

    def test_return_before_assignment_date_is_refused(self) -> None:
        row = assignment(self.tenant, assigned_on=self.yesterday)
        before = self.yesterday - datetime.timedelta(days=1)

        self.assert_refused(self.give_back(row, returned_on=before), "returned_on")
        self.assertEqual(self.stored(row.asset).status, AssetStatus.ASSIGNED)

        self.assertEqual(self.give_back(row, returned_on=self.yesterday).status_code, 200)

    def test_a_future_return_is_refused(self) -> None:
        row = assignment(self.tenant)

        self.assert_refused(self.give_back(row, returned_on=self.tomorrow), "returned_on")
        self.assertEqual(self.give_back(row, returned_on=self.today).status_code, 200)

    def test_a_second_return_is_refused_and_changes_nothing(self) -> None:
        row = returned_assignment(self.tenant)

        self.assert_refused(self.give_back(row, condition="broken"), "status")
        (stored,) = self.assignments_of(row.asset)
        self.assertEqual(stored.condition_on_return, "good")

    def test_a_returned_item_is_not_new(self) -> None:
        response = self.give_back(assignment(self.tenant), condition="new")

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"condition"})

    def test_a_returned_asset_can_be_assigned_again(self) -> None:
        row = assignment(self.tenant)
        self.assertEqual(self.give_back(row).status_code, 200)

        response = self.assign(row.asset, staff_id=staff_member(self.tenant).pk)

        self.assertEqual(response.status_code, 201, response.content)


class AssignmentListTests(CustodyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def listed(self, **params) -> set[str]:
        response = self.client.get(ASSET_ASSIGNMENTS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return {row["id"] for row in response.json()["data"]}

    def test_overdue_means_active_and_due_before_today(self) -> None:
        late = assignment(self.tenant, due_back_on=self.yesterday)
        others = [
            assignment(self.tenant, due_back_on=self.today),
            assignment(self.tenant),
            returned_assignment(self.tenant, due_back_on=self.yesterday),
        ]

        self.assertEqual(self.listed(overdue="true"), {str(late.pk)})
        self.assertEqual(self.listed(overdue="false"), {str(row.pk) for row in others})

    def test_the_condition_on_return_is_null_until_the_return(self) -> None:
        active, returned = assignment(self.tenant), returned_assignment(self.tenant)

        rows = self.client.get(ASSET_ASSIGNMENTS_URL).json()["data"]

        self.assertEqual(
            {row["id"]: row["condition_on_return"] for row in rows},
            {str(active.pk): None, str(returned.pk): "good"},
        )

    def test_the_list_filters_and_searches(self) -> None:
        lab = room(self.tenant)
        held = assignment(self.tenant)
        in_lab = assignment(self.tenant, room=lab)
        projector = asset(self.tenant, name="Projector")
        returned = returned_assignment(self.tenant, asset=projector)
        cases = (
            ({"asset_id": held.asset_id}, held),
            ({"staff_id": held.staff_id}, held),
            ({"room_id": lab.pk}, in_lab),
            ({"assignee_type": "room"}, in_lab),
            ({"status": "returned"}, returned),
            ({"search": "projector"}, returned),
            ({"search": held.asset.asset_tag}, held),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.listed(**params), {str(expected.pk)})

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.listed()), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        def add_one_of_each() -> None:
            assignment(self.tenant)
            assignment(self.tenant, room=room(self.tenant))

        add_one_of_each()
        self.list_query_count(2)  # Fills the permission and feature caches.
        one = self.list_query_count(2)
        for _ in range(3):
            add_one_of_each()

        self.assertEqual(self.list_query_count(8), one)


class CustodyScopeTests(CustodyTestCase):
    """A store keeper assigned to one campus."""

    def setUp(self) -> None:
        super().setUp()
        grant(self.user, VIEW, ASSIGN, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.elsewhere = campus(self.tenant)
        self.teacher = staff_member(self.tenant, campus=self.campus)

    def test_only_assignments_of_assets_on_their_campus_are_reached(self) -> None:
        own, other = (
            assignment(
                self.tenant, asset=asset(self.tenant, campus=place, status=AssetStatus.ASSIGNED)
            )
            for place in (self.campus, self.elsewhere)
        )

        listed = self.client.get(ASSET_ASSIGNMENTS_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(own.pk)])
        self.assertEqual(self.give_back(other).status_code, 404)
        self.assertEqual(self.stored(other.asset).status, AssetStatus.ASSIGNED)
        self.assertEqual(self.give_back(own).status_code, 200)

    def test_only_assets_on_their_campus_are_assigned(self) -> None:
        own = asset(self.tenant, campus=self.campus)
        other = asset(self.tenant, campus=self.elsewhere)

        self.assertEqual(self.assign(other, staff_id=self.teacher.pk).status_code, 404)
        self.assert_refused(self.bulk_assign([own, other], staff_id=self.teacher.pk), "asset_ids")
        self.assertEqual(self.assignments_of(own) + self.assignments_of(other), [])
        self.assertEqual(self.bulk_assign([own], staff_id=self.teacher.pk).status_code, 201)


class CustodyAccessTests(CustodyTestCase):
    def statuses(self) -> list[int]:
        """Assign, bulk assign and return, in that order."""
        holder = staff_member(self.tenant)
        return [
            self.assign(asset(self.tenant), staff_id=holder.pk).status_code,
            self.bulk_assign([asset(self.tenant)], staff_id=holder.pk).status_code,
            self.give_back(assignment(self.tenant)).status_code,
        ]

    def test_the_actions_need_the_assign_key_and_the_list_the_view_key(self) -> None:
        self.assertEqual(self.client.get(ASSET_ASSIGNMENTS_URL).status_code, 403)

        self.allow(VIEW, "inventory.asset.update", "inventory.asset.dispose")
        self.assertEqual(self.client.get(ASSET_ASSIGNMENTS_URL).status_code, 200)
        self.assertEqual(self.statuses(), [403, 403, 403])

        self.allow(ASSIGN)
        self.assertEqual(self.statuses(), [201, 201, 200])

    def test_only_the_store_keeper_role_assigns(self) -> None:
        for slug, expected in (
            ("school_admin", [403, 403, 403]),
            ("it_admin", [403, 403, 403]),
            ("store_keeper", [201, 201, 200]),
        ):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)

                self.assertEqual(self.client.get(ASSET_ASSIGNMENTS_URL).status_code, 200)
                self.assertEqual(self.statuses(), expected)

    def test_there_is_no_direct_create(self) -> None:
        self.allow_everything()

        self.assertEqual(self.client.post(ASSET_ASSIGNMENTS_URL, {}).status_code, 405)
