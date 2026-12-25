"""Who sees a staff member's personal fields, and who always reaches their own record (ADR-0061)."""

from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.school_organization.tests.factories import (
    CampusFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.staff_management.models import Staff
from apps.staff_management.tests.base import StaffManagementAPITestCase
from apps.staff_management.tests.factories import (
    FileFactory,
    StaffDocumentFactory,
    StaffFactory,
    StaffQualificationFactory,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

PERSONAL = {
    "national_id": "42101-1234567-1",
    "date_of_birth": "1985-06-01",
    "address": {"city": "Karachi"},
    "exit_reason": "Family reasons.",
}
HIDDEN = dict.fromkeys(PERSONAL)


class PrivacyTestCase(StaffManagementAPITestCase):
    def person(self, **fields) -> Staff:
        with tenant_context(self.tenant.id):
            fields = {"campus": self.campus, **PERSONAL, **fields}
            return StaffFactory(tenant=self.tenant, **fields)

    def assert_shown(self, row: dict, *, visible: bool) -> None:
        self.assertEqual({field: row[field] for field in PERSONAL}, PERSONAL if visible else HIDDEN)
        self.assertIs(row["sensitive_fields_visible"], visible)


class SensitiveFieldTests(PrivacyTestCase):
    def both_reads(self, staff: Staff) -> list[dict]:
        listed = self.client.get("/api/v1/staff").json()["data"]
        retrieved = self.client.get(f"/api/v1/staff/{staff.pk}").json()["data"]
        return [next(row for row in listed if row["id"] == str(staff.pk)), retrieved]

    def test_a_colleague_sees_the_directory_not_the_file(self) -> None:
        grant_default_role(self.user, "teacher")
        staff = self.person()

        for row in self.both_reads(staff):
            self.assert_shown(row, visible=False)
            self.assertEqual(row["phone"], staff.phone)

    def test_whoever_manages_staff_records_sees_them(self) -> None:
        staff = self.person()
        for key in ("create", "update", "delete"):
            with self.subTest(key=key):
                user = UserFactory(tenant=self.tenant)
                grant(user, "staff.staff.view", f"staff.staff.{key}")
                authenticate(self.client, user)
                for row in self.both_reads(staff):
                    self.assert_shown(row, visible=True)

    def test_the_person_sees_their_own(self) -> None:
        self.allow("staff.staff.view")
        mine = self.person(user_id=self.user.pk)

        for row in self.both_reads(mine):
            self.assert_shown(row, visible=True)

    def test_a_campus_manager_sees_them_for_their_campus_only(self) -> None:
        self.allow("staff.staff.view")
        grant(
            self.user,
            "staff.staff.update",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)
        here = self.person()
        there = self.person(campus=north, national_id="42101-7654321-1")

        for row in self.both_reads(here):
            self.assert_shown(row, visible=True)
        for row in self.both_reads(there):
            self.assert_shown(row, visible=False)

    def test_the_login_address_is_shown_to_whoever_manages_the_record(self) -> None:
        """It does not follow `Staff.email`, so a role could go to an inbox nobody expects."""
        account = UserFactory(tenant=self.tenant, email="signs.in@example.test")
        staff = self.person(user_id=account.pk, email="on.file@example.test")

        self.allow("staff.staff.view")
        for row in self.both_reads(staff):
            self.assertIsNone(row["login_email"])
        self.allow("staff.staff.update")
        for row in self.both_reads(staff):
            self.assertEqual(row["login_email"], "signs.in@example.test")

    def test_the_list_asks_once_however_many_rows(self) -> None:
        self.allow("staff.staff.view")
        self.person()
        self.client.get("/api/v1/staff")  # fill the caches first
        with CaptureQueriesContext(connection) as before:
            self.client.get("/api/v1/staff")
        for number in range(3):
            self.person(national_id=f"other-{number}")

        with self.assertNumQueries(len(before)):
            self.client.get("/api/v1/staff")

    def test_the_audit_row_names_the_personal_fields_given_but_not_their_values(self) -> None:
        """A create has no campus check, so a campus manager can file a record elsewhere."""
        grant(
            self.user,
            "staff.staff.view",
            "staff.staff.create",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant)

        response = self.client.post(
            "/api/v1/staff",
            {
                "first_name": "Hina",
                "last_name": "Raza",
                "staff_type": "teaching",
                "campus_id": str(north.pk),
                "joining_date": "2026-04-01",
                "phone": "+923001112223",
                "date_of_birth": PERSONAL["date_of_birth"],
                "custom_fields": {"blood_group": "AB negative"},
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        created = response.json()["data"]
        self.assertIsNone(created["date_of_birth"])
        audit = AuditLog.objects.get(action="create", resource_id=created["id"])
        self.assertEqual(audit.after["sensitive_fields_given"], ["date_of_birth"])
        self.assertEqual(audit.after["custom_fields"], ["blood_group"])
        self.assertNotIn(PERSONAL["date_of_birth"], str(audit.after))
        self.assertNotIn("AB negative", str(audit.after))


class OwnRecordAtAssignedScopeTests(PrivacyTestCase):
    """`assigned` means a manager's reports, so a teacher's own row needs its own rule (§4)."""

    def setUp(self) -> None:
        super().setUp()
        grant_default_role(self.user, "teacher", scope=RecordScope.ASSIGNED)
        self.mine = self.person(user_id=self.user.pk)
        self.theirs = self.person(national_id="42101-7654321-1")

    def test_reads_their_own_record_and_nobody_elses(self) -> None:
        mine = self.client.get(f"/api/v1/staff/{self.mine.pk}")
        self.assertEqual(mine.status_code, status.HTTP_200_OK, mine.json())
        self.assert_shown(mine.json()["data"], visible=True)

        theirs = self.client.get(f"/api/v1/staff/{self.theirs.pk}")
        self.assertEqual(theirs.status_code, status.HTTP_404_NOT_FOUND)

    def test_reads_and_adds_their_own_qualifications_and_documents(self) -> None:
        with tenant_context(self.tenant.id):
            for staff in (self.mine, self.theirs):
                StaffQualificationFactory(tenant=self.tenant, staff=staff)
                StaffDocumentFactory(
                    tenant=self.tenant, staff=staff, file=FileFactory(tenant=self.tenant)
                )
        for resource in ("qualifications", "documents"):
            with self.subTest(resource=resource):
                mine = self.client.get(f"/api/v1/staff/{self.mine.pk}/{resource}")
                self.assertEqual(mine.status_code, status.HTTP_200_OK, mine.json())
                self.assertEqual(len(mine.json()["data"]), 1)
                theirs = self.client.get(f"/api/v1/staff/{self.theirs.pk}/{resource}")
                self.assertEqual(theirs.status_code, status.HTTP_404_NOT_FOUND)

        body = {"qualification_type": "degree", "title": "BSc"}
        added = self.client.post(
            f"/api/v1/staff/{self.mine.pk}/qualifications", body, format="json"
        )
        self.assertEqual(added.status_code, status.HTTP_201_CREATED, added.json())
        refused = self.client.post(
            f"/api/v1/staff/{self.theirs.pk}/qualifications", body, format="json"
        )
        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
