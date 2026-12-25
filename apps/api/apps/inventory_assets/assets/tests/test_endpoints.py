"""`/assets`: fields, references, campus rules, filters, audit and access."""

from __future__ import annotations

import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import Asset, AssetStatus, SupplierStatus
from apps.inventory_assets.tests.base import ASSETS_URL, AssetTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    asset_category,
    asset_photo,
    assignment,
    authenticate,
    campus,
    disable_feature,
    disposed_asset,
    grant,
    grant_default_role,
    purchase_order,
    returned_assignment,
    room,
    staff_member,
    supplier,
)
from apps.school_organization.models import Campus
from core.files.models import FileStatus
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW, CREATE, UPDATE = (f"inventory.asset.{action}" for action in ("view", "create", "update"))


class AssetTests(AssetTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def test_an_asset_is_created_in_store_and_audited(self) -> None:
        body = {
            "asset_tag": "PRJ-1",
            "name": "Projector",
            "asset_category_id": str(asset_category(self.tenant).pk),
            "serial_no": "SN-1",
            "campus_id": str(self.campus.pk),
            "supplier_id": str(supplier(self.tenant).pk),
            "purchase_date": "2026-05-01",
            "purchase_cost": "85000.50",
            "warranty_expiry": "2027-05-01",
            "photo_file_id": str(asset_photo(self.tenant).pk),
            "condition": "new",
        }

        response = self.create(**body)

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        self.assertEqual({key: data[key] for key in body}, body)
        self.assertEqual(data["status"], "in_store")
        with tenant_context(self.tenant.id):
            row = Asset.objects.get(pk=data["id"])
        self.assertEqual((row.created_by, row.updated_by), (self.user.pk, self.user.pk))
        self.assertEqual(self.audit_entry("create", row).after["asset_tag"], "PRJ-1")

    def test_the_purchase_order_is_shown_and_not_editable(self) -> None:
        order = purchase_order(self.tenant)
        bought = asset(self.tenant, purchase_order=order)

        response = self.patch(bought, name="Renamed", purchase_order_id=None)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["purchase_order_id"], str(order.pk))
        self.assertEqual(self.stored(bought).purchase_order_id, order.pk)

    def test_an_edit_is_audited(self) -> None:
        row = asset(self.tenant, serial_no="")

        response = self.patch(row, serial_no="SN-2", condition="poor")

        self.assertEqual(response.status_code, 200, response.content)
        stored = self.stored(row)
        self.assertEqual((stored.serial_no, stored.condition), ("SN-2", "poor"))
        self.assertEqual(stored.updated_by, self.user.pk)
        entry = self.audit_entry("update", row)
        self.assertEqual((entry.before["serial_no"], entry.after["serial_no"]), ("", "SN-2"))

    def test_campus_is_required_and_a_cost_is_not_negative(self) -> None:
        cases = {
            "campus_id": {"name": "Projector"},
            "purchase_cost": {
                "name": "Projector",
                "campus_id": str(self.campus.pk),
                "purchase_cost": "-0.01",
            },
        }
        for field, body in cases.items():
            with self.subTest(field):
                response = self.client.post(ASSETS_URL, body, format="json")
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {field})

    def test_status_and_holder_cannot_be_patched(self) -> None:
        row = asset(self.tenant)
        actor = str(uuid.uuid4())

        response = self.patch(
            row,
            name="Renamed",
            status="disposed",
            holder_staff_id=actor,
            disposed_on="2026-06-01",
            disposed_by=actor,
            disposal_reason="Sold",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["data"]["holder_staff_id"])
        stored = self.stored(row)
        self.assertEqual(stored.name, "Renamed")
        self.assertEqual(
            (stored.status, stored.disposed_on, stored.disposed_by, stored.disposal_reason),
            ("in_store", None, None, ""),
        )

    def test_a_new_asset_cannot_choose_its_status(self) -> None:
        response = self.create(status="lost")

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["data"]["status"], "in_store")

    def test_campus_changes_only_while_in_store(self) -> None:
        target = campus(self.tenant)
        for status in AssetStatus:
            make = disposed_asset if status == AssetStatus.DISPOSED else asset
            fields = {} if status == AssetStatus.DISPOSED else {"status": status}
            row = make(self.tenant, campus=self.campus, **fields)
            with self.subTest(status):
                response = self.patch(row, campus_id=str(target.pk))
                if status == AssetStatus.IN_STORE:
                    self.assertEqual(response.status_code, 200, response.content)
                    self.assertEqual(self.stored(row).campus_id, target.pk)
                else:
                    self.assert_refused(response, "campus_id")
                    self.assertEqual(self.stored(row).campus_id, self.campus.pk)

    def test_an_inactive_campus_cannot_be_chosen(self) -> None:
        row = asset(self.tenant, campus=self.campus)
        closed = str(campus(self.tenant, is_active=False).pk)

        self.assert_refused(self.create(campus_id=closed), "campus_id")
        self.assert_refused(self.patch(row, campus_id=closed), "campus_id")
        self.assertEqual(self.stored(row).campus_id, self.campus.pk)

    def test_an_asset_at_an_inactive_campus_can_be_edited_and_moved_out(self) -> None:
        closed = campus(self.tenant, is_active=False)
        row = asset(self.tenant, campus=closed)

        edited = self.patch(row, name="Renamed", campus_id=str(closed.pk))
        self.assertEqual(edited.status_code, 200, edited.content)
        self.assertEqual(self.stored(row).name, "Renamed")

        moved = self.patch(row, campus_id=str(self.campus.pk))
        self.assertEqual(moved.status_code, 200, moved.content)
        self.assertEqual(self.stored(row).campus_id, self.campus.pk)

    def test_an_asset_that_has_left_the_store_keeps_its_details_editable(self) -> None:
        rows = {
            "assigned": asset(self.tenant, campus=self.campus, status=AssetStatus.ASSIGNED),
            "lost": asset(self.tenant, campus=self.campus, status=AssetStatus.LOST),
            "disposed": disposed_asset(self.tenant, campus=self.campus),
        }
        for status, row in rows.items():
            with self.subTest(status):
                # The unchanged campus sent back by a form is not a move.
                response = self.patch(row, serial_no="SN-9", campus_id=str(self.campus.pk))
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(self.stored(row).serial_no, "SN-9")

    def test_an_inactive_supplier_can_stay_but_not_be_chosen(self) -> None:
        inactive = supplier(self.tenant, status=SupplierStatus.INACTIVE)
        bought = asset(self.tenant, supplier=inactive)
        other = asset(self.tenant)

        kept = self.patch(bought, name="Renamed", supplier_id=str(inactive.pk))

        self.assertEqual(kept.status_code, 200, kept.content)
        self.assert_refused(self.patch(other, supplier_id=str(inactive.pk)), "supplier_id")
        self.assert_refused(self.create(supplier_id=str(inactive.pk)), "supplier_id")

    def test_a_deleted_category_or_campus_cannot_be_chosen(self) -> None:
        row = asset(self.tenant)
        gone = timezone.now()
        cases = {
            "asset_category_id": asset_category(self.tenant, deleted_at=gone),
            "campus_id": campus(self.tenant, deleted_at=gone),
        }
        for field, reference in cases.items():
            with self.subTest(field):
                self.assert_refused(self.create(**{field: str(reference.pk)}), field)
                self.assert_refused(self.patch(row, **{field: str(reference.pk)}), field)

    def test_the_photo_must_be_a_confirmed_asset_photo(self) -> None:
        row = asset(self.tenant)
        cases = {
            "wrong purpose": asset_photo(self.tenant, purpose="student.document"),
            "not confirmed": asset_photo(self.tenant, status=FileStatus.PENDING),
        }
        for name, file in cases.items():
            with self.subTest(name):
                self.assert_refused(self.create(photo_file_id=str(file.pk)), "photo_file_id")
                self.assert_refused(self.patch(row, photo_file_id=str(file.pk)), "photo_file_id")

        accepted = self.patch(row, photo_file_id=str(asset_photo(self.tenant).pk))
        self.assertEqual(accepted.status_code, 200, accepted.content)

    def test_optional_references_can_be_cleared(self) -> None:
        row = asset(
            self.tenant,
            asset_category=asset_category(self.tenant),
            supplier=supplier(self.tenant),
            photo_file=asset_photo(self.tenant),
        )

        response = self.patch(row, asset_category_id=None, supplier_id=None, photo_file_id=None)

        self.assertEqual(response.status_code, 200, response.content)
        stored = self.stored(row)
        self.assertEqual(
            (stored.asset_category_id, stored.supplier_id, stored.photo_file_id),
            (None, None, None),
        )

    def test_the_list_filters_and_searches(self) -> None:
        furniture, paper_house = asset_category(self.tenant), supplier(self.tenant)
        annex = campus(self.tenant)
        asset(self.tenant, asset_tag="T-1", name="Bench", asset_category=furniture, serial_no="B1")
        asset(self.tenant, asset_tag="T-2", name="Laptop", supplier=paper_house)
        asset(self.tenant, asset_tag="T-3", name="Printer", campus=annex, serial_no="HP-77")
        asset(self.tenant, asset_tag="T-4", name="Tablet", status=AssetStatus.LOST)
        disposed_asset(self.tenant, asset_tag="T-5", name="Van")
        cases = (
            ({}, ["Bench", "Laptop", "Printer", "Tablet", "Van"]),
            ({"status": "lost"}, ["Tablet"]),
            ({"asset_category_id": str(furniture.pk)}, ["Bench"]),
            ({"campus_id": str(annex.pk)}, ["Printer"]),
            ({"supplier_id": str(paper_house.pk)}, ["Laptop"]),
            ({"needs_details": "true"}, ["Laptop"]),
            ({"needs_details": "false"}, ["Bench", "Printer", "Tablet", "Van"]),
            ({"search": "bench"}, ["Bench"]),
            ({"search": "t-2"}, ["Laptop"]),
            ({"search": "hp-77"}, ["Printer"]),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.names(self.client.get(ASSETS_URL, params)), expected)

    def add_full_asset(self) -> None:
        row = asset(
            self.tenant,
            status=AssetStatus.ASSIGNED,
            asset_category=asset_category(self.tenant),
            supplier=supplier(self.tenant),
            photo_file=asset_photo(self.tenant),
        )
        assignment(self.tenant, asset=row)

    def list_query_count(self, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.names(self.client.get(ASSETS_URL))), rows)
        return len(queries)

    def test_list_query_count_is_constant(self) -> None:
        self.add_full_asset()
        self.list_query_count(1)  # Fills the permission and feature caches.
        one = self.list_query_count(1)
        for _ in range(3):
            self.add_full_asset()

        self.assertEqual(self.list_query_count(4), one)

    def test_list_and_detail_show_the_holder_now(self) -> None:
        teacher = staff_member(self.tenant, first_name="Sana", last_name="Khan")
        lab = room(self.tenant, name="Lab")
        with_staff = asset(self.tenant, asset_tag="A-1", status=AssetStatus.ASSIGNED)
        returned_assignment(self.tenant, asset=with_staff, room=lab)
        assignment(self.tenant, asset=with_staff, staff=teacher)
        with_room = asset(self.tenant, asset_tag="A-2", status=AssetStatus.ASSIGNED)
        assignment(self.tenant, asset=with_room, room=lab)
        in_store = asset(self.tenant, asset_tag="A-3")
        returned_assignment(self.tenant, asset=in_store, staff=teacher)
        expected = [
            (with_staff, (str(teacher.pk), None, "Sana Khan")),
            (with_room, (None, str(lab.pk), "Lab")),
            (in_store, (None, None, None)),
        ]

        def holder(data: dict) -> tuple:
            return data["holder_staff_id"], data["holder_room_id"], data["holder_name"]

        listed = self.client.get(ASSETS_URL).json()["data"]
        self.assertEqual([holder(data) for data in listed], [held for _, held in expected])
        for row, held in expected:
            with self.subTest(row.asset_tag):
                detail = self.client.get(f"{ASSETS_URL}/{row.pk}").json()["data"]
                self.assertEqual(holder(detail), held)

    def test_holder_filters_match_the_holder_now_only(self) -> None:
        teacher, lab = staff_member(self.tenant), room(self.tenant)
        for field, holder in (("holder_staff_id", {"staff": teacher}), ("room_id", {"room": lab})):
            with self.subTest(field):
                held = asset(self.tenant, name=f"Held {field}", status=AssetStatus.ASSIGNED)
                assignment(self.tenant, asset=held, **holder)
                # Held before by this holder, and now by another.
                passed_on = asset(self.tenant, status=AssetStatus.ASSIGNED)
                returned_assignment(self.tenant, asset=passed_on, **holder)
                assignment(self.tenant, asset=passed_on)

                (value,) = holder.values()
                response = self.client.get(ASSETS_URL, {field: str(value.pk)})

                self.assertEqual(self.names(response), [f"Held {field}"])

    def test_there_is_no_delete(self) -> None:
        row = asset(self.tenant)

        self.assertEqual(self.client.delete(f"{ASSETS_URL}/{row.pk}").status_code, 405)


