"""Tests for the two-step upload flow."""

from __future__ import annotations

from rest_framework import status
from rest_framework.test import APITestCase

from apps.school_organization.tests.factories import TenantFactory, UserFactory, authenticate, grant
from core.files.models import File, FileStatus
from core.files.purposes import registry as upload_purposes
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context


class FileUploadFlowTests(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        grant(self.user, "platform.file.create", "platform.file.view")

    def test_create_returns_a_presigned_upload_and_a_pending_row(self) -> None:
        response = self.client.post(
            "/api/v1/files",
            {
                "original_name": "birth-certificate.pdf",
                "mime_type": "application/pdf",
                "size_bytes": 2048,
                "purpose": "student.document",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], "pending")
        self.assertIn("upload_url", data)
        self.assertEqual(data["upload_method"], "PUT")

        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=data["id"])
        self.assertEqual(file.tenant_id, self.tenant.id)
        self.assertEqual(file.status, FileStatus.PENDING)

    def test_create_rejects_a_disallowed_mime_type(self) -> None:
        response = self.client.post(
            "/api/v1/files",
            {
                "original_name": "malware.exe",
                "mime_type": "application/x-msdownload",
                "size_bytes": 2048,
                "purpose": "student.document",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_create_rejects_a_file_over_the_size_limit(self) -> None:
        response = self.client.post(
            "/api/v1/files",
            {
                "original_name": "huge.pdf",
                "mime_type": "application/pdf",
                "size_bytes": 999_999_999,
                "purpose": "student.document",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_confirm_flips_pending_to_ready(self) -> None:
        create_response = self.client.post(
            "/api/v1/files",
            {
                "original_name": "photo.jpg",
                "mime_type": "image/jpeg",
                "size_bytes": 1024,
                "purpose": "student.photo",
            },
            format="json",
        )
        file_id = create_response.json()["data"]["id"]

        confirm_response = self.client.post(f"/api/v1/files/{file_id}:confirm")

        self.assertEqual(confirm_response.status_code, status.HTTP_200_OK)
        self.assertEqual(confirm_response.json()["data"]["status"], "ready")

    def test_confirming_twice_is_a_conflict(self) -> None:
        create_response = self.client.post(
            "/api/v1/files",
            {
                "original_name": "photo.jpg",
                "mime_type": "image/jpeg",
                "size_bytes": 1024,
                "purpose": "student.photo",
            },
            format="json",
        )
        file_id = create_response.json()["data"]["id"]
        self.client.post(f"/api/v1/files/{file_id}:confirm")

        second = self.client.post(f"/api/v1/files/{file_id}:confirm")

        self.assertEqual(second.status_code, status.HTTP_409_CONFLICT)

    def test_download_returns_a_signed_url(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant)

        response = self.client.post(f"/api/v1/files/{file.pk}:download")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("download_url", response.json()["data"])


class OpenPurposeTests(APITestCase):
    """The generic list, retrieve and :download reach a file of an open purpose and no other."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        grant(self.user, "platform.file.create", "platform.file.view")

    def file(self, **fields) -> File:
        with tenant_context(self.tenant.id):
            return FileFactory(tenant=self.tenant, **fields)

    def test_a_module_gated_or_undeclared_file_is_unreachable(self) -> None:
        open_file = self.file(purpose="school.logo")
        for key in sorted(upload_purposes.module_gated_keys()):
            self.file(purpose=key)
        # No module declared the second one: nobody decided that all staff may read it.
        hidden = [self.file(purpose="exams.exam-paper"), self.file(purpose="demo.undeclared")]

        rows = self.client.get("/api/v1/files", {"page_size": 100}).json()["data"]

        self.assertEqual([row["id"] for row in rows], [str(open_file.pk)])
        for file in hidden:
            with self.subTest(purpose=file.purpose):
                retrieve = self.client.get(f"/api/v1/files/{file.pk}")
                download = self.client.post(f"/api/v1/files/{file.pk}:download")
                self.assertEqual(retrieve.status_code, status.HTTP_404_NOT_FOUND)
                self.assertEqual(download.status_code, status.HTTP_404_NOT_FOUND)

    def test_the_uploader_still_confirms_a_gated_upload(self) -> None:
        pending = self.file(purpose="student.document", status=FileStatus.PENDING)

        response = self.client.post(f"/api/v1/files/{pending.pk}:confirm")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
