"""The certificate page: escaping, the footer of each mode, and text direction."""

from __future__ import annotations

import datetime
from unittest import mock

from django.test import SimpleTestCase

from apps.certificates_documents.models import DocumentTemplate, PaperSize
from apps.certificates_documents.rendering.layout import IssueStamp, document_html
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import DocumentTemplateFactory
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant, TenantSettings

IMAGES = "apps.certificates_documents.rendering.layout.image_data_uri"
STRICT_IMAGES = "apps.certificates_documents.rendering.layout.read_image"
QR = "data:image/png;base64,UVI="
IMAGE = "data:image/png;base64,SU1H"
MARKUP = "<script>alert(1)</script>\"'&"
ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#x27;&amp;"

ISSUED = IssueStamp(
    serial_number="BON/2026/00007",
    issued_on=datetime.date(2026, 11, 3),
    verify_url="https://school.example/verify/abc",
    qr_image=QR,
    approver_name="Sara Malik",
)
DUPLICATE = IssueStamp(
    serial_number="BON/2026/00009",
    issued_on=datetime.date(2026, 12, 1),
    original_serial="BON/2026/00007",
    original_issued_on=datetime.date(2026, 11, 3),
)


class IssueStampTests(SimpleTestCase):
    def test_a_qr_image_that_is_not_embedded_is_refused(self) -> None:
        for qr_image in ("https://evil.example/qr.png", "data:text/html,x", "file:///etc/passwd"):
            with self.subTest(qr_image=qr_image), self.assertRaises(ValueError):
                IssueStamp(
                    serial_number="1", issued_on=datetime.date(2026, 1, 1), qr_image=qr_image
                )


