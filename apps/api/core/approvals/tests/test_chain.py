"""The parts of the chain validator a module chooses; hr_leave's tests cover the shared rules."""

from __future__ import annotations

from django.test import SimpleTestCase
from rest_framework.exceptions import ValidationError

from core.approvals.chain import validate_chain

REPORTS_TO = {"kind": "reports_to"}
ANY = {"kind": "any"}


class AllowReportsToTests(SimpleTestCase):
    def test_reports_to_refused_when_not_allowed(self) -> None:
        for chain in ([REPORTS_TO, ANY], [ANY, REPORTS_TO], [REPORTS_TO, REPORTS_TO]):
            with self.subTest(chain=chain), self.assertRaises(ValidationError) as refused:
                validate_chain(chain, allow_reports_to=False)
            self.assertEqual(refused.exception.detail, ["A 'reports_to' step is not allowed here."])

    def test_reports_to_accepted_by_default(self) -> None:
        self.assertEqual(validate_chain([REPORTS_TO, ANY]), [REPORTS_TO, ANY])

    def test_other_steps_pass_when_reports_to_is_not_allowed(self) -> None:
        self.assertEqual(validate_chain([ANY], allow_reports_to=False), [ANY])
