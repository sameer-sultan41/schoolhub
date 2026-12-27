"""Tests for guardians, the student<->guardian link, emergency contacts, and

student documents (PR2 of student-management).
"""

from __future__ import annotations

from django.db import IntegrityError, transaction
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APITestCase

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.tests.factories import (
    EmergencyContactFactory,
    FileFactory,
    GuardianFactory,
    StudentDocumentFactory,
    StudentFactory,
    StudentGuardianFactory,
    enable_feature,
)
from core.files.models import FileStatus
from core.tenancy.context import tenant_context


class TenantFixtureMixin:
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)


class StudentGuardianConstraintTests(TenantFixtureMixin, TestCase):
    def test_a_second_link_between_the_same_student_and_guardian_is_rejected(self) -> None:
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant)
            StudentGuardianFactory(tenant=self.tenant, student=self.student, guardian=guardian)
            with self.assertRaises(IntegrityError), transaction.atomic():
                StudentGuardianFactory(tenant=self.tenant, student=self.student, guardian=guardian)

    def test_a_second_primary_guardian_for_the_same_student_is_rejected(self) -> None:
        with tenant_context(self.tenant.id):
            first = GuardianFactory(tenant=self.tenant)
            second = GuardianFactory(tenant=self.tenant)
            StudentGuardianFactory(
                tenant=self.tenant, student=self.student, guardian=first, is_primary=True
            )
            with self.assertRaises(IntegrityError), transaction.atomic():
                StudentGuardianFactory(
                    tenant=self.tenant, student=self.student, guardian=second, is_primary=True
                )


class StudentDocumentConstraintTests(TenantFixtureMixin, TestCase):
    def test_a_decided_document_without_a_verifier_is_rejected(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant)
            with self.assertRaises(IntegrityError), transaction.atomic():
                StudentDocumentFactory(
                    tenant=self.tenant,
                    student=self.student,
                    file=file,
                    verification_status="verified",
                )

    def test_a_pending_document_with_a_verifier_already_set_is_rejected(self) -> None:
        import datetime

        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant)
            with self.assertRaises(IntegrityError), transaction.atomic():
                StudentDocumentFactory(
                    tenant=self.tenant,
                    student=self.student,
                    file=file,
                    verification_status="pending",
                    verified_by="00000000-0000-0000-0000-000000000000",
                    verified_at=datetime.datetime.now(datetime.UTC),
                )


class StudentManagementAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.students")
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
        # A nested route resolves its parent under `/students`' own key as well as its
        # own (`_NestedUnderStudentMixin.get_student`), and every role holding a
        # guardian or document key holds this one too.
        grant(self.user, "students.student.view")

    def allow(self, *keys: str) -> None:
        grant(self.user, *keys)


