"""Moving a stuck step to somebody who can decide it."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

from apps.certificates_documents.approvals.eligibility import (
    ALREADY_DECIDED,
    APPROVE_KEY,
    ASSIGNED_ELSEWHERE,
    NEEDS_SCOPE,
    OWN_DOCUMENT,
    PREPARED_IT,
)
from apps.certificates_documents.approvals.services import (
    CANNOT_APPROVE,
    NOT_PENDING,
    PREPARER_CHOOSES,
)
from apps.certificates_documents.approvals.services import (
    OWN_DOCUMENT as REASSIGNS_OWN_DOCUMENT,
)
from apps.certificates_documents.approvals.tests.base import (
    ANY,
    MANAGER,
    ApprovalAPITestCase,
    role_step,
)
from apps.certificates_documents.documents.tests.base import DOCUMENTS, VIEW
from apps.certificates_documents.documents.viewset import REASSIGN_KEY
from apps.certificates_documents.models import ApprovalStepDecision, DocumentStatus
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ReassignTestCase(ApprovalAPITestCase):
    def campus_approver(self):
        """An approver for a campus no document here belongs to."""
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        return self.approver(scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)

    def offered(self, document) -> set[str]:
        response = self.client.get(f"{DOCUMENTS}/{document.pk}/eligible-approvers")
        return {row["id"] for row in self.assert_ok(response)}


class ReassignTests(ReassignTestCase):
    def make_subject(self, user) -> None:
        with tenant_context(self.tenant.id):
            self.staff.user_id = user.pk
            self.staff.save(update_fields=["user_id", "updated_at"])

    def assert_not_reassigned(self, document) -> None:
        (step,) = self.steps(document)
        self.assertIsNone(step.assignee_user_id)
        self.assertEqual(step.note, "")

    def test_only_the_new_assignee_can_decide(self) -> None:
        holder, role = self.approver_and_role(VIEW)
        # The assignee need not hold the step's role.
        chosen = self.approver()
        document = self.pending(role_step(role))
        self.deactivate(holder)

        self.assert_ok(self.reassign(document, chosen, reason="On leave"))

        (step,) = self.steps(document)
        self.assertEqual((step.assignee_user_id, step.note), (chosen.pk, "On leave"))
        other = self.approver(VIEW)
        self.assert_refused_because(self.approve(document, other), "status", ASSIGNED_ELSEWHERE)
        data = self.assert_ok(self.approve(document, chosen))
        self.assertEqual(data["status"], DocumentStatus.APPROVED)

    def test_a_preparer_cannot_choose_the_approver_while_the_step_can_be_decided(self) -> None:
        holder, role = self.approver_and_role(VIEW)
        friend, next_friend = self.approver(), self.approver()
        document = self.pending(role_step(role))

        response = self.reassign(document, friend, user=self.user)

        self.assert_refused_because(response, "assignee_user_id", PREPARER_CHOOSES)
        self.assert_not_reassigned(document)
        self.deactivate(holder)
        self.assert_ok(self.reassign(document, friend, user=self.user))
        # Their choice can decide, so the step is no longer stuck.
        response = self.reassign(document, next_friend, user=self.user)
        self.assert_refused_because(response, "assignee_user_id", PREPARER_CHOOSES)

    def test_reassign_refuses_a_preparer(self) -> None:
        self.approver()
        self.allow(APPROVE_KEY)
        document = self.pending()

        response = self.reassign(document, self.user)

        self.assert_refused_because(response, "assignee_user_id", PREPARED_IT)
        self.assert_not_reassigned(document)

    def test_reassign_refuses_the_subject(self) -> None:
        self.approver()
        subject = self.approver()
        self.make_subject(subject)
        document = self.pending_letter()

        response = self.reassign(document, subject)

        self.assert_refused_because(response, "assignee_user_id", OWN_DOCUMENT)
        self.assert_not_reassigned(document)

    def test_the_subject_cannot_choose_who_decides_their_letter(self) -> None:
        friend = self.approver()
        subject = UserFactory(tenant=self.tenant)
        self.allow(VIEW, REASSIGN_KEY, user=subject)
        self.make_subject(subject)
        document = self.pending_letter()

        response = self.reassign(document, friend, user=subject)

        self.assert_refused_because(response, "assignee_user_id", REASSIGNS_OWN_DOCUMENT)
        self.assert_not_reassigned(document)

    def test_reassign_refuses_someone_who_decided_a_step(self) -> None:
        first = self.approver()
        self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.approve(document, first))

        response = self.reassign(document, first)

        self.assert_refused_because(response, "assignee_user_id", ALREADY_DECIDED)
        self.assertIsNone(self.steps(document)[1].assignee_user_id)

    def test_everyone_who_cannot_approve_gets_one_answer(self) -> None:
        self.approver()
        gone = self.approver()
        self.deactivate(gone)
        stranger = UserFactory(tenant=TenantFactory())
        grant(stranger, APPROVE_KEY)
        unknown = SimpleNamespace(pk=uuid.uuid4())
        document = self.pending()

        for name, user in (
            ("no key", UserFactory(tenant=self.tenant)),
            ("deactivated", gone),
            ("a guardian", self.approver(is_restricted_principal=True)),
            ("another school's", stranger),
            ("unknown", unknown),
        ):
            with self.subTest(name):
                response = self.reassign(document, user)
                self.assert_refused_because(response, "assignee_user_id", CANNOT_APPROVE)
        self.assert_not_reassigned(document)

    def test_reassign_refuses_an_approver_of_another_campus(self) -> None:
        self.approver()
        away = self.campus_approver()
        document = self.pending()

        response = self.reassign(document, away)

        self.assert_refused_because(response, "assignee_user_id", NEEDS_SCOPE)
        self.assert_not_reassigned(document)

    def test_a_step_the_document_has_left_cannot_be_reassigned(self) -> None:
        first, chosen = self.approver(), self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.approve(document, first))

        self.assert_moved_on(self.reassign(document, chosen, level=1))

        self.assertEqual([step.assignee_user_id for step in self.steps(document)], [None, None])

    def test_only_a_waiting_document_can_be_reassigned(self) -> None:
        approver = self.approver()
        for state in set(DocumentStatus.values) - {DocumentStatus.PENDING_APPROVAL}:
            with self.subTest(status=state):
                document = self.document(status=state)
                self.assert_refused_because(
                    self.reassign(document, approver), "status", NOT_PENDING
                )

    def test_reassigning_needs_its_own_key_and_sight_of_the_document(self) -> None:
        approver = self.approver(VIEW)
        blind = UserFactory(tenant=self.tenant)
        self.allow(REASSIGN_KEY, user=blind)
        document = self.pending()

        self.assertEqual(self.reassign(document, approver, user=approver).status_code, 403)
        self.assertEqual(self.reassign(document, approver, user=blind).status_code, 404)

        self.assert_not_reassigned(document)

    def test_the_audit_row_names_the_assignee_and_not_the_reason(self) -> None:
        chosen = self.approver()
        document = self.pending()
        self.assert_ok(self.reassign(document, chosen, reason="Maternity leave"))

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="reassign", resource_id=document.pk)
        self.assertEqual(log.after["assignee_user_id"], str(chosen.pk))
        self.assertEqual(log.after["level"], 1)
        self.assertIs(log.after["reason_given"], True)
        self.assertNotIn("Maternity leave", str(log.after))


class ManagerStepReassignTests(ReassignTestCase):
    """The manager's key may be for another campus, as it may when the step is entered."""

    def setUp(self) -> None:
        super().setUp()
        self.old, self.new, self.other = (
            self.approver(),
            self.campus_approver(),
            self.campus_approver(),
        )
        self.report_to(self.employ(self.old))

    def test_a_managers_step_may_go_to_the_manager_the_staff_member_has_now(self) -> None:
        document = self.pending_letter(MANAGER)
        self.report_to(self.employ(self.new))

        self.assertEqual(self.offered(document), {str(self.old.pk), str(self.new.pk)})
        self.assert_refused_because(
            self.reassign(document, self.other), "assignee_user_id", NEEDS_SCOPE
        )
        self.assert_ok(self.reassign(document, self.new))

        self.assert_ok(self.approve(document, self.new))

    def test_any_other_step_needs_the_manager_to_reach_the_campus(self) -> None:
        document = self.pending_letter(ANY)
        self.report_to(self.employ(self.new))

        self.assertEqual(self.offered(document), {str(self.old.pk)})
        self.assert_refused_because(
            self.reassign(document, self.new), "assignee_user_id", NEEDS_SCOPE
        )


class EligibleApproverTests(ReassignTestCase):
    def test_eligible_approvers_omits_preparers_and_subject(self) -> None:
        self.allow(APPROVE_KEY)
        free, subject = self.approver(), self.approver()
        self.approver(is_restricted_principal=True)
        UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            self.staff.user_id = subject.pk
            self.staff.save(update_fields=["user_id", "updated_at"])

        self.assertEqual(self.offered(self.pending_letter()), {str(free.pk)})

    def test_everyone_offered_is_accepted(self) -> None:
        first, second = self.approver(), self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.approve(document, first))

        self.assertEqual(self.offered(document), {str(second.pk)})
        self.assert_ok(self.reassign(document, second))

    def test_nobody_is_offered_for_a_document_that_is_not_waiting(self) -> None:
        self.approver()

        self.assertEqual(self.offered(self.document()), set())

    def test_the_approvers_are_for_whoever_may_reassign(self) -> None:
        reader = self.approver(VIEW)
        document = self.pending()

        response = self.bearer_client(reader).get(f"{DOCUMENTS}/{document.pk}/eligible-approvers")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.decisions(document), [ApprovalStepDecision.PENDING])
