"""What `clean_body` leaves of a body (ADR-0049)."""

from __future__ import annotations

from django.test import SimpleTestCase

from apps.certificates_documents.templates.sanitise import MAX_CELL_SPAN, clean_body

# Properties that could load a URL or move the body over the footer.
FORBIDDEN_CSS = {
    "position": "fixed",
    "transform": "translate(0, 90mm)",
    "z-index": "99",
    "margin": "-90mm",
    "margin-top": "-90mm",
    "margin-bottom": "-90mm",
    "background": "url(https://evil.example/a.png)",
    "background-image": "url(https://evil.example/a.png)",
    "border-image": "url(https://evil.example/a.png) 30",
    "border-image-source": "url(https://evil.example/a.png)",
    "list-style-image": "url(https://evil.example/a.png)",
    "content": "url(https://evil.example/a.png)",
}


class CleanBodyTests(SimpleTestCase):
    def test_position_and_background_css_are_stripped(self) -> None:
        for name, value in FORBIDDEN_CSS.items():
            for written in (name, name.upper()):
                with self.subTest(css=written):
                    cleaned = clean_body(
                        f'<p style="color: red; {written}: {value}; font-size: 9pt">Hello</p>'
                    ).lower()

                    self.assertNotIn(name, cleaned)
                    self.assertNotIn("evil.example", cleaned)
                    self.assertIn("color", cleaned)
                    self.assertIn("font-size", cleaned)
                    self.assertIn("hello", cleaned)

    def test_an_escaped_property_name_is_stripped(self) -> None:
        cleaned = clean_body(r'<p style="\70\6f\73\69\74\69\6f\6e: fixed; color: red">Hello</p>')

        self.assertNotIn("fixed", cleaned)
        self.assertIn("color", cleaned)

    def test_script_style_and_remote_urls_are_stripped(self) -> None:
        cleaned = clean_body(
            "<script>steal()</script>"
            "<style>#footer { display: none }</style>"
            '<link rel="stylesheet" href="https://evil.example/a.css">'
            '<img src="https://evil.example/a.png" onerror="steal()">'
            '<a href="https://evil.example" onclick="steal()">Read more</a>'
            '<iframe src="file:///etc/passwd"></iframe>'
            "<svg><image href='https://evil.example/b.png'/></svg>"
            "<p>Kept</p>"
        )

        for unwanted in ("steal", "footer", "evil.example", "passwd", "<a", "<img", "<svg", "<i"):
            with self.subTest(unwanted=unwanted):
                self.assertNotIn(unwanted, cleaned)
        self.assertIn("Read more", cleaned)
        self.assertIn("<p>Kept</p>", cleaned)

    def test_an_id_is_stripped_and_a_class_is_kept(self) -> None:
        """The layout is styled by id, so an id in a body would take on its styles."""
        cleaned = clean_body('<div id="footer" class="note">Hello</div>')

        self.assertNotIn("id=", cleaned)
        self.assertIn('class="note"', cleaned)

    def test_column_elements_are_stripped(self) -> None:
        html = '<table><colgroup><col span="60"><col></colgroup><tr><td>x</td></tr></table>'

        cleaned = clean_body(html)

        self.assertNotIn("<col", cleaned)
        self.assertIn("<td>x</td>", cleaned)

    def test_a_cell_span_is_kept_up_to_the_limit(self) -> None:
        for value, kept in (
            ("2", True),
            (str(MAX_CELL_SPAN), True),
            (str(MAX_CELL_SPAN + 1), False),
            ("0", False),
            ("-1", False),
            ("999999999", False),
            ("two", False),
        ):
            for attribute in ("colspan", "rowspan"):
                with self.subTest(attribute=attribute, value=value):
                    cleaned = clean_body(
                        f'<table><tbody><tr><td {attribute}="{value}">x</td></tr></tbody></table>'
                    )

                    self.assertEqual(f'{attribute}="{value}"' in cleaned, kept)
