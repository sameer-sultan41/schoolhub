"""The offer lifecycle after approval (D7, D9): staff confirmation, reminders and the lapse.

`POST /admission-decisions/{id}:confirm-offer`, and the daily `lapse_and_remind_offers` sweep.
URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime
import uuid
from unittest import mock

from celery.schedules import crontab
from django.conf import settings
from django.utils import timezone
from rest_framework import status

from apps.admissions.admission_decisions.tests.base import (
    OUTCOME_EVENT,
    URL,
    VIEW,
    DecisionsTestCase,
)
from apps.admissions.campaigns.services import seats_filled
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)
from apps.admissions.tests.factories import CampusFactory, ClassFactory, disable_feature, grant
from apps.admissions.views import FEATURE
from core.audit.models import AuditLog
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context

UPDATE = "admissions.application.update"
LAPSED_EVENT = "admissions.offer-lapsed"
OFFERS_MODULE = "apps.admissions.admission_decisions.services.offers"


def days(n: float) -> datetime.timedelta:
    return datetime.timedelta(days=n)


class OffersTestCase(DecisionsTestCase):
    def setUp(self) -> None:
        super().setUp()
        # Day boundaries are the school's (UTC+5), not the server's UTC.
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])

    def offer(
        self, application: Application | None = None, *, expires_in: datetime.timedelta, **fields
    ) -> AdmissionDecision:
        """An approved accept on an `accepted` application, not yet confirmed."""
        application = application or self.application
        self.ready(application, status=ApplicationStatus.ACCEPTED, campus=self.campus)
        values = {
            "application": application,
            "decision": DecisionOutcome.ACCEPTED,
            "status": DecisionStatus.APPROVED,
            "offer_expires_at": timezone.now() + expires_in,
            "created_by": self.drafter_id,
            "decided_by": uuid.uuid4(),
            "decided_at": timezone.now(),
        }
        values.update(fields)
        return self.make_decision(**values)

    def sweep(self) -> int:
        from apps.admissions.admission_decisions.services import lapse_and_remind_offers

        with tenant_atomic(self.tenant.id):
            return lapse_and_remind_offers(self.tenant.id)

    def notices(
        self, decision: AdmissionDecision, event: str, *, source: str = "admission_decision"
    ) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(
                Notification.objects.filter(
                    event_key=event, source_type=source, source_id=decision.pk
                ).order_by("created_at")
            )

    def confirm(self, decision: AdmissionDecision):
        return self.client.post(f"{URL}/{decision.pk}:confirm-offer", {}, format="json")


class ConfirmOfferTests(OffersTestCase):
    def test_staff_confirm_the_offer_at_the_desk(self) -> None:
        self.allow(VIEW, UPDATE)
        decision = self.offer(expires_in=days(5))

        response = self.confirm(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertIsNotNone(response.json()["data"]["offer_confirmed_at"])
        self.reload(decision)
        self.reload(self.application)
        self.assertIsNotNone(decision.offer_confirmed_at)
        self.assertEqual(decision.updated_by, self.user.pk)
        # D8 has no "confirmed" status: the application stays accepted until enrolled.
        self.assertEqual(self.application.status, ApplicationStatus.ACCEPTED)
        entry = self.audit_entry(action="confirm_offer", resource_id=decision.pk)
        self.assertIsNotNone(entry)
        self.assertIsNone(entry.before["offer_confirmed_at"])
        self.assertIsNotNone(entry.after["offer_confirmed_at"])

    def test_confirm_after_expiry_is_409(self) -> None:
        self.allow(VIEW, UPDATE)
        decision = self.offer(expires_in=-datetime.timedelta(minutes=1))

        response = self.confirm(decision)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(response.json()["error"]["code"], "offer_expired")
        self.assertIsNone(self.reload(decision).offer_confirmed_at)

    def test_confirming_twice_is_409_already_confirmed(self) -> None:
        self.allow(VIEW, UPDATE)
        decision = self.offer(expires_in=days(5))
        first = self.confirm(decision)
        confirmed_at = self.reload(decision).offer_confirmed_at

        second = self.confirm(decision)

        self.assertEqual(first.status_code, status.HTTP_200_OK, first.json())
        self.assertEqual(second.status_code, status.HTTP_409_CONFLICT, second.json())
        self.assertEqual(second.json()["error"]["code"], "offer_already_confirmed")
        self.assertEqual(self.reload(decision).offer_confirmed_at, confirmed_at)
        with tenant_context(self.tenant.id):
            entries = AuditLog.objects.filter(action="confirm_offer", resource_id=decision.pk)
            self.assertEqual(entries.count(), 1)

    def test_only_an_approved_accept_can_be_confirmed(self) -> None:
        self.allow(VIEW, UPDATE)
        pending = self.pending()
        waitlisted = self.approved_waitlist(self.make_application(), position=1)

        for decision in (pending, waitlisted):
            with self.subTest(decision=decision.decision, status=decision.status):
                response = self.confirm(decision)
                self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
                self.assertIsNone(self.reload(decision).offer_confirmed_at)

    def test_an_application_no_longer_accepted_cannot_confirm(self) -> None:
        self.allow(VIEW, UPDATE)
        decision = self.offer(expires_in=days(5))
        self.ready(self.application, status=ApplicationStatus.WITHDRAWN)

        response = self.confirm(decision)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertIsNone(self.reload(decision).offer_confirmed_at)

    def test_confirm_needs_the_application_update_key(self) -> None:
        self.allow(VIEW)
        decision = self.offer(expires_in=days(5))

        response = self.confirm(decision)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.json())
        self.assertIsNone(self.reload(decision).offer_confirmed_at)

    def test_a_decision_outside_the_callers_campus_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        grant(self.user, VIEW, UPDATE, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk)
        decision = self.offer(expires_in=days(5))

        response = self.confirm(decision)

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, response.json())
        self.assertIsNone(self.reload(decision).offer_confirmed_at)

    def test_the_service_confirms_with_no_acting_user(self) -> None:
        # The public route (PR D) calls it for the applicant, who has no user account.
        from apps.admissions.admission_decisions.services import confirm_offer

        decision = self.offer(expires_in=days(5))

        with tenant_atomic(self.tenant.id):
            confirmed = confirm_offer(decision=decision, actor_id=None)

        self.assertIsNotNone(confirmed.offer_confirmed_at)
        self.reload(decision)
        self.assertIsNotNone(decision.offer_confirmed_at)
        self.assertIsNone(decision.updated_by)


class OfferReminderTests(OffersTestCase):
    def reminders(self, decision: AdmissionDecision) -> list[Notification]:
        sent = self.notices(decision, OUTCOME_EVENT, source="admission_decision_reminder")
        return [n for n in sent if n.recipient_email]

    def test_a_reminder_sent_first_does_not_stop_the_outcome_email(self) -> None:
        """The outcome task dedupes on the decision's own source, which a reminder never uses."""
        from apps.admissions.tasks import notify_decision_outcome

        decision = self.offer(expires_in=days(1))
        self.assertEqual(self.sweep(), 1)
        self.assertEqual(len(self.reminders(decision)), 1)

        notify_decision_outcome(tenant_id=str(self.tenant.id), decision_id=str(decision.pk))

        outcome = [n for n in self.notices(decision, OUTCOME_EVENT) if n.recipient_email]
        self.assertEqual(len(outcome), 1)
        self.assertEqual(len(self.reminders(decision)), 1)

    def test_soft_deleting_the_application_takes_its_reminders(self) -> None:
        from apps.admissions.applications.services import soft_delete_application

        decision = self.offer(expires_in=days(1))
        self.sweep()
        with tenant_context(self.tenant.id):
            soft_delete_application(application=self.application, actor_id=self.user.pk)

        self.assertTrue(all(n.deleted_at is not None for n in self.reminders(decision)))
        self.assertEqual(len(self.reminders(decision)), 1)

    def test_t3_then_t1_reminder_once_each(self) -> None:
        decision = self.offer(expires_in=days(3))

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(), 0)
        self.assertEqual(self.reload(decision).offer_reminder_stage, "t3")
        self.assertEqual(len(self.reminders(decision)), 1)

        # Two days later: the offer is one day from expiry.
        with tenant_context(self.tenant.id):
            AdmissionDecision.objects.filter(pk=decision.pk).update(
                offer_expires_at=timezone.now() + days(1)
            )
        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.reload(decision).offer_reminder_stage, "t1")
        sent = self.reminders(decision)
        self.assertEqual(len(sent), 2)
        self.assertEqual({n.recipient_email for n in sent}, {"parent@example.com"})
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.ACCEPTED)

    def test_an_offer_first_seen_a_day_out_gets_only_the_t1_reminder(self) -> None:
        decision = self.offer(expires_in=days(1))

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.reload(decision).offer_reminder_stage, "t1")
        self.assertEqual(len(self.reminders(decision)), 1)

    def test_an_offer_more_than_three_days_out_is_not_reminded(self) -> None:
        decision = self.offer(expires_in=days(5))

        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.reload(decision).offer_reminder_stage, "")
        self.assertEqual(self.reminders(decision), [])

    def test_sweep_skips_confirmed_offer(self) -> None:
        soon = self.offer(expires_in=days(1), offer_confirmed_at=timezone.now())
        other = self.make_application()
        expired = self.offer(
            other, expires_in=-datetime.timedelta(hours=1), offer_confirmed_at=timezone.now()
        )

        self.assertEqual(self.sweep(), 0)

        for decision, application in ((soon, self.application), (expired, other)):
            with self.subTest(decision=decision.pk):
                self.assertEqual(self.reload(decision).offer_reminder_stage, "")
                self.assertEqual(self.reminders(decision), [])
                self.assertEqual(self.notices(decision, LAPSED_EVENT), [])
                self.assertEqual(self.reload(application).status, ApplicationStatus.ACCEPTED)


