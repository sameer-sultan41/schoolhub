"""The shared document-number pattern helpers (core/tenancy/numbering.py).

String in, string out, so no database. Student-management's own tests still pin its
admission-number wrappers; these pin the shared grammar every caller now goes through.
"""

from __future__ import annotations

from datetime import date

from django.test import SimpleTestCase
from rest_framework.exceptions import APIException

from core.tenancy.numbering import assert_pattern_tokens_valid, render_pattern, render_series

ON = date(2026, 4, 1)


class RenderPatternTests(SimpleTestCase):
    def test_every_token_is_substituted(self) -> None:
        rendered = render_pattern(
            "{campus}-{year}-{seq:04d}", seq=7, on_date=ON, tokens={"campus": "MAIN"}
        )

        self.assertEqual(rendered, "MAIN-2026-0007")

    def test_the_year_comes_from_the_date(self) -> None:
        rendered = render_pattern("APP-{year}-{seq:05d}", seq=12, on_date=ON)

        self.assertEqual(rendered, "APP-2026-00012")

    def test_an_unpadded_sequence_renders_bare(self) -> None:
        self.assertEqual(render_pattern("N{seq}", seq=42, on_date=ON), "N42")

    def test_a_token_with_no_value_renders_empty(self) -> None:
        self.assertEqual(render_pattern("{campus}{year}-{seq}", seq=1, on_date=ON), "2026-1")

    def test_format_string_syntax_is_never_evaluated(self) -> None:
        self.assertEqual(render_pattern("{__class__}-{seq}", seq=3, on_date=ON), "{__class__}-3")


class RenderSeriesTests(SimpleTestCase):
    def test_the_sequence_token_is_blanked_and_nothing_else(self) -> None:
        series = render_series("{campus}-{year}-{seq:04d}", on_date=ON, tokens={"campus": "MAIN"})

        self.assertEqual(series, "MAIN-2026-")

    def test_padding_width_does_not_change_the_series(self) -> None:
        self.assertEqual(
            render_series("A-{seq:02d}", on_date=ON), render_series("A-{seq:06d}", on_date=ON)
        )


class AssertPatternTokensValidTests(SimpleTestCase):
    def test_known_tokens_and_literals_are_accepted(self) -> None:
        for pattern in ("{campus}-{year}-{seq}", "APP-{year}-{seq:05d}", "STATIC"):
            with self.subTest(pattern=pattern):
                assert_pattern_tokens_valid(pattern)

    def test_an_unknown_token_is_rejected_under_the_named_field(self) -> None:
        for pattern in ("{seq:2d}", "{YYYY}", "{typo}"):
            with self.subTest(pattern=pattern):
                with self.assertRaises(APIException) as ctx:
                    assert_pattern_tokens_valid(pattern, field="application_number_pattern")
                detail = ctx.exception.detail
                assert isinstance(detail, dict)
                self.assertIn("application_number_pattern", detail)
                self.assertIn(pattern, str(detail))
