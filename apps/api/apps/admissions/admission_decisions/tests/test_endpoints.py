"""Admission decisions — draft, approve, return (module doc §7.1, §11, §12, §16; D7, D8).

URLs are literal strings: the URL is the contract.
"""

from __future__ import annotations

import datetime
import uuid

from django.utils import timezone
from rest_framework import status

from apps.admissions.admission_decisions.tests.base import (
    APPROVE,
    CREATE,
    OUTCOME_EVENT,
    PENDING_EVENT,
    URL,
    VIEW,
    DecisionsTestCase,
    in_a_week,
)
from apps.admissions.models import (
    AdmissionDecision,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
)
from apps.admissions.tests.factories import (
    AdmissionCampaignFactory,
    CampusFactory,
    ClassFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.school_organization.tests.factories import grant_default_role
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class DraftTests(DecisionsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)

    def test_drafting_needs_the_create_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, VIEW)
        authenticate(self.client, reader)

        response = self.client.post(URL, self.draft_body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)

    def test_a_draft_awaits_approval_and_moves_the_application(self) -> None:
        response = self.client.post(URL, self.draft_body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(data["status"], "pending_approval")
        self.assertEqual(data["decision"], "accepted")
        self.assertEqual(data["created_by"], str(self.user.pk))
        self.assertIsNone(data["decided_by"])
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.DECISION_PENDING)
        with tenant_context(self.tenant.id):
            row = AdmissionDecision.objects.get(pk=data["id"])
        self.assertEqual(row.created_by, self.user.pk)

    def test_draft_refused_when_incomplete(self) -> None:
        self.set_campaign(required_documents=["birth_certificate", "photo"])
        self.make_document(document_type="photo", verification_status="verified")

        response = self.client.post(URL, self.draft_body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"documents.birth_certificate"})
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)
        with tenant_context(self.tenant.id):
            self.assertFalse(AdmissionDecision.objects.exists())

    def test_reject_requires_reason(self) -> None:
        for decision in ("rejected", "waitlisted"):
            with self.subTest(decision=decision):
                response = self.client.post(
                    URL,
                    self.draft_body(decision=decision, reason="  ", offer_expires_at=None),
                    format="json",
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"reason"})

        reasoned = self.client.post(
            URL,
            self.draft_body(decision="rejected", reason="Age criteria.", offer_expires_at=None),
            format="json",
        )
        self.assertEqual(reasoned.status_code, status.HTTP_201_CREATED, reasoned.json())

    def test_an_accept_needs_an_offer_expiry_in_the_future(self) -> None:
        past = (timezone.now() - datetime.timedelta(hours=1)).isoformat()
        for value in (None, past):
            with self.subTest(offer_expires_at=value):
                response = self.client.post(
                    URL, self.draft_body(offer_expires_at=value), format="json"
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.error_fields(response), {"offer_expires_at"})

    def test_only_an_accept_carries_an_offer_expiry(self) -> None:
        response = self.client.post(
            URL, self.draft_body(decision="rejected", reason="Age criteria."), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"offer_expires_at"})

    def test_only_under_review_or_waitlisted_takes_a_draft(self) -> None:
        for current in ("submitted", "interview_scheduled", "decision_pending", "accepted"):
            with self.subTest(status=current):
                self.ready(self.application, status=current)
                response = self.client.post(URL, self.draft_body(), format="json")
                self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
                self.assertEqual(response.json()["error"]["code"], "invalid_transition")
        with tenant_context(self.tenant.id):
            self.assertFalse(AdmissionDecision.objects.exists())

    def test_a_waitlisted_application_takes_a_new_draft(self) -> None:
        standing = self.approved_waitlist(self.application, position=1)

        response = self.client.post(URL, self.draft_body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.DECISION_PENDING)
        self.assertEqual(self.reload(standing).status, DecisionStatus.APPROVED)

    def test_an_application_outside_the_callers_campus_scope_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        hidden = self.ready(self.make_application(campus=elsewhere))
        visible = self.ready(self.make_application(campus=self.campus))
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)

        refused = self.client.post(
            URL, self.draft_body(application_id=str(hidden.pk)), format="json"
        )
        created = self.client.post(
            URL, self.draft_body(application_id=str(visible.pk)), format="json"
        )

        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.reload(hidden).status, ApplicationStatus.UNDER_REVIEW)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())