class OfferLapseTests(OffersTestCase):
    def expired_offer(self, application: Application | None = None) -> AdmissionDecision:
        return self.offer(application, expires_in=-datetime.timedelta(hours=1))

    def test_lapse_moves_the_application_to_offer_lapsed_and_frees_the_seat(self) -> None:
        decision = self.expired_offer()
        with tenant_context(self.tenant.id):
            before = seats_filled(self.campaign.pk)

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.reload(self.application).status, ApplicationStatus.OFFER_LAPSED)
        with tenant_context(self.tenant.id):
            self.assertEqual(seats_filled(self.campaign.pk), before - 1)
            entry = AuditLog.objects.filter(action="offer_lapse", resource_id=decision.pk).first()
        self.assertIsNotNone(entry)
        self.assertIsNone(entry.actor_id)

    def test_lapse_does_not_create_any_decision(self) -> None:
        decision = self.expired_offer()
        waiting = self.make_application(applicant_name="Zara Ali")
        self.approved_waitlist(waiting, position=1)
        with tenant_context(self.tenant.id):
            before = set(AdmissionDecision.objects.values_list("pk", "status"))

        self.sweep()

        with tenant_context(self.tenant.id):
            after = set(AdmissionDecision.objects.values_list("pk", "status"))
        # No auto-accept (D9): the same rows, in the same states, and the waitlist untouched.
        self.assertEqual(after, before)
        self.assertEqual(self.reload(decision).status, DecisionStatus.APPROVED)
        self.assertEqual(self.reload(waiting).status, ApplicationStatus.WAITLISTED)

    def test_lapse_notifies_approvers_with_top_waitlisted(self) -> None:
        principal = self.make_staff("principal")
        campus_admin = self.make_staff("school_admin", campus=self.campus)
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
            other_class = ClassFactory(tenant=self.tenant)
        self.make_staff("principal", campus=other_campus)
        self.make_staff("admission_staff")
        second = self.make_application(applicant_name="Bilal Ahmed")
        first = self.make_application(applicant_name="Zara Ali")
        elsewhere = self.make_application(applicant_name="Omar Farooq", school_class=other_class)
        self.approved_waitlist(second, position=2)
        self.approved_waitlist(first, position=1)
        self.approved_waitlist(elsewhere, position=1)
        self.ready(self.application, applicant_name="Ali Khan")
        decision = self.expired_offer()

        self.sweep()

        sent = self.notices(decision, LAPSED_EVENT)
        self.assertEqual({n.user_id for n in sent}, {principal.pk, campus_admin.pk})
        self.assertTrue(all(n.recipient_email is None for n in sent))
        body = sent[0].body
        self.assertIn("Ali Khan", body)
        self.assertIn("Zara Ali", body)
        self.assertNotIn("Bilal Ahmed", body)
        self.assertNotIn("Omar Farooq", body)
        # The lapse is not an outcome the applicant is told about by this sweep.
        self.assertEqual(self.notices(decision, OUTCOME_EVENT), [])

    def test_a_lapse_with_nobody_waiting_says_so(self) -> None:
        self.make_staff("principal")
        decision = self.expired_offer()

        self.sweep()

        sent = self.notices(decision, LAPSED_EVENT)
        self.assertEqual(len(sent), 1)
        self.assertIn(
            "No applicant on this application's campus, or without a campus, is waiting",
            sent[0].body,
        )

    def test_a_lapse_never_names_a_waitlisted_applicant_on_another_campus(self) -> None:
        # A school-wide campaign, so one (campaign, class) queue spans both campuses.
        self.assertIsNone(self.campaign.campus_id)
        self.make_staff("school_admin", campus=self.campus)
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        elsewhere = self.make_application(applicant_name="Omar Farooq", campus=other_campus)
        here = self.make_application(applicant_name="Zara Ali", campus=self.campus)
        self.approved_waitlist(elsewhere, position=1)
        self.approved_waitlist(here, position=2)
        decision = self.expired_offer()

        self.sweep()

        sent = self.notices(decision, LAPSED_EVENT)
        self.assertEqual(len(sent), 1)
        self.assertIn("Zara Ali", sent[0].body)
        self.assertNotIn("Omar Farooq", sent[0].body)

    def test_a_school_with_admissions_off_has_no_offer_lapsed_or_reminded(self) -> None:
        self.make_staff("principal")
        expired = self.expired_offer()
        other = self.make_application()
        due = self.offer(other, expires_in=days(1))
        disable_feature(self.tenant, FEATURE)

        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.reload(self.application).status, ApplicationStatus.ACCEPTED)
        self.assertEqual(self.reload(other).status, ApplicationStatus.ACCEPTED)
        self.assertFalse(self.reload(due).offer_reminder_stage)
        self.assertEqual(self.notices(expired, LAPSED_EVENT), [])
        self.assertEqual(self.notices(due, OUTCOME_EVENT, source="admission_decision_reminder"), [])

    def test_one_failing_offer_does_not_stop_the_others(self) -> None:
        from apps.admissions import notifications

        self.make_staff("principal")
        broken = self.expired_offer()
        other = self.make_application()
        healthy = self.expired_offer(other)
        real = notifications.notify_offer_lapsed

        def notify(decision, **kwargs):
            if decision.pk == broken.pk:
                raise RuntimeError("template render failed")
            real(decision, **kwargs)

        with (
            mock.patch.object(notifications, "notify_offer_lapsed", side_effect=notify),
            self.assertLogs(OFFERS_MODULE, level="ERROR") as logs,
        ):
            self.assertEqual(self.sweep(), 1)

        self.assertIn(str(broken.pk), logs.output[0])
        # The failed row rolled back to its savepoint: still accepted, retried next sweep.
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.ACCEPTED)
        self.assertEqual(self.reload(other).status, ApplicationStatus.OFFER_LAPSED)
        self.assertEqual(len(self.notices(healthy, LAPSED_EVENT)), 1)


class OfferSweepScheduleTests(OffersTestCase):
    def test_the_offer_sweep_runs_daily_at_six_thirty(self) -> None:
        entry = settings.CELERY_BEAT_SCHEDULE["admissions-offers"]

        self.assertEqual(entry["task"], "apps.admissions.tasks.sweep_offers")
        self.assertEqual(entry["schedule"], crontab(hour=6, minute=30))

    def test_the_beat_task_sweeps_every_tenant(self) -> None:
        from apps.admissions.tasks import sweep_offers

        self.offer(expires_in=-datetime.timedelta(hours=1))

        outcome = sweep_offers()

        self.assertEqual(outcome["failed"], 0)
        self.assertGreaterEqual(outcome["affected"], 1)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.OFFER_LAPSED)
