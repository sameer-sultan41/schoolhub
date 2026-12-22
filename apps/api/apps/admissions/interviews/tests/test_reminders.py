"""The daily interview reminder (module doc §12): the day before, once per booking."""

from __future__ import annotations

import datetime
from zoneinfo import ZoneInfo

from celery.schedules import crontab
from django.conf import settings
from django.utils import timezone

from apps.admissions.interviews.tests.base import SCHEDULED_EVENT, InterviewsTestCase
from apps.admissions.models import Interview, InterviewStatus
from apps.admissions.tests.factories import disable_feature
from apps.admissions.views import FEATURE
from core.notifications.models import Notification
from core.notifications.services import Recipient, notify
from core.tenancy.context import tenant_atomic, tenant_context

KARACHI = ZoneInfo("Asia/Karachi")


class InterviewReminderTests(InterviewsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])

    def local_day(self, offset: int, hour: int = 10) -> datetime.datetime:
        """``hour`` o'clock in the school's timezone, ``offset`` days from its today."""
        day = self.tenant.local_date() + datetime.timedelta(days=offset)
        return datetime.datetime.combine(day, datetime.time(hour), tzinfo=KARACHI)

    def sweep(self) -> int:
        from apps.admissions.interviews.services import remind_interviews

        with tenant_atomic(self.tenant.id):
            return remind_interviews(self.tenant.id)

    def notices(self, interview: Interview) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(
                Notification.objects.filter(
                    event_key=SCHEDULED_EVENT, source_type="interview", source_id=interview.pk
                )
            )

    def test_interview_reminder_sent_day_before(self) -> None:
        # The booking announcement already exists: the reminder must not dedupe against it.
        interview = self.make_interview(scheduled_at=self.local_day(1, hour=0))
        with tenant_atomic(self.tenant.id):
            announced = notify(
                SCHEDULED_EVENT,
                tenant_id=self.tenant.id,
                recipients=[Recipient(user_id=self.interviewer_user.pk)],
                context={
                    "application.number": "APP-1",
                    "applicant.name": "Ali",
                    "interview.at": "x",
                    "interview.mode": "x",
                    "interview.location": "x",
                    "school.name": "x",
                },
                source_type="interview",
                source_id=interview.pk,
            )

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(), 0)

        announced_ids = {n.pk for n in announced}
        sent = [n for n in self.notices(interview) if n.pk not in announced_ids]
        self.assertEqual(
            {(n.user_id, n.recipient_email) for n in sent},
            {(self.interviewer_user.pk, None), (None, "parent@example.com")},
        )
        self.assertIn("(Asia/Karachi)", sent[0].body)
        self.assertIsNotNone(self.reload(interview).reminder_sent_at)

    def test_only_tomorrows_scheduled_interviews_are_reminded(self) -> None:
        today = self.make_interview(scheduled_at=self.local_day(0, hour=23))
        later = self.make_interview(self.make_application(), scheduled_at=self.local_day(2, hour=0))
        canceled = self.make_interview(
            self.make_application(),
            scheduled_at=self.local_day(1),
            status=InterviewStatus.CANCELED,
        )
        late_tomorrow = self.make_interview(
            self.make_application(), scheduled_at=self.local_day(1, hour=23)
        )

        self.assertEqual(self.sweep(), 1)

        for interview in (today, later, canceled):
            with self.subTest(interview=interview.scheduled_at):
                self.assertEqual(self.notices(interview), [])
        self.assertIn(self.interviewer_user.pk, {n.user_id for n in self.notices(late_tomorrow)})

    def test_an_applicant_without_email_still_reminds_the_interviewer(self) -> None:
        application = self.make_application(guardian_email="")
        interview = self.make_interview(application, scheduled_at=self.local_day(1))

        self.assertEqual(self.sweep(), 1)

        sent = self.notices(interview)
        self.assertEqual(
            [(n.user_id, n.recipient_email) for n in sent], [(self.interviewer_user.pk, None)]
        )

    def test_a_deleted_application_is_not_reminded(self) -> None:
        interview = self.make_interview(scheduled_at=self.local_day(1))
        with tenant_context(self.tenant.id):
            type(self.application).objects.filter(pk=self.application.pk).update(
                deleted_at=timezone.now()
            )

        self.assertEqual(self.sweep(), 0)
        self.assertEqual(self.notices(interview), [])

    def test_a_school_with_admissions_off_is_not_reminded(self) -> None:
        interview = self.make_interview(scheduled_at=self.local_day(1))
        disable_feature(self.tenant, FEATURE)

        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.notices(interview), [])
        self.assertIsNone(self.reload(interview).reminder_sent_at)
        self.assertEqual(self.reload(interview).status, InterviewStatus.SCHEDULED)

    def test_the_reminder_sweep_runs_daily_at_seven(self) -> None:
        entry = settings.CELERY_BEAT_SCHEDULE["admissions-interview-reminders"]

        self.assertEqual(entry["task"], "apps.admissions.tasks.remind_interviews")
        self.assertEqual(entry["schedule"], crontab(hour=7, minute=0))

    def test_the_beat_task_sweeps_every_tenant(self) -> None:
        from apps.admissions.tasks import remind_interviews

        interview = self.make_interview(scheduled_at=self.local_day(1))

        outcome = remind_interviews()

        self.assertEqual(outcome["failed"], 0)
        self.assertGreaterEqual(outcome["affected"], 1)
        self.assertEqual(len(self.notices(interview)), 2)