class DraftNotificationTests(DecisionsTestCase):
    def test_approvers_but_not_the_drafter_hear_of_a_pending_decision(self) -> None:
        principal = self.make_staff("principal")
        admin = self.make_staff("school_admin")
        self.make_staff("admission_staff")  # drafts, never approves by default
        grant_default_role(self.user, "school_admin")
        self.allow(VIEW, CREATE)

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(URL, self.draft_body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        with tenant_context(self.tenant.id):
            rows = list(Notification.objects.filter(event_key=PENDING_EVENT))
        self.assertEqual({row.user_id for row in rows}, {principal.pk, admin.pk})
        for row in rows:
            self.assertIsNone(row.recipient_email)
            self.assertEqual(row.source_type, "admission_decision")
            self.assertEqual(str(row.source_id), response.json()["data"]["id"])

    def notified_after_drafting(self) -> set:
        self.allow(VIEW, CREATE)
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(URL, self.draft_body(), format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        with tenant_context(self.tenant.id):
            return set(
                Notification.objects.filter(event_key=PENDING_EVENT).values_list(
                    "user_id", flat=True
                )
            )

    def test_a_campus_approver_hears_only_of_their_own_campus(self) -> None:
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
        self.ready(self.application, campus=self.campus)
        school_wide = self.make_staff("principal")
        campus_a = self.make_staff("principal", campus=self.campus)
        self.make_staff("principal", campus=campus_b)

        self.assertEqual(self.notified_after_drafting(), {school_wide.pk, campus_a.pk})

    def test_a_school_wide_application_reaches_every_approver(self) -> None:
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
        self.ready(self.application, campus=None)
        school_wide = self.make_staff("principal")
        on_b = self.make_staff("principal", campus=campus_b)

        self.assertEqual(self.notified_after_drafting(), {school_wide.pk, on_b.pk})


class ApproveTests(DecisionsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, APPROVE)

    def approve(self, decision: AdmissionDecision, **body):
        return self.client.post(f"{URL}/{decision.pk}:approve", body, format="json")

    def test_a_default_approver_can_read_the_application_they_decide_on(self) -> None:
        decision = self.pending()
        application_url = f"/api/v1/applications/{decision.application_id}"
        for role in ("principal", "school_admin"):
            with self.subTest(role=role):
                authenticate(self.client, self.make_staff(role))

                self.assertEqual(self.client.get(application_url).status_code, status.HTTP_200_OK)

    def test_approving_needs_the_approve_key(self) -> None:
        decision = self.pending()
        drafter = UserFactory(tenant=self.tenant)
        grant(drafter, VIEW, CREATE)
        authenticate(self.client, drafter)

        self.assertEqual(self.approve(decision).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.reload(decision).status, DecisionStatus.PENDING_APPROVAL)

    def test_an_approved_accept_accepts_the_application(self) -> None:
        decision = self.pending()

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        decision = self.reload(decision)
        self.assertEqual(decision.status, DecisionStatus.APPROVED)
        self.assertEqual(decision.decided_by, self.user.pk)
        self.assertIsNotNone(decision.decided_at)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.ACCEPTED)

    def test_an_approved_reject_rejects_the_application(self) -> None:
        decision = self.pending(decision=DecisionOutcome.REJECTED)

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.REJECTED)
        self.assertIsNone(self.reload(decision).waitlist_position)

    def test_drafter_cannot_approve(self) -> None:
        decision = self.pending(created_by=self.user.pk)

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        decision = self.reload(decision)
        self.assertEqual(decision.status, DecisionStatus.PENDING_APPROVAL)
        self.assertIsNone(decision.decided_by)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.DECISION_PENDING)

    def test_a_decided_decision_cannot_be_approved_again(self) -> None:
        decision = self.pending()
        self.assertEqual(self.approve(decision).status_code, status.HTTP_200_OK)

        again = self.approve(decision)

        self.assertEqual(again.status_code, status.HTTP_409_CONFLICT)

    def test_an_offer_that_expired_while_pending_cannot_be_approved(self) -> None:
        decision = self.pending(offer_expires_at=timezone.now() - datetime.timedelta(minutes=1))

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"offer_expires_at"})
        self.assertEqual(self.reload(decision).status, DecisionStatus.PENDING_APPROVAL)

    def test_a_withdrawn_application_cannot_be_decided(self) -> None:
        decision = self.pending()
        self.ready(self.application, status=ApplicationStatus.WITHDRAWN)

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.reload(decision).status, DecisionStatus.PENDING_APPROVAL)

    def test_accept_beyond_seats_requires_reason(self) -> None:
        self.set_campaign(seats_target=1)
        holder = self.make_application(status=ApplicationStatus.ACCEPTED)
        self.make_decision(
            application=holder,
            decision=DecisionOutcome.ACCEPTED,
            status=DecisionStatus.APPROVED,
            decided_by=uuid.uuid4(),
            decided_at=timezone.now(),
            created_by=self.drafter_id,
        )
        decision = self.pending()

        refused = self.approve(decision)

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        error = refused.json()["error"]
        self.assertEqual(error["code"], "seat_target_exceeded")
        self.assertEqual(error["meta"], {"seats_target": 1, "seats_filled": 1})
        self.assertEqual(self.reload(decision).status, DecisionStatus.PENDING_APPROVAL)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.DECISION_PENDING)

        blank = self.approve(decision, seat_override_reason="   ")
        self.assertEqual(blank.status_code, status.HTTP_400_BAD_REQUEST)

        overridden = self.approve(decision, seat_override_reason="Sibling of a current student.")

        self.assertEqual(overridden.status_code, status.HTTP_200_OK, overridden.json())
        decision = self.reload(decision)
        self.assertEqual(decision.status, DecisionStatus.APPROVED)
        self.assertEqual(decision.seat_override_reason, "Sibling of a current student.")
        approval = self.audit_entry(action="approve", resource_id=decision.pk)
        assert approval is not None and approval.after is not None
        self.assertEqual(approval.after["seat_override_reason"], "Sibling of a current student.")

    def test_a_seat_left_needs_no_reason_and_a_lapsed_offer_frees_its_seat(self) -> None:
        self.set_campaign(seats_target=1)
        lapsed = self.make_application(status=ApplicationStatus.OFFER_LAPSED)
        self.make_decision(
            application=lapsed,
            decision=DecisionOutcome.ACCEPTED,
            status=DecisionStatus.APPROVED,
            decided_by=uuid.uuid4(),
            decided_at=timezone.now(),
            created_by=self.drafter_id,
        )
        decision = self.pending()

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(decision).seat_override_reason, "")

    def test_new_decision_supersedes_waitlisted_decision(self) -> None:
        standing = self.approved_waitlist(self.application, position=2)
        decision = self.pending()

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(standing).status, DecisionStatus.SUPERSEDED)
        self.assertEqual(self.reload(decision).status, DecisionStatus.APPROVED)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.ACCEPTED)
        with tenant_context(self.tenant.id):
            approved = AdmissionDecision.objects.filter(
                application=self.application, status=DecisionStatus.APPROVED
            )
            self.assertEqual(list(approved), [decision])
        approval = self.audit_entry(action="approve", resource_id=decision.pk)
        assert approval is not None and approval.after is not None
        self.assertEqual(approval.after["superseded_id"], str(standing.pk))
        supersede = self.audit_entry(action="supersede", resource_id=standing.pk)
        assert supersede is not None and supersede.after is not None
        self.assertEqual(
            supersede.after, {"status": "superseded", "superseded_by": str(decision.pk)}
        )

    def test_a_first_decision_supersedes_nothing(self) -> None:
        decision = self.pending()

        self.approve(decision)

        approval = self.audit_entry(action="approve", resource_id=decision.pk)
        assert approval is not None and approval.after is not None
        self.assertIsNone(approval.after["superseded_id"])
        self.assertIsNone(self.audit_entry(action="supersede"))

    def test_a_second_waitlist_decision_keeps_the_place(self) -> None:
        standing = self.approved_waitlist(self.application, position=2)
        self.approved_waitlist(self.make_application(), position=3)
        decision = self.pending(decision=DecisionOutcome.WAITLISTED)

        response = self.approve(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(standing).status, DecisionStatus.SUPERSEDED)
        self.assertEqual(self.reload(decision).waitlist_position, 2)


