"""Two `:invite`s for one staff member at once (L30), as `core/rbac/tests/test_concurrency.py`.

The first holds its transaction open after creating the account; the second must wait on
the staff row lock, then find that account and resend. Without the lock the second reads
no account, passes the email check against uncommitted data, inserts a second user with
the same email, waits on the unique index instead, and is refused (`email_in_use`) once
the first commits.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from unittest import mock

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
from apps.staff_management.models import Staff
from apps.staff_management.staff.services.invite import invite_staff
from apps.staff_management.tests.factories import StaffFactory, enable_feature
from core.rbac.invitations.tasks import send_invitation_email
from core.rbac.models import Invitation, InvitationStatus, User
from core.rbac.tests.link_helpers import LINK_SETTINGS
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, LockWaitMixin

EMAIL = "race@example.test"


@override_settings(**LINK_SETTINGS)
class ConcurrentStaffInviteTests(LockWaitMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            self.actor = UserFactory(tenant=self.tenant)
            campus = CampusFactory(tenant=self.tenant)
            self.staff = StaffFactory(tenant=self.tenant, campus=campus, email=EMAIL)

    def test_concurrent_staff_invites_create_one_user(self) -> None:
        def contender() -> Staff:
            try:
                with tenant_atomic(self.tenant.id):
                    stale = Staff.objects.get(pk=self.staff.pk)
                    return invite_staff(staff=stale, roles=[], actor=self.actor)
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first = invite_staff(staff=self.staff, roles=[], actor=self.actor)
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        self.assertEqual(second.user_id, first.user_id)
        self.assertEqual(User.objects.filter(tenant=self.tenant, email=EMAIL).count(), 1)
        with tenant_atomic(self.tenant.id):
            pending = Invitation.objects.filter(
                user_id=first.user_id, accepted_at__isnull=True, revoked_at__isnull=True
            ).count()
        self.assertEqual(pending, 1)

    def test_an_invite_whose_email_is_refused_is_an_error(self) -> None:
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.staff")
            grant(self.actor, "staff.staff.view", "staff.staff.update")
        client = APIClient(raise_request_exception=False)
        authenticate(client, self.actor)

        with mock.patch.object(
            send_invitation_email, "apply_async", side_effect=OperationalError("broker down")
        ):
            response = client.post(f"/api/v1/staff/{self.staff.pk}:invite", {}, format="json")

        self.assertEqual(response.status_code, 500)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(Invitation.objects.get().status, InvitationStatus.SEND_FAILED)
