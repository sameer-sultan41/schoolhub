"""The pseudonymizer and the grounding check: pure functions, no database."""

from __future__ import annotations

from django.test import SimpleTestCase

from core.ai.grounding import GroundingContext, check, render
from core.ai.redaction import Pseudonymizer


class PseudonymizerTests(SimpleTestCase):
    def test_pseudonymizer_aliases_are_stable_and_restored(self) -> None:
        names = Pseudonymizer()
        first = names.alias("Cashier", "Ayesha Khan")
        second = names.alias("Cashier", "Bilal Ahmed")

        self.assertEqual(first, "Cashier-1")
        self.assertEqual(second, "Cashier-2")
        self.assertEqual(names.alias("Cashier", "Ayesha Khan"), first)
        self.assertEqual(names.aliases, frozenset({"Cashier-1", "Cashier-2"}))
        self.assertEqual(
            names.restore("Cashier-2 took more than Cashier-1."),
            "Bilal Ahmed took more than Ayesha Khan.",
        )

    def test_an_alias_never_restores_inside_a_longer_one(self) -> None:
        names = Pseudonymizer()
        for index in range(12):
            names.alias("Cashier", f"Person {index}")

        self.assertEqual(names.restore("Cashier-12 and Cashier-1"), "Person 11 and Person 0")

    def test_text_with_no_alias_is_unchanged(self) -> None:
        self.assertEqual(Pseudonymizer().restore("Nothing to restore."), "Nothing to restore.")

    def test_contacts_in_free_text_are_aliased_and_restored(self) -> None:
        names = Pseudonymizer()
        typed = "Ayesha, ayesha.k@example.com or +92 300 1234567, asked for 20 books of 2024"

        sent = names.alias_contacts(typed)

        self.assertEqual(sent, "Ayesha, Email-1 or Number-1, asked for 20 books of 2024")
        self.assertEqual(names.restore(sent), typed)

    def test_an_email_beside_a_number_gets_an_alias_of_its_own(self) -> None:
        for typed, expected in (
            ("a@b.com 9780306406157", "Email-1 Number-1"),
            ("9780306406157 a@b.com", "Number-1 Email-1"),
        ):
            with self.subTest(typed=typed):
                names = Pseudonymizer()

                sent = names.alias_contacts(typed)

                self.assertEqual(sent, expected)
                self.assertEqual(names.restore(sent), typed)

    def test_a_long_number_is_aliased_whatever_separates_its_digits(self) -> None:
        for typed in (
            "0300\u2013123\u20134567",
            "0300\u2010123\u20154567",
            "0300\u2212123\u22124567",
            "0300 - 123 - 4567",
            "0300/123/4567",
            "0300_123_4567",
            "12/05/2014",
            "(0300) 123.45-67",
        ):
            with self.subTest(typed=ascii(typed)):
                names = Pseudonymizer()

                sent = names.alias_contacts(f"call {typed} today")

                self.assertNotRegex(sent.replace("Number-1", ""), r"\d")
                self.assertEqual(names.restore(sent), f"call {typed} today")

    def test_an_alias_touching_a_word_is_set_apart_and_restored(self) -> None:
        for typed, expected, restored in (
            ("ISBN9780306406157", "ISBN Number-1", "ISBN 9780306406157"),
            ("ISBN-9780306406157", "ISBN- Number-1", "ISBN- 9780306406157"),
            ("9780306406157x", "Number-1 x", "9780306406157 x"),
            ("a@b.com+923001234567", "Email-1 Number-1", "a@b.com +923001234567"),
        ):
            with self.subTest(typed=typed):
                names = Pseudonymizer()

                sent = names.alias_contacts(typed)

                self.assertEqual(sent, expected)
                self.assertEqual(names.restore(sent), restored)

    def test_short_numbers_in_a_sentence_are_not_one_long_number(self) -> None:
        for typed in ("class 5, 30 copies", "5 - 10 books", "class 10, 25000 pages of 2024"):
            with self.subTest(typed=typed):
                self.assertEqual(Pseudonymizer().alias_contacts(typed), typed)

    def test_a_range_of_years_is_not_a_long_number(self) -> None:
        for typed in (
            "2019-2024",
            "2019 - 2024",
            "1900 2099",
            "2019/2024",
            "2019\u20132024",
            "2019 \u2212 2024",
            "atlases of 1998-2003, please",
        ):
            with self.subTest(typed=typed):
                self.assertEqual(Pseudonymizer().alias_contacts(typed), typed)
        for typed in (
            "3456-7890",
            "2019-7890",
            "1899-2024",
            "2019-2100",
            "2019-2024/55",
            "2019 - 2024 - 55",
        ):
            with self.subTest(typed=typed):
                self.assertEqual(Pseudonymizer().alias_contacts(typed), "Number-1")

    def test_a_kind_must_be_a_word(self) -> None:
        with self.assertRaises(ValueError):
            Pseudonymizer().alias("cashier 1", "Ayesha Khan")


class GroundingTests(SimpleTestCase):
    def test_grounding_substitutes_placeholders(self) -> None:
        ctx = GroundingContext(facts={"collected": "PKR 1,250,000", "families": "312"})
        text = "{{fact:families}} families paid {{fact:collected}}."

        self.assertTrue(check(text, ctx).ok)
        self.assertEqual(render(text, ctx), "312 families paid PKR 1,250,000.")

    def test_grounding_refuses_bare_numbers_but_allows_labels(self) -> None:
        ctx = GroundingContext(
            facts={"overdue": "41"},
            allowed_labels=frozenset({"Cashier-1", "31-60 days", "2026"}),
        )

        with self.subTest("labels and placeholders pass"):
            text = "Cashier-1 holds most of the 31-60 days bucket in 2026: {{fact:overdue}}."
            self.assertTrue(check(text, ctx).ok)
        with self.subTest("an invented figure is refused"):
            verdict = check("About 40 families are overdue.", ctx)
            self.assertFalse(verdict.ok)
            self.assertEqual(verdict.reason, "a number outside a fact placeholder")
        with self.subTest("a label never shields a longer token"):
            self.assertFalse(check("Cashier-12 collected most.", ctx).ok)
        with self.subTest("an unknown fact is refused"):
            verdict = check("Total {{fact:made_up}}.", ctx)
            self.assertFalse(verdict.ok)
            self.assertIn("made_up", verdict.reason or "")

    def test_render_refuses_an_unknown_fact(self) -> None:
        with self.assertRaises(KeyError):
            render("{{fact:missing}}", GroundingContext(facts={}))
