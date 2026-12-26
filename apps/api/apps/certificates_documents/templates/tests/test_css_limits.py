"""CSS sizes that would make a short body fill many pages are refused when a template is saved."""

from __future__ import annotations

from django.test import SimpleTestCase

from apps.certificates_documents.templates.css_limits import assert_sizes_are_bounded
from apps.certificates_documents.templates.sanitise import clean_body
from apps.certificates_documents.templates.tests.base import (
    CREATE,
    UPDATE,
    VIEW,
    TemplateAPITestCase,
)
from core.api.exceptions import DomainRuleViolation


def check(body: str) -> None:
    """As a save does: what the cleaner keeps is what is measured."""
    assert_sizes_are_bounded(clean_body(body))


def styled(style: str) -> str:
    return f'<p style="{style}">Text</p>'


class SizeLimitTests(SimpleTestCase):
    def assert_refused(self, body: str, message: str) -> None:
        with self.assertRaises(DomainRuleViolation) as refused:
            check(body)
        self.assertIn(message, str(refused.exception.detail["body_html"]))

    def test_a_size_over_its_limit_is_refused_by_name(self) -> None:
        for style, message in (
            ("font-size: 73pt", "font-size can be 72pt"),
            ("font-size: 601%", "font-size can be 72pt"),
            ("line-height: 4.1", "line-height can be 4 times"),
            ("line-height: 401%", "line-height can be 4 times"),
            ("line-height: 49pt", "line-height can be 4 times"),
            ("width: 301mm", "width can be 300mm or 100%"),
            ("width: 101%", "width can be 300mm or 100%"),
            ("padding: 21mm", "padding can be 20mm or 10%"),
            ("padding: 1mm 1mm 2.1cm", "padding can be 20mm or 10%"),
            ("padding-top: 11%", "padding-top can be 20mm or 10%"),
            ("letter-spacing: 11mm", "letter-spacing can be 10mm"),
            ("letter-spacing: -11mm", "letter-spacing can be 10mm"),
            ("border: 6mm solid #000", "border can be 5mm"),
            ("border-left: solid 6mm rgb(0, 0, 0)", "border-left can be 5mm"),
            ("border-width: 1mm 6mm", "border-width can be 5mm"),
            ("border-bottom-width: 1in", "border-bottom-width can be 5mm"),
            ("border-spacing: 11mm", "border-spacing can be 10mm"),
            ("vertical-align: -11mm", "vertical-align can be 10mm or 100%"),
        ):
            with self.subTest(style):
                self.assert_refused(styled(style), message)

    def test_a_size_at_its_limit_is_accepted(self) -> None:
        for style in (
            "font-size: 72pt",
            "font-size: 600%",
            "line-height: 4",
            "line-height: 48pt",
            "width: 300mm",
            "width: 100%",
            "padding: 20mm 10%",
            "letter-spacing: -10mm",
            "border: 5mm solid #000",
            "border-spacing: 10mm",
            "vertical-align: 100%",
        ):
            with self.subTest(style):
                check(styled(style))

    def test_values_that_are_not_sizes_are_accepted(self) -> None:
        for style in (
            "width: auto",
            "line-height: normal",
            "vertical-align: middle",
            "border: thin dashed rgb(200, 200, 200)",
            "padding: 0",
            "font-size: x-large; color: #336699; text-align: center",
        ):
            with self.subTest(style):
                check(styled(style))

    def test_nested_font_sizes_multiply(self) -> None:
        one = '<div style="font-size: 3em">{}</div>'

        check(one.format("Text"))
        self.assert_refused(one.format(one.format("Text")), "font-size can be 72pt")
        self.assert_refused(
            '<div style="font-size: 40pt"><h1>Text</h1></div>', "font-size can be 72pt"
        )
        # Beside each other they do not.
        check(one.format("Text") * 3)

    def test_a_size_in_ems_is_measured_against_the_font(self) -> None:
        check(styled("padding: 2em"))
        self.assert_refused(styled("font-size: 60pt; padding: 2em"), "padding can be 20mm or 10%")

    def assert_refused_as_written(self, style: str, message: str) -> None:
        """Without the cleaner, which may rewrite or drop an odd spelling before it gets here."""
        with self.assertRaises(DomainRuleViolation) as refused:
            assert_sizes_are_bounded(styled(style))
        self.assertIn(message, str(refused.exception.detail["body_html"]))

    def test_capitals_and_important_do_not_hide_a_size(self) -> None:
        self.assert_refused_as_written("PADDING: 21MM !Important", "padding can be 20mm or 10%")

    def test_a_comment_or_an_escape_is_refused(self) -> None:
        for style in ("padding: 9/**/00mm", "padding: 90\\30 mm"):
            with self.subTest(style):
                self.assert_refused_as_written(style, "cannot contain a comment or a backslash")

    def test_a_size_that_cannot_be_read_is_refused(self) -> None:
        for style, name in (
            ("width: calc(100% * 9)", "width"),
            ("padding: 5vw", "padding"),
            ("font-size: 1e3pt", "font-size"),
            ("padding: 5", "padding"),
            ("padding: -5mm", "padding"),
        ):
            with self.subTest(style):
                self.assert_refused_as_written(style, f"{name} must be a plain size")


class SavedTemplateTests(TemplateAPITestCase):
    def test_a_template_with_an_oversized_value_is_not_saved(self) -> None:
        self.allow(VIEW, CREATE, UPDATE)
        template = self.template()
        body = '<p style="padding-bottom: 900mm">{{student.full_name}}</p>'

        for send in (
            lambda: self.create(body_html=body),
            lambda: self.patch(template, {"body_html": body}),
        ):
            response = send()

            self.assert_refused(response, "body_html")
            self.assertIn("padding-bottom", str(response.json()["error"]["details"]))
        self.assertEqual(self.stored(template.pk).body_html, template.body_html)

    def test_a_template_within_the_limits_is_saved(self) -> None:
        self.allow(CREATE)

        response = self.create(body_html='<p style="padding-bottom: 9mm">{{student.full_name}}</p>')

        self.assertEqual(response.status_code, 201, response.json())
