"""Number-pattern validation, counter series and allocation."""

from __future__ import annotations

from django.test import SimpleTestCase, TestCase

from apps.school_organization.tests.factories import TenantFactory
from core.api.exceptions import DomainRuleViolation
from core.tenancy import number_patterns
from core.tenancy.context import tenant_context

FIELD = "serial_pattern"


def check(
    pattern: str,
    *,
    tokens: tuple[str, ...] = ("session", "year"),
    require_seq: bool = True,
    strict: bool = True,
) -> None:
    number_patterns.assert_pattern_is_valid(
        pattern, field=FIELD, tokens=tokens, require_seq=require_seq, strict=strict
    )


class PatternValidationTests(SimpleTestCase):
    def refusal(self, pattern: str, *, strict: bool = True) -> str:
        with self.assertRaises(DomainRuleViolation) as refused:
            check(pattern, strict=strict)
        return str(refused.exception.detail[FIELD])

    def test_pattern_without_seq_is_refused_only_when_required(self) -> None:
        check("STATIC-PREFIX", require_seq=False)

        self.assertIn("must contain {seq}", self.refusal("STATIC-PREFIX"))

    def test_strict_refuses_a_malformed_or_unknown_token(self) -> None:
        for pattern, token in (
            ("{session}-{seq:2d}", "{seq:2d}"),
            ("{campus}-{seq}", "{campus}"),
            ("{year:04d}-{seq}", "{year:04d}"),
        ):
            with self.subTest(pattern=pattern):
                self.assertEqual(
                    self.refusal(pattern),
                    f"'{token}' is not a recognized token. "
                    "Use {session}, {year}, {seq}, or {seq:0Nd}.",
                )

    def test_lenient_refuses_unknown_names_but_keeps_a_width_on_a_known_one(self) -> None:
        check("{year:04d}-{seq}", strict=False)

        self.assertEqual(
            self.refusal("{campus}-{branch}-{seq}", strict=False),
            "Unknown pattern token(s): branch, campus.",
        )


class RenderTests(SimpleTestCase):
    def test_the_series_does_not_depend_on_the_sequence_width(self) -> None:
        values = {"year": "2026"}

        self.assertEqual(number_patterns.series_for("A-{year}-{seq:03d}", values=values), "A-2026-")
        self.assertEqual(number_patterns.series_for("A-{year}-{seq:05d}", values=values), "A-2026-")

    def test_a_value_that_looks_like_a_token_is_not_substituted_again(self) -> None:
        values = {"session": "{seq}"}

        rendered = number_patterns.render("{session}/{seq}", values=values, sequence=7)

        self.assertEqual(rendered, "{seq}/7")


class SequenceInTests(SimpleTestCase):
    def test_it_reads_only_a_number_the_pattern_could_have_made(self) -> None:
        for pattern, number, expected in (
            ("A-{year}-{seq:03d}", "A-2026-007", 7),
            ("A-{year}-{seq:03d}", "a-2026-1234", 1234),
            ("{seq}/{year}", "12/2026", 12),
            ("A-{year}-{seq:03d}", "A-2026-7", None),  # padded to another width
            ("A-{year}-{seq:03d}", "A-2025-007", None),
            ("A-{year}-{seq:03d}", "A-2026-", None),
            ("{seq}", "٣", None),  # a digit to Python, not to the pattern
            ("{seq}", "999999999", 999_999_999),
            ("{seq}", "1000000000", None),
            ("{year}", "2026", None),
            ("{seq}-{seq}", "1-1", None),
        ):
            with self.subTest(pattern=pattern, number=number):
                self.assertEqual(
                    number_patterns.sequence_in(pattern, values={"year": "2026"}, number=number),
                    expected,
                )


class AllocateTests(TestCase):
    def test_two_patterns_differing_in_session_use_separate_counters(self) -> None:
        tenant = TenantFactory()

        def allocate(session: str) -> str:
            return number_patterns.allocate(
                tenant_id=tenant.id,
                scope="certificate_serial",
                pattern="TC/{session}/{seq:05d}",
                values={"session": session, "year": "2026"},
            )

        with tenant_context(tenant.id):
            numbers = [allocate("2026-27"), allocate("2026-27"), allocate("2027-28")]

        self.assertEqual(numbers, ["TC/2026-27/00001", "TC/2026-27/00002", "TC/2027-28/00001"])
