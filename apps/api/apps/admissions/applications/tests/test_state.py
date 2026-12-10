"""The application state machine (D8): the only allowed edges, and 409 for every other one."""

from __future__ import annotations

from django.test import SimpleTestCase

from apps.admissions.applications import state
from apps.admissions.models import Application, ApplicationStatus
from core.api.exceptions import Conflict

S = ApplicationStatus

# D8, written out by hand so emptying the matrix in `state.py` cannot pass these tests.
D8_EDGES = {
    (S.DRAFT, S.SUBMITTED),
    (S.SUBMITTED, S.UNDER_REVIEW),
    (S.UNDER_REVIEW, S.DOCUMENTS_PENDING),
    (S.DOCUMENTS_PENDING, S.UNDER_REVIEW),
    (S.UNDER_REVIEW, S.INTERVIEW_SCHEDULED),
    (S.INTERVIEW_SCHEDULED, S.UNDER_REVIEW),
    (S.UNDER_REVIEW, S.DECISION_PENDING),
    (S.DECISION_PENDING, S.UNDER_REVIEW),
    (S.DECISION_PENDING, S.ACCEPTED),
    (S.DECISION_PENDING, S.REJECTED),
    (S.DECISION_PENDING, S.WAITLISTED),
    (S.WAITLISTED, S.DECISION_PENDING),
    (S.ACCEPTED, S.ENROLLED),
    (S.ACCEPTED, S.OFFER_LAPSED),
    # Every state before `accepted`, and `accepted` itself, may be withdrawn.
    (S.DRAFT, S.WITHDRAWN),
    (S.SUBMITTED, S.WITHDRAWN),
    (S.UNDER_REVIEW, S.WITHDRAWN),
    (S.DOCUMENTS_PENDING, S.WITHDRAWN),
    (S.INTERVIEW_SCHEDULED, S.WITHDRAWN),
    (S.DECISION_PENDING, S.WITHDRAWN),
    (S.WAITLISTED, S.WITHDRAWN),
    (S.ACCEPTED, S.WITHDRAWN),
}


def _edges(matrix) -> set[tuple[str, str]]:
    return {(source, target) for source, targets in matrix.items() for target in targets}


class TransitionMatrixTests(SimpleTestCase):
    def test_the_matrix_is_d8(self) -> None:
        self.assertEqual(_edges(state.ALLOWED_TRANSITIONS), D8_EDGES)

    def test_every_status_has_a_row(self) -> None:
        self.assertEqual(set(state.ALLOWED_TRANSITIONS), set(S.values))

    def test_every_allowed_transition_passes(self) -> None:
        for source, target in _edges(state.ALLOWED_TRANSITIONS):
            with self.subTest(source=source, target=target):
                state.assert_transition(Application(status=source), target)

    def test_every_disallowed_transition_is_409(self) -> None:
        allowed = _edges(state.ALLOWED_TRANSITIONS)
        disallowed = [
            (source, target)
            for source in S.values
            for target in S.values
            if (source, target) not in allowed
        ]
        self.assertGreater(len(disallowed), 100)
        for source, target in disallowed:
            with self.subTest(source=source, target=target):
                with self.assertRaises(Conflict) as caught:
                    state.assert_transition(Application(status=source), target)
                self.assertEqual(caught.exception.status_code, 409)
                self.assertEqual(caught.exception.default_code, "invalid_transition")