class CampusDeletionTests(AssetTestCase):
    """`DELETE /campuses/{id}` is a soft delete, so `PROTECT` alone never stops it."""

    def setUp(self) -> None:
        super().setUp()
        self.allow("school.campus.view", "school.campus.delete")

    def delete_campus(self, row: Campus):
        return self.client.delete(f"/api/v1/campuses/{row.pk}")

    def test_a_campus_with_an_asset_is_not_deleted(self) -> None:
        cases = {"in store": asset(self.tenant), "disposed": disposed_asset(self.tenant)}
        for name, row in cases.items():
            with self.subTest(name):
                response = self.delete_campus(row.campus)

                self.assertEqual(response.status_code, 422, response.content)
                self.assertIn("(assets)", response.content.decode())
                with tenant_context(self.tenant.id):
                    self.assertIsNone(Campus.objects.get(pk=row.campus_id).deleted_at)

    def test_a_campus_without_live_assets_is_deleted(self) -> None:
        row = asset(self.tenant, deleted_at=timezone.now())

        self.assertEqual(self.delete_campus(row.campus).status_code, 204)


class AssetCampusScopeTests(AssetTestCase):
    """A store keeper assigned to one campus."""

    def setUp(self) -> None:
        super().setUp()
        self.other_campus = campus(self.tenant)
        grant(
            self.user,
            VIEW,
            CREATE,
            UPDATE,
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        self.own = asset(self.tenant, name="Own", campus=self.campus)
        self.elsewhere = asset(
            self.tenant,
            name="Elsewhere",
            campus=self.other_campus,
            photo_file=asset_photo(self.tenant),
        )

    def test_campus_scoped_keeper_sees_only_their_campus(self) -> None:
        self.assertEqual(self.names(self.client.get(ASSETS_URL)), ["Own"])
        self.assertEqual(self.client.get(f"{ASSETS_URL}/{self.own.pk}").status_code, 200)
        elsewhere = f"{ASSETS_URL}/{self.elsewhere.pk}"
        self.assertEqual(self.client.get(elsewhere).status_code, 404)
        self.assertEqual(self.client.get(f"{elsewhere}/photo").status_code, 404)
        self.assertEqual(self.patch(self.elsewhere, name="Taken").status_code, 404)

    def test_a_campus_scoped_keeper_registers_only_at_their_campus(self) -> None:
        accepted = self.create()

        self.assertEqual(accepted.status_code, 201, accepted.content)
        self.assert_refused(self.create(campus_id=str(self.other_campus.pk)), "campus_id")

    def test_an_inactive_campus_out_of_reach_answers_as_unknown(self) -> None:
        closed = campus(self.tenant, is_active=False)

        answers = [
            self.create(campus_id=str(campus_id)).json()["error"]["details"]
            for campus_id in (closed.pk, uuid.uuid4())
        ]

        self.assertEqual(answers[0][0]["field"], "campus_id")
        self.assertEqual(answers[0], answers[1])

    def test_a_campus_scoped_keeper_cannot_move_an_asset_out_of_reach(self) -> None:
        self.assert_refused(self.patch(self.own, campus_id=str(self.other_campus.pk)), "campus_id")
        self.assertEqual(self.stored(self.own).campus_id, self.campus.pk)


class AssetPhotoTests(AssetTestCase):
    def open_photo(self, row: Asset):
        return self.client.get(f"{ASSETS_URL}/{row.pk}/photo")

    def test_the_photo_opens_with_the_asset_view_key_only(self) -> None:
        row = asset(self.tenant, photo_file=asset_photo(self.tenant))
        self.allow(CREATE, UPDATE, "inventory.supplier.view")
        self.assertEqual(self.open_photo(row).status_code, 403)

        self.allow(VIEW)
        response = self.open_photo(row)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["data"]["download_url"])

    def test_an_asset_without_a_usable_photo_is_404(self) -> None:
        self.allow(VIEW)
        deleted = asset_photo(self.tenant, deleted_at=timezone.now())
        cases = {
            "none": asset(self.tenant),
            "deleted": asset(self.tenant, photo_file=deleted),
        }
        for name, row in cases.items():
            with self.subTest(name):
                self.assertEqual(self.open_photo(row).status_code, 404)

    def test_the_photo_is_not_served_by_the_files_route(self) -> None:
        self.allow_everything()
        self.allow("platform.file.view")
        photo = asset_photo(self.tenant)
        ordinary = asset_photo(self.tenant, purpose="student.document")

        self.assertEqual(self.client.get(f"/api/v1/files/{ordinary.pk}").status_code, 200)
        self.assertEqual(self.client.get(f"/api/v1/files/{photo.pk}").status_code, 404)


