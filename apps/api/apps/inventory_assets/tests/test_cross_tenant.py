"""Tenant isolation for every inventory-assets endpoint.

The caller holds every key in the module, so a denial can only come from tenant scoping.
`/inventory/settings` and `/inventory/approver-roles` name no record in their path, so there is no
404 to assert: the other school's settings must be neither read nor written, its roles not listed,
and its rows refused as references.
`resolve_supplier` and the `*_summaries` functions are covered in `test_services.py`.
"""

from __future__ import annotations

from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile

from apps.inventory_assets.models import (
    Asset,
    AssetStatus,
    PurchaseInvoice,
    PurchaseOrder,
    PurchaseReceipt,
    PurchaseReceiptItem,
    StockAudit,
    StockItem,
)
from apps.inventory_assets.purchase_orders.services.receiving import UNKNOWN_LINE
from apps.inventory_assets.settings.services import PO_APPROVE_KEY
from apps.inventory_assets.stock_adjustments.services import NOBODY_CAN_APPROVE
from apps.inventory_assets.tests.base import (
    APPROVER_ROLES_URL,
    ASSET_ASSIGNMENTS_URL,
    ASSET_CATEGORIES_URL,
    ASSET_MAINTENANCE_URL,
    ASSETS_URL,
    MY_ASSETS_URL,
    PURCHASE_INVOICES_URL,
    PURCHASE_ORDERS_URL,
    SETTINGS_URL,
    STOCK_ADJUSTMENTS_URL,
    STOCK_AUDITS_URL,
    STOCK_CATALOG_CAMPUSES_URL,
    STOCK_CATALOG_URL,
    STOCK_ITEMS_URL,
    STOCK_MOVEMENTS_URL,
    STOCK_REQUESTS_URL,
    SUPPLIERS_URL,
    AssetTestCase,
    InventoryAPITestCase,
    StockTestCase,
)
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    asset,
    asset_category,
    asset_photo,
    assignment,
    campus,
    configure_inventory,
    enable_feature,
    expense_category,
    finished_repair,
    invoice_file,
    maintenance,
    purchase_invoice,
    purchase_order,
    repair_in_progress,
    room,
    staff_member,
    stock_adjustment,
    stock_audit,
    stock_item,
    stock_request,
    supplier,
)
from core.files.tests.factories import FileFactory
from core.jobs.models import BackgroundJob
from core.rbac.models import Permission, Role
from core.tenancy.context import tenant_context


class SettingsCrossTenantTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        configure_inventory(self.other, asset_tag_pattern="OTHER-{seq}")

    def test_the_other_schools_settings_are_not_read(self) -> None:
        configure_inventory(self.tenant, asset_tag_pattern="MINE-{seq}")

        response = self.client.get(SETTINGS_URL)

        self.assertEqual(response.json()["data"]["asset_tag_pattern"], "MINE-{seq}")

    def test_a_write_leaves_the_other_school_unchanged(self) -> None:
        response = self.patch_settings(asset_tag_pattern="MINE-{seq}")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.stored_settings(), {"asset_tag_pattern": "MINE-{seq}"})
        self.assertEqual(self.stored_settings(self.other), {"asset_tag_pattern": "OTHER-{seq}"})

    def test_the_other_schools_custom_role_cannot_be_named(self) -> None:
        mine = Role.objects.create(tenant=self.tenant, slug="buyer", name="Buyer")
        theirs = Role.objects.create(tenant=self.other, slug="buyer", name="Buyer")
        for role in (mine, theirs):
            role.permissions.add(Permission.objects.get(key=PO_APPROVE_KEY))

        accepted = self.patch_settings(
            po_approval_tiers=[{"up_to": None, "role_ids": [str(mine.pk)]}]
        )
        refused = self.patch_settings(
            po_approval_tiers=[{"up_to": None, "role_ids": [str(mine.pk), str(theirs.pk)]}]
        )

        self.assertEqual(accepted.status_code, 200, accepted.content)
        self.assert_refused(refused, "po_approval_tiers.0.role_ids")

    def test_the_other_schools_custom_role_is_not_listed(self) -> None:
        for tenant, name in ((self.tenant, "My buyer"), (self.other, "Their buyer")):
            role = Role.objects.create(tenant=tenant, slug="buyer", name=name)
            role.permissions.add(Permission.objects.get(key=PO_APPROVE_KEY))

        names = self.names(self.client.get(APPROVER_ROLES_URL, {"page_size": 100}))

        self.assertIn("My buyer", names)
        self.assertNotIn("Their buyer", names)

    def test_the_other_schools_expense_category_cannot_be_named(self) -> None:
        mine = expense_category(self.tenant)
        theirs = expense_category(self.other)

        accepted = self.patch_settings(default_expense_category_id=str(mine.pk))
        refused = self.patch_settings(default_expense_category_id=str(theirs.pk))

        self.assertEqual(accepted.status_code, 200, accepted.content)
        self.assert_refused(refused, "default_expense_category_id")


