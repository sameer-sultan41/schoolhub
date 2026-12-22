"""Who hears that a step waits for them, or that a document was rejected."""

from __future__ import annotations

from collections import Counter
from unittest import mock

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY
from apps.certificates_documents.approvals.tests.base import (
    ANY,
    ApprovalAPITestCase,
    role_step,
)
from apps.certificates_documents.models import DocumentStatus
from apps.certificates_documents.my_certificates.tests.base import PortalAPITestCase
from apps.certificates_documents.notifications import REJECTED, REQUEST_SUBMITTED
from apps.certificates_documents.tasks import (
    notify_certificate_approvers,
    notify_certificate_rejected,
)
from core.jobs.tests.base import run_on_commit
from core.notifications.models import Notification
from core.tenancy.context import tenant_context


class NoticeTestCase(ApprovalAPITestCase):
    def notices(self, event: str) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=event).order_by("created_at"))

    def told(self, event: str = REQUEST_SUBMITTED) -> set:
        """Who was told; fails if one person was told twice."""
        users = [notice.user_id for notice in self.notices(event)]
        self.assertEqual(len(users), len(set(users)))
        return set(users)

    def commit(self, send) -> dict:
        """The response data once the tasks the request queued have run."""
        return self.assert_ok(run_on_commit(self, send))

    def deliver(self, task, document) -> None:
        task.delay(tenant_id=str(self.tenant.id), document_id=str(document.pk))


class ApproverNoticeTests(NoticeTestCase):
    def test_a_submission_tells_everyone_who_can_decide_the_first_step(self) -> None:
        first, second = self.approver(), self.approver()
        self.approver(is_restricted_principal=True)
        self.allow(APPROVE_KEY)  # the preparer
        subject = self.approver()
        with tenant_context(self.tenant.id):
            self.staff.user_id = subject.pk
            self.staff.save(update_fields=["user_id", "updated_at"])
        document = self.document(self.staff_template(name="NOC"), staff=self.staff)

        self.commit(lambda: self.submit(document))

        self.assertEqual(self.told(), {first.pk, second.pk})
        notice = self.notices(REQUEST_SUBMITTED)[0]
        name = self.staff.full_name
        self.assertEqual(notice.body, f"NOC for {name} is waiting for your approval.")
        self.assertEqual(notice.source_id, self.steps(document)[0].pk)

    def test_next_approvers_notified_when_step_becomes_current(self) -> None:
        first, first_role = self.approver_and_role()
        second, second_role = self.approver_and_role()
        document = self.document(
            self.template(approval_chain=[role_step(first_role), role_step(second_role)])
        )
        self.commit(lambda: self.submit(document))
        self.assertEqual(self.told(), {first.pk})

        self.commit(lambda: self.approve(document, first))

        self.assertEqual(self.told(), {first.pk, second.pk})

    def test_reassigning_tells_only_the_new_assignee(self) -> None:
        holder, role = self.approver_and_role()
        chosen = self.approver()
        document = self.pending(role_step(role))

        self.commit(lambda: self.reassign(document, chosen))

        self.assertEqual(self.told(), {chosen.pk})
        self.assertNotEqual(holder.pk, chosen.pk)

    def test_a_new_assignee_who_was_told_before_is_told_again(self) -> None:
        first, second, third = (self.approver() for _ in range(3))
        document = self.document()
        self.commit(lambda: self.submit(document))
        self.assertEqual(self.told(), {first.pk, second.pk, third.pk})

        self.commit(lambda: self.reassign(document, second))
        self.assertEqual(self.notice_counts(), {first.pk: 1, second.pk: 2, third.pk: 1})
        self.deliver(notify_certificate_approvers, document)

        self.assertEqual(self.notice_counts(), {first.pk: 1, second.pk: 2, third.pk: 1})

    def test_a_step_given_back_tells_its_first_assignee_again(self) -> None:
        first, second = self.approver(), self.approver()
        document = self.pending()

        for assignee in (first, second, first):
            self.commit(lambda to=assignee: self.reassign(document, to))

        self.assertEqual(self.notice_counts(), {first.pk: 2, second.pk: 1})

    def notice_counts(self) -> Counter:
        return Counter(notice.user_id for notice in self.notices(REQUEST_SUBMITTED))

    def test_a_second_delivery_tells_nobody_again(self) -> None:
        approver = self.approver()
        document = self.pending()

        self.deliver(notify_certificate_approvers, document)
        self.deliver(notify_certificate_approvers, document)

        self.assertEqual(self.told(), {approver.pk})

    def test_a_late_delivery_for_a_decided_document_tells_nobody(self) -> None:
        approver = self.approver()
        document = self.pending()
        self.assert_ok(self.approve(document, approver))

        self.deliver(notify_certificate_approvers, document)

        self.assertEqual(self.notices(REQUEST_SUBMITTED), [])

    def test_the_notice_is_queued_only_once_the_submission_commits(self) -> None:
        self.approver()
        document = self.document()

        with mock.patch.object(notify_certificate_approvers, "delay") as delay:
            with self.captureOnCommitCallbacks() as callbacks:
                self.assert_ok(self.submit(document))
            delay.assert_not_called()
            for callback in callbacks:
                callback()

        delay.assert_called_once_with(tenant_id=str(self.tenant.id), document_id=str(document.pk))

    def test_a_queue_that_is_down_keeps_the_submission(self) -> None:
        self.approver()
        document = self.document()

        with (
            mock.patch.object(notify_certificate_approvers, "delay", side_effect=ConnectionError),
            self.assertLogs("django.test", "ERROR"),
        ):
            self.commit(lambda: self.submit(document))

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.PENDING_APPROVAL)


class RejectionNoticeTests(NoticeTestCase, PortalAPITestCase):
    def test_a_rejection_tells_the_preparers_and_leaves_out_the_reason(self) -> None:
        approver = self.approver()
        document = self.pending(template=self.template(name="Bonafide"))

        self.commit(lambda: self.reject(document, approver, "Unpaid fines"))

        (notice,) = self.notices(REJECTED)
        self.assertEqual(notice.user_id, self.user.pk)
        self.assertEqual(
            notice.body, "Bonafide for Ayesha Khan was rejected. Open it to read the reason."
        )

    def test_a_rejected_request_tells_the_family_too(self) -> None:
        approver = self.approver()
        asked = self.ask(self.requestable())
        self.assertEqual(asked.status_code, 201, asked.json())
        document = self.stored(asked.json()["data"]["id"])
        self.assert_ok(self.submit(document))

        self.commit(lambda: self.reject(document, approver, "Unpaid fines"))

        self.assertEqual(self.told(REJECTED), {self.user.pk, self.guardian_user.pk})

    def test_a_second_delivery_tells_nobody_again(self) -> None:
        approver = self.approver()
        document = self.pending()
        self.commit(lambda: self.reject(document, approver))

        self.deliver(notify_certificate_rejected, document)

        self.assertEqual(self.told(REJECTED), {self.user.pk})

    def test_a_rejection_nobody_can_be_told_of_is_logged(self) -> None:
        approver = self.approver()
        document = self.pending(ANY)
        self.deactivate(self.user)

        with self.assertLogs("apps.certificates_documents.notifications", "WARNING"):
            self.commit(lambda: self.reject(document, approver))

        self.assertEqual(self.notices(REJECTED), [])
