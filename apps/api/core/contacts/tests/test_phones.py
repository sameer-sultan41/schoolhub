"""`normalize_phone`: one E.164 form for every way a number is written."""

from __future__ import annotations

from django.test import SimpleTestCase, override_settings

from core.contacts.phones import normalize_phone


class NormalizePhoneTests(SimpleTestCase):
    def test_national_international_and_bare_country_code_forms_are_one_number(self) -> None:
        for raw in ("0300 1234567", "92300-1234567", "+92 300 1234567", "(0300) 123.4567"):
            with self.subTest(raw=raw):
                self.assertEqual(normalize_phone(raw, region="PK"), "+923001234567")

    @override_settings(PHONE_DEFAULT_REGION="GB")
    def test_the_default_region_comes_from_settings(self) -> None:
        self.assertEqual(normalize_phone("020 8366 1177"), "+442083661177")

    def test_an_explicit_country_code_wins_over_the_region(self) -> None:
        self.assertEqual(normalize_phone("+44 20 8366 1177", region="PK"), "+442083661177")

    def test_an_unreadable_number_keeps_only_its_punctuation_stripped(self) -> None:
        for raw, expected in (("12", "12"), ("ask (Sara)", "askSara"), ("  ", "")):
            with self.subTest(raw=raw):
                self.assertEqual(normalize_phone(raw, region="PK"), expected)