class DocumentHtmlTests(CertificatesAPITestCase):
    def template(self, **fields) -> DocumentTemplate:
        with tenant_context(self.tenant.id):
            return DocumentTemplateFactory(tenant=self.tenant, **fields)

    def render(
        self, template=None, *, mode="sample", issue=None, merge_data=None, show_signatures=True
    ) -> str:
        template = template or self.template()
        with tenant_context(self.tenant.id):
            return document_html(
                template=template,
                merge_data=merge_data or {"student.full_name": "Ayesha Khan"},
                mode=mode,
                issue=issue,
                show_signatures=show_signatures,
            )

    def test_everything_outside_the_body_is_escaped(self) -> None:
        Tenant.objects.filter(pk=self.tenant.pk).update(name=MARKUP)
        template = self.template(
            name=MARKUP,
            header_config={"title": MARKUP, "subtitle": MARKUP},
            signatory_config=[
                {"title": MARKUP, "name_source": "fixed", "name": MARKUP},
                {"title": "Principal", "name_source": "approver"},
            ],
        )
        template.tenant.refresh_from_db()
        stamp = IssueStamp(
            serial_number=MARKUP,
            issued_on=datetime.date(2026, 11, 3),
            verify_url=MARKUP,
            approver_name=MARKUP,
            original_serial=MARKUP,
            original_issued_on=datetime.date(2026, 1, 1),
        )

        html = self.render(
            template, mode="duplicate", issue=stamp, merge_data={"student.full_name": MARKUP}
        )

        self.assertNotIn("<script", html)
        # Page title; school, title and subtitle; the fixed signatory's name and title and the
        # approver's name; the merge value; serial, original serial and verify address.
        self.assertEqual(html.count(ESCAPED), 11)

    def test_a_stored_body_is_cleaned_again_when_rendered(self) -> None:
        template = self.template(
            body_html='<script>x()</script><p style="position: fixed">{{student.full_name}}</p>'
        )

        html = self.render(template)

        self.assertNotIn("<script", html)
        self.assertNotIn("position", html.split('<div id="content">')[1])
        self.assertIn("Ayesha Khan", html)

    def test_an_unknown_alignment_never_reaches_the_css(self) -> None:
        bad = "center; } #footer { display: none"

        html = self.render(self.template(header_config={"align": bad}))

        self.assertNotIn(bad, html)
        self.assertIn("#header { text-align: center;", html)

    def test_the_page_uses_the_templates_paper_and_alignment(self) -> None:
        html = self.render(
            self.template(
                paper_size=PaperSize.LETTER,
                orientation="landscape",
                header_config={"align": "end"},
            )
        )

        self.assertIn("size: letter landscape;", html)
        self.assertIn("#header { text-align: end;", html)

    def test_a_page_without_a_number_says_it_is_not_a_certificate(self) -> None:
        for mode, footer, mark in (
            ("sample", "Sample, not a certificate", "SAMPLE"),
            ("draft", "Draft, not issued", "DRAFT"),
        ):
            with self.subTest(mode=mode):
                html = self.render(mode=mode)

                self.assertIn(f'<div id="footer">{footer}</div>', html)
                self.assertIn(f'<div id="watermark">{mark}</div>', html)
                self.assertNotIn("Serial number", html)

    def test_an_issued_page_has_its_number_date_and_code_and_no_mark(self) -> None:
        html = self.render(mode="issued", issue=ISSUED)

        self.assertIn("Serial number: BON/2026/00007", html)
        self.assertIn("Issued on: 2026-11-03", html)
        self.assertIn("Verify at https://school.example/verify/abc", html)
        self.assertIn(f'<img id="qr" src="{QR}"', html)
        self.assertNotIn('<div id="watermark">', html)

    def test_a_duplicate_is_marked_and_names_the_original(self) -> None:
        html = self.render(mode="duplicate", issue=DUPLICATE)

        self.assertIn('<div id="watermark">DUPLICATE</div>', html)
        self.assertIn("Serial number: BON/2026/00009", html)
        self.assertIn("Duplicate of BON/2026/00007, issued on 2026-11-03", html)

    def test_a_stamp_that_does_not_fit_the_mode_is_a_programming_error(self) -> None:
        for mode, issue in (
            ("sample", ISSUED),
            ("draft", ISSUED),
            ("issued", None),
            ("duplicate", None),
            ("duplicate", ISSUED),
        ):
            with self.subTest(mode=mode, issue=issue), self.assertRaises(ValueError):
                self.render(mode=mode, issue=issue)

    def test_document_date_is_the_issue_date_or_today_at_the_school(self) -> None:
        template = self.template(body_html="<p>{{document.date}}</p>")
        today = datetime.date(2031, 5, 6)

        with mock.patch.object(Tenant, "local_date", return_value=today):
            sample = self.render(template, merge_data={"document.date": "1999-01-01"})
            issued = self.render(
                template,
                mode="issued",
                issue=ISSUED,
                merge_data={"document.date": "1999-01-01"},
            )

        self.assertIn('<div id="content"><p>2031-05-06</p></div>', sample)
        self.assertIn('<div id="content"><p>2026-11-03</p></div>', issued)

    def test_direction_and_font_follow_the_locale(self) -> None:
        for locale, school_locale, language, direction, font in (
            ("en", "ur", "en", "ltr", "Noto Serif"),
            ("ur-PK", "en", "ur", "rtl", "Noto Nastaliq Urdu"),
            ("ar", "en", "ar", "rtl", "Noto Naskh Arabic"),
            ("", "ur", "ur", "rtl", "Noto Nastaliq Urdu"),
        ):
            with self.subTest(locale=locale, school_locale=school_locale):
                template = self.template(locale=locale)
                template.tenant.locale = school_locale

                html = self.render(template)

                self.assertIn(f'<html lang="{language}" dir="{direction}">', html)
                self.assertIn(f'direction: {direction}; font-family: "{font}"', html)

    def test_only_a_fixed_signatory_prints_a_stored_signature(self) -> None:
        template = self.template(
            header_config={"show_logo": False},
            signatory_config=[
                {
                    "title": "Principal",
                    "name_source": "approver",
                    "name": "Somebody Else",
                    "signature_file_id": "11111111-1111-4111-8111-111111111111",
                },
                {
                    "title": "Registrar",
                    "name_source": "fixed",
                    "name": "Omar Shah",
                    "signature_file_id": "22222222-2222-4222-8222-222222222222",
                },
            ],
        )

        with mock.patch(
            STRICT_IMAGES, side_effect=lambda file_id, *, purpose: IMAGE if file_id else ""
        ):
            html = self.render(template, mode="issued", issue=ISSUED)

        self.assertIn("<td><div>Sara Malik</div><div>Principal</div></td>", html)
        self.assertIn(
            f'<td><img src="{IMAGE}" alt=""><div>Omar Shah</div><div>Registrar</div></td>', html
        )
        self.assertNotIn("Somebody Else", html)

    def test_a_hidden_signature_is_a_labelled_placeholder_and_is_never_read(self) -> None:
        template = self.template(
            header_config={"show_logo": False},
            signatory_config=[
                {
                    "title": "Registrar",
                    "name_source": "fixed",
                    "name": "Omar Shah",
                    "signature_file_id": "22222222-2222-4222-8222-222222222222",
                },
                {"title": "Clerk", "name_source": "fixed", "name": "Bilal Aziz"},
            ],
        )

        with mock.patch(IMAGES, side_effect=lambda file_id, *, purpose: IMAGE if file_id else ""):
            html = self.render(template, show_signatures=False)

        self.assertNotIn(IMAGE, html)
        self.assertIn(
            "<td><p>Signature on file</p><div>Omar Shah</div><div>Registrar</div></td>", html
        )
        self.assertIn("<td><div>Bilal Aziz</div><div>Clerk</div></td>", html)

    def test_the_header_prints_the_logo_and_name_unless_turned_off(self) -> None:
        with tenant_context(self.tenant.id):
            logo = FileFactory(tenant=self.tenant, purpose="school.logo")
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"logo_file": logo}
            )

        with mock.patch(
            IMAGES, side_effect=lambda file_id, *, purpose: IMAGE if file_id else ""
        ) as image_data_uri:
            shown = self.render(self.template(signatory_config=[]))
            image_data_uri.assert_called_once_with(logo.pk, purpose="school.logo")
            hidden = self.render(
                self.template(header_config={"show_logo": False, "show_school_name": False})
            )

        self.assertIn(f'<img id="logo" src="{IMAGE}"', shown)
        self.assertIn(f'<div id="school">{self.tenant.name}</div>', shown)
        self.assertNotIn('id="logo"', hidden)
        self.assertNotIn('id="school"', hidden)
