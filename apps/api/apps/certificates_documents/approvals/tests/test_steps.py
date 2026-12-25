"""Who a step waits for, and what happens when that is nobody."""

from __future__ import annotations

from apps.certificates_documents.approvals.eligibility import (
    ASSIGNED_ELSEWHERE,
    NEEDS_ROLE,
    NEEDS_SCOPE,
)
from apps.certificates_documents.approvals.services import NOBODY_CAN_APPROVE
from apps.certificates_documents.approvals.steps import SKIPPED_NOTE, was_closed
from apps.certificates_documents.approvals.tests.base import (
    ANY,
    MANAGER,
    ApprovalAPITestCase,
    role_step,
)
from apps.certificates_documents.documents.tests.base import DOCUMENTS, VIEW
from apps.certificates_documents.models import ApprovalStepDecision, DocumentStatus
from apps.certificates_documents.tests.factories import CampusFactory, UserFactory, grant
from apps.staff_management.models import EmploymentStatus
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

PENDING, APPROVED = ApprovalStepDecision.PENDING, ApprovalStepDecision.APPROVED
SKIPPED = ApprovalStepDecision.SKIPPED


class StepTestCase(ApprovalAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.elsewhere = CampusFactory(tenant=self.tenant)

    def campus_approver(self, campus, *keys: str):
        return self.approver(*keys, scope=RecordScope.CAMPUS, scope_ref=campus.pk)


class ManagerStepTests(StepTestCase):
    def test_manager_changed_before_step_is_current_routes_to_new_manager(self) -> None:
        first, old, new = self.approver(), self.approver(VIEW), self.approver()
        self.report_to(self.employ(old))
        document = self.pending_letter(ANY, MANAGER)
        self.report_to(self.employ(new))

        self.assert_ok(self.approve(document, first))

        self.assertEqual(self.steps(document)[1].assignee_user_id, new.pk)
        self.assert_refused_because(self.approve(document, old), "status", ASSIGNED_ELSEWHERE)
        data = self.assert_ok(self.approve(document, new))
        self.assertEqual(data["status"], DocumentStatus.APPROVED)

    def test_a_manager_change_after_the_step_is_current_changes_nothing(self) -> None:
        old, new = self.approver(), self.approver(VIEW)
        self.report_to(self.employ(old))
        document = self.pending_letter(MANAGER)
        self.report_to(self.employ(new))

        self.assert_refused_because(self.approve(document, new), "status", ASSIGNED_ELSEWHERE)
        self.assert_ok(self.approve(document, old))

    def test_a_manager_whose_key_is_for_another_campus_decides_for_their_staff(self) -> None:
        manager = self.campus_approver(self.elsewhere)
        self.report_to(self.employ(manager))
        document = self.pending_letter(MANAGER)

        self.assertEqual([row["id"] for row in self.queue(manager)], [str(document.pk)])
        self.assert_ok(self.approve(document, manager))

    def test_a_manager_who_cannot_decide_is_skipped(self) -> None:
        keyless, left = UserFactory(tenant=self.tenant), self.approver()
        self.approver()
        for name, manager in (
            ("prepared it", self.employ(self.preparer_with_the_key())),
            ("has no approve key", self.employ(keyless)),
            ("left the school", self.employ(left, employment_status=EmploymentStatus.RESIGNED)),
            ("has no login", self.employ(None)),
            ("is not set", None),
        ):
            with self.subTest(name):
                self.report_to(manager)

                document = self.pending_letter(MANAGER, ANY)

                skipped, waiting = self.steps(document)
                self.assertEqual((skipped.decision, skipped.note), (SKIPPED, SKIPPED_NOTE))
                self.assertFalse(was_closed(skipped))
                self.assertIsNone(skipped.assignee_user_id)
                self.assertIsNone(skipped.approver_id)
                self.assertEqual(waiting.decision, PENDING)

    def preparer_with_the_key(self):
        """`self.user`, who submits every document here."""
        self.allow("certificates.certificate.approve")
        return self.user


class RoleStepTests(StepTestCase):
    def test_role_step_with_no_holder_is_skipped(self) -> None:
        approver = self.approver()
        for name, role in (
            ("no approve key", grant(UserFactory(tenant=self.tenant), VIEW)),
            ("another campus", self.role_at(self.elsewhere)),
            ("only a preparer", grant(self.user, "certificates.certificate.approve")),
        ):
            with self.subTest(name):
                document = self.pending(role_step(role), ANY)

                self.assertEqual(self.decisions(document), [SKIPPED, PENDING])
                data = self.assert_ok(self.approve(document, approver))
                self.assertEqual(data["status"], DocumentStatus.APPROVED)

    def test_a_role_step_with_no_holder_alone_refuses_the_submission(self) -> None:
        self.approver()
        role = grant(UserFactory(tenant=self.tenant), VIEW)
        document = self.document(self.template(approval_chain=[role_step(role)]))

        self.assert_refused_because(self.submit(document), "status", NOBODY_CAN_APPROVE)

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)
        self.assertEqual(self.steps(document), [])

    def test_only_the_roles_holders_decide_a_role_step(self) -> None:
        outsider = self.approver(VIEW)
        holder, role = self.approver_and_role()
        document = self.pending(role_step(role))

        self.assert_refused_because(self.approve(document, outsider), "status", NEEDS_ROLE)
        self.assertEqual(self.queue(outsider), [])
        self.assert_ok(self.approve(document, holder))

    def role_at(self, campus):
        return self.approver_and_role(scope=RecordScope.CAMPUS, scope_ref=campus.pk)[1]