class WaitlistPositionTests(DecisionsTestCase):
    def approve(self, decision: AdmissionDecision) -> AdmissionDecision:
        from apps.admissions.admission_decisions.services.approve import approve_decision

        with tenant_context(self.tenant.id):
            return approve_decision(
                decision=decision, actor_id=self.user.pk, seat_override_reason=None
            ).decision

    def test_waitlist_positions_append_per_class(self) -> None:
        with tenant_context(self.tenant.id):
            other_class = ClassFactory(tenant=self.tenant)
        first = self.pending(decision=DecisionOutcome.WAITLISTED)
        second = self.pending(self.make_application(), decision=DecisionOutcome.WAITLISTED)
        elsewhere = self.pending(
            self.make_application(school_class=other_class), decision=DecisionOutcome.WAITLISTED
        )
        # A superseded row's old place is not "taken": positions follow approved rows only.
        self.make_decision(
            application=self.make_application(),
            decision=DecisionOutcome.WAITLISTED,
            status=DecisionStatus.SUPERSEDED,
            reason="Old.",
            offer_expires_at=None,
            waitlist_position=9,
            created_by=self.drafter_id,
        )

        positions = [self.approve(row).waitlist_position for row in (first, second, elsewhere)]

        self.assertEqual(positions, [1, 2, 1])
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.WAITLISTED)