class AssetAccessTests(AssetTestCase):
    def test_each_method_needs_its_own_key(self) -> None:
        row = asset(self.tenant)
        self.assertEqual(self.client.get(ASSETS_URL).status_code, 403)

        self.allow(VIEW)
        self.assertEqual(self.client.get(ASSETS_URL).status_code, 200)
        self.assertEqual(self.create().status_code, 403)
        self.assertEqual(self.patch(row, name="New").status_code, 403)

        self.allow(CREATE)
        self.assertEqual(self.create().status_code, 201)
        self.assertEqual(self.patch(row, name="New").status_code, 403)

        self.allow(UPDATE)
        self.assertEqual(self.patch(row, name="New").status_code, 200)

    def test_only_the_store_keeper_role_writes(self) -> None:
        row = asset(self.tenant)
        for slug, writes in (("store_keeper", True), ("school_admin", False), ("it_admin", False)):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)

                self.assertEqual(self.client.get(ASSETS_URL).status_code, 200)
                self.assertEqual(self.create().status_code, 201 if writes else 403)
                edited = self.patch(row, name=f"By {slug}")
                self.assertEqual(edited.status_code, 200 if writes else 403)

    def test_a_school_without_the_module_is_refused(self) -> None:
        self.allow_everything()
        self.assertEqual(self.client.get(ASSETS_URL).status_code, 200)
        disable_feature(self.tenant, "module.inventory")

        response = self.client.get(ASSETS_URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