class ScopeTests(StepTestCase):
    def test_campus_approver_cannot_decide_other_campus(self) -> None:
        here = self.campus_approver(self.campus)
        away = self.campus_approver(self.elsewhere)
        grant(away, VIEW)
        document = self.pending()

        self.assert_refused_because(self.approve(document, away), "status", NEEDS_SCOPE)
        self.assertEqual(self.queue(away), [])
        self.assertEqual([row["id"] for row in self.queue(here)], [str(document.pk)])
        self.assert_ok(self.approve(document, here))

    def test_an_approver_of_another_campus_alone_refuses_the_submission(self) -> None:
        self.campus_approver(self.elsewhere)
        document = self.document()

        self.assert_refused_because(self.submit(document), "status", NOBODY_CAN_APPROVE)

    def test_a_view_key_for_one_campus_adds_to_what_the_approve_key_shows(self) -> None:
        self.approver()
        for name, campus, status, outcome in (
            ("outside it", self.elsewhere, 404, "not_found"),
            ("inside it", self.campus, 422, "refused"),
        ):
            with self.subTest(name):
                approver = self.approver()
                grant(approver, VIEW, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
                document = self.pending(ANY, ANY)

                self.assert_ok(self.approve(document, approver))

                # Nothing is left for them to decide, so only the view key can show it.
                self.assertEqual(self.approve(document, approver).status_code, status)
                response = self.bearer_client(approver).post(
                    f"{DOCUMENTS}:bulk-approve",
                    {"items": [{"id": str(document.pk), "level": 2}]},
                    format="json",
                )
                (row,) = self.assert_ok(response)["results"]
                self.assertEqual(row["outcome"], outcome)

    def test_a_student_or_guardian_holding_the_key_does_not_count(self) -> None:
        self.approver(is_restricted_principal=True)
        document = self.document()

        self.assert_refused_because(self.submit(document), "status", NOBODY_CAN_APPROVE)


class LaterStepTests(StepTestCase):
    def test_a_later_step_nobody_can_decide_any_more_is_skipped(self) -> None:
        first, last = self.approver(), self.approver()
        holder, role = self.approver_and_role()
        document = self.pending(ANY, role_step(role), ANY)
        self.deactivate(holder)

        self.assert_ok(self.approve(document, first))

        self.assertEqual(self.decisions(document), [APPROVED, SKIPPED, PENDING])
        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="approve", resource_id=document.pk)
        self.assertEqual(log.after["skipped_levels"], [2])
        self.assert_ok(self.approve(document, last))

    def test_when_every_step_left_is_skipped_the_last_approval_approves(self) -> None:
        only = self.approver()
        holder, role = self.approver_and_role()
        document = self.pending(ANY, role_step(role), ANY)
        self.deactivate(holder)

        # The third step has only the person who already decided the first.
        data = self.assert_ok(self.approve(document, only))

        self.assertEqual(data["status"], DocumentStatus.APPROVED)
        self.assertEqual(self.stored(document.pk).approved_by, only.pk)
        self.assertEqual(self.decisions(document), [APPROVED, SKIPPED, SKIPPED])
