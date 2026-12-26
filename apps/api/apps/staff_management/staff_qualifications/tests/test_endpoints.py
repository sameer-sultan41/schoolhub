"""Tests for staff qualifications — nested-resource create/list, verification,
and file-purpose/status checks.

Mirrors student_management/tests/test_guardians_documents.py's document
pattern (that file's ``StudentDocumentTests``).
"""

from __future__ import annotations

from unittest.mock import patch

from django.utils import timezone
from rest_framework import status

from apps.staff_management.models import StaffQualification
from apps.staff_management.staff_qualifications.viewset import StaffQualificationViewSet
from apps.staff_management.tests.base import StaffManagementAPITestCase as _BaseAPITestCase
from apps.staff_management.tests.factories import (
    FileFactory,
    StaffFactory,
    StaffQualificationFactory,
)
from core.audit.models import AuditLog
from core.files.models import FileStatus
from core.tenancy.context import tenant_context


class StaffManagementAPITestCase(_BaseAPITestCase):
    """Adds a staff member to the shared base — every test here operates on

    one nested under a staff record, unlike the Staff/Designation resources'
    own tests, which need the base's roster left empty.
    """

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.staff = StaffFactory(tenant=self.tenant, campus=self.campus)
        # The view and create keys reach only the caller's own record; a colleague's also takes
        # `/staff`' own key and a manager's one (`_StaffRecordMixin.reachable_staff`).
        self.allow("staff.staff.view", "staff.qualification.verify")


