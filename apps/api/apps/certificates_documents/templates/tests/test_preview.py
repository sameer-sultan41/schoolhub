"""`:preview` returns a real PDF, rendered with sample data."""

from __future__ import annotations

import contextlib
import io
import re
import zlib
from unittest import mock

from apps.certificates_documents.models import TemplateStatus
from apps.certificates_documents.templates.tests.base import UPDATE, VIEW, TemplateAPITestCase
from core.documents.tests.test_pdf import EMBEDDED_IMAGE, PNG
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context

PRESIGNER = "apps.certificates_documents.rendering.images.get_presigner"
ARABIC_FONT = re.compile(rb"Noto-?(?:Nastaliq|Naskh|Kufi|Sans)-?(?:Urdu|Arabic)")
_STREAM = re.compile(rb"stream\r?\n(.*?)endstream", re.DOTALL)


def readable(pdf: bytes) -> bytes:
    """The PDF with its compressed streams appended: font names are inside one of them."""
    parts = [pdf]
    for content in _STREAM.findall(pdf):
        # A stream that is not deflated is already readable in the raw bytes.
        with contextlib.suppress(zlib.error):
            parts.append(zlib.decompressobj().decompress(content))
    return b"\n".join(parts)


class PreviewTests(TemplateAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def preview(self, **fields) -> bytes:
        response = self.action(self.template(**fields), "preview")
        self.assertEqual(response.status_code, 200, response.content[:500])
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertTrue(response.content.startswith(b"%PDF-"))
        return response.content

    def test_urdu_preview_embeds_an_arabic_font(self) -> None:
        body = "<p>تصدیق کی جاتی ہے کہ {{student.full_name}} اس اسکول کے طالب علم ہیں۔</p>"

        urdu = self.preview(locale="ur", body_html=body)
        english = self.preview(locale="en")

        self.assertRegex(readable(urdu), ARABIC_FONT)
        self.assertNotRegex(readable(english), ARABIC_FONT)

    def signed_and_unsigned(self) -> tuple[bytes, bytes]:
        """Previews of a template with a stored signature, and of one with no signatory."""
        with tenant_context(self.tenant.id):
            signature = FileFactory(tenant=self.tenant, purpose="certificates.signature")
        signatory = {
            "title": "Principal",
            "name_source": "fixed",
            "name": "Omar Shah",
            "signature_file_id": str(signature.pk),
        }

        with mock.patch(PRESIGNER) as presigner:
            presigner.return_value.open.side_effect = lambda *, storage_key: io.BytesIO(PNG)
            return (
                self.preview(signatory_config=[signatory]),
                self.preview(signatory_config=[]),
            )

    def test_an_editor_sees_the_signature_of_a_fixed_signatory(self) -> None:
        self.allow(UPDATE)

        signed, unsigned = self.signed_and_unsigned()

        self.assertIn(EMBEDDED_IMAGE, signed)
        self.assertNotIn(EMBEDDED_IMAGE, unsigned)

    def test_the_view_key_alone_does_not_show_a_signature(self) -> None:
        signed, _ = self.signed_and_unsigned()

        self.assertNotIn(EMBEDDED_IMAGE, signed)

    def test_every_status_can_be_previewed_and_the_file_is_named_as_a_sample(self) -> None:
        for state in TemplateStatus.values:
            with self.subTest(status=state):
                template = self.template(code=f"tc-{state}", status=state)

                response = self.action(template, "preview")

                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    response["Content-Disposition"], f'inline; filename="tc-{state}-sample.pdf"'
                )

    def test_a_preview_uses_sample_data_and_the_sample_mode(self) -> None:
        template = self.template(body_html="<p>{{student.full_name}}</p>")

        with mock.patch(
            "apps.certificates_documents.templates.viewset.render_pdf", return_value=b"%PDF-"
        ) as render_pdf:
            self.action(template, "preview")

        (html,) = render_pdf.call_args.args
        self.assertIn("<p>Ayesha Khan</p>", html)
        self.assertIn("Sample, not a certificate", html)
