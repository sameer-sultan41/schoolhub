"""Database backstops on `interviews`, each with a positive control beside the refusal."""

from __future__ import annotations

from decimal import Decimal

from django.db import IntegrityError, transaction

from apps.admissions.interviews.tests.base import InterviewsTestCase
from apps.admissions.models import InterviewStatus


class InterviewConstraintTests(InterviewsTestCase):
    def test_one_scheduled_interview_per_application(self) -> None:
        self.make_interview()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_interview()

        # A rescheduled or cancelled row is history; it does not hold the slot.
        self.make_interview(status=InterviewStatus.RESCHEDULED)
        self.make_interview(status=InterviewStatus.CANCELED)

    def test_a_completed_interview_has_a_score_and_a_recommendation(self) -> None:
        for missing in ({"score": None}, {"recommendation": ""}):
            with (
                self.subTest(missing=missing),
                self.assertRaises(IntegrityError),
                transaction.atomic(),
            ):
                self.make_interview(
                    status=InterviewStatus.COMPLETED,
                    **{"score": Decimal("7.00"), "recommendation": "hold", **missing},
                )

        self.make_interview(
            status=InterviewStatus.COMPLETED, score=Decimal("7.00"), recommendation="hold"
        )