class ReturnTests(DecisionsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, APPROVE)

    def send_back(self, decision: AdmissionDecision, comment: str = "Check the photo again."):
        return self.client.post(f"{URL}/{decision.pk}:return", {"comment": comment}, format="json")

    def test_returning_reopens_the_review(self) -> None:
        decision = self.pending()

        response = self.send_back(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(decision).status, DecisionStatus.RETURNED)
        self.assertIsNone(self.reload(decision).decided_by)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.UNDER_REVIEW)
        entry = self.audit_entry(action="return", resource_id=decision.pk)
        assert entry is not None and entry.after is not None
        self.assertEqual(entry.after["comment"], "Check the photo again.")

    def test_return_of_redraft_keeps_waitlisted(self) -> None:
        standing = self.approved_waitlist(self.application, position=4)
        self.allow(CREATE)
        drafted = self.client.post(URL, self.draft_body(), format="json")
        self.assertEqual(drafted.status_code, status.HTTP_201_CREATED, drafted.json())
        with tenant_context(self.tenant.id):
            decision = AdmissionDecision.objects.get(pk=drafted.json()["data"]["id"])
        approver = UserFactory(tenant=self.tenant)
        grant(approver, VIEW, APPROVE)
        authenticate(self.client, approver)

        response = self.send_back(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.WAITLISTED)
        standing = self.reload(standing)
        self.assertEqual(standing.status, DecisionStatus.APPROVED)
        self.assertEqual(standing.waitlist_position, 4)
        self.assertEqual(self.reload(decision).status, DecisionStatus.RETURNED)

    def test_a_return_needs_a_comment(self) -> None:
        decision = self.pending()

        response = self.send_back(decision, comment="  ")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.error_fields(response), {"comment"})
        self.assertEqual(self.reload(decision).status, DecisionStatus.PENDING_APPROVAL)

    def test_only_a_pending_decision_can_be_returned(self) -> None:
        decision = self.pending()
        self.client.post(f"{URL}/{decision.pk}:approve", {}, format="json")

        response = self.send_back(decision)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.reload(decision).status, DecisionStatus.APPROVED)

    def test_returning_after_a_withdrawal_leaves_the_application_withdrawn(self) -> None:
        decision = self.pending()
        self.ready(self.application, status=ApplicationStatus.WITHDRAWN)

        response = self.send_back(decision)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.reload(decision).status, DecisionStatus.RETURNED)
        self.assertEqual(self.reload(self.application).status, ApplicationStatus.WITHDRAWN)

    def test_returning_needs_the_approve_key(self) -> None:
        decision = self.pending()
        drafter = UserFactory(tenant=self.tenant)
        grant(drafter, VIEW, CREATE)
        authenticate(self.client, drafter)

        self.assertEqual(self.send_back(decision).status_code, status.HTTP_403_FORBIDDEN)


