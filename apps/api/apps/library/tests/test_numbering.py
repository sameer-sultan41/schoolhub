from __future__ import annotations

from django.test import SimpleTestCase

from apps.library.numbering import is_valid_pattern, render_number
from apps.library.settings.services import LibrarySettings


class NumberPatternTests(SimpleTestCase):
    def test_default_patterns_render_distinct_numbers(self) -> None:
        config = LibrarySettings()

        numbers = [
            render_number(pattern, seq)
            for pattern in (config.accession_pattern, config.member_no_pattern)
            for seq in (1, 2)
        ]

        self.assertEqual(numbers, ["ACC-000001", "ACC-000002", "LIB-00001", "LIB-00002"])

    def test_sequence_longer_than_its_padding_is_not_cut(self) -> None:
        self.assertEqual(render_number("B{seq:02d}", 1234), "B1234")

    def test_only_one_seq_token_and_literal_text_is_valid(self) -> None:
        self.assertTrue(is_valid_pattern("LIB/{seq:04d}-X"))
        for pattern in (
            "ACC-",
            "ACC-{seq}",
            "ACC-{seq:00d}",
            "{seq:03d}{seq:03d}",
            "{year}-{seq:04d}",
            "{seq.__class__}{seq:04d}",
            "ACC-{seq:06d}}",
            "x" * 40 + "{seq:04d}",
        ):
            with self.subTest(pattern=pattern):
                self.assertFalse(is_valid_pattern(pattern))