class RecordCrossTenantTests(InventoryAPITestCase):
    """Another school's supplier, category, asset or stock item is not listed, read or changed."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        self.rows = {
            SUPPLIERS_URL: (
                supplier(self.tenant, name="Mine"),
                supplier(self.other, name="Theirs"),
            ),
            ASSET_CATEGORIES_URL: (
                asset_category(self.tenant, name="Mine"),
                asset_category(self.other, name="Theirs"),
            ),
            ASSETS_URL: (
                asset(self.tenant, name="Mine"),
                asset(self.other, name="Theirs"),
            ),
            STOCK_ITEMS_URL: (
                stock_item(self.tenant, name="Mine"),
                stock_item(self.other, name="Theirs"),
            ),
        }

    def test_a_list_holds_only_this_schools_rows(self) -> None:
        for url in self.rows:
            with self.subTest(url):
                self.assertEqual(self.names(self.client.get(url)), ["Mine"])

    def test_retrieve_answers_404(self) -> None:
        for url, (mine, theirs) in self.rows.items():
            with self.subTest(url):
                self.assertEqual(self.client.get(f"{url}/{mine.pk}").status_code, 200)
                self.assertEqual(self.client.get(f"{url}/{theirs.pk}").status_code, 404)

    def test_update_answers_404_and_changes_nothing(self) -> None:
        for url, (mine, theirs) in self.rows.items():
            with self.subTest(url):
                body = {"name": "Renamed"}
                accepted = self.client.patch(f"{url}/{mine.pk}", body, format="json")
                refused = self.client.patch(f"{url}/{theirs.pk}", body, format="json")

                self.assertEqual(accepted.status_code, 200, accepted.content)
                self.assertEqual(refused.status_code, 404)
                with tenant_context(self.other.id):
                    theirs.refresh_from_db()
                self.assertEqual(theirs.name, "Theirs")

    def test_the_other_schools_category_cannot_be_a_parent(self) -> None:
        mine, theirs = self.rows[ASSET_CATEGORIES_URL]
        moved = asset_category(self.tenant, name="Moved")
        detail = f"{ASSET_CATEGORIES_URL}/{moved.pk}"

        for parent, accepted in ((theirs, False), (mine, True)):
            with self.subTest(parent=parent.name):
                parent_id = str(parent.pk)
                created = self.client.post(
                    ASSET_CATEGORIES_URL, {"name": "New", "parent_id": parent_id}, format="json"
                )
                updated = self.client.patch(detail, {"parent_id": parent_id}, format="json")
                if accepted:
                    self.assertEqual(created.status_code, 201, created.content)
                    self.assertEqual(updated.status_code, 200, updated.content)
                else:
                    self.assert_refused(created, "parent_id")
                    self.assert_refused(updated, "parent_id")

    def test_an_asset_cannot_name_the_other_schools_records(self) -> None:
        home = campus(self.tenant)
        moved = asset(self.tenant, campus=home)
        detail = f"{ASSETS_URL}/{moved.pk}"
        factories = {
            "asset_category_id": asset_category,
            "campus_id": campus,
            "supplier_id": supplier,
            "photo_file_id": asset_photo,
        }
        for field, make in factories.items():
            for tenant, accepted in ((self.other, False), (self.tenant, True)):
                with self.subTest(field, accepted=accepted):
                    change = {field: str(make(tenant).pk)}
                    body = {"name": "New", "campus_id": str(home.pk)} | change
                    created = self.client.post(ASSETS_URL, body, format="json")
                    updated = self.client.patch(detail, change, format="json")
                    if accepted:
                        self.assertEqual(created.status_code, 201, created.content)
                        self.assertEqual(updated.status_code, 200, updated.content)
                    else:
                        self.assert_refused(created, field)
                        self.assert_refused(updated, field)

    def test_the_other_schools_photo_answers_404(self) -> None:
        for tenant, expected in ((self.tenant, 200), (self.other, 404)):
            with self.subTest(expected):
                row = asset(tenant, photo_file=asset_photo(tenant))
                response = self.client.get(f"{ASSETS_URL}/{row.pk}/photo")
                self.assertEqual(response.status_code, expected, response.content)


class CustodyCrossTenantTests(AssetTestCase):
    """Another school's assets and assignments are not listed, acted on or named."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        self.today = str(self.tenant.local_date())

    def test_the_list_and_return_do_not_reach_the_other_school(self) -> None:
        mine, theirs = assignment(self.tenant), assignment(self.other)
        body = {"returned_on": self.today, "condition": "good"}

        listed = self.client.get(ASSET_ASSIGNMENTS_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        for row, expected in ((theirs, 404), (mine, 200)):
            url = f"{ASSET_ASSIGNMENTS_URL}/{row.pk}:return"
            self.assertEqual(self.client.post(url, body, format="json").status_code, expected)
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
        self.assertEqual(theirs.status, "active")

    def test_each_asset_action_answers_404(self) -> None:
        holder = str(staff_member(self.tenant).pk)
        cases = (
            ("assign", AssetStatus.IN_STORE, {"staff_id": holder, "assigned_on": self.today}, 201),
            ("dispose", AssetStatus.IN_STORE, {"outcome": "lost", "reason": "Missing"}, 200),
            ("recover", AssetStatus.LOST, {"reason": "Found"}, 200),
        )
        for action, status, body, accepted in cases:
            with self.subTest(action):
                mine, theirs = asset(self.tenant, status=status), asset(self.other, status=status)
                self.assertEqual(self.act(theirs, action, **body).status_code, 404)
                with tenant_context(self.other.id):
                    theirs.refresh_from_db()
                self.assertEqual(theirs.status, status)
                self.assertEqual(self.act(mine, action, **body).status_code, accepted)

    def test_the_other_schools_holder_or_asset_cannot_be_named(self) -> None:
        for field, make in (("staff_id", staff_member), ("room_id", room)):
            for school, accepted in ((self.other, False), (self.tenant, True)):
                with self.subTest(field, accepted=accepted):
                    row = asset(self.tenant, campus=self.campus)
                    place = self.campus if accepted else campus(school)
                    holder = {field: str(make(school, campus=place).pk)}
                    response = self.act(row, "assign", assigned_on=self.today, **holder)
                    if accepted:
                        self.assertEqual(response.status_code, 201, response.content)
                    else:
                        self.assert_refused(response, field)

        mine, theirs = asset(self.tenant), asset(self.other)
        body = {"staff_id": str(staff_member(self.tenant).pk), "assigned_on": self.today}
        for rows, expected in (([mine, theirs], 422), ([mine], 201)):
            ids = [str(row.pk) for row in rows]
            response = self.client.post(
                f"{ASSETS_URL}:bulk-assign", body | {"asset_ids": ids}, format="json"
            )
            self.assertEqual(response.status_code, expected, response.content)


class MaintenanceCrossTenantTests(AssetTestCase):
    """Another school's maintenance is not listed, read, changed or named."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        enable_feature(self.tenant, "module.fees_finance")
        self.other = TenantFactory()

    def test_list_read_and_edit_do_not_reach_the_other_school(self) -> None:
        mine, theirs = maintenance(self.tenant), maintenance(self.other)

        listed = self.client.get(ASSET_MAINTENANCE_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        for row, expected in ((theirs, 404), (mine, 200)):
            url = f"{ASSET_MAINTENANCE_URL}/{row.pk}"
            edited = self.client.patch(url, {"description": "Changed"}, format="json")
            self.assertEqual(self.client.get(url).status_code, expected)
            self.assertEqual(edited.status_code, expected, edited.content)
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
        self.assertEqual(theirs.description, "")

    def test_each_maintenance_action_answers_404(self) -> None:
        cases = (
            ("start", maintenance, {}),
            ("complete", repair_in_progress, {}),
            ("cancel", maintenance, {}),
            ("post-expense", finished_repair, {"cost": "10.00"}),
        )
        for action, make, fields in cases:
            for school, expected in ((self.other, 404), (self.tenant, 200)):
                with self.subTest(action, expected=expected):
                    row = make(school, expense_category=expense_category(school), **fields)
                    before = row.status
                    url = f"{ASSET_MAINTENANCE_URL}/{row.pk}:{action}"
                    response = self.client.post(url, {}, format="json")
                    self.assertEqual(response.status_code, expected, response.content)
                    if expected == 404:
                        with tenant_context(school.id):
                            row.refresh_from_db()
                        self.assertEqual((row.status, row.expense_id), (before, None))

    def test_the_other_schools_records_cannot_be_named(self) -> None:
        for field, make in (
            ("asset_id", asset),
            ("supplier_id", supplier),
            ("expense_category_id", expense_category),
        ):
            for school, accepted in ((self.other, False), (self.tenant, True)):
                with self.subTest(field, accepted=accepted):
                    body = {"asset_id": str(asset(self.tenant).pk), "maintenance_type": "repair"}
                    body[field] = str(make(school).pk)
                    response = self.client.post(ASSET_MAINTENANCE_URL, body, format="json")
                    if accepted:
                        self.assertEqual(response.status_code, 201, response.content)
                    else:
                        self.assert_refused(response, field)


class MyAssetsCrossTenantTests(AssetTestCase):
    """Items held in another school under the same account id stay there."""

    def test_the_other_schools_items_are_not_listed_or_reported(self) -> None:
        self.allow_everything()
        other = TenantFactory()
        mine, theirs = (
            assignment(school, staff=staff_member(school, user_id=self.user.pk)).asset
            for school in (self.tenant, other)
        )

        listed = self.client.get(MY_ASSETS_URL).json()["data"]
        self.assertEqual([row["asset_id"] for row in listed], [str(mine.pk)])
        for row, expected in ((theirs, 404), (mine, 201)):
            url = f"{MY_ASSETS_URL}/{row.pk}:report-fault"
            response = self.client.post(url, {"description": "Dead screen"}, format="json")
            self.assertEqual(response.status_code, expected, response.content)
        with tenant_context(other.id):
            theirs.refresh_from_db()
            self.assertEqual(theirs.status, "assigned")
            self.assertFalse(theirs.maintenance.exists())


class AssetJobsCrossTenantTests(AssetTestCase):
    """The import and the labels neither name, print nor hand out another school's records."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()

    def test_an_import_cannot_name_the_other_schools_records(self) -> None:
        asset_category(self.tenant, name="Ours")
        asset_category(self.other, name="Theirs")
        campus(self.other, code="FAR")
        rows = [f"Good,Ours,{self.campus.code}", f"Bad,Theirs,{self.campus.code}", "Bad,Ours,FAR"]
        content = "\n".join(["name,category,campus_code", *rows]).encode()

        job = self.run_job(f"{ASSETS_URL}:import", {"file": SimpleUploadedFile("a.csv", content)})

        refused = [(error["row"], error["field"]) for error in job.result["errors"]]
        self.assertEqual(refused, [("3", "category"), ("4", "campus_code")])
        for school, names in ((self.tenant, ["Good"]), (self.other, [])):
            with tenant_context(school.id):
                self.assertEqual(list(Asset.objects.values_list("name", flat=True)), names)

    def test_label_job_ignores_other_tenants_ids(self) -> None:
        mine, theirs = asset(self.tenant), asset(self.other)
        body = {"asset_ids": [str(mine.pk), str(theirs.pk)]}

        with patch("core.documents.render_pdf", return_value=b"%PDF-stub") as render:
            job = self.run_job(f"{ASSETS_URL}:print-labels", body, format="json")

        self.assertEqual((job.result["count"], job.result["skipped"]), (1, 1))
        self.assertIn(mine.asset_tag, render.call_args.args[0])
        self.assertNotIn(theirs.asset_tag, render.call_args.args[0])

    def test_the_other_schools_label_file_answers_404(self) -> None:
        # The same user id on both jobs, so only the school tells them apart.
        for school, expected in ((self.other, 404), (self.tenant, 200)):
            with self.subTest(expected), tenant_context(school.id):
                file = FileFactory(tenant=school, purpose="inventory.asset-labels")
                job = BackgroundJob.objects.create(
                    tenant=school,
                    job_type="assets.print-labels",
                    status="succeeded",
                    created_by=self.user.pk,
                    result={"result_file_id": str(file.pk)},
                )
            response = self.client.get(f"{ASSETS_URL}/label-jobs/{job.pk}/file")
            self.assertEqual(response.status_code, expected, response.content)


class StockCrossTenantTests(StockTestCase):
    """Another school's stock is not listed, moved or named."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        self.mine = stock_item(self.tenant, sku="PAPER", quantity=10)
        self.theirs = stock_item(self.other, sku="PAPER", quantity=10)

    def assert_theirs_unchanged(self) -> None:
        with tenant_context(self.other.id):
            self.theirs.refresh_from_db()
            self.assertEqual(self.theirs.movements.count(), 1)
        self.assertEqual(self.theirs.current_quantity, 10)

    def test_an_opening_cost_correction_answers_404(self) -> None:
        for item, expected in ((self.theirs, 404), (self.mine, 200)):
            url = f"{STOCK_ITEMS_URL}/{item.pk}:correct-opening-cost"
            response = self.client.post(url, {"unit_cost": "5.00"}, format="json")
            self.assertEqual(response.status_code, expected, response.content)
        self.assert_theirs_unchanged()

    def test_an_import_cannot_name_the_other_schools_records(self) -> None:
        asset_category(self.tenant, name="Ours")
        asset_category(self.other, name="Theirs")
        campus(self.other, code="FAR")
        here = self.campus.code
        rows = [f"Good,box,Ours,{here}", f"Bad,box,Theirs,{here}", "Bad,box,Ours,FAR"]
        content = "\n".join(["name,unit,category,campus_code", *rows]).encode()
        body = {"file": SimpleUploadedFile("stock.csv", content)}

        job = self.run_job(f"{STOCK_ITEMS_URL}:import", body)

        refused = [(error["row"], error["field"]) for error in job.result["errors"]]
        self.assertEqual(refused, [("3", "category"), ("4", "campus_code")])
        for school, count in ((self.tenant, 1), (self.other, 0)):
            with tenant_context(school.id):
                created = StockItem.objects.filter(name__in=["Good", "Bad"])
                self.assertEqual(created.count(), count)

    def test_the_ledger_holds_only_this_schools_movements(self) -> None:
        for params in ({}, {"stock_item_id": str(self.theirs.pk)}):
            with self.subTest(params):
                response = self.client.get(STOCK_MOVEMENTS_URL, params)
                self.assertEqual(response.status_code, 200, response.content)
                items = [row["stock_item_id"] for row in response.json()["data"]]
                self.assertEqual(items, [] if params else [str(self.mine.pk)])

    def test_a_movement_cannot_name_the_other_schools_records(self) -> None:
        self.assert_refused(self.move(self.theirs, "issue_out", 1), "stock_item_id")
        for school, accepted in ((self.other, False), (self.tenant, True)):
            with self.subTest(accepted=accepted):
                staff_id = str(staff_member(school).pk)
                response = self.move(self.mine, "issue_out", 1, issued_to_staff_id=staff_id)
                if accepted:
                    self.assertEqual(response.status_code, 201, response.content)
                else:
                    self.assert_refused(response, "issued_to_staff_id")
        self.assert_theirs_unchanged()

    def test_a_transfer_cannot_name_the_other_schools_items(self) -> None:
        self.assert_refused(self.transfer(self.mine, self.theirs, 1), "to_item_id")
        self.assert_refused(self.transfer(self.theirs, self.mine, 1), "from_item_id")
        annex = stock_item(self.tenant, sku="PAPER")

        accepted = self.transfer(self.mine, annex, 1)

        self.assertEqual(accepted.status_code, 201, accepted.content)
        self.assert_theirs_unchanged()

    def test_an_adjustment_cannot_name_the_other_schools_item(self) -> None:
        refused = self.request_adjustment(self.theirs, -1)
        self.assert_says(refused, stock_item_id="Choose an existing stock item.")
        self.allow("inventory.stock-adjustment.approve", user=UserFactory(tenant=self.other))
        of_ours = self.request_adjustment(self.mine, -1)
        self.assert_says(of_ours, decided_by=NOBODY_CAN_APPROVE)
        self.adjustment_approver()
        accepted = self.request_adjustment(self.mine, -1)
        self.assertEqual(accepted.status_code, 201, accepted.content)
        with tenant_context(self.other.id):
            self.assertFalse(self.theirs.adjustments.exists())

    def test_the_other_schools_adjustments_are_not_found(self) -> None:
        mine = stock_adjustment(self.tenant, stock_item=self.mine)
        rejected = stock_adjustment(self.tenant, stock_item=self.mine)
        theirs = stock_adjustment(self.other, stock_item=self.theirs)
        attempts = {
            "retrieve": (mine, lambda row: self.client.get(f"{STOCK_ADJUSTMENTS_URL}/{row.pk}")),
            "approve": (mine, lambda row: self.decide(row, "approve")),
            "reject": (rejected, lambda row: self.decide(row, "reject", decision_note="No")),
        }
        for name, (own, send) in attempts.items():
            with self.subTest(name):
                self.assertEqual(send(theirs).status_code, 404)
                self.assertEqual(send(own).status_code, 200)

        listed = self.client.get(STOCK_ADJUSTMENTS_URL).json()["data"]
        self.assertEqual({row["id"] for row in listed}, {str(mine.pk), str(rejected.pk)})
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
        self.assertEqual(theirs.status, "pending")
        self.assert_theirs_unchanged()

    def test_the_other_schools_requests_are_not_found(self) -> None:
        me = staff_member(self.tenant, user_id=self.user.pk)
        # Raised by a staff record with the caller's own user id: only the school differs.
        theirs = stock_request(
            self.other,
            lines=[(self.theirs, 1)],
            requested_by_staff=staff_member(self.other, user_id=self.user.pk),
        )
        attempts = {
            "retrieve": lambda row, item: self.client.get(f"{STOCK_REQUESTS_URL}/{row.pk}"),
            "approve": lambda row, item: self.change_request(row, "approve"),
            "reject": lambda row, item: self.change_request(row, "reject", decision_note="No"),
            "issue": lambda row, item: self.issue(row, [(item, 1)]),
            "cancel": lambda row, item: self.change_request(row, "cancel"),
        }
        mine = []
        for name, send in attempts.items():
            with self.subTest(name):
                fields = {"requested_by_staff": me} if name == "cancel" else {}
                own = stock_request(self.tenant, lines=[(self.mine, 1)], **fields)
                mine.append(str(own.pk))
                self.assertEqual(send(theirs, self.theirs).status_code, 404)
                self.assertEqual(send(own, self.mine).status_code, 200)

        listed = self.client.get(STOCK_REQUESTS_URL).json()["data"]
        self.assertEqual({row["id"] for row in listed}, set(mine))
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
        self.assertEqual(theirs.status, "submitted")
        self.assert_theirs_unchanged()

    def test_a_request_cannot_name_the_other_schools_records(self) -> None:
        staff_member(self.tenant, user_id=self.user.pk)
        here, there = self.mine.campus_id, self.theirs.campus_id

        by_item = self.request_stock([(self.theirs, 1)], campus_id=here)
        self.assert_refused(by_item, "items.0.item_id")
        by_campus = self.request_stock([(self.theirs, 1)], campus_id=there)
        self.assert_refused(by_campus, "campus_id")

        accepted = self.request_stock([(self.mine, 1)], campus_id=here)
        self.assertEqual(accepted.status_code, 201, accepted.content)

    def test_the_other_schools_audits_are_not_found(self) -> None:
        self.adjustment_approver()
        theirs = stock_audit(self.other, lines=[(self.theirs, 8)])
        counted = stock_audit(self.tenant, lines=[(self.mine, 8)])
        canceled = stock_audit(self.tenant)
        attempts = {
            "retrieve": (
                counted,
                lambda row, item: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}"),
            ),
            "items": (
                counted,
                lambda row, item: self.client.get(f"{STOCK_AUDITS_URL}/{row.pk}/items"),
            ),
            "count": (counted, lambda row, item: self.enter_counts(row, [(item, 7)])),
            "close": (counted, lambda row, item: self.change_audit(row, "close")),
            "cancel": (canceled, lambda row, item: self.change_audit(row, "cancel")),
        }
        for name, (own, send) in attempts.items():
            with self.subTest(name):
                self.assertEqual(send(theirs, self.theirs).status_code, 404)
                self.assertEqual(send(own, self.mine).status_code, 200)

        listed = self.client.get(STOCK_AUDITS_URL).json()["data"]
        self.assertEqual({row["id"] for row in listed}, {str(counted.pk), str(canceled.pk)})
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
            self.assertEqual(theirs.items.get().counted_quantity, 8)
            self.assertFalse(theirs.adjustments.exists())
        self.assertEqual(theirs.status, "counting")
        self.assert_theirs_unchanged()

    def test_an_audit_cannot_name_the_other_schools_records(self) -> None:
        here = self.mine.campus_id
        foreign_category = str(asset_category(self.other).pk)

        by_campus = self.start_audit(campus_id=self.theirs.campus_id)
        self.assert_refused(by_campus, "campus_id")
        by_category = self.start_audit(campus_id=here, asset_category_id=foreign_category)
        self.assert_refused(by_category, "asset_category_id")
        accepted = self.start_audit(campus_id=here)
        self.assertEqual(accepted.status_code, 201, accepted.content)
        with tenant_context(self.tenant.id):
            row = StockAudit.objects.get()

        by_item = self.enter_counts(row, [(self.mine, 8), (self.theirs, 8)])
        self.assert_refused(by_item, "items.1.stock_item_id")
        self.assertIsNone(self.sheet_line(row, self.mine).counted_quantity)
        self.assertEqual(self.enter_counts(row, [(self.mine, 8)]).status_code, 200)

    def test_the_catalog_holds_only_this_schools_items(self) -> None:
        listed = self.client.get(STOCK_CATALOG_URL).json()["data"]

        self.assertEqual([row["id"] for row in listed], [str(self.mine.pk)])

    def test_the_request_campuses_are_only_this_schools(self) -> None:
        listed = self.client.get(STOCK_CATALOG_CAMPUSES_URL).json()["data"]

        ids = {row["id"] for row in listed}
        self.assertIn(str(self.mine.campus_id), ids)
        self.assertNotIn(str(self.theirs.campus_id), ids)

    def test_the_other_schools_purchase_orders_are_not_found(self) -> None:
        mine = purchase_order(self.tenant)
        theirs = purchase_order(self.other)
        sends = {
            "retrieve": lambda row: self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}"),
            "edit": lambda row: self.edit_order(row, notes="Mine now", lines=[]),
        }
        for name, send in sends.items():
            with self.subTest(name):
                self.assertEqual(send(theirs).status_code, 404)
                self.assertEqual(send(mine).status_code, 200)

        listed = self.client.get(PURCHASE_ORDERS_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
            self.assertEqual((theirs.notes, theirs.lines.count()), ("", 1))

    def test_the_other_schools_purchase_orders_cannot_be_moved_on(self) -> None:
        self.allow(PO_APPROVE_KEY, user=UserFactory(tenant=self.tenant))
        cases = (
            ("submit", "draft", {}),
            ("approve", "pending_approval", {}),
            ("reject", "pending_approval", {"decision_note": "No"}),
            ("order", "approved", {}),
            ("cancel", "ordered", {"cancel_reason": "No"}),
            ("close", "partially_received", {"closed_short_reason": "No"}),
        )
        for action, status, body in cases:
            with self.subTest(action):
                mine = purchase_order(self.tenant, status=status)
                theirs = purchase_order(self.other, status=status)
                self.assertEqual(self.change_order(theirs, action, **body).status_code, 404)
                response = self.change_order(mine, action, **body)
                self.assertEqual(response.status_code, 200, response.content)
                with tenant_context(self.other.id):
                    theirs.refresh_from_db()
                self.assertEqual(theirs.status, status)

    def test_the_other_schools_purchase_orders_cannot_be_received(self) -> None:
        placed = {"status": "ordered", "order_date": self.tenant.local_date()}
        mine = purchase_order(self.tenant, lines=[{"stock_item": self.mine}], **placed)
        theirs = purchase_order(self.other, lines=[{"stock_item": self.theirs}], **placed)
        with tenant_context(self.other.id):
            their_line = theirs.lines.get()
        with tenant_context(self.tenant.id):
            my_line = mine.lines.get()

        def receive(row, line):
            body = {
                "updated_at": self.order_version(row),
                "received_on": str(self.tenant.local_date()),
                "lines": [{"id": str(line.pk), "quantity": "1"}],
            }
            return self.send(f"{PURCHASE_ORDERS_URL}/{row.pk}:receive", body)

        self.assertEqual(receive(theirs, their_line).status_code, 404)
        self.assert_says(receive(mine, their_line), lines__0__id=UNKNOWN_LINE)
        with tenant_context(self.other.id):
            their_line.refresh_from_db()
            self.theirs.refresh_from_db()
            self.assertEqual(theirs.receipts.count(), 0)
        self.assertEqual((their_line.received_quantity, self.theirs.current_quantity), (0, 10))

        response = receive(mine, my_line)
        self.assertEqual(response.status_code, 200, response.content)

    def test_the_other_schools_receipts_and_purchases_are_not_shown(self) -> None:
        orders = {}
        for tenant, item in ((self.tenant, self.mine), (self.other, self.theirs)):
            row = purchase_order(tenant, lines=[{"stock_item": item}], status="partially_received")
            with tenant_context(tenant.id):
                receipt = PurchaseReceipt.objects.create(
                    tenant=tenant,
                    purchase_order=row,
                    received_on=tenant.local_date(),
                    idempotency_key="same in both schools",
                    received_by=self.user.pk,
                )
                PurchaseReceiptItem.objects.create(
                    tenant=tenant,
                    purchase_receipt=receipt,
                    purchase_order_item=row.lines.get(),
                    quantity=1,
                )
            orders[tenant] = row
        cases = (
            (
                f"{PURCHASE_ORDERS_URL}/{orders[self.other].pk}/receipts",
                f"{PURCHASE_ORDERS_URL}/{orders[self.tenant].pk}/receipts",
            ),
            (
                f"{STOCK_ITEMS_URL}/{self.theirs.pk}/purchase-history",
                f"{STOCK_ITEMS_URL}/{self.mine.pk}/purchase-history",
            ),
        )
        for theirs, mine in cases:
            with self.subTest(theirs):
                self.assertEqual(self.client.get(theirs).status_code, 404)
                response = self.client.get(mine)
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(len(response.json()["data"]), 1)

    def test_a_purchase_order_cannot_name_the_other_schools_records(self) -> None:
        header = {
            "supplier_id": supplier(self.tenant).pk,
            "campus_id": self.mine.campus_id,
            "expense_category_id": expense_category(self.tenant).pk,
        }
        stock_line = {
            "item_type": "stock_item",
            "stock_item_id": self.mine.pk,
            "quantity": "1",
            "unit_price": "1",
        }
        asset_line = {
            "item_type": "asset",
            "asset_category_id": asset_category(self.tenant).pk,
            "description": "Laptop",
            "quantity": "1",
            "unit_price": "1",
        }
        self.assertEqual(self.draft_order(stock_line, asset_line, **header).status_code, 201)
        foreign_header = {
            "supplier_id": supplier(self.other).pk,
            "campus_id": self.theirs.campus_id,
            "expense_category_id": expense_category(self.other).pk,
        }
        for field, foreign in foreign_header.items():
            with self.subTest(field):
                self.assert_refused(self.draft_order(**(header | {field: foreign})), field)

        foreign_lines = (
            stock_line | {"stock_item_id": self.theirs.pk},
            asset_line | {"asset_category_id": asset_category(self.other).pk},
        )
        refused = self.draft_order(*foreign_lines, **header)
        self.assert_refused(refused, "lines.0.stock_item_id", "lines.1.asset_category_id")
        with tenant_context(self.tenant.id):
            self.assertEqual(PurchaseOrder.objects.count(), 1)

    def test_the_other_schools_invoices_are_not_found(self) -> None:
        mine = purchase_invoice(self.tenant, file=invoice_file(self.user))
        theirs = purchase_invoice(self.other, file=invoice_file(UserFactory(tenant=self.other)))

        listed = self.client.get(PURCHASE_INVOICES_URL).json()["data"]
        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])

        def correct(row: PurchaseInvoice):
            url = f"{PURCHASE_INVOICES_URL}/{row.pk}"
            return self.client.patch(url, {"variance_note": "Changed"}, format="json")

        def open_order(row: PurchaseInvoice, page: str):
            return self.client.get(f"{PURCHASE_ORDERS_URL}/{row.purchase_order_id}/{page}")

        # Finance is off, so posting the school's own invoice is refused with 422.
        cases = {
            "retrieve": (lambda row: self.client.get(f"{PURCHASE_INVOICES_URL}/{row.pk}"), 200),
            "correct": (correct, 200),
            "file": (lambda row: self.client.get(f"{PURCHASE_INVOICES_URL}/{row.pk}/file"), 200),
            "post-expense": (
                lambda row: self.client.post(f"{PURCHASE_INVOICES_URL}/{row.pk}:post-expense"),
                422,
            ),
            "match": (lambda row: open_order(row, "match"), 200),
            "pdf": (lambda row: open_order(row, "pdf"), 200),
        }
        with patch("core.documents.render_pdf", return_value=b"%PDF-stub"):
            for name, (send, own_status) in cases.items():
                with self.subTest(name):
                    self.assertEqual(send(theirs).status_code, 404)
                    response = send(mine)
                    self.assertEqual(response.status_code, own_status, response.content)
        with tenant_context(self.other.id):
            theirs.refresh_from_db()
        self.assertEqual(theirs.variance_note, "")

    def test_an_invoice_cannot_name_the_other_schools_records(self) -> None:
        def received(tenant, item):
            line = {"stock_item": item, "received_quantity": 10}
            return purchase_order(tenant, lines=[line], status="received")

        body = {
            "purchase_order_id": received(self.tenant, self.mine).pk,
            "expense_category_id": expense_category(self.tenant).pk,
            "file_id": invoice_file(self.user).pk,
            "invoice_no": "INV-1",
            "invoice_date": self.tenant.local_date(),
            "amount": "10.00",
        }
        # The file carries this user's id, so only its school is wrong.
        their_file = invoice_file(UserFactory(tenant=self.other), created_by=self.user.pk)
        foreign = {
            "purchase_order_id": received(self.other, self.theirs).pk,
            "expense_category_id": expense_category(self.other).pk,
            "file_id": their_file.pk,
        }
        for field, value in foreign.items():
            with self.subTest(field):
                response = self.client.post(
                    PURCHASE_INVOICES_URL, body | {field: value}, format="json"
                )
                self.assert_refused(response, field)

        response = self.client.post(PURCHASE_INVOICES_URL, body, format="json")
        self.assertEqual(response.status_code, 201, response.content)

    def test_a_stock_item_cannot_name_the_other_schools_records(self) -> None:
        for field, make in (("campus_id", campus), ("asset_category_id", asset_category)):
            for school, accepted in ((self.other, False), (self.tenant, True)):
                with self.subTest(field, accepted=accepted):
                    body = {"name": "New", "unit": "pcs", "campus_id": str(self.campus.pk)}
                    body[field] = str(make(school).pk)
                    response = self.client.post(STOCK_ITEMS_URL, body, format="json")
                    if accepted:
                        self.assertEqual(response.status_code, 201, response.content)
                    else:
                        self.assert_refused(response, field)

    def test_an_edit_cannot_name_the_other_schools_category(self) -> None:
        for school, accepted in ((self.other, False), (self.tenant, True)):
            with self.subTest(accepted=accepted):
                body = {"asset_category_id": str(asset_category(school).pk)}
                url = f"{STOCK_ITEMS_URL}/{self.mine.pk}"
                response = self.client.patch(url, body, format="json")
                if accepted:
                    self.assertEqual(response.status_code, 200, response.content)
                else:
                    self.assert_refused(response, "asset_category_id")
