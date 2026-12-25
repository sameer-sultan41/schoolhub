"""The QR code printed on a certificate."""

from __future__ import annotations

from base64 import b64decode

from django.test import SimpleTestCase

from apps.certificates_documents.rendering.qr import qr_data_uri

PREFIX = "data:image/png;base64,"


class QrDataUriTests(SimpleTestCase):
    def test_the_code_is_an_embedded_png_of_its_content(self) -> None:
        first = qr_data_uri("https://app.example.test/verify?code=one")

        self.assertTrue(first.startswith(PREFIX))
        self.assertTrue(b64decode(first.removeprefix(PREFIX)).startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertNotEqual(first, qr_data_uri("https://app.example.test/verify?code=two"))