class OutcomeNotificationTests(DecisionsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, APPROVE)

    def sent(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=OUTCOME_EVENT))

    def test_outcome_email_to_applicant_external_recipient(self) -> None:
        decision = self.pending()

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(f"{URL}/{decision.pk}:approve", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        rows = self.sent()
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row.recipient_email, "parent@example.com")
        self.assertIsNone(row.user_id)
        self.assertEqual(row.source_type, "admission_decision")
        self.assertEqual(row.source_id, decision.pk)
        self.assertIn(self.application.application_no, row.body)
        self.assertNotIn("token", row.body.lower())

    def test_no_applicant_email_sends_no_outcome(self) -> None:
        decision = self.pending()
        self.ready(self.application, status=ApplicationStatus.DECISION_PENDING, guardian_email="")

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(f"{URL}/{decision.pk}:approve", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.sent(), [])

    def test_a_redelivered_task_notifies_once(self) -> None:
        from apps.admissions.tasks import notify_decision_outcome

        decision = self.pending()
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(f"{URL}/{decision.pk}:approve", {}, format="json")

        notify_decision_outcome.delay(tenant_id=str(self.tenant.id), decision_id=str(decision.pk))

        self.assertEqual(len(self.sent()), 1)

    def test_soft_deleting_the_application_removes_its_outcome_email(self) -> None:
        from apps.admissions.applications.services import soft_delete_application

        decision = self.pending()
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(f"{URL}/{decision.pk}:approve", {}, format="json")

        with tenant_context(self.tenant.id):
            soft_delete_application(application=self.application, actor_id=self.user.pk)

        self.assertIsNotNone(self.sent()[0].deleted_at)


class ListTests(DecisionsTestCase):
    def test_reading_needs_the_view_key(self) -> None:
        self.pending()
        self.assertEqual(self.client.get(URL).status_code, status.HTTP_403_FORBIDDEN)

        self.allow(VIEW)

        self.assertEqual(len(self.client.get(URL).json()["data"]), 1)

    def test_the_approver_queue_filters_by_status_and_campaign(self) -> None:
        self.allow(VIEW)
        waiting = self.pending()
        decided = self.approved_waitlist(self.make_application(), position=1)
        with tenant_context(self.tenant.id):
            other_campaign = AdmissionCampaignFactory(
                tenant=self.tenant, academic_session=self.session
            )
        elsewhere = self.pending(self.make_application(admission_campaign=other_campaign))

        queue = self.client.get(URL, {"status": "pending_approval"}).json()["data"]
        in_campaign = self.client.get(
            URL, {"status": "pending_approval", "campaign": str(self.campaign.pk)}
        ).json()["data"]

        self.assertEqual({row["id"] for row in queue}, {str(waiting.pk), str(elsewhere.pk)})
        self.assertEqual([row["id"] for row in in_campaign], [str(waiting.pk)])
        self.assertNotIn(str(decided.pk), {row["id"] for row in queue})

    def test_the_list_hides_decisions_outside_the_callers_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        hidden = self.pending(self.make_application(campus=elsewhere))
        visible = self.pending(self.make_application(campus=self.campus))
        scoped = UserFactory(tenant=self.tenant)
        grant(scoped, VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, scoped)

        listed = {row["id"] for row in self.client.get(URL).json()["data"]}

        self.assertIn(str(visible.pk), listed)
        self.assertNotIn(str(hidden.pk), listed)
        self.assertEqual(self.client.get(f"{URL}/{hidden.pk}").status_code, 404)
        approve = self.client.post(f"{URL}/{hidden.pk}:approve", {}, format="json")
        self.assertEqual(approve.status_code, 404)
        self.assertEqual(self.reload(hidden).status, DecisionStatus.PENDING_APPROVAL)

    def test_the_list_hides_decisions_of_a_deleted_application(self) -> None:
        self.allow(VIEW)
        decision = self.pending()
        with tenant_context(self.tenant.id):
            self.application.deleted_at = timezone.now()
            self.application.save(update_fields=["deleted_at"])

        self.assertEqual(self.client.get(URL).json()["data"], [])
        self.assertEqual(self.client.get(f"{URL}/{decision.pk}").status_code, 404)

    def test_patch_put_and_delete_are_not_routes(self) -> None:
        self.allow(VIEW, CREATE, APPROVE)
        decision = self.pending()

        for method in ("patch", "put", "delete"):
            with self.subTest(method):
                response = getattr(self.client, method)(f"{URL}/{decision.pk}", {}, format="json")
                self.assertEqual(response.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)

    def test_an_offer_expiry_window_round_trips(self) -> None:
        self.allow(VIEW)
        expires = in_a_week().replace(microsecond=0)
        decision = self.pending(offer_expires_at=expires)

        data = self.client.get(f"{URL}/{decision.pk}").json()["data"]

        self.assertEqual(datetime.datetime.fromisoformat(data["offer_expires_at"]), expires)
        self.assertEqual(data["application_id"], str(self.application.pk))
        self.assertEqual(data["admission_campaign_id"], str(self.campaign.pk))
