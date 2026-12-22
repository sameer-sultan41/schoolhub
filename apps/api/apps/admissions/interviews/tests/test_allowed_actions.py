"""An interview row's `allowed_actions`: only a scheduled one can still change."""

from __future__ import annotations

from rest_framework import status

from apps.admissions.interviews.tests.base import URL, VIEW, InterviewsTestCase
from apps.admissions.models import InterviewStatus


class InterviewAllowedActionsTests(InterviewsTestCase):
    def test_only_a_scheduled_interview_offers_actions(self) -> None:
        self.allow(VIEW)
        expected = {
            InterviewStatus.SCHEDULED: ["record_result", "reschedule", "cancel"],
            InterviewStatus.COMPLETED: [],
            InterviewStatus.NO_SHOW: [],
            InterviewStatus.CANCELED: [],
            InterviewStatus.RESCHEDULED: [],
        }
        self.assertEqual(set(expected), set(InterviewStatus.values))
        for interview_status, actions in expected.items():
            with self.subTest(status=interview_status):
                finished = {"score": 7, "recommendation": "recommend"}
                interview = self.make_interview(
                    status=interview_status,
                    **(finished if interview_status == InterviewStatus.COMPLETED else {}),
                )
                response = self.client.get(f"{URL}/{interview.pk}")
                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                self.assertEqual(response.json()["data"]["allowed_actions"], actions)