class QualificationTests(StaffManagementAPITestCase):
    def test_add_a_qualification_and_list_it(self) -> None:
        self.allow("staff.qualification.create", "staff.qualification.view")

        create_response = self.client.post(
            f"/api/v1/staff/{self.staff.pk}/qualifications",
            {"qualification_type": "degree", "title": "B.Ed", "year_awarded": 2020},
            format="json",
        )
        self.assertEqual(
            create_response.status_code, status.HTTP_201_CREATED, create_response.json()
        )

        list_response = self.client.get(f"/api/v1/staff/{self.staff.pk}/qualifications")
        ids = {row["id"] for row in list_response.json()["data"]}
        self.assertIn(create_response.json()["data"]["id"], ids)

    def test_a_year_awarded_in_the_future_is_rejected(self) -> None:
        self.allow("staff.qualification.create", "staff.qualification.view")

        response = self.client.post(
            f"/api/v1/staff/{self.staff.pk}/qualifications",
            {"qualification_type": "degree", "title": "B.Ed", "year_awarded": 2999},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(response.json()["error"]["code"], "domain_rule_violation")

    def test_a_year_awarded_in_the_past_is_accepted(self) -> None:
        """Positive control: the rejection above is about the future, not about the field."""
        self.allow("staff.qualification.create", "staff.qualification.view")

        response = self.client.post(
            f"/api/v1/staff/{self.staff.pk}/qualifications",
            {"qualification_type": "degree", "title": "B.Ed", "year_awarded": 2020},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_attaching_a_qualification_document_with_a_wrong_purpose_file_is_rejected(self) -> None:
        self.allow("staff.qualification.create", "staff.qualification.view")
        with tenant_context(self.tenant.id):
            wrong_purpose_file = FileFactory(
                tenant=self.tenant,
                purpose="staff.document",
                status=FileStatus.READY,
                created_by=self.user.pk,
            )

        response = self.client.post(
            f"/api/v1/staff/{self.staff.pk}/qualifications",
            {
                "qualification_type": "degree",
                "title": "B.Ed",
                "document_file_id": str(wrong_purpose_file.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_attaching_a_qualification_document_with_an_unconfirmed_file_is_rejected(self) -> None:
        self.allow("staff.qualification.create", "staff.qualification.view")
        with tenant_context(self.tenant.id):
            pending_file = FileFactory(
                tenant=self.tenant,
                purpose="staff.qualification",
                status=FileStatus.PENDING,
                created_by=self.user.pk,
            )

        response = self.client.post(
            f"/api/v1/staff/{self.staff.pk}/qualifications",
            {
                "qualification_type": "degree",
                "title": "B.Ed",
                "document_file_id": str(pending_file.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_attaching_a_qualification_document_with_a_ready_matching_file_is_accepted(
        self,
    ) -> None:
        """Positive control: the rejections above are about purpose/status, not the field."""
        self.allow("staff.qualification.create", "staff.qualification.view")
        with tenant_context(self.tenant.id):
            ready_file = FileFactory(
                tenant=self.tenant,
                purpose="staff.qualification",
                status=FileStatus.READY,
                created_by=self.user.pk,
            )

        response = self.client.post(
            f"/api/v1/staff/{self.staff.pk}/qualifications",
            {
                "qualification_type": "degree",
                "title": "B.Ed",
                "document_file_id": str(ready_file.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())


class QualificationDecisionTests(StaffManagementAPITestCase):
    """`:verify`, and what an edit does to a decision (§11, ADR-0051, ADR-0069)."""

    def setUp(self) -> None:
        super().setUp()
        self.allow("staff.qualification.view", "staff.qualification.update")

    def qualification(self, *, file_fields: dict | None = None, **fields) -> StaffQualification:
        with tenant_context(self.tenant.id):
            file = FileFactory(
                tenant=self.tenant,
                purpose="staff.qualification",
                created_by=self.user.pk,
                **(file_fields or {}),
            )
            return StaffQualificationFactory(
                tenant=self.tenant,
                staff=self.staff,
                **{"title": "B.Ed", "document_file": file, **fields},
            )

    def decided(self, decision: str) -> StaffQualification:
        return self.qualification(
            verification_status=decision, verified_by=self.user.pk, verified_at=timezone.now()
        )

    def url(self, row: StaffQualification) -> str:
        return f"/api/v1/staff-qualifications/{row.pk}"

    def verify(self, row: StaffQualification, decision: str = "verified", *, seen=None):
        seen = seen or self.client.get(self.url(row)).json()["data"]["updated_at"]
        return self.client.post(
            f"{self.url(row)}:verify", {"decision": decision, "updated_at": seen}, format="json"
        )

    def edit(self, row: StaffQualification, **body):
        return self.client.patch(self.url(row), body, format="json")

    def stored_status(self, row: StaffQualification) -> str:
        with tenant_context(self.tenant.id):
            return StaffQualification.objects.get(pk=row.pk).verification_status

    def test_verify_a_qualification(self) -> None:
        response = self.verify(self.qualification())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["verification_status"], "verified")
        self.assertEqual(response.json()["data"]["verified_by"], str(self.user.pk))

    def test_verifying_a_qualification_twice_is_a_conflict(self) -> None:
        row = self.qualification()
        self.verify(row)

        self.assertEqual(self.verify(row).status_code, status.HTTP_409_CONFLICT)

    def test_verifying_needs_a_certificate_that_opens(self) -> None:
        for name, row in (
            ("none", self.qualification(document_file=None)),
            ("not ready", self.qualification(file_fields={"status": FileStatus.PENDING})),
            ("deleted", self.qualification(file_fields={"deleted_at": timezone.now()})),
        ):
            with self.subTest(name):
                response = self.verify(row)

                self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                self.assertEqual(
                    response.json()["error"]["details"][0]["field"], "document_file_id"
                )
                self.assertEqual(self.stored_status(row), "pending")

    def test_rejecting_needs_no_certificate(self) -> None:
        response = self.verify(self.qualification(document_file=None), "rejected")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["verification_status"], "rejected")

    def test_a_record_edited_since_the_verifier_opened_it_is_not_verified(self) -> None:
        row = self.qualification()
        seen = self.client.get(self.url(row)).json()["data"]["updated_at"]
        self.edit(row, title="M.Ed")

        self.assertEqual(self.verify(row, seen=seen).status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.stored_status(row), "pending")

    def test_verifying_without_the_version_seen_is_refused(self) -> None:
        row = self.qualification()

        response = self.client.post(
            f"{self.url(row)}:verify", {"decision": "verified"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.stored_status(row), "pending")

    def test_a_changed_value_returns_a_decided_record_to_pending(self) -> None:
        for decision in ("verified", "rejected"):
            for body in ({"title": "M.Ed"}, {"document_file_id": None}):
                with self.subTest(decision=decision, body=body):
                    data = self.edit(self.decided(decision), **body).json()["data"]

                    self.assertEqual(data["verification_status"], "pending")
                    self.assertIsNone(data["verified_by"])
                    self.assertIsNone(data["verified_at"])

    def test_saving_the_same_values_keeps_the_decision(self) -> None:
        """A client may send values that did not change (lesson L159)."""
        row = self.decided("verified")

        response = self.edit(
            row,
            qualification_type="degree",
            title="B.Ed",
            institution=None,
            year_awarded=None,
            document_file_id=str(row.document_file_id),
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["verification_status"], "verified")
        self.assertEqual(response.json()["data"]["verified_by"], str(self.user.pk))

    def test_an_edit_reads_the_row_again_under_its_lock(self) -> None:
        """A decision committed after the view read the row is in the audit row, and is reset."""
        row = self.qualification()
        with tenant_context(self.tenant.id):
            stale = StaffQualification.objects.get(pk=row.pk)
        self.verify(row)

        with patch.object(StaffQualificationViewSet, "get_object", return_value=stale):
            self.assertEqual(self.edit(row, title="M.Ed").status_code, status.HTTP_200_OK)

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=row.pk, action="update")
        self.assertEqual(entry.before["verification_status"], "verified")
        self.assertEqual(entry.after["verification_status"], "pending")