class GuardianLinkTests(StudentManagementAPITestCase):
    def test_linking_an_existing_guardian_succeeds(self) -> None:
        self.allow("students.guardian.create", "students.guardian.view")
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant)

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/guardians",
            {"guardian_id": str(guardian.pk), "relationship": "father", "is_primary": True},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertTrue(response.json()["data"]["is_primary"])

    def test_promoting_a_second_guardian_to_primary_demotes_the_first(self) -> None:
        self.allow("students.guardian.create", "students.guardian.view", "students.guardian.update")
        with tenant_context(self.tenant.id):
            first_guardian = GuardianFactory(tenant=self.tenant)
            second_guardian = GuardianFactory(tenant=self.tenant)
            first_link = StudentGuardianFactory(
                tenant=self.tenant, student=self.student, guardian=first_guardian, is_primary=True
            )
            second_link = StudentGuardianFactory(
                tenant=self.tenant, student=self.student, guardian=second_guardian, is_primary=False
            )

        response = self.client.patch(
            f"/api/v1/student-guardians/{second_link.pk}", {"is_primary": True}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertTrue(response.json()["data"]["is_primary"])

        with tenant_context(self.tenant.id):
            first_link.refresh_from_db()
        self.assertFalse(first_link.is_primary)

    def test_linking_a_foreign_guardian_is_rejected(self) -> None:
        self.allow("students.guardian.create")
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            foreign_guardian = GuardianFactory(tenant=other_tenant)

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/guardians",
            {"guardian_id": str(foreign_guardian.pk), "relationship": "father"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_nesting_under_a_foreign_student_is_404(self) -> None:
        self.allow("students.guardian.create", "students.guardian.view")
        other_tenant = TenantFactory()
        with tenant_context(other_tenant.id):
            foreign_campus = CampusFactory(tenant=other_tenant)
            foreign_student = StudentFactory(tenant=other_tenant, campus=foreign_campus)

        response = self.client.get(f"/api/v1/students/{foreign_student.pk}/guardians")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_searching_guardians_by_name_returns_matches(self) -> None:
        self.allow("students.guardian.view")
        with tenant_context(self.tenant.id):
            GuardianFactory(tenant=self.tenant, first_name="Ayesha", last_name="Raza")
            GuardianFactory(tenant=self.tenant, first_name="Bilal", last_name="Khan")

        response = self.client.get("/api/v1/guardians", {"search": "Ayesha"})

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        names = [(row["first_name"], row["last_name"]) for row in response.json()["data"]]
        self.assertIn(("Ayesha", "Raza"), names)
        self.assertNotIn(("Bilal", "Khan"), names)

    def test_retrieving_a_single_guardian_link_succeeds(self) -> None:
        self.allow("students.guardian.view")
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant)
            link = StudentGuardianFactory(
                tenant=self.tenant, student=self.student, guardian=guardian
            )

        response = self.client.get(f"/api/v1/student-guardians/{link.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["data"]["id"], str(link.pk))
        self.assertEqual(response.json()["data"]["guardian_id"], str(guardian.pk))

    def test_patching_a_guardians_own_fields_succeeds(self) -> None:
        self.allow("students.guardian.view", "students.guardian.update")
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, phone="0300-0000000")

        response = self.client.patch(
            f"/api/v1/guardians/{guardian.pk}", {"phone": "0300-1111111"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["phone"], "0300-1111111")

    def test_linking_an_already_linked_guardian_returns_409(self) -> None:
        self.allow("students.guardian.view", "students.guardian.create")
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant)
            StudentGuardianFactory(tenant=self.tenant, student=self.student, guardian=guardian)

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/guardians",
            {"guardian_id": str(guardian.pk), "relationship": "father"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(response.json()["error"]["code"], "conflict")


class GuardianPhotoFileTests(StudentManagementAPITestCase):
    def test_creating_a_guardian_with_a_ready_guardian_photo_succeeds(self) -> None:
        self.allow("students.guardian.create")
        with tenant_context(self.tenant.id):
            photo = FileFactory(
                tenant=self.tenant, purpose="guardian.photo", status=FileStatus.READY
            )

        response = self.client.post(
            "/api/v1/guardians",
            {
                "first_name": "Amina",
                "last_name": "Khan",
                "phone": "+923001234567",
                "photo_file_id": str(photo.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_creating_a_guardian_with_an_unconfirmed_photo_is_rejected(self) -> None:
        self.allow("students.guardian.create")
        with tenant_context(self.tenant.id):
            pending_photo = FileFactory(
                tenant=self.tenant, purpose="guardian.photo", status=FileStatus.PENDING
            )

        response = self.client.post(
            "/api/v1/guardians",
            {
                "first_name": "Amina",
                "last_name": "Khan",
                "phone": "+923001234567",
                "photo_file_id": str(pending_photo.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_creating_a_guardian_with_a_wrong_purpose_photo_is_rejected(self) -> None:
        self.allow("students.guardian.create")
        with tenant_context(self.tenant.id):
            student_photo = FileFactory(
                tenant=self.tenant, purpose="student.photo", status=FileStatus.READY
            )

        response = self.client.post(
            "/api/v1/guardians",
            {
                "first_name": "Amina",
                "last_name": "Khan",
                "phone": "+923001234567",
                "photo_file_id": str(student_photo.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_photo_url_is_none_when_the_attached_files_purpose_is_not_guardian_photo(
        self,
    ) -> None:
        self.allow("students.guardian.view")
        with tenant_context(self.tenant.id):
            mismatched_file = FileFactory(
                tenant=self.tenant, purpose="student.photo", status=FileStatus.READY
            )
            guardian = GuardianFactory(tenant=self.tenant)
            guardian.photo_file = mismatched_file
            guardian.save(update_fields=["photo_file"])

        response = self.client.get(f"/api/v1/guardians/{guardian.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIsNone(response.json()["data"]["photo_url"])

    def test_photo_url_signs_a_real_link_when_the_purpose_matches(self) -> None:
        self.allow("students.guardian.view")
        with tenant_context(self.tenant.id):
            photo = FileFactory(
                tenant=self.tenant, purpose="guardian.photo", status=FileStatus.READY
            )
            guardian = GuardianFactory(tenant=self.tenant)
            guardian.photo_file = photo
            guardian.save(update_fields=["photo_file"])

        response = self.client.get(f"/api/v1/guardians/{guardian.pk}")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(response.json()["data"]["photo_url"])

    def test_patching_a_guardian_with_their_own_unchanged_mismatched_photo_succeeds(
        self,
    ) -> None:
        """Pins Step 3's `validate_photo_file_id` skip: re-sending the guardian's own

        current `photo_file_id` unchanged must succeed even when that file's purpose
        predates this check — without the skip, every edit to a guardian whose photo
        was uploaded before the purpose check existed would fail outright.
        """
        self.allow("students.guardian.view", "students.guardian.update")
        with tenant_context(self.tenant.id):
            mismatched_file = FileFactory(
                tenant=self.tenant, purpose="student.photo", status=FileStatus.READY
            )
            guardian = GuardianFactory(tenant=self.tenant, phone="0300-0000000")
            guardian.photo_file = mismatched_file
            guardian.save(update_fields=["photo_file"])

        response = self.client.patch(
            f"/api/v1/guardians/{guardian.pk}",
            {"phone": "0300-1111111", "photo_file_id": str(mismatched_file.pk)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["phone"], "0300-1111111")


class EmergencyContactTests(StudentManagementAPITestCase):
    def test_add_an_emergency_contact(self) -> None:
        self.allow("students.student.update", "students.student.view")

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/emergency-contacts",
            {"name": "Aunt Ayesha", "relationship": "aunt", "phone": "+923001234567"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())


class StudentDocumentTests(StudentManagementAPITestCase):
    def _ready_file(self, *, uploader=None):
        with tenant_context(self.tenant.id):
            return FileFactory(
                tenant=self.tenant,
                purpose="student.document",
                status=FileStatus.READY,
                created_by=(uploader or self.user).pk,
            )

    def test_upload_a_document_and_verify_it(self) -> None:
        self.allow("students.document.create", "students.document.view", "students.document.verify")
        file = self._ready_file()

        create_response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(file.pk), "document_type": "birth_certificate", "title": "Birth cert"},
            format="json",
        )
        self.assertEqual(
            create_response.status_code, status.HTTP_201_CREATED, create_response.json()
        )
        document_id = create_response.json()["data"]["id"]

        verify_url = f"/api/v1/student-documents/{document_id}:verify"
        verify_response = self.client.post(verify_url, {"decision": "verified"}, format="json")
        self.assertEqual(verify_response.status_code, status.HTTP_200_OK)
        self.assertEqual(verify_response.json()["data"]["verification_status"], "verified")
        self.assertEqual(verify_response.json()["data"]["verified_by"], str(self.user.pk))

    def test_verifying_twice_is_a_conflict(self) -> None:
        self.allow("students.document.create", "students.document.view", "students.document.verify")
        file = self._ready_file()
        create_response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(file.pk), "document_type": "birth_certificate", "title": "Birth cert"},
            format="json",
        )
        document_id = create_response.json()["data"]["id"]
        verify_url = f"/api/v1/student-documents/{document_id}:verify"
        self.client.post(verify_url, {"decision": "verified"})

        second = self.client.post(verify_url, {"decision": "verified"}, format="json")

        self.assertEqual(second.status_code, status.HTTP_409_CONFLICT)

    def test_uploading_a_document_with_a_pending_file_is_rejected(self) -> None:
        self.allow("students.document.create")
        with tenant_context(self.tenant.id):
            pending_file = FileFactory(
                tenant=self.tenant,
                purpose="student.document",
                status=FileStatus.PENDING,
                created_by=self.user.pk,
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(pending_file.pk), "document_type": "birth_certificate", "title": "x"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_uploading_a_photo_purposed_file_as_a_document_is_rejected(self) -> None:
        self.allow("students.document.create")
        with tenant_context(self.tenant.id):
            photo_file = FileFactory(
                tenant=self.tenant,
                purpose="student.photo",
                status=FileStatus.READY,
                created_by=self.user.pk,
            )

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(photo_file.pk), "document_type": "birth_certificate", "title": "x"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_a_colleagues_upload_cannot_be_attached(self) -> None:
        """Attaching it would make it downloadable from a student the caller reaches (L142)."""
        self.allow("students.document.create")
        file = self._ready_file(uploader=UserFactory(tenant=self.tenant))

        response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(file.pk), "document_type": "birth_certificate", "title": "x"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(response.json()["error"]["details"][0]["field"], "file_id")

    def test_deleting_a_document_soft_deletes_it(self) -> None:
        self.allow("students.document.create", "students.document.delete", "students.document.view")
        file = self._ready_file()
        create_response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(file.pk), "document_type": "birth_certificate", "title": "Birth cert"},
            format="json",
        )
        document_id = create_response.json()["data"]["id"]

        delete_response = self.client.delete(f"/api/v1/student-documents/{document_id}")

        self.assertEqual(delete_response.status_code, status.HTTP_204_NO_CONTENT)

    def test_principal_is_a_default_role_for_document_view(self) -> None:
        from core.rbac.registry import registry

        spec = next(s for s in registry.for_module("students") if s.key == "students.document.view")
        self.assertIn("principal", spec.default_roles)

    def test_downloading_a_document_returns_a_signed_url(self) -> None:
        self.allow("students.document.create", "students.document.view")
        file = self._ready_file()
        create_response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(file.pk), "document_type": "birth_certificate", "title": "Birth cert"},
            format="json",
        )
        document_id = create_response.json()["data"]["id"]

        response = self.client.post(f"/api/v1/student-documents/{document_id}:download")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.json()["data"]["download_url"])

    def test_downloading_a_document_requires_students_document_view_not_platform_file_view(
        self,
    ) -> None:
        """Proves the new action's own gate, not the generic `core/files` one: holding

        `platform.file.view` (every staff role's broad file-list/download permission)
        must NOT be enough on its own to call this student-document-specific action —
        otherwise the whole point of adding a narrower `students.document.view` gate
        here would be undermined by a caller just using the generic permission instead.
        A second user is used rather than re-calling `self.allow(...)` on `self.user`,
        because `grant()` (`apps/school_organization/tests/factories.py`) creates a new
        `Role` and adds it alongside any existing ones — it is additive, not a
        replacement — so reusing `self.user` would leave it holding BOTH permissions
        and prove nothing.
        """
        self.allow("students.document.create", "students.document.view")
        file = self._ready_file()
        create_response = self.client.post(
            f"/api/v1/students/{self.student.pk}/documents",
            {"file_id": str(file.pk), "document_type": "birth_certificate", "title": "Birth cert"},
            format="json",
        )
        document_id = create_response.json()["data"]["id"]

        other_user = UserFactory(tenant=self.tenant)
        grant(other_user, "platform.file.view")
        authenticate(self.client, other_user)

        response = self.client.post(f"/api/v1/student-documents/{document_id}:download")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class CrossTenantGuardianDocumentTests(APITestCase):
    """Extends PR1's cross-tenant matrix to the new endpoint classes."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant_a = TenantFactory()
        self.tenant_b = TenantFactory()
        self.user = UserFactory(tenant=self.tenant_a)
        from core.rbac.registry import registry

        grant(self.user, *(spec.key for spec in registry.for_module("students")))
        authenticate(self.client, self.user)
        enable_feature(self.tenant_a, "module.students")
        enable_feature(self.tenant_b, "module.students")

        self.own = self._build(self.tenant_a)
        self.foreign = self._build(self.tenant_b)

    @staticmethod
    def _build(tenant):
        with tenant_context(tenant.id):
            campus = CampusFactory(tenant=tenant)
            student = StudentFactory(tenant=tenant, campus=campus)
            guardian = GuardianFactory(tenant=tenant)
            link = StudentGuardianFactory(tenant=tenant, student=student, guardian=guardian)
            contact = EmergencyContactFactory(tenant=tenant, student=student)
            file = FileFactory(tenant=tenant, purpose="student.document", status=FileStatus.READY)
            document = StudentDocumentFactory(tenant=tenant, student=student, file=file)
        return {
            "student": student,
            "guardian": guardian,
            "link": link,
            "contact": contact,
            "document": document,
        }

    def test_retrieving_a_foreign_guardian_is_404(self) -> None:
        response = self.client.get(f"/api/v1/guardians/{self.foreign['guardian'].pk}")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_patching_a_foreign_student_guardian_link_is_404(self) -> None:
        link_id = self.foreign["link"].pk
        response = self.client.patch(
            f"/api/v1/student-guardians/{link_id}", {"is_primary": True}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_listing_guardians_under_a_foreign_student_is_404(self) -> None:
        response = self.client.get(f"/api/v1/students/{self.foreign['student'].pk}/guardians")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_listing_documents_under_a_foreign_student_is_404(self) -> None:
        response = self.client.get(f"/api/v1/students/{self.foreign['student'].pk}/documents")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_verifying_a_foreign_document_is_404(self) -> None:
        response = self.client.post(
            f"/api/v1/student-documents/{self.foreign['document'].pk}:verify",
            {"decision": "verified"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_deleting_a_foreign_document_is_404(self) -> None:
        response = self.client.delete(f"/api/v1/student-documents/{self.foreign['document'].pk}")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_downloading_a_foreign_document_is_404(self) -> None:
        response = self.client.post(
            f"/api/v1/student-documents/{self.foreign['document'].pk}:download"
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_own_guardian_link_routes_succeed(self) -> None:
        """Positive control: the 404s above are isolation, not a broken route table."""
        response = self.client.get(f"/api/v1/students/{self.own['student'].pk}/guardians")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        ids = {row["id"] for row in response.json()["data"]}
        self.assertIn(str(self.own["link"].pk), ids)

    def test_listing_emergency_contacts_under_a_foreign_student_is_404(self) -> None:
        response = self.client.get(
            f"/api/v1/students/{self.foreign['student'].pk}/emergency-contacts"
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_creating_an_emergency_contact_under_a_foreign_student_is_404(self) -> None:
        response = self.client.post(
            f"/api/v1/students/{self.foreign['student'].pk}/emergency-contacts",
            {"name": "Someone", "relationship": "Neighbour", "phone": "0300-0000000"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_reading_a_foreign_tenants_guardian_link_is_404(self) -> None:
        response = self.client.get(f"/api/v1/student-guardians/{self.foreign['link'].pk}")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_searching_guardians_excludes_a_foreign_tenants_guardian(self) -> None:
        """List-leakage, distinct from `test_retrieving_a_foreign_guardian_is_404` above —

        that one proves a direct fetch by id 404s; this one proves the foreign guardian
        doesn't quietly show up in a *search* result instead.
        """
        response = self.client.get(
            "/api/v1/guardians", {"search": self.foreign["guardian"].first_name}
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        ids = {row["id"] for row in response.json()["data"]}
        self.assertNotIn(str(self.foreign["guardian"].pk), ids)
