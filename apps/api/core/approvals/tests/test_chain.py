"""The parts of the chain validator a module chooses; hr_leave's tests cover the shared rules."""

from __future__ import annotations

from django.test import SimpleTestCase
from rest_framework.exceptions import ValidationError

from core.approvals.chain import MAX_CHAIN_STEPS, stored_chain, validate_chain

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


class StoredChainTests(SimpleTestCase):
    def test_a_well_formed_chain_is_returned(self) -> None:
        chain = [REPORTS_TO, {"kind": "role", "role_id": "some-id"}, ANY]

        self.assertEqual(stored_chain(chain), tuple(chain))

    def test_a_malformed_chain_is_none(self) -> None:
        malformed: list[object] = [
            None,
            "any",
            [],
            [ANY] * (MAX_CHAIN_STEPS + 1),
            ["any"],
            [{"kind": "nobody"}],
            [{"kind": "role"}],
            [{"kind": "any", "role_id": "some-id"}],
        ]
        for chain in malformed:
            with self.subTest(chain=chain):
                self.assertIsNone(stored_chain(chain))

    def test_a_stored_reports_to_is_malformed_when_not_allowed(self) -> None:
        self.assertIsNone(stored_chain([REPORTS_TO, ANY], allow_reports_to=False))
        self.assertEqual(stored_chain([ANY], allow_reports_to=False), (ANY,))
