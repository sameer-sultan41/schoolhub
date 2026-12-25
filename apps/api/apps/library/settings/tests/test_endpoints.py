"""`GET/PATCH /library-settings` (library.md §16)."""

from __future__ import annotations

from decimal import Decimal

from apps.fees_finance.models import FeeHeadCategory
from apps.library.settings.services import LibrarySettings, library_settings
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    configure_library,
    disable_feature,
    enable_feature,
    make_fee_head,
    stored_library,
)
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context

URL = "/api/v1/library-settings"

DEFAULTS = {
    "student_max_books": 3,
    "staff_max_books": 5,
    "student_loan_days": 14,
    "staff_loan_days": 30,
    "max_renewals": 2,
    "overdue_rate_per_day": "0.00",
    "grace_days": 0,
    "overdue_fine_cap": None,
    "blocking_threshold": None,
    "reminder_days_before": [2, 0],
    "fine_fee_head_id": None,
    "accession_pattern": "ACC-{seq:06d}",
    "member_no_pattern": "LIB-{seq:05d}",
}


class LibrarySettingsReadTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("library.settings.view")

    def effective(self) -> LibrarySettings:
        with tenant_context(self.tenant.id):
            return library_settings()

    def test_defaults_when_unset(self) -> None:
        response = self.client.get(URL)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"], {**DEFAULTS, "fine_fee_head_options": []})

    def test_stored_values_are_read(self) -> None:
        configure_library(
            self.tenant,
            staff_max_books=8,
            overdue_rate_per_day="2.50",
            overdue_fine_cap="100.00",
            reminder_days_before=[1, 5],
        )

        config = self.effective()

        self.assertEqual(config.staff_max_books, 8)
        self.assertEqual(config.overdue_rate_per_day, Decimal("2.50"))
        self.assertEqual(config.overdue_fine_cap, Decimal("100.00"))
        self.assertEqual(config.reminder_days_before, (5, 1))

    def test_malformed_stored_value_falls_back(self) -> None:
        malformed = {
            "student_max_books": True,
            "staff_max_books": "8",
            "student_loan_days": 0,
            "staff_loan_days": 9999,
            "max_renewals": -1,
            "overdue_rate_per_day": "NaN",
            "grace_days": 1.5,
            "overdue_fine_cap": "abc",
            "blocking_threshold": "0.00",
            "reminder_days_before": [2, "1"],
            "fine_fee_head_id": "not-a-uuid",
            "accession_pattern": "{seq.__class__}",
        }
        # One valid key beside them: the fallback is per field, not for the whole policy.
        configure_library(self.tenant, **malformed, member_no_pattern="M{seq:03d}")

        self.assertEqual(self.effective(), LibrarySettings(member_no_pattern="M{seq:03d}"))

    def test_librarian_receives_fine_head_options(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        fine = make_fee_head(self.tenant, code="LIB-FINE", name="Library fine")
        make_fee_head(self.tenant, category=FeeHeadCategory.TUITION)
        make_fee_head(self.tenant, is_active=False)
        librarian = self.client_as("librarian")

        # The reason the options are here at all.
        self.assertEqual(librarian.get("/api/v1/fee-heads").status_code, 403)
        self.assertEqual(
            librarian.get(URL).json()["data"]["fine_fee_head_options"],
            [{"id": str(fine.pk), "code": "LIB-FINE", "name": "Library fine"}],
        )

        disable_feature(self.tenant, "module.fees_finance")

        self.assertEqual(librarian.get(URL).json()["data"]["fine_fee_head_options"], [])

    def test_module_off_returns_403(self) -> None:
        self.assertEqual(self.client.get(URL).status_code, 200)

        disable_feature(self.tenant, "module.library")
        response = self.client.get(URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")


class LibrarySettingsUpdateTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("library.settings.view", "library.settings.update")

    def patch(self, body: dict):
        return self.client.patch(URL, body, format="json")

    def test_patch_merges_only_sent_keys(self) -> None:
        configure_library(self.tenant, student_max_books=4, overdue_fine_cap="50.00")

        response = self.patch({"overdue_rate_per_day": "1.5", "overdue_fine_cap": None})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            stored_library(self.tenant),
            {"student_max_books": 4, "overdue_rate_per_day": "1.50", "overdue_fine_cap": None},
        )
        self.assertEqual(
            response.json()["data"],
            {
                **DEFAULTS,
                "student_max_books": 4,
                "overdue_rate_per_day": "1.50",
                "fine_fee_head_options": [],
            },
        )

    def test_patch_is_audited_with_before_and_after(self) -> None:
        self.patch({"grace_days": 3})

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_type="tenancy.tenantsettings", action="update")
        self.assertEqual(entry.actor_id, self.user.pk)
        self.assertEqual(entry.before, DEFAULTS)
        self.assertEqual(entry.after, {**DEFAULTS, "grace_days": 3})

    def test_pattern_without_seq_rejected(self) -> None:
        for field in ("accession_pattern", "member_no_pattern"):
            with self.subTest(field=field):
                accepted = self.patch({field: "BK-{seq:04d}"})
                refused = self.patch({field: "BK-"})

                self.assertEqual(accepted.status_code, 200)
                self.assertEqual(refused.status_code, 400)
                self.assertEqual(self.field_errors(refused), {field})
                self.assertEqual(stored_library(self.tenant)[field], "BK-{seq:04d}")

    def test_spaces_in_a_pattern_are_collapsed(self) -> None:
        for field in ("accession_pattern", "member_no_pattern"):
            with self.subTest(field=field):
                self.patch({field: "BK  {seq:04d}"})

                self.assertEqual(stored_library(self.tenant)[field], "BK {seq:04d}")

    def test_non_fine_head_rejected(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        fine = make_fee_head(self.tenant)
        refused_heads = {
            "tuition": make_fee_head(self.tenant, category=FeeHeadCategory.TUITION),
            "archived": make_fee_head(self.tenant, is_active=False),
        }

        self.assertEqual(self.patch({"fine_fee_head_id": str(fine.pk)}).status_code, 200)
        for name, head in refused_heads.items():
            with self.subTest(head=name):
                refused = self.patch({"fine_fee_head_id": str(head.pk)})

                self.assertEqual(refused.status_code, 400)
                self.assertEqual(self.field_errors(refused), {"fine_fee_head_id"})
        self.assertEqual(stored_library(self.tenant)["fine_fee_head_id"], str(fine.pk))

    def test_resending_stored_head_saves_when_finance_is_off(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        head_id = str(make_fee_head(self.tenant).pk)
        self.assertEqual(self.patch({"fine_fee_head_id": head_id}).status_code, 200)
        disable_feature(self.tenant, "module.fees_finance")

        response = self.patch({"fine_fee_head_id": head_id, "grace_days": 3})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            stored_library(self.tenant), {"fine_fee_head_id": head_id, "grace_days": 3}
        )

    def test_resending_stored_head_saves_when_head_is_inactive(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        head_id = str(make_fee_head(self.tenant, is_active=False).pk)
        configure_library(self.tenant, fine_fee_head_id=head_id)

        response = self.patch({"fine_fee_head_id": head_id, "grace_days": 3})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            stored_library(self.tenant), {"fine_fee_head_id": head_id, "grace_days": 3}
        )

    def test_changing_to_another_inactive_head_is_refused(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        stored = str(make_fee_head(self.tenant, is_active=False).pk)
        other = str(make_fee_head(self.tenant, is_active=False).pk)
        configure_library(self.tenant, fine_fee_head_id=stored)

        refused = self.patch({"fine_fee_head_id": other, "grace_days": 3})

        self.assertEqual(refused.status_code, 400)
        self.assertEqual(self.field_errors(refused), {"fine_fee_head_id"})
        self.assertEqual(stored_library(self.tenant), {"fine_fee_head_id": stored})

    def test_out_of_range_values_rejected(self) -> None:
        for field, value in (
            ("student_max_books", 0),
            ("staff_loan_days", 367),
            ("overdue_rate_per_day", "-1"),
            ("overdue_fine_cap", "0"),
            ("blocking_threshold", "0"),
            ("reminder_days_before", [1, 2, 3, 4, 5, 6]),
        ):
            with self.subTest(field=field):
                refused = self.patch({field: value})

                self.assertEqual(refused.status_code, 400)
                self.assertIn(field, self.field_errors(refused))

    def test_librarian_can_update_teacher_cannot(self) -> None:
        body = {"max_renewals": 1}

        allowed = self.client_as("librarian").patch(URL, body, format="json")
        denied = self.client_as("teacher").patch(URL, {"max_renewals": 7}, format="json")

        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(denied.json()["error"]["code"], "permission_denied")
        self.assertEqual(stored_library(self.tenant), body)
