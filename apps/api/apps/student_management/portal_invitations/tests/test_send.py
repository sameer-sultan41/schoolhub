"""`POST /guardian-invitations:bulk-send`: only what was reviewed is sent."""

from __future__ import annotations

import uuid
from contextlib import suppress
from unittest import mock

from django.core import mail
from django.db import DataError, connection
from django.db import OperationalError as DatabaseError
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from psycopg.errors import DeadlockDetected
from rest_framework import status

from apps.platform_admin.tests.test_impersonation import ImpersonationTestCase
from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    grant,
)
from apps.student_management.models import (
    EnrollmentStatus,
    Guardian,
    StudentEnrollment,
    StudentGuardian,
)
from apps.student_management.portal_accounts.services import invite_to_portal
from apps.student_management.portal_invitations import send
from apps.student_management.portal_invitations.review import (
    SENDABLE,
    review_version,
    with_invite_state,
)
from apps.student_management.portal_invitations.tests.base import PortalInvitationTestCase
from apps.student_management.tasks import send_portal_invitations_task
from apps.student_management.tests.factories import StudentGuardianFactory, enable_feature
from apps.student_management.tests.portal_helpers import (
    INVITE_KEY,
    PORTAL_FEATURE,
    enrolled_student,
    linked_guardian,
    portal_account,
)
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import Invitation, RecordScope, UserRole
from core.rbac.tests.link_helpers import LINK_SETTINGS
from core.tenancy.context import tenant_context

URL = "/api/v1/guardian-invitations"
GUARDIAN_VIEW = "students.guardian.view"


def abort_transaction() -> None:
    """What a real database error leaves behind: PostgreSQL refuses every later statement."""
    with suppress(DataError), connection.cursor() as cursor:
        cursor.execute("SELECT 1/0")


