"""Bulk sending against another transaction, and against a broker that is down."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from unittest import mock

from django.core import mail
from django.db import connections
from django.test import TransactionTestCase, override_settings
from kombu.exceptions import OperationalError
from rest_framework.test import APIClient

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.models import Guardian
from apps.student_management.portal_accounts.services import invite_to_portal
from apps.student_management.portal_invitations import send
from apps.student_management.portal_invitations.review import opened_child_ids, review_version
from apps.student_management.tasks import send_portal_invitations_task
from apps.student_management.tests.factories import enable_feature
from apps.student_management.tests.portal_helpers import (
    INVITE_KEY,
    PORTAL_FEATURE,
    enrolled_student,
    linked_guardian,
)
from core.jobs.services import create_job
from core.rbac.invitations.tasks import send_invitation_email
from core.rbac.models import Invitation, User
from core.rbac.tests.link_helpers import LINK_SETTINGS
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, LockWaitMixin

GUARDIAN_UPDATE = "students.guardian.update"


@override_settings(**LINK_SETTINGS)
class CommittedSendTests(LockWaitMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.students")
            enable_feature(self.tenant, PORTAL_FEATURE)
            self.actor = UserFactory(tenant=self.tenant)
            grant(self.actor, INVITE_KEY, "students.guardian.view", GUARDIAN_UPDATE)
            campus = CampusFactory(tenant=self.tenant)
            self.student = enrolled_student(self.tenant, campus)
            self.guardian = self.linked("parent@example.test")

    def linked(self, email: str) -> Guardian:
        return linked_guardian(self.tenant, self.student, email=email)

    def item(self, guardian: Guardian) -> dict[str, str]:
        with tenant_atomic(self.tenant.id):
            children = opened_child_ids([guardian.pk])[guardian.pk]
        return {"id": str(guardian.pk), "version": review_version(guardian, child_ids=children)}

    def send_one(self, item: dict[str, str]) -> str | None:
        return send.send_one(item, tenant_id=self.tenant.id, actor_id=self.actor.pk)

    def send_while_uncommitted(self, first) -> str | None:
        """What the bulk job says when `first` holds the guardian and then commits."""
        item = self.item(self.guardian)

        def contender() -> str | None:
            try:
                return self.send_one(item)
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first()
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def test_a_single_and_a_bulk_invite_send_one_email(self) -> None:
        code = self.send_while_uncommitted(
            lambda: invite_to_portal(person=self.guardian, actor_id=self.actor.pk)
        )

        self.assertEqual(code, "already_invited")
        self.assertEqual(len(mail.outbox), 1)

    def test_two_bulk_invites_send_one_email(self) -> None:
        item = self.item(self.guardian)
        code = self.send_while_uncommitted(
            lambda: send._invite(item, tenant_id=self.tenant.id, actor_id=self.actor.pk)
        )

        self.assertEqual(code, "already_invited")
        self.assertEqual(len(mail.outbox), 1)

    def test_a_refused_email_stops_the_job_as_not_delivered(self) -> None:
        with tenant_atomic(self.tenant.id):
            others = [self.linked(f"parent{number}@example.test") for number in range(2)]
        guardians = [self.guardian, *others]
        items = [self.item(guardian) for guardian in guardians]
        with tenant_atomic(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.id,
                job_type=send.BULK_INVITE_JOB,
                payload={"guardians": items},
                actor_id=self.actor.pk,
            )
        publish = send_invitation_email.apply_async
        answers = iter([None, OperationalError("broker down")])

        def down_after_one(**options):
            failure = next(answers)
            if failure is not None:
                raise failure
            return publish(**options)

        with mock.patch.object(send_invitation_email, "apply_async", side_effect=down_after_one):
            send_portal_invitations_task(
                tenant_id=str(self.tenant.id), job_id=str(job.pk), actor_id=str(self.actor.pk)
            )

        with tenant_atomic(self.tenant.id):
            job.refresh_from_db()
            guardians[1].refresh_from_db()
            guardians[2].refresh_from_db()
            unsent = Invitation.objects.get(user_id=guardians[1].user_id)
        self.assertEqual((job.status, job.error), ("failed", send.QUEUE_DOWN))
        self.assertEqual((job.result["invited"], job.result["not_attempted"]), (1, 1))
        self.assertEqual(job.result["reasons"], {"not_delivered": 1})
        self.assertIsNotNone(unsent.send_failed_at)
        self.assertIsNone(guardians[2].user_id)

    def test_a_guardian_edit_keeps_an_account_linked_meanwhile(self) -> None:
        def edit():
            try:
                client = APIClient()
                authenticate(client, self.actor)
                return client.patch(
                    f"/api/v1/guardians/{self.guardian.pk}",
                    {"occupation": "Teacher"},
                    format="json",
                ).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                user = invite_to_portal(person=self.guardian, actor_id=self.actor.pk)
                contending = pool.submit(edit)
                self.wait_until_blocked(contending)
            self.assertEqual(contending.result(timeout=LOCK_WAIT_SECONDS), 200)

        with tenant_atomic(self.tenant.id):
            self.guardian.refresh_from_db()
        self.assertEqual(self.guardian.user_id, user.pk)
        self.assertEqual(self.guardian.occupation, "Teacher")
        self.assertTrue(User.objects.filter(pk=user.pk).exists())
