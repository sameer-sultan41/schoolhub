"""Interviews — schedule, reschedule, record a result, cancel (module doc §7.1, §12, §16; D8).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime

from django.utils import timezone
from rest_framework import status

from apps.admissions.interviews.tests.base import (
    CREATE,
    SCHEDULED_EVENT,
    TEN_AM_KARACHI,
    UPDATE,
    URL,
    UTC,
    VIEW,
    InterviewsTestCase,
)
from apps.admissions.models import ApplicationStatus, Interview, InterviewStatus
from apps.admissions.tests.factories import (
    CampusFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.staff_management.models import EmploymentStatus
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

HOUR = datetime.timedelta(hours=1)


class ScheduleTests(InterviewsTestCase):
    def test_scheduling_needs_the_create_key_and_moves_the_application(self) -> None:
        self.allow(VIEW)
        denied = self.client.post(URL, self.body(), format="json")
        self.assertEqual(denied.status_code, status.HTTP_403_FORBIDDEN)

        self.allow(CREATE)
        response = self.client.post(URL, self.body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], InterviewStatus.SCHEDULED)
        self.assertEqual(data["application_id"], str(self.application.pk))
        self.assertEqual(data["interviewer_id"], str(self.interviewer.pk))
        self.assertEqual(data["location"], "Room 4")
        self.assertEqual(
            self.reload(self.application).status, ApplicationStatus.INTERVIEW_SCHEDULED
        )

    def test_interviewer_must_be_active_staff(self) -> None:
        self.allow(VIEW, CREATE)
        left = self.make_interviewer(employment_status=EmploymentStatus.RESIGNED)
        with tenant_context(self.tenant.id):
            no_account = StaffFactory(tenant=self.tenant, campus=self.campus)
            removed = StaffFactory(
                tenant=self.tenant,
                campus=self.campus,
                user_id=UserFactory(tenant=self.tenant).pk,
                deleted_at=TEN_AM_KARACHI,
            )
        inactive_user = UserFactory(tenant=self.tenant, is_active=False)
        locked_out = self.make_interviewer(user=inactive_user)

        for label, staff in (
            ("resigned", left),
            ("no portal account", no_account),
            ("deleted", removed),
            ("inactive user", locked_out),
        ):
            with self.subTest(label):
                response = self.client.post(
                    URL, self.body(interviewer_id=str(staff.pk)), format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"interviewer_id"})
        self.assertEqual(self.interviews(), [])
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)

    def test_interviewer_double_booked_overlap_is_400(self) -> None:
        self.allow(VIEW, CREATE)
        other = self.make_application(status=ApplicationStatus.INTERVIEW_SCHEDULED)
        self.make_interview(other, duration_minutes=30)  # 10:00-10:30
        cancelled = self.make_application(status=ApplicationStatus.UNDER_REVIEW)
        self.make_interview(
            cancelled,
            scheduled_at=TEN_AM_KARACHI + datetime.timedelta(minutes=30),
            status=InterviewStatus.CANCELED,
        )

        overlapping = self.client.post(
            URL,
            self.body(scheduled_at=(TEN_AM_KARACHI + datetime.timedelta(minutes=15)).isoformat()),
            format="json",
        )
        covering = self.client.post(
            URL,
            self.body(
                scheduled_at=(TEN_AM_KARACHI - datetime.timedelta(minutes=30)).isoformat(),
                duration_minutes=120,
            ),
            format="json",
        )
        # Starts as the first one ends; the cancelled 10:30 slot is free again.
        adjacent = self.client.post(
            URL,
            self.body(scheduled_at=(TEN_AM_KARACHI + datetime.timedelta(minutes=30)).isoformat()),
            format="json",
        )

        for response in (overlapping, covering):
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
            self.assertEqual(self.error_fields(response), {"scheduled_at"})
        self.assertEqual(adjacent.status_code, status.HTTP_201_CREATED, adjacent.json())

    def test_another_interviewer_at_the_same_time_is_not_double_booked(self) -> None:
        self.allow(VIEW, CREATE)
        other = self.make_application(status=ApplicationStatus.INTERVIEW_SCHEDULED)
        self.make_interview(other)
        colleague = self.make_interviewer()

        response = self.client.post(URL, self.body(interviewer_id=str(colleague.pk)), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_only_an_application_under_review_takes_an_interview(self) -> None:
        self.allow(VIEW, CREATE)
        for current in (
            ApplicationStatus.DRAFT,
            ApplicationStatus.INTERVIEW_SCHEDULED,
            ApplicationStatus.DECISION_PENDING,
            ApplicationStatus.WITHDRAWN,
        ):
            with self.subTest(current):
                application = self.make_application(status=current)
                response = self.client.post(
                    URL, self.body(application_id=str(application.pk)), format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
                self.assertEqual(self.reload(application).status, current)
        self.assertEqual(self.interviews(), [])

    def test_a_time_in_the_past_is_refused(self) -> None:
        self.allow(VIEW, CREATE)

        response = self.client.post(
            URL, self.body(scheduled_at="2020-01-01T05:00:00Z"), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"scheduled_at"})

    def test_an_application_outside_the_callers_campus_scope_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        hidden = self.make_application(campus=elsewhere, status=ApplicationStatus.UNDER_REVIEW)
        visible = self.make_application(campus=self.campus, status=ApplicationStatus.UNDER_REVIEW)
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)

        refused = self.client.post(URL, self.body(application_id=str(hidden.pk)), format="json")
        created = self.client.post(URL, self.body(application_id=str(visible.pk)), format="json")

        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.reload(hidden).status, ApplicationStatus.UNDER_REVIEW)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())


class ScheduleNotificationTests(InterviewsTestCase):
    def setUp(self) -> None:
        super().setUp()
        type(self.tenant).objects.filter(pk=self.tenant.pk).update(timezone="Asia/Karachi")
        self.allow(VIEW, CREATE)

    def sent(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=SCHEDULED_EVENT))

    def test_the_applicant_and_the_interviewer_are_told_in_school_time(self) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(URL, self.body(), format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        interview_id = response.json()["data"]["id"]

        rows = self.sent()
        self.assertEqual(
            {(row.recipient_email, row.user_id) for row in rows},
            {("parent@example.com", None), (None, self.interviewer_user.pk)},
        )
        for row in rows:
            self.assertEqual(row.source_type, "interview")
            self.assertEqual(str(row.source_id), interview_id)
            self.assertIn("10:00", row.body)
            self.assertIn("Room 4", row.body)
            self.assertNotIn("token", row.body.lower())

    def test_no_applicant_email_still_tells_the_interviewer(self) -> None:
        with tenant_context(self.tenant.id):
            self.application.guardian_email = ""
            self.application.save()

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(URL, self.body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual([row.user_id for row in self.sent()], [self.interviewer_user.pk])

    def test_a_redelivered_task_notifies_once(self) -> None:
        from apps.admissions.tasks import notify_interview_scheduled

        interview = self.make_interview()

        for _ in range(2):
            notify_interview_scheduled.delay(
                tenant_id=str(self.tenant.id), interview_id=str(interview.pk)
            )

        self.assertEqual(len(self.sent()), 2)  # the applicant and the interviewer, once each

    def test_a_refused_schedule_sends_nothing(self) -> None:
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                URL, self.body(scheduled_at="2020-01-01T05:00:00Z"), format="json"
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.sent(), [])


class RecordResultTests(InterviewsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)
        with tenant_context(self.tenant.id):
            self.application.status = ApplicationStatus.INTERVIEW_SCHEDULED
            self.application.save()
        # Held an hour ago: a result can only follow the interview.
        self.interview = self.make_interview(scheduled_at=timezone.now() - HOUR)
        self.url = f"{URL}/{self.interview.pk}:record-result"

    def test_record_completed_requires_score_and_recommendation(self) -> None:
        for body in (
            {"status": "completed"},
            {"status": "completed", "score": "8.50"},
            {"status": "completed", "recommendation": "recommend"},
        ):
            with self.subTest(body=body):
                refused = self.client.post(self.url, body, format="json")
                self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertTrue(self.error_fields(refused) & {"score", "recommendation"})
                self.assertEqual(self.reload(self.interview).status, InterviewStatus.SCHEDULED)

        response = self.client.post(
            self.url,
            {
                "status": "completed",
                "score": "8.50",
                "recommendation": "recommend",
                "remarks": "Confident reader.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        interview = self.reload(self.interview)
        self.assertEqual(interview.status, InterviewStatus.COMPLETED)
        self.assertEqual(str(interview.score), "8.50")
        self.assertEqual(interview.recommendation, "recommend")
        self.assertEqual(interview.remarks, "Confident reader.")
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)

    def test_a_no_show_needs_no_score_and_takes_none(self) -> None:
        refused = self.client.post(self.url, {"status": "no_show", "score": "3"}, format="json")
        response = self.client.post(self.url, {"status": "no_show"}, format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(self.interview).status, InterviewStatus.NO_SHOW)
        self.assertIsNone(self.reload(self.interview).score)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)

    def test_only_a_completed_or_no_show_result_can_be_recorded(self) -> None:
        response = self.client.post(self.url, {"status": "canceled"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"status"})

    def test_a_result_is_recorded_once(self) -> None:
        first = self.client.post(self.url, {"status": "no_show"}, format="json")
        second = self.client.post(
            self.url, {"status": "completed", "score": "9", "recommendation": "hold"}, format="json"
        )

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        self.assertEqual(second.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.reload(self.interview).status, InterviewStatus.NO_SHOW)

    def test_a_result_before_the_interview_time_is_refused(self) -> None:
        upcoming = self.make_interview(
            self.make_application(status=ApplicationStatus.INTERVIEW_SCHEDULED),
            scheduled_at=timezone.now() + HOUR,
        )

        response = self.client.post(
            f"{URL}/{upcoming.pk}:record-result", {"status": "no_show"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.reload(upcoming).status, InterviewStatus.SCHEDULED)

    def test_a_rescheduled_or_cancelled_interview_takes_no_result(self) -> None:
        for current in (InterviewStatus.RESCHEDULED, InterviewStatus.CANCELED):
            with self.subTest(current):
                interview = self.make_interview(
                    self.make_application(status=ApplicationStatus.UNDER_REVIEW),
                    scheduled_at=timezone.now() - HOUR,
                    status=current,
                )

                response = self.client.post(
                    f"{URL}/{interview.pk}:record-result", {"status": "no_show"}, format="json"
                )

                self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                self.assertEqual(self.reload(interview).status, current)

    def test_recording_needs_the_update_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, VIEW, CREATE)
        authenticate(self.client, reader)

        response = self.client.post(self.url, {"status": "no_show"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class RescheduleTests(InterviewsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)
        with tenant_context(self.tenant.id):
            self.application.status = ApplicationStatus.INTERVIEW_SCHEDULED
            self.application.save()
        self.interview = self.make_interview()
        self.url = f"{URL}/{self.interview.pk}:reschedule"

    def test_reschedule_keeps_history(self) -> None:
        later = TEN_AM_KARACHI + datetime.timedelta(days=1)
        colleague = self.make_interviewer()

        response = self.client.post(
            self.url,
            {"scheduled_at": later.isoformat(), "interviewer_id": str(colleague.pk)},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        data = response.json()["data"]
        old, new = self.interviews(application=self.application)
        self.assertEqual(old.pk, self.interview.pk)
        self.assertEqual(old.status, InterviewStatus.RESCHEDULED)
        self.assertEqual(old.scheduled_at, TEN_AM_KARACHI)
        self.assertEqual(new.status, InterviewStatus.SCHEDULED)
        self.assertEqual(new.scheduled_at, later)
        self.assertEqual(new.interviewer_id, colleague.pk)
        self.assertEqual(new.rescheduled_from_id, old.pk)
        self.assertEqual(new.location, old.location)
        self.assertEqual(data["id"], str(new.pk))
        self.assertEqual(data["rescheduled_from_id"], str(old.pk))
        self.assertEqual(
            self.reload(self.application).status, ApplicationStatus.INTERVIEW_SCHEDULED
        )

        listed = self.client.get(URL, {"application": str(self.application.pk)}).json()["data"]
        self.assertEqual({row["id"] for row in listed}, {str(old.pk), str(new.pk)})

    def test_moving_within_its_own_slot_is_not_a_double_booking(self) -> None:
        response = self.client.post(
            self.url,
            {"scheduled_at": (TEN_AM_KARACHI + datetime.timedelta(minutes=10)).isoformat()},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_rescheduling_onto_a_booked_slot_is_400_and_changes_nothing(self) -> None:
        busy = self.make_application(status=ApplicationStatus.INTERVIEW_SCHEDULED)
        later = TEN_AM_KARACHI + datetime.timedelta(days=1)
        self.make_interview(busy, scheduled_at=later)

        response = self.client.post(self.url, {"scheduled_at": later.isoformat()}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"scheduled_at"})
        self.assertEqual(self.reload(self.interview).status, InterviewStatus.SCHEDULED)
        self.assertEqual(len(self.interviews(application=self.application)), 1)

    def test_only_a_scheduled_interview_can_be_rescheduled(self) -> None:
        with tenant_context(self.tenant.id):
            self.interview.status = InterviewStatus.RESCHEDULED
            self.interview.save()

        response = self.client.post(
            self.url, {"scheduled_at": TEN_AM_KARACHI.isoformat()}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)


class CancelTests(InterviewsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)
        with tenant_context(self.tenant.id):
            self.application.status = ApplicationStatus.INTERVIEW_SCHEDULED
            self.application.save()
        self.interview = self.make_interview()

    def test_cancelling_returns_the_application_to_review(self) -> None:
        response = self.client.post(f"{URL}/{self.interview.pk}:cancel", format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(self.interview).status, InterviewStatus.CANCELED)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)

    def test_cancelling_for_a_withdrawn_application_leaves_it_withdrawn(self) -> None:
        with tenant_context(self.tenant.id):
            self.application.status = ApplicationStatus.WITHDRAWN
            self.application.save()

        response = self.client.post(f"{URL}/{self.interview.pk}:cancel", format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(self.interview).status, InterviewStatus.CANCELED)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.WITHDRAWN)


class ListTests(InterviewsTestCase):
    def test_reading_needs_the_view_key(self) -> None:
        self.make_interview()
        self.assertEqual(self.client.get(URL).status_code, status.HTTP_403_FORBIDDEN)

        self.allow(VIEW)

        self.assertEqual(len(self.client.get(URL).json()["data"]), 1)

    def test_the_list_filters_by_school_date_and_interviewer(self) -> None:
        # 23:30 Karachi on the 3rd is 18:30 UTC: the same UTC date as nothing else here.
        type(self.tenant).objects.filter(pk=self.tenant.pk).update(timezone="Asia/Karachi")
        self.allow(VIEW)
        late_evening = self.make_interview(
            self.make_application(), scheduled_at=datetime.datetime(2031, 3, 3, 18, 30, tzinfo=UTC)
        )
        morning = self.make_interview()  # 10:00 Karachi on the 4th
        colleague = self.make_interviewer()
        other = self.make_interview(
            self.make_application(), interviewer=colleague, scheduled_at=TEN_AM_KARACHI
        )

        on_the_4th = self.client.get(URL, {"date": "2031-03-04"}).json()["data"]
        on_the_3rd = self.client.get(URL, {"date": "2031-03-03"}).json()["data"]
        by_colleague = self.client.get(URL, {"interviewer": str(colleague.pk)}).json()["data"]

        self.assertEqual({row["id"] for row in on_the_4th}, {str(morning.pk), str(other.pk)})
        self.assertEqual([row["id"] for row in on_the_3rd], [str(late_evening.pk)])
        self.assertEqual([row["id"] for row in by_colleague], [str(other.pk)])

    def test_the_list_hides_interviews_outside_the_callers_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        hidden = self.make_interview(self.make_application(campus=elsewhere))
        visible = self.make_interview(
            self.make_application(campus=self.campus),
            scheduled_at=TEN_AM_KARACHI + datetime.timedelta(hours=2),
        )
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)

        listed = {row["id"] for row in self.client.get(URL).json()["data"]}

        self.assertIn(str(visible.pk), listed)
        self.assertNotIn(str(hidden.pk), listed)
        self.assertEqual(self.client.get(f"{URL}/{hidden.pk}").status_code, 404)

    def test_patch_and_delete_are_not_routes(self) -> None:
        self.allow(VIEW, CREATE, UPDATE)
        interview = self.make_interview()

        for method in ("patch", "put", "delete"):
            with self.subTest(method):
                response = getattr(self.client, method)(f"{URL}/{interview.pk}", {}, format="json")
                self.assertEqual(response.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)


class WithdrawTests(InterviewsTestCase):
    def test_withdrawing_cancels_the_booking_and_frees_the_slot(self) -> None:
        self.allow(VIEW, CREATE, "admissions.application.view", "admissions.application.update")
        with tenant_context(self.tenant.id):
            self.application.status = ApplicationStatus.INTERVIEW_SCHEDULED
            self.application.save()
        interview = self.make_interview()
        next_applicant = self.make_application(status=ApplicationStatus.UNDER_REVIEW)

        withdrawn = self.client.post(
            f"/api/v1/applications/{self.application.pk}:withdraw",
            {"reason": "Family moved."},
            format="json",
        )
        rebooked = self.client.post(
            URL, self.body(application_id=str(next_applicant.pk)), format="json"
        )

        self.assertEqual(withdrawn.status_code, status.HTTP_200_OK, withdrawn.json())
        self.assertEqual(self.reload(interview).status, InterviewStatus.CANCELED)
        self.assertEqual(self.reload(interview).updated_by, self.user.pk)
        self.assertEqual(rebooked.status_code, status.HTTP_201_CREATED, rebooked.json())


class RetentionTests(InterviewsTestCase):
    def test_soft_deleting_the_application_cancels_and_hides_its_interviews(self) -> None:
        from apps.admissions.applications.services import soft_delete_application

        self.allow(VIEW)
        interview = self.make_interview()
        kept = self.make_interview(
            self.make_application(), scheduled_at=TEN_AM_KARACHI + datetime.timedelta(hours=2)
        )

        with tenant_context(self.tenant.id):
            soft_delete_application(application=self.application, actor_id=self.user.pk)
            row = Interview.all_tenants.get(pk=interview.pk)

        self.assertEqual(row.status, InterviewStatus.CANCELED)
        self.assertIsNotNone(row.deleted_at)
        listed = {item["id"] for item in self.client.get(URL).json()["data"]}
        self.assertEqual(listed, {str(kept.pk)})
        self.assertEqual(self.client.get(f"{URL}/{interview.pk}").status_code, 404)

    def test_the_list_hides_interviews_of_a_deleted_application(self) -> None:
        # The viewset's own filter, not the interview's deleted_at: the row is left live here.
        self.allow(VIEW)
        interview = self.make_interview()
        with tenant_context(self.tenant.id):
            self.application.deleted_at = timezone.now()
            self.application.save(update_fields=["deleted_at"])

        self.assertEqual(self.client.get(URL).json()["data"], [])
        self.assertEqual(self.client.get(f"{URL}/{interview.pk}").status_code, 404)

    def test_soft_deleting_the_application_removes_its_interview_emails(self) -> None:
        from apps.admissions.applications.services import soft_delete_application
        from apps.admissions.tasks import notify_interview_scheduled

        interview = self.make_interview()
        notify_interview_scheduled.delay(
            tenant_id=str(self.tenant.id), interview_id=str(interview.pk)
        )

        with tenant_context(self.tenant.id):
            soft_delete_application(application=self.application, actor_id=self.user.pk)
            applicant = Notification.objects.get(recipient_email="parent@example.com")
            staff = Notification.objects.get(user_id=self.interviewer_user.pk)

        self.assertIsNotNone(applicant.deleted_at)
        self.assertIsNone(staff.deleted_at)