@override_settings(**LINK_SETTINGS)
class SendTestCase(PortalInvitationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(INVITE_KEY, GUARDIAN_VIEW)

    def selection(self) -> list[dict[str, str]]:
        return self.client.get(f"{URL}/selection").json()["data"]["items"]

    def post(self, items, *, key: str = ""):
        return self.client.post(
            f"{URL}:bulk-send",
            {"guardians": items},
            format="json",
            headers={"Idempotency-Key": key or str(uuid.uuid4())},
        )

    def job(self, response) -> BackgroundJob:
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def send(self, items) -> dict:
        """The finished job's result."""
        job = self.job(run_on_commit(self, lambda: self.post(items)))
        self.assertEqual(job.status, "succeeded", job.error)
        return job.result

    def assert_skipped(self, items, code: str) -> None:
        sent = len(mail.outbox)
        result = self.send(items)
        self.assertEqual((result["invited"], result["reasons"]), (0, {code: 1}))
        self.assertEqual(len(mail.outbox), sent)


class BulkSendTests(SendTestCase):
    def test_a_selection_is_invited_with_one_email_each(self) -> None:
        first, second = self.guardian("one@example.test"), self.guardian("two@example.test")

        result = self.send(self.selection())

        self.assertEqual((result["total"], result["invited"]), (2, 2))
        self.assertEqual(result["rows"], [])
        self.assertCountEqual(
            [message.to for message in mail.outbox], [["one@example.test"], ["two@example.test"]]
        )
        self.assertEqual(self.review(first), ("invited", ""))
        self.assertEqual(self.review(second), ("invited", ""))

    def test_one_refusal_does_not_stop_the_rest(self) -> None:
        self.guardian("a@example.test")
        self.guardian("b@example.test")
        items = self.selection()
        items.insert(1, {"id": str(uuid.uuid4()), "version": "0" * 64})

        result = self.send(items)

        self.assertEqual((result["invited"], result["skipped"]), (2, 1))
        self.assertEqual(result["rows"], [{"guardian_id": items[1]["id"], "code": "not_found"}])

    def test_an_email_edited_after_the_review_is_not_invited(self) -> None:
        guardian = self.guardian()
        items = self.selection()
        with tenant_context(self.tenant.id):
            Guardian.objects.filter(pk=guardian.pk).update(email="corrected@example.test")

        self.assert_skipped(items, "changed")

    def test_a_child_linked_after_the_review_is_not_invited(self) -> None:
        guardian = self.guardian()
        items = self.selection()
        with tenant_context(self.tenant.id):
            sibling = enrolled_student(self.tenant, self.campus)
            StudentGuardianFactory(tenant=self.tenant, student=sibling, guardian=guardian)

        self.assert_skipped(items, "changed")

    def test_portal_access_turned_on_after_the_review_is_not_invited(self) -> None:
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            sibling = enrolled_student(self.tenant, self.campus)
            link = StudentGuardianFactory(
                tenant=self.tenant, student=sibling, guardian=guardian, has_portal_access=False
            )
        items = self.selection()
        with tenant_context(self.tenant.id):
            StudentGuardian.objects.filter(pk=link.pk).update(has_portal_access=True)

        self.assert_skipped(items, "changed")

    def test_a_withdrawn_child_blocks_the_invite(self) -> None:
        self.guardian()
        items = self.selection()
        with tenant_context(self.tenant.id):
            StudentEnrollment.objects.update(status=EnrollmentStatus.WITHDRAWN)

        self.assert_skipped(items, "not_eligible")

    def test_a_live_invitation_is_not_replaced(self) -> None:
        guardian = self.guardian()
        items = self.selection()
        user = self.pending(guardian)

        self.assert_skipped(items, "already_invited")
        with tenant_context(self.tenant.id):
            self.assertIsNone(Invitation.objects.get(user=user).revoked_at)

    def test_an_expired_invitation_is_replaced(self) -> None:
        user = self.pending(self.guardian(), hours=-1)

        result = self.send(self.selection())

        self.assertEqual(result["invited"], 1)
        with tenant_context(self.tenant.id):
            self.assertEqual(Invitation.objects.filter(user=user, revoked_at=None).count(), 1)

    def test_an_account_opened_or_ended_after_the_review_is_left_alone(self) -> None:
        for active, code in ((True, "already_active"), (False, "inactive")):
            with self.subTest(code=code):
                guardian = self.guardian(f"{code}@example.test")
                items = [item for item in self.selection() if item["id"] == str(guardian.pk)]
                with tenant_context(self.tenant.id):
                    portal_account(guardian, active=active)
                self.assert_skipped(items, code)

    def test_a_second_run_invites_only_the_rest(self) -> None:
        self.guardian("one@example.test")
        first = self.selection()
        self.guardian("two@example.test")
        both = self.selection()
        self.send(first)

        result = self.send(both)

        self.assertEqual((result["invited"], result["reasons"]), (1, {"already_invited": 1}))
        self.assertEqual(len(mail.outbox), 2)

    def test_everything_sendable_is_accepted_by_invite_to_portal(self) -> None:
        self.guardian("ready@example.test")
        self.pending(self.guardian("late@example.test"), hours=-1)
        self.pending(self.guardian("Fixed@example.test"), email="mistyped@example.test", hours=-1)
        self.pending(self.guardian("Case@example.test"), email="case@example.test", hours=-1)
        self.guardian(None)
        self.guardian("same@example.test")
        self.guardian("same@example.test")

        with tenant_context(self.tenant.id):
            sendable = list(
                with_invite_state(Guardian.objects.all(), tenant_id=self.tenant.id).filter(
                    invite_state__in=SENDABLE
                )
            )
            for guardian in sendable:
                with self.subTest(email=guardian.email):
                    invite_to_portal(person=guardian, actor_id=self.user.pk)

        self.assertEqual(len(sendable), 4)

    def test_a_campus_user_can_invite_a_guardian_of_two_children(self) -> None:
        UserRole.objects.filter(user=self.user).delete()
        grant(
            self.user,
            INVITE_KEY,
            GUARDIAN_VIEW,
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            sibling = enrolled_student(self.tenant, self.campus)
            StudentGuardianFactory(tenant=self.tenant, student=sibling, guardian=guardian)

        self.assertEqual(self.send(self.selection())["invited"], 1)

    def test_a_guardian_out_of_scope_is_not_found(self) -> None:
        UserRole.objects.filter(user=self.user).delete()
        grant(
            self.user,
            INVITE_KEY,
            GUARDIAN_VIEW,
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        with tenant_context(self.tenant.id):
            far = enrolled_student(self.tenant, CampusFactory(tenant=self.tenant))
            elsewhere = linked_guardian(self.tenant, far)
        version = review_version(elsewhere, child_ids=[far.pk])

        self.assert_skipped([{"id": str(elsewhere.pk), "version": version}], "not_found")

    def test_another_schools_guardian_is_not_found(self) -> None:
        self.guardian("own@example.test")
        other = TenantFactory()
        with tenant_context(other.id):
            child = enrolled_student(other, CampusFactory(tenant=other))
            foreign = linked_guardian(other, child, email="foreign@example.test")
        version = review_version(foreign, child_ids=[child.pk])

        result = self.send([{"id": str(foreign.pk), "version": version}, *self.selection()])

        self.assertEqual((result["invited"], result["reasons"]), (1, {"not_found": 1}))
        self.assertEqual([message.to for message in mail.outbox], [["own@example.test"]])

    def test_access_removed_while_running_stops_the_job(self) -> None:
        self.guardian("one@example.test")
        self.guardian("two@example.test")
        items = self.selection()
        invite = send.invite_to_portal

        def then_lose_access(**kwargs):
            user = invite(**kwargs)
            UserRole.objects.filter(user=self.user).delete()
            evict_rbac_caches([self.user.pk])
            return user

        with mock.patch.object(send, "invite_to_portal", side_effect=then_lose_access):
            job = self.job(run_on_commit(self, lambda: self.post(items)))

        self.assertEqual((job.status, job.error), ("failed", send.SENDER_NOT_ALLOWED))
        self.assertEqual((job.result["invited"], job.result["not_attempted"]), (1, 1))

    def test_a_deadlock_is_tried_once_more(self) -> None:
        self.guardian()
        items = self.selection()
        deadlock = DatabaseError("deadlock detected")
        deadlock.__cause__ = DeadlockDetected()
        invite = send.invite_to_portal
        answers = iter([deadlock, None])

        def once_deadlocked(**kwargs):
            failure = next(answers)
            if failure is not None:
                abort_transaction()
                raise failure
            return invite(**kwargs)

        with mock.patch.object(send, "invite_to_portal", side_effect=once_deadlocked):
            self.assertEqual(self.send(items)["invited"], 1)

    def test_an_unexpected_failure_counts_one_and_goes_on(self) -> None:
        address = self.guardian("one@example.test").email
        self.guardian("two@example.test")
        items = self.selection()
        invite = send.invite_to_portal
        calls = iter([True, False])

        def first_breaks(**kwargs):
            if next(calls):
                with connection.cursor() as cursor:
                    # PostgreSQL's error quotes the address.
                    cursor.execute("SELECT %s::integer", [address])
            return invite(**kwargs)

        with (
            mock.patch.object(send, "invite_to_portal", side_effect=first_breaks),
            self.assertLogs(send.logger, "ERROR") as logs,
        ):
            result = self.send(items)

        self.assertEqual((result["invited"], result["failed"]), (1, 1))
        self.assertNotIn("@example.test", "\n".join(logs.output))

    def test_payload_and_result_hold_no_name_or_email(self) -> None:
        guardian = self.guardian()
        items = [*self.selection(), {"id": str(uuid.uuid4()), "version": "0" * 64}]

        job = self.job(run_on_commit(self, lambda: self.post(items)))

        stored = f"{job.payload} {job.result} {job.error}"
        self.assertIn(str(guardian.pk), stored)
        for private in (guardian.email, guardian.first_name, guardian.last_name):
            self.assertNotIn(private, stored)

    def test_the_request_and_each_invite_are_audited(self) -> None:
        guardian = self.guardian()

        job = self.job(run_on_commit(self, lambda: self.post(self.selection())))

        request = AuditLog.objects.get(tenant_id=self.tenant.id, action="bulk_invite")
        self.assertEqual((request.resource_id, request.after), (job.pk, {"guardians": 1}))
        invite = AuditLog.objects.get(tenant_id=self.tenant.id, action="invite")
        self.assertEqual((invite.resource_id, invite.actor_id), (guardian.pk, self.user.pk))

    def test_queries_per_guardian_stay_the_same(self) -> None:
        def queries(items) -> int:
            with CaptureQueriesContext(connection) as captured:
                for item in items:
                    self.assertIsNone(
                        send.send_one(item, tenant_id=self.tenant.id, actor_id=self.user.pk)
                    )
            return len(captured)

        self.guardian("first@example.test")
        queries(self.selection())  # creates the guardian role
        self.guardian("alone@example.test")
        alone = queries(self.selection())
        for number in range(9):
            self.guardian(f"parent{number}@example.test")

        items = self.selection()

        self.assertEqual(len(items), 9)
        self.assertEqual(queries(items), alone * len(items))


class BulkSendRequestTests(SendTestCase):
    def test_a_repeated_key_starts_one_job(self) -> None:
        self.guardian()
        items = self.selection()

        first = run_on_commit(self, lambda: self.post(items, key="same"))
        second = run_on_commit(self, lambda: self.post(items, key="same"))

        self.assertEqual(self.job(first).pk, self.job(second).pk)
        self.assertEqual(len(mail.outbox), 1)

    def test_a_key_is_required(self) -> None:
        self.guardian()

        response = self.client.post(
            f"{URL}:bulk-send", {"guardians": self.selection()}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_an_empty_or_repeating_list_is_refused(self) -> None:
        self.guardian()
        (item,) = self.selection()

        for items in ([], [item, item]):
            with self.subTest(count=len(items)):
                response = self.post(items)
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_without_the_invite_key_it_is_403(self) -> None:
        self.guardian()
        items = self.selection()
        UserRole.objects.filter(user=self.user).delete()
        self.allow(GUARDIAN_VIEW)

        self.assertEqual(self.post(items).status_code, status.HTTP_403_FORBIDDEN)

    def test_a_second_delivery_of_the_job_does_nothing(self) -> None:
        self.guardian()
        job = self.job(run_on_commit(self, lambda: self.post(self.selection())))

        send_portal_invitations_task(
            tenant_id=str(self.tenant.id), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        self.assertEqual(self.job_result(job), job.result)

    def job_result(self, job: BackgroundJob) -> dict:
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return job.result


class PortalOffTests(SendTestCase):
    def test_portal_off_is_409_and_no_job(self) -> None:
        from core.tenancy.models import TenantFeatureOverride

        self.guardian()
        items = self.selection()
        with tenant_context(self.tenant.id):
            override = TenantFeatureOverride.objects.get(feature_flag__key="module.parent_portal")
            override.enabled = False
            override.save()

        response = self.post(items)

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(response.json()["error"]["code"], "portal_disabled")
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())


@override_settings(**LINK_SETTINGS)
class ImpersonatedSendTests(ImpersonationTestCase):
    def test_each_invite_names_the_operator_behind_the_sender(self) -> None:
        with tenant_context(self.tenant.id):
            enable_feature(self.tenant, "module.students")
            enable_feature(self.tenant, PORTAL_FEATURE)
            grant(self.target, INVITE_KEY, GUARDIAN_VIEW)
            guardian = linked_guardian(
                self.tenant, enrolled_student(self.tenant, CampusFactory(tenant=self.tenant))
            )
        access, _grant = self.impersonate()
        client = self.as_bearer(access)
        items = client.get(f"{URL}/selection").json()["data"]["items"]

        response = run_on_commit(
            self,
            lambda: client.post(
                f"{URL}:bulk-send",
                {"guardians": items},
                format="json",
                headers={"Idempotency-Key": str(uuid.uuid4())},
            ),
        )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        invite = AuditLog.objects.get(tenant_id=self.tenant.id, action="invite")
        self.assertEqual(invite.resource_id, guardian.pk)
        self.assertEqual(
            (invite.actor_id, invite.impersonated_by), (self.target.pk, self.operator.pk)
        )
