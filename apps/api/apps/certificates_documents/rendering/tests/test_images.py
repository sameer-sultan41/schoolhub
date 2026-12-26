"""Which stored files become a `data:` image."""

from __future__ import annotations

import io
from base64 import b64encode
from unittest import mock

from apps.certificates_documents.rendering.images import image_data_uri
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import TenantFactory
from core.documents.tests.test_pdf import PNG
from core.files.models import FileStatus
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context

PURPOSE = "certificates.signature"
PRESIGNER = "apps.certificates_documents.rendering.images.get_presigner"
LOGGER = "apps.certificates_documents.rendering.images"


class ImageDataUriTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        patcher = mock.patch(PRESIGNER)
        self.open_object = patcher.start().return_value.open
        self.addCleanup(patcher.stop)
        self.store(PNG)

    def store(self, content: bytes) -> None:
        self.open_object.side_effect = lambda *, storage_key: io.BytesIO(content)

    def file(self, tenant=None, **fields):
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return FileFactory(tenant=tenant, **{"purpose": PURPOSE, **fields})

    def read(self, file_id) -> str:
        with tenant_context(self.tenant.id):
            return image_data_uri(file_id, purpose=PURPOSE)

    def test_the_type_comes_from_the_bytes_and_not_the_claimed_type(self) -> None:
        for content, mime_type in (
            (PNG, "image/png"),
            (b"\xff\xd8\xff\xe0rest", "image/jpeg"),
            (b"RIFF\x00\x00\x00\x00WEBPrest", "image/webp"),
        ):
            with self.subTest(mime_type=mime_type):
                self.store(content)
                file = self.file(mime_type="text/html")

                self.assertEqual(
                    self.read(file.pk), f"data:{mime_type};base64,{b64encode(content).decode()}"
                )

    def test_no_file_id_is_blank_without_a_warning(self) -> None:
        with self.assertNoLogs(LOGGER, "WARNING"):
            self.assertEqual(self.read(None), "")

    def test_a_file_that_may_not_be_used_is_never_opened(self) -> None:
        files = {
            "another school's": self.file(tenant=TenantFactory()),
            "not confirmed": self.file(status=FileStatus.PENDING),
            "quarantined": self.file(status=FileStatus.QUARANTINED),
            "another purpose": self.file(purpose="student.document"),
        }
        for name, file in files.items():
            with self.subTest(file=name), self.assertLogs(LOGGER, "WARNING"):
                self.assertEqual(self.read(file.pk), "")
        self.open_object.assert_not_called()

    def test_content_that_is_not_an_image_is_blank(self) -> None:
        file = self.file(mime_type="image/png")
        for content in (b"", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"%PDF-1.7"):
            with self.subTest(content=content), self.assertLogs(LOGGER, "WARNING"):
                self.store(content)
                self.assertEqual(self.read(file.pk), "")

    def test_an_object_missing_from_storage_is_blank(self) -> None:
        file = self.file()
        self.open_object.side_effect = FileNotFoundError

        with self.assertLogs(LOGGER, "WARNING"):
            self.assertEqual(self.read(file.pk), "")
